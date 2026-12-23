import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { seal, signInFromEnv } from '../server/oidc.ts';
import { testApp } from './helpers.ts';
import { mockProvider } from './mock-provider.ts';

const publicUrl = 'http://localhost:3000';
const client = { id: 'inkwell', secret: 'shh', redirectUri: `${publicUrl}/sign-in/callback` };
const provider = await mockProvider(client);
after(() => provider.close());

const ENV = {
  OIDC_ISSUER: provider.issuer, OIDC_CLIENT_ID: client.id, OIDC_CLIENT_SECRET: client.secret,
  OIDC_NAME: 'Test ID', OIDC_GROUP: 'writers', PUBLIC_URL: publicUrl,
};
const setup = (env: Record<string, string> = {}) => testApp({ signIn: signInFromEnv({ ...ENV, ...env }) });
type Client = ReturnType<ReturnType<typeof testApp>['client']>;

const person = (sub: string, more = {}) => ({ sub, preferred_username: sub, name: sub.toUpperCase(), groups: ['writers'], ...more });

async function arrive(c: Client, claims: object, options = {}) {
  const { status, body } = await c.post('/session/provider/start');
  assert.equal(status, 200, JSON.stringify(body));
  return c.post('/session/provider/finish', { query: provider.approve(body.url, { ...claims }, options) });
}

test('someone in the group gets an account without an invite, and comes back to it', async () => {
  const { client, join } = setup();
  await join('ada');
  const ben = client();
  const first = (await arrive(ben, person('ben'))).body;
  assert.deepEqual(first, { user: null, profile: { username: 'ben', displayName: 'BEN', needsInvite: false } });
  assert.equal((await ben.get('/projects')).status, 401);
  const made = await ben.post('/session/provider/join', { username: 'benji', displayName: 'Ben' });
  assert.equal(made.status, 200);
  assert.equal(made.body.isAdmin, false);
  assert.equal((await ben.get('/projects')).status, 200);
  assert.deepEqual((await ben.get('/account/sign-in-methods')).body, { hasPassword: false, providerConnected: true });
  // The proof is used up.
  assert.equal((await ben.post('/session/provider/join', { username: 'again', displayName: 'x' })).status, 400);

  // Their username changed at the provider, which makes no difference.
  const again = await arrive(client(), person('ben', { preferred_username: 'ada' }));
  assert.equal(again.body.user.id, made.body.id);
  // An empty password is not a password.
  for (const password of ['', ':']) assert.equal((await client().post('/session/sign-in', { username: 'benji', password })).status, 401);
});

test('people outside the group are turned away, even after they have an account', async () => {
  const { client, join } = setup();
  await join('ada');
  const ben = client();
  for (const groups of [undefined, [], ['other'], 'writers-not', ['Writers']]) {
    assert.equal((await arrive(ben, person('ben', { groups }))).status, 403);
    assert.equal((await ben.post('/session/provider/join', { username: 'ben', displayName: 'Ben' })).status, 400);
  }
  // Some providers only list groups at the userinfo address.
  await arrive(ben, person('ben', { groups: undefined }), { userInfo: { groups: ['writers'] } });
  assert.equal((await ben.post('/session/provider/join', { username: 'ben', displayName: 'Ben' })).status, 200);
  assert.equal((await arrive(client(), person('ben', { groups: [] }))).status, 403);
});

test('without a group, a new person still needs an invite', async () => {
  const { client, join } = setup({ OIDC_GROUP: '' });
  const ada = await join('ada');
  const ben = client();
  assert.equal((await arrive(ben, person('ben', { groups: undefined }))).body.profile.needsInvite, true);
  const form = { username: 'ben', displayName: 'Ben' };
  assert.equal((await ben.post('/session/provider/join', form)).status, 403);
  const invite = (await ada.post('/invites')).body.code;
  assert.equal((await ben.post('/session/provider/join', { ...form, username: 'ada', invite })).status, 409);
  assert.equal((await ben.post('/session/provider/join', { ...form, invite })).status, 200);
});

test('a matching username or email never opens an existing account', async () => {
  const { client, join } = setup();
  await join('grace');
  // Not ada: this test locks the name out, and the limit is shared by the whole process.
  const mallory = client();
  const res = await arrive(mallory, person('mallory', { preferred_username: 'grace', email: 'grace@example.com', email_verified: true }));
  assert.equal(res.body.user, null);
  assert.equal((await mallory.post('/session/provider/join', { username: 'Grace', displayName: 'Grace' })).status, 409);
  assert.equal((await mallory.post('/session/provider/connect', { username: 'grace', password: 'a wrong guess' })).status, 401);
  for (let i = 0; i < 10; i++) await mallory.post('/session/provider/connect', { username: 'grace', password: 'a wrong guess' });
  assert.equal((await mallory.post('/session/provider/connect', { username: 'grace', password: 'correct horse' })).status, 429);
  assert.equal((await mallory.get('/projects')).status, 401);
});

test('an admin connects an existing account and keeps the role, the work and the tokens', async () => {
  const { client, join } = setup();
  const ada = await join('ada');
  await ada.post('/projects', { title: 'Novel' });
  const { token } = (await ada.post('/account/tokens', { name: 'script' })).body;
  assert.equal((await arrive(ada, person('ada-id'))).body.user, null);
  assert.equal((await ada.post('/session/provider/connect', { username: 'ada', password: 'correct horse' })).status, 200);

  const elsewhere = client();
  assert.equal((await arrive(elsewhere, person('ada-id'))).body.user.isAdmin, true);
  assert.equal((await elsewhere.get('/projects')).body[0].title, 'Novel');
  assert.equal((await client(token).get('/projects')).status, 200);
  assert.equal((await client(token).post('/account/provider/disconnect', { currentPassword: 'correct horse' })).status, 403);

  // One provider account can't be shared, or swap a signed-in member to another account.
  const ben = await join('ben', ada);
  assert.equal((await arrive(ben, person('ada-id'))).status, 409);
  assert.equal((await ben.get('/profile')).body.username, 'ben');

  assert.equal((await ada.post('/account/provider/disconnect', { currentPassword: 'nope' })).status, 403);
  assert.equal((await ada.post('/account/provider/disconnect', { currentPassword: 'correct horse' })).status, 200);
  assert.equal((await elsewhere.get('/projects')).status, 401);
  assert.equal((await arrive(client(), person('ada-id'))).body.user, null);
});

test('connecting a new provider account replaces the old one and signs it out', async () => {
  const { client, join } = setup();
  await join('ada');
  const connect = async (sub: string) => {
    const c = client();
    await arrive(c, person(sub));
    assert.equal((await c.post('/session/provider/connect', { username: 'ada', password: 'correct horse' })).status, 200);
    return c;
  };
  const old = await connect('old-id');
  const current = await connect('new-id');
  assert.equal((await old.get('/projects')).status, 401);
  assert.equal((await current.get('/projects')).status, 200);
  assert.equal((await arrive(client(), person('old-id'))).body.user, null);
});

test('a new install never makes an admin out of a provider sign-in', async () => {
  const { client, join } = setup({ PASSWORD_SIGN_IN: 'false' });
  const early = client();
  assert.equal((await early.post('/session/provider/start')).status, 409);
  await join('ada');
  assert.equal((await arrive(early, person('early'))).status, 200);
  assert.equal((await early.post('/session/provider/join', { username: 'early', displayName: 'Early' })).body.isAdmin, false);
});

test('a paused member can’t come back through the provider', async () => {
  const { client, join } = setup();
  const ada = await join('ada');
  const ben = client();
  await arrive(ben, person('ben'));
  const { id } = (await ben.post('/session/provider/join', { username: 'ben', displayName: 'Ben' })).body;
  await ada.patch(`/members/${id}`, { disabled: true });
  assert.equal((await ben.get('/projects')).status, 401);
  assert.equal((await arrive(client(), person('ben'))).status, 403);
});

test('an answer only works once, in the browser that asked, and if the provider signed it', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { client, join } = setup();
  await join('ada');
  const ben = client();
  const start = async () => (await ben.post('/session/provider/start')).body.url as string;

  const query = provider.approve(await start(), person('ben'));
  // Someone else's browser, with a sign-in of its own under way.
  const victim = client();
  await victim.post('/session/provider/start');
  assert.equal((await victim.post('/session/provider/finish', { query })).status, 400);
  assert.equal((await client().post('/session/provider/finish', { query })).status, 400);
  assert.equal((await ben.post('/session/provider/finish', { query })).status, 200);
  assert.equal((await ben.post('/session/provider/finish', { query })).status, 400);

  for (const [claims, options] of [
    [person('ben'), { forged: true }], [person('ben', { nonce: 'other' }), {}],
    [person('ben', { aud: 'another-app' }), {}], [person('ben', { exp: 1000 }), {}], [person('ben', { iss: 'https://evil.example' }), {}],
  ] as const) assert.equal((await arrive(ben, claims, options)).status, 502, JSON.stringify(claims));

  const state = new URL(await start()).searchParams.get('state')!;
  assert.equal((await ben.post('/session/provider/finish', { query: `error=access_denied&state=${state}` })).status, 403);
  assert.equal((await ben.post('/session/provider/start', {}, { 'x-inkwell': '' })).status, 403);

  // A sign-in that is only under way, or that has gone stale, proves nothing.
  const join2 = (cookie: string) => client().post('/session/provider/join', { username: 'eve', displayName: 'Eve' }, { cookie: `inkwell_sign_in=${cookie}` });
  assert.equal((await join2(seal({ step: 'started', state: 'a', nonce: 'b', verifier: 'c' }))).status, 400);
  assert.equal((await join2('x'.repeat(80))).status, 400);
  const identity = { issuer: provider.issuer, subject: 'eve', username: 'eve', displayName: 'Eve' };
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const sealed = seal({ step: 'proven', identity });
  t.mock.timers.tick(16 * 60_000);
  assert.equal((await join2(sealed)).status, 400);
});

test('with passwords off, one only serves to connect an older account', async () => {
  const { client, join } = setup({ PASSWORD_SIGN_IN: 'false' });
  const ada = await join('ada');
  assert.deepEqual((await ada.get('/session')).body.signIn, { password: false, provider: 'Test ID', invites: false });
  assert.equal((await ada.post('/invites')).status, 409);
  const c = client();
  assert.equal((await c.post('/session/sign-in', { username: 'ada', password: 'correct horse' })).status, 403);
  assert.equal((await c.post('/session/register', { username: 'ben', displayName: 'Ben', password: 'correct horse' })).status, 403);
  await arrive(c, person('ada-id'));
  assert.equal((await c.post('/session/provider/connect', { username: 'ada', password: 'correct horse' })).body.isAdmin, true);
});

test('without a provider, nothing changes', async () => {
  const { client, join } = testApp();
  const ada = await join('ada');
  assert.deepEqual((await ada.get('/session')).body.signIn, { password: true, provider: null, invites: true });
  assert.equal((await client().post('/session/provider/start')).status, 404);
});

test('settings that would lock people out or let them in stop the server', () => {
  for (const env of [
    { PASSWORD_SIGN_IN: 'false' }, { PASSWORD_SIGN_IN: 'no' }, { OIDC_GROUP: 'writers' },
    { ...ENV, OIDC_CLIENT_ID: '' }, { ...ENV, PUBLIC_URL: '' }, { ...ENV, PUBLIC_URL: 'inkwell.example.com' },
    { ...ENV, PUBLIC_URL: 'https://example.com/inkwell' }, { ...ENV, OIDC_ISSUER: 'http://id.example.com' },
  ]) assert.throws(() => signInFromEnv(env), JSON.stringify(env));
  assert.equal(signInFromEnv({}).provider, null);
  assert.equal(signInFromEnv({ ...ENV, PUBLIC_URL: 'https://example.com/' }).provider!.publicUrl, 'https://example.com');
});
