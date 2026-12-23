// The promise that the API and MCP cover everything, and describe themselves correctly.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { operations } from '../server/operations.ts';
import { testApp } from './helpers.ts';

type Fetch = typeof fetch;

async function connect(app: ReturnType<typeof testApp>['app'], token: string) {
  const mcp = new Client({ name: 'test', version: '1' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (async (url: string | URL, init?: RequestInit) => app.request(String(url), init)) as Fetch,
  }));
  return mcp;
}

test('operation names and routes are unique', () => {
  assert.equal(new Set(operations.map((o) => o.name)).size, operations.length);
  assert.equal(new Set(operations.map((o) => `${o.method} ${o.path}`)).size, operations.length);
});

test('the OpenAPI document covers every operation and every reference resolves', async () => {
  const { app } = testApp();
  const doc: any = await (await app.request('/api/v1/openapi.json')).json();
  const ids = Object.values(doc.paths).flatMap((p: any) => Object.values(p).map((o: any) => o.operationId));
  assert.deepEqual(ids.sort(), operations.map((o) => o.name).sort());
  const text = JSON.stringify(doc);
  assert.doesNotMatch(text, /\$defs/);
  for (const [, name] of text.matchAll(/"#\/components\/schemas\/(\w+)"/g)) assert.ok(doc.components.schemas[name!], name);
  const html = await (await app.request('/api/docs')).text();
  for (const op of operations) assert.ok(html.includes(`id="${op.name}"`));
});

test('MCP offers every member operation, and works end to end', async () => {
  const { app, join } = testApp();
  const ada = await join('ada');
  const { token } = (await ada.post('/account/tokens', { name: 'assistant' })).body;
  const mcp = await connect(app, token);
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(),
    operations.filter((o) => o.audience === 'member').map((o) => o.name).sort());

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res: any = await mcp.callTool({ name, arguments: args });
    return { isError: res.isError === true, text: res.content[0].text as string };
  };
  const project = JSON.parse((await call('create_project', { title: 'Novel' })).text);
  const logged = JSON.parse((await call('log_writing', { projectId: project.id, words: 1000 })).text);
  assert.equal(logged.rewards.levelUp.level, 2);
  // The web app sees the same thing at once.
  assert.equal((await ada.get('/dashboard')).body.wordsToday, 1000);
  assert.deepEqual(await call('get_goal', { id: 99 }), { isError: true, text: 'That goal doesn’t exist.' });
  assert.equal((await call('log_writing', { projectId: 'x' })).isError, true);
  await mcp.close();
});

test('MCP needs a token, ignores cookies, and hides changes from read-only tokens', async () => {
  const { app, join } = testApp();
  const ada = await join('ada');
  const { token } = (await ada.post('/account/tokens', { name: 'reader', access: 'read' })).body;
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  assert.equal((await app.request('/mcp', { method: 'POST', headers, body })).status, 401);
  assert.equal((await app.request('/mcp', {
    method: 'POST', body, headers: { ...headers, authorization: `Bearer ${token}`, origin: 'https://evil.example', host: 'localhost' },
  })).status, 403);

  const mcp = await connect(app, token);
  const names = (await mcp.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes('get_dashboard'));
  assert.ok(!names.includes('log_writing'));
  await mcp.close();
});

test('older MCP clients can still connect', async () => {
  const { app, join } = testApp();
  const ada = await join('ada');
  const { token } = (await ada.post('/account/tokens', { name: 'old' })).body;
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } },
    }),
  });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /"protocolVersion":"2025-06-18"/);
});
