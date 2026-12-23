import type { Doc } from '../shared/schemas.ts';
import { countWords } from './count.ts';
import { load, originPattern, save, type DocState, type State } from './state.ts';

const MINUTES = 5;
const ACCOUNTS = ['', 'u/1/', 'u/2/', 'u/3/'];

class Problem extends Error {}

/** Runs inside the Inkwell tab, where the writer is signed in, and makes a token for this browser. */
async function makeToken(): Promise<{ token?: string; writer?: string; error?: string }> {
  try {
    const session = await fetch('/api/v1/session').then((r) => r.json()).catch(() => null);
    if (!session || !('needsSetup' in session)) return { error: 'This page isn’t Inkwell. Open your Inkwell and try again.' };
    if (!session.user) return { error: 'Sign in to Inkwell in this tab, then connect again.' };
    const res = await fetch('/api/v1/account/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Inkwell': '1' },
      body: JSON.stringify({ name: 'Google Docs extension', access: 'counts' }),
    });
    const body = await res.json();
    return res.ok ? { token: body.token, writer: session.user.displayName } : { error: body.error };
  } catch {
    return { error: 'Couldn’t reach Inkwell. Reload the page and try again.' };
  }
}

async function connectTab() {
  const { connecting } = await load();
  if (!connecting) return;
  await chrome.storage.local.remove('connecting');
  // The tab may have moved on to another site while Chrome was asking.
  const tab = await chrome.tabs.get(connecting.tabId).catch(() => undefined);
  if (!tab?.url || new URL(tab.url).origin !== connecting.server) {
    return save({ error: 'Keep the Inkwell tab open while connecting, then try again.' });
  }
  const [injection] = await chrome.scripting.executeScript({ target: { tabId: connecting.tabId }, func: makeToken });
  const { token, writer, error } = injection?.result ?? {};
  if (!token || !writer) return save({ error: error ?? 'Couldn’t connect. Try again.' });
  await chrome.storage.local.clear();
  await save({ server: connecting.server, token, writer });
  await check();
}

async function inkwell<T>(state: State, path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${state.server}/api/v1${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Problem('Can’t reach Inkwell. It will try again in a few minutes.');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) throw new Problem('Inkwell no longer accepts this connection. Disconnect, then connect again.');
  if (!res.ok || data === null) throw new Problem(data?.error ?? 'Inkwell gave an unexpected answer.');
  return data as T;
}

/** Google's own plain-text copy of the doc, read with whichever of the browser's Google accounts can open it. */
async function readDoc(googleId: string, known: string | undefined): Promise<{ text: string; account: string }> {
  for (const account of new Set([...(known === undefined ? [] : [known]), ...ACCOUNTS])) {
    // Fails outright when Google redirects to its sign-in page.
    const res = await fetch(`https://docs.google.com/document/${account}d/${googleId}/export?format=txt`, {
      credentials: 'include', cache: 'no-store',
    }).catch(() => null);
    if (res?.ok && res.headers.get('content-type')?.startsWith('text/plain')) return { text: await res.text(), account };
  }
  throw new Problem('Can’t open this doc. Check that you’re signed in to Google in this browser.');
}

/** The account in the address of an open tab, since the doc may belong to the writer's second Google account. */
async function accountFromTabs(googleId: string): Promise<string | undefined> {
  const tabs = await chrome.tabs.query({ url: 'https://docs.google.com/document/*' });
  for (const { url } of tabs) {
    const found = /\/document\/(u\/\d+\/)?d\/([\w-]+)/.exec(url ?? '');
    if (found?.[2] === googleId) return found[1] ?? '';
  }
  return undefined;
}

async function checkDoc(state: State, doc: Doc, before: DocState): Promise<{ doc: Doc; docState: DocState }> {
  const docState: DocState = before.account === undefined ? {} : { account: before.account };
  try {
    const { text, account } = await readDoc(doc.googleId, (await accountFromTabs(doc.googleId)) ?? before.account);
    docState.account = account;
    const words = countWords(text);
    // Text that is being moved is gone for a moment. Wait until the next check, so putting it back doesn't count as writing.
    if (doc.words !== null && words < doc.words) {
      docState.droppedAt = before.droppedAt ?? Date.now();
      if (Date.now() - docState.droppedAt < (MINUTES - 1) * 60_000) return { doc, docState };
      delete docState.droppedAt;
    }
    return { doc: (await inkwell<{ doc: Doc }>(state, `/docs/${doc.id}/words`, { words })).doc, docState };
  } catch (err) {
    if (!(err instanceof Problem)) throw err;
    return { doc, docState: { ...docState, error: err.message } };
  }
}

async function checkAll() {
  const state = await load();
  if (!state.server || !state.token) return;
  const change: Partial<State> = { error: '' };
  try {
    const docs = await inkwell<Doc[]>(state, '/docs');
    change.docs = [];
    change.docStates = {};
    for (const linked of docs) {
      const { doc, docState } = await checkDoc(state, linked, state.docStates?.[linked.id] ?? {});
      change.docs.push(doc);
      change.docStates[doc.id] = docState;
    }
  } catch (err) {
    change.error = err instanceof Problem ? err.message : 'Something went wrong. It will try again in a few minutes.';
    if (!(err instanceof Problem)) console.error(err);
  }
  // The writer may have disconnected, or connected elsewhere, while this was running.
  if ((await load()).token !== state.token) return;
  await save(change);
  const failed = change.error || Object.values(change.docStates ?? {}).some((d) => d.error);
  await chrome.action.setBadgeText({ text: failed ? '!' : '' });
}

/** Forgets this connection, and gives up its token if Inkwell can be reached. */
async function disconnect() {
  const state = await load();
  await chrome.storage.local.clear();
  await chrome.action.setBadgeText({ text: '' });
  if (!state.server || !state.token) return;
  await inkwell(state, '/token/revoke', {}).catch(() => undefined);
  await chrome.permissions.remove({ origins: [originPattern(state.server)] }).catch(() => undefined);
}

/** Joins a run that is already going instead of starting a second one. */
function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => (running ??= run().finally(() => { running = undefined; }));
}
const check = oneAtATime(checkAll);
const connect = oneAtATime(connectTab);

const schedule = () => chrome.alarms.create('check', { periodInMinutes: MINUTES, delayInMinutes: 0.5 });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(() => check());
chrome.permissions.onAdded.addListener(async () => {
  await connect();
  // Chrome closed the popup to ask, so show how it went. Older versions can't.
  await chrome.action.openPopup().catch(() => {});
});
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  void (message === 'connect' ? connect() : message === 'disconnect' ? disconnect() : check()).finally(() => reply(true));
  return true;
});
