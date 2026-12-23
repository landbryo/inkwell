import { load, originPattern, save, type State } from './state.ts';

const PRIVACY = 'https://github.com/landbryo/inkwell/blob/main/docs/extension-privacy.md';
const app = document.getElementById('app')!;
let busy = false;

type Child = Node | string | false | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c): c is Node | string => Boolean(c)));
  return node;
}

async function ask(message: 'connect' | 'check') {
  busy = true;
  await draw();
  await chrome.runtime.sendMessage(message).catch(() => {});
  busy = false;
  await draw();
}

function connectView(tab: chrome.tabs.Tab | undefined, state: State): Child[] {
  const url = tab?.url ? URL.parse(tab.url) : null;
  const usable = url && /^https?:$/.test(url.protocol) && !/(^|\.)google\.com$/.test(url.hostname);
  if (!usable) return [el('p', {}, 'Open your Inkwell in a tab, sign in, then click this icon again to connect.')];
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    return [el('p', {}, 'The extension only sends word counts over a secure connection. Open your Inkwell at an address that starts with https.')];
  }
  const server = url.origin;
  return [
    el('p', {}, 'Is this tab your Inkwell? Once connected, this extension reads the Google Docs you link there every 5 minutes, using your Google sign-in, and counts the words on this computer.'),
    el('p', {}, `Only the word counts are sent, and only to ${url.host}. Your writing isn’t stored or sent.`),
    el('p', {}, el('a', { href: PRIVACY, target: '_blank' }, 'Privacy policy')),
    el('div', { className: 'actions' }, el('button', {
      className: 'primary',
      disabled: busy,
      onclick: async () => {
        // Chrome only shows its question straight after a click, so ask before waiting for anything else.
        const asked = chrome.permissions.request({ origins: [originPattern(server)] });
        await save({ connecting: { server, tabId: tab!.id! }, error: '' });
        if (await asked) await ask('connect');
      },
    }, busy ? 'Connecting…' : `Connect to ${url.host}`)),
    state.error ? el('p', { className: 'error', role: 'alert' }, state.error) : undefined,
  ];
}

function docsView(state: State): Child[] {
  const docs = state.docs ?? [];
  return [
    el('p', { className: 'muted' }, `Connected as ${state.writer} to `, el('a', { href: state.server!, target: '_blank' }, new URL(state.server!).host)),
    state.error ? el('p', { className: 'error', role: 'alert' }, state.error) : undefined,
    docs.length === 0
      ? el('p', {}, 'No docs linked yet. Open a project in Inkwell and add the link to your Google Doc.')
      : el('ul', {}, ...docs.map((doc) => {
        const { error, droppedAt } = state.docStates?.[doc.id] ?? {};
        return el('li', {},
          el('div', {},
            el('a', { href: `https://docs.google.com/document/d/${doc.googleId}/edit`, target: '_blank' }, doc.name || doc.projectTitle),
            el('span', { className: 'count' }, doc.words === null ? '' : `${doc.words.toLocaleString()} words`)),
          error ? el('p', { className: 'error' }, error)
            : droppedAt ? el('p', { className: 'muted' }, 'Some words are gone. If they stay gone, they’ll be logged as cut in a few minutes.')
            : undefined);
      })),
    el('p', { className: 'muted' }, 'Counted every 5 minutes while this browser is open.'),
    el('div', { className: 'actions' },
      el('button', { className: 'primary', disabled: busy, onclick: () => ask('check') }, busy ? 'Counting…' : 'Count now'),
      el('button', {
        onclick: async () => {
          await chrome.storage.local.clear();
          await chrome.action.setBadgeText({ text: '' });
          await chrome.permissions.remove({ origins: [originPattern(state.server!)] });
        },
      }, 'Disconnect')),
  ];
}

async function draw() {
  const [state, [tab]] = await Promise.all([load(), chrome.tabs.query({ active: true, currentWindow: true })]);
  const view = state.token ? docsView(state) : connectView(tab, state);
  app.replaceChildren(el('h1', {}, 'Inkwell'), ...view.filter((c): c is Node | string => Boolean(c)));
}

chrome.storage.onChanged.addListener(() => void draw());
void draw();
