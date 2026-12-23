import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from '../server/dates.ts';
import { countWords } from '../extension/count.ts';
import { operations } from '../server/operations.ts';
import { testApp } from './helpers.ts';

const GOOGLE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-abcde';
const url = `https://docs.google.com/document/d/${GOOGLE_ID}/edit?tab=t.0#heading=h.1`;

async function linked(project: object = {}) {
  const { app, client, join } = testApp();
  const ada = await join('ada');
  const { id: projectId } = (await ada.post('/projects', { title: 'Novel', ...project })).body;
  const doc = (await ada.post(`/projects/${projectId}/docs`, { url })).body;
  const count = async (words: number, docId = doc.id) => (await ada.post(`/docs/${docId}/words`, { words })).body;
  const total = async () => (await ada.get(`/projects/${projectId}`)).body.project.totalWords;
  const entries = async () => (await ada.get('/entries')).body.map((e: any) => [e.kind, e.words]);
  return { app, client, join, ada, projectId, doc, count, total, entries };
}

test('the first count is a starting point, and later ones are logged as one entry a day', async () => {
  const { ada, doc, count, total, entries } = await linked();
  assert.equal(doc.googleId, GOOGLE_ID);
  assert.equal(doc.words, null);
  assert.equal((await count(5000)).rewards.xp, 0);
  assert.equal(await total(), 5000);
  assert.deepEqual(await entries(), []);

  await count(5200);
  await count(5200);
  assert.ok((await count(5300)).rewards.xp >= 0);
  assert.deepEqual(await entries(), [['write', 300]]);
  assert.equal((await ada.get('/dashboard')).body.wordsToday, 300);
  assert.equal(await total(), 5300);
});

test('cut words are logged as editing and never lower the day’s words', async () => {
  const { ada, count, total, entries } = await linked();
  for (const words of [1000, 1500, 1200, 1250]) await count(words);
  assert.deepEqual((await entries()).sort(), [['edit', -300], ['write', 550]]);
  assert.equal((await ada.get('/dashboard')).body.wordsToday, 550);
  assert.equal(await total(), 1250);
});

test('the first count does not add words that were already logged', async () => {
  const { ada, projectId, count, total } = await linked({ startingWords: 2000 });
  await ada.post('/entries', { projectId, words: 500 });
  await count(2600);
  assert.equal(await total(), 2600);

  const other = (await ada.post(`/projects/${projectId}/docs`, {
    url: `https://docs.google.com/document/u/1/d/${GOOGLE_ID.replace('1', '2')}/edit`, name: 'Part two',
  })).body;
  await count(400, other.id);
  assert.equal(await total(), 3000);
});

test('a huge jump is older work pasted in, not writing', async () => {
  const { count, total, entries } = await linked();
  await count(100);
  await count(150_100);
  assert.deepEqual(await entries(), []);
  assert.equal(await total(), 150_100);
});

test('words counted after midnight can be moved to the day before', async () => {
  const { join, ada, projectId, count, total } = await linked();
  const log = async () => (await ada.get('/entries')).body.map((e: any) => [e.date, e.words]);
  const { today } = (await ada.get('/dashboard')).body;
  const yesterday = addDays(today, -1);
  await count(1000);
  await count(1500);
  const { id } = (await ada.get('/entries')).body[0];

  const ben = await join('ben', ada);
  assert.equal((await ben.post(`/entries/${id}/move`, { words: 10 })).status, 404);
  assert.equal((await ada.post(`/entries/${id}/move`, { words: 501 })).status, 400);

  assert.equal((await ada.post(`/entries/${id}/move`, { words: 200 })).status, 200);
  assert.deepEqual(await log(), [[today, 300], [yesterday, 200]]);
  assert.equal((await ada.get('/dashboard')).body.streak.current, 2);

  // Moving the rest leaves nothing behind today, and later counts start a new session.
  await ada.post(`/entries/${id}/move`, { words: 300 });
  assert.deepEqual(await log(), [[yesterday, 500]]);
  await count(1600);
  assert.deepEqual(await log(), [[today, 100], [yesterday, 500]]);
  assert.equal(await total(), 1600);

  const typed = (await ada.post('/entries', { projectId, words: 50 })).body.entry;
  assert.equal((await ada.post(`/entries/${typed.id}/move`, { words: 10 })).status, 400);
});

test('the dashboard knows when the extension has been connected', async () => {
  const { ada, doc, count } = await linked();
  const connected = async () => (await ada.get('/dashboard')).body.extensionConnected;
  assert.equal(await connected(), false);
  await ada.post('/account/tokens', { name: 'Google Docs extension', access: 'counts' });
  assert.equal(await connected(), true);
  await count(10);
  for (const token of (await ada.get('/account/tokens')).body) await ada.del(`/account/tokens/${token.id}`);
  assert.equal(await connected(), true);
  await ada.del(`/docs/${doc.id}`);
  assert.equal(await connected(), false);
});

test('unlinking keeps what was logged', async () => {
  const { ada, projectId, doc, count, total } = await linked();
  await count(100);
  await count(300);
  assert.equal((await ada.del(`/docs/${doc.id}`)).status, 200);
  assert.deepEqual((await ada.get('/docs')).body, []);
  assert.equal(await total(), 300);
  assert.equal((await ada.post(`/projects/${projectId}/docs`, { url })).status, 200);
});

test('links are checked, linked once, and private to their writer', async () => {
  const { join, ada, projectId, doc } = await linked();
  for (const bad of ['hello', 'https://evil.example/document/d/' + GOOGLE_ID, 'https://docs.google.com/spreadsheets/d/' + GOOGLE_ID,
    'https://docs.google.com/document/d/e/2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz/pub']) {
    assert.equal((await ada.post(`/projects/${projectId}/docs`, { url: bad })).status, 400, bad);
  }
  assert.equal((await ada.post(`/projects/${projectId}/docs`, { url })).status, 409);
  const ben = await join('ben', ada);
  assert.deepEqual((await ben.get('/docs')).body, []);
  assert.equal((await ben.post(`/docs/${doc.id}/words`, { words: 1 })).status, 404);
  assert.equal((await ben.del(`/docs/${doc.id}`)).status, 404);
  assert.equal((await ben.post(`/projects/${projectId}/docs`, { url })).status, 404);
});

test('a word-count token can only count words, and can revoke itself', async () => {
  const { app, client, ada, doc } = await linked();
  const { token } = (await ada.post('/account/tokens', { name: 'Google Docs extension', access: 'counts' })).body;
  const extension = client(token);
  assert.equal((await extension.get('/docs')).body.length, 1);
  assert.equal((await extension.post(`/docs/${doc.id}/words`, { words: 10 })).status, 200);
  for (const op of operations) {
    if (['list_docs', 'record_doc_words', 'revoke_this_token'].includes(op.name)) continue;
    const res = await app.request(`/api/v1${op.path.replace(/:\w+/g, '1')}`, {
      method: op.method.toUpperCase(), headers: { authorization: `Bearer ${token}`, 'x-inkwell': '1' },
    });
    assert.equal(res.status, 403, op.name);
  }
  assert.equal((await app.request('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status, 403);

  assert.equal((await ada.post('/token/revoke')).status, 403);
  assert.equal((await extension.post('/token/revoke')).status, 200);
  assert.equal((await extension.get('/docs')).status, 401);
  assert.equal((await ada.get('/account/tokens')).body.length, 0);
});

test('counting words in Google’s plain text', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('\uFEFFIt was a dark and stormy night.\r\n\r\n\r\n'), 7);
  assert.equal(countWords('“Don’t,” she said—quietly. A well-worn 3.5 mile path…'), 9);
  assert.equal(countWords('* * *\n________________\nChapter 2'), 2);
  assert.equal(countWords('Élan vital, naïve café'), 4);
  // Comments come after the text, with a marker where each one was left.
  assert.equal(countWords('The end[a] was near.[b]\r\n[a]Which end?\r\nThis one.\r\n[b]Lovely'), 4);
  assert.equal(countWords('[a] is only a line here'), 6);
});
