import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { testApp } from './helpers.ts';

const publicDir = join(import.meta.dirname, '../web/public');

function webRoot(t: TestContext, page: string) {
  const root = mkdtempSync(join(tmpdir(), 'inkwell-web-'));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), page);
  writeFileSync(join(root, 'sw.js'), '// worker');
  writeFileSync(join(root, 'assets/app-abc.js'), '// app');
  return root;
}

test('browsers check for a new web app each time, and keep only the hashed files', async (t) => {
  const { app } = testApp({ webRoot: webRoot(t, 'one') });
  for (const path of ['/', '/goals', '/sw.js']) {
    const res = await app.request(path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-cache', path);
  }
  assert.match((await app.request('/assets/app-abc.js')).headers.get('cache-control')!, /immutable/);
  const missing = await app.request('/assets/old.js');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), null);
});

test('scripts are sent compressed to browsers that can read them', async (t) => {
  const root = webRoot(t, 'one');
  writeFileSync(join(root, 'assets/app-abc.js.br'), 'smaller');
  const { app } = testApp({ webRoot: root });
  const res = await app.request('/assets/app-abc.js', { headers: { 'accept-encoding': 'gzip, br' } });
  assert.equal(res.headers.get('content-encoding'), 'br');
  assert.match(res.headers.get('content-type')!, /javascript/);
  assert.equal(await res.text(), 'smaller');
  assert.equal((await app.request('/assets/app-abc.js')).headers.get('content-encoding'), null);
});

test('every API reply names the web app’s build, errors included', async (t) => {
  const one = testApp({ webRoot: webRoot(t, 'one') }).app;
  const two = testApp({ webRoot: webRoot(t, 'two') }).app;
  const build = async (app: typeof one, path: string) => (await app.request(path)).headers.get('x-inkwell-build');
  const first = await build(one, '/api/v1/session');
  assert.ok(first);
  for (const path of ['/', '/api/v1/dashboard', '/api/nothing', '/mcp']) assert.equal(await build(one, path), first, path);
  assert.notEqual(await build(two, '/api/v1/session'), first);
});

test('the manifest has what browsers need to install the app', () => {
  const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const icon of manifest.icons.filter((i: { type: string }) => i.type === 'image/png')) {
    const png = readFileSync(join(publicDir, icon.src));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});
