import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPassword, hashPassword, networkOf, SlowLane } from '../server/auth.ts';
import { addDays, todayIn } from '../server/dates.ts';
import { testApp } from './helpers.ts';

const today = todayIn('UTC');

test('the first account is the admin and later ones need a single-use invite', async () => {
  const { client, join } = testApp();
  const stranger = client();
  assert.equal((await stranger.get('/session')).body.needsSetup, true);
  const ada = await join('ada');
  assert.equal((await ada.get('/session')).body.user.isAdmin, true);

  const form = { username: 'ben', displayName: 'Ben', password: 'correct horse' };
  assert.equal((await stranger.post('/session/register', form)).status, 403);
  const { code } = (await ada.post('/invites')).body;
  assert.equal((await stranger.post('/session/register', { ...form, invite: code.toLowerCase() })).status, 200);
  assert.equal((await client().post('/session/register', { ...form, username: 'cyd', invite: code })).status, 403);
  assert.equal((await stranger.get('/members')).status, 403);
});

test('a taken username does not use up the invite', async () => {
  const { client, join } = testApp();
  const ada = await join('ada');
  const { code } = (await ada.post('/invites')).body;
  const form = { displayName: 'x', password: 'correct horse', invite: code };
  assert.equal((await client().post('/session/register', { ...form, username: 'ADA' })).status, 409);
  assert.equal((await client().post('/session/register', { ...form, username: 'ben' })).status, 200);
});

test('signing in, wrong passwords and lockout', async () => {
  const { client, join } = testApp();
  await join('ada');
  const c = client();
  assert.equal((await c.post('/session/sign-in', { username: 'ada', password: 'nope nope' })).status, 401);
  assert.equal((await c.post('/session/sign-in', { username: 'Ada', password: 'correct horse' })).status, 200);
  assert.equal((await c.get('/projects')).status, 200);
  await c.post('/session/sign-out');
  assert.equal((await c.get('/projects')).status, 401);
  for (let i = 0; i < 10; i++) await c.post('/session/sign-in', { username: 'ada', password: 'nope nope' });
  assert.equal((await c.post('/session/sign-in', { username: 'ada', password: 'correct horse' })).status, 429);
});

test('a browser session cannot be used from another site', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  assert.equal((await ada.post('/projects', { title: 'x' }, { 'x-inkwell': '' })).status, 403);
});

test('members cannot see or touch each other’s work', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const project = (await ada.post('/projects', { title: 'Secret' })).body;
  const scene = (await ada.post(`/projects/${project.id}/scenes`, { title: 'Twist', notes: 'The butler' })).body;
  const goal = (await ada.post('/goals', { type: 'scene_write', sceneId: scene.id })).body;
  const entry = (await ada.post('/entries', { projectId: project.id, words: 100 })).body.entry;

  for (const res of [
    await ben.get(`/projects/${project.id}`),
    await ben.patch(`/projects/${project.id}`, { title: 'Mine' }),
    await ben.del(`/projects/${project.id}`),
    await ben.post(`/projects/${project.id}/scenes`, { title: 'x' }),
    await ben.patch(`/scenes/${scene.id}`, { title: 'x' }),
    await ben.del(`/scenes/${scene.id}`),
    await ben.get(`/goals/${goal.id}`),
    await ben.patch(`/goals/${goal.id}`, { notes: 'x' }),
    await ben.post(`/goals/${goal.id}/complete`),
    await ben.del(`/goals/${goal.id}`),
    await ben.del(`/entries/${entry.id}`),
    await ben.post('/entries', { projectId: project.id, words: 5 }),
    await ben.post('/goals', { type: 'scene_edit', sceneId: scene.id }),
    await ben.post('/goals', { type: 'daily_words', projectId: project.id, target: 5 }),
  ]) assert.equal(res.status, 404, JSON.stringify(res.body));

  await ada.post(`/goals/${goal.id}/complete`);
  const seen = JSON.stringify([
    (await ben.get('/feed')).body, (await ben.get('/dashboard')).body, (await ben.get('/export')).body,
  ]);
  assert.match(seen, /finished writing a scene/);
  assert.doesNotMatch(seen, /Secret|Twist|butler/);
});

test('scene goals: add the scene, finish it, reopen it', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const project = (await ada.post('/projects', { title: 'Novel' })).body;
  const due = addDays(today, 3);
  const goal = (await ada.post('/goals', {
    type: 'scene_write', projectId: project.id, sceneTitle: 'The heist', notes: 'Rain. Nobody trusts Mo.', dueDate: due,
  })).body;
  assert.equal(goal.title, 'Write “The heist”');
  assert.equal(goal.dueDate, due);

  const done = (await ada.post(`/goals/${goal.id}/complete`)).body;
  assert.equal(done.rewards.xp, 150);
  assert.equal(done.rewards.levelUp.level, 2);
  assert.ok(done.rewards.badges.some((b: any) => b.id === 'early'));
  assert.equal((await ada.get(`/projects/${project.id}`)).body.scenes[0].status, 'drafted');

  await ada.post(`/goals/${goal.id}/reopen`);
  assert.equal((await ada.get('/dashboard')).body.level.xp, 0);
});

test('moving a scene along finishes its goals', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const project = (await ada.post('/projects', { title: 'Novel' })).body;
  const scene = (await ada.post(`/projects/${project.id}/scenes`, { title: 'One' })).body;
  await ada.post(`/projects/${project.id}/scenes`, { title: 'Two' });
  await ada.post('/goals', { type: 'scene_write', sceneId: scene.id });
  await ada.post('/goals', { type: 'scene_edit', sceneId: scene.id });
  await ada.patch(`/scenes/${scene.id}`, { status: 'drafted' });
  assert.deepEqual((await ada.get('/goals')).body.map((g: any) => g.status), ['active', 'done']);
  await ada.patch(`/scenes/${scene.id}`, { status: 'done', position: 2 });
  assert.deepEqual((await ada.get('/goals')).body.map((g: any) => g.status), ['done', 'done']);
  assert.deepEqual((await ada.get(`/projects/${project.id}`)).body.scenes.map((s: any) => s.title), ['Two', 'One']);
  // The finished goals keep their names after the scene is gone.
  await ada.del(`/scenes/${scene.id}`);
  assert.deepEqual((await ada.get('/goals')).body.map((g: any) => g.title).sort(), ['Edit “One”', 'Write “One”']);
});

test('logging: words, new totals, cuts and bad input', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const { id: projectId } = (await ada.post('/projects', { title: 'Novel', startingWords: 1000 })).body;
  assert.equal((await ada.post('/entries', { projectId, words: 500 })).body.rewards.xp, 50);
  const up = (await ada.post('/entries', { projectId, projectTotal: 1800 })).body.entry;
  assert.deepEqual([up.kind, up.words], ['write', 300]);
  const down = (await ada.post('/entries', { projectId, projectTotal: 1700 })).body.entry;
  assert.deepEqual([down.kind, down.words], ['edit', -100]);
  const dash = (await ada.get('/dashboard')).body;
  assert.equal(dash.wordsToday, 800);
  assert.equal(dash.projects[0].totalWords, 1700);

  for (const bad of [
    { projectId, words: 0 }, { projectId, words: -5 }, { projectId, words: 5, date: addDays(today, 1) },
    { projectId, words: 1.5 }, { projectId, words: 5, date: '2026-02-30' }, { projectId, words: 5, extra: 1 },
    { projectId, words: 5, projectTotal: 9 }, { words: 5 },
  ]) assert.equal((await ada.post('/entries', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await ada.del(`/projects/${projectId}`)).status, 409);
});

test('raising a daily goal leaves earlier days alone', async () => {
  const { db, join } = testApp();
  const ada = await join('ada');
  const { id: projectId } = (await ada.post('/projects', { title: 'Novel' })).body;
  const goal = (await ada.post('/goals', { type: 'daily_words', target: 200 })).body;
  db.run('UPDATE goals SET start_date = ?', addDays(today, -1));
  await ada.post('/entries', { projectId, words: 200, date: addDays(today, -1) });
  const xp = (await ada.get('/dashboard')).body.level.xp;
  const next = (await ada.patch(`/goals/${goal.id}`, { target: 900 })).body.goal;
  assert.equal(next.target, 900);
  const dash = (await ada.get('/dashboard')).body;
  assert.equal(dash.level.xp, xp);
  assert.deepEqual(dash.days.slice(-2).map((d: any) => d.target), [200, 900]);
  assert.equal(dash.goals.length, 1);
});

test('races rank people, team challenges add up, and a finished race has a winner', async () => {
  const { db, join } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const pa = (await ada.post('/projects', { title: 'A' })).body.id;
  const pb = (await ben.post('/projects', { title: 'B' })).body.id;
  await ada.post('/entries', { projectId: pa, words: 300 });
  await ben.post('/entries', { projectId: pb, words: 700 });

  const race = (await ada.post('/challenges', { name: 'Sprint', endDate: today })).body.challenge;
  assert.equal(race.rows.length, 1);
  const joined = (await ben.post(`/challenges/${race.id}/join`)).body.challenge;
  assert.deepEqual(joined.rows.map((r: any) => [r.displayName, r.score, r.rank]), [['ben', 700, 1], ['ada', 300, 2]]);
  assert.equal((await ben.del(`/challenges/${race.id}`)).status, 403);

  const team = (await ben.post('/challenges', { name: 'Together', mode: 'team', teamTarget: 2000, endDate: today })).body.challenge;
  assert.equal((await ada.post(`/challenges/${team.id}/join`)).body.challenge.total, 1000);

  await ben.post('/entries', { projectId: pb, words: 50, date: addDays(today, -2) });
  db.run('UPDATE challenges SET start_date = ?, end_date = ?', addDays(today, -4), addDays(today, -2));
  await ben.post('/entries', { projectId: pb, words: 50 });
  const badges = (await ben.get('/badges')).body;
  assert.ok(badges.find((b: any) => b.id === 'winner').earnedOn);
});

test('leaderboard privacy, cheers and paused members', async () => {
  const { join, client } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const project = (await ben.post('/projects', { title: 'B' })).body.id;
  await ben.post('/entries', { projectId: project, words: 1200 });
  const item = (await ada.get('/feed')).body[0];
  assert.equal((await ada.post(`/feed/${item.id}/cheer`, { kind: 'fire' })).status, 200);
  assert.equal((await ben.get('/feed')).body.find((f: any) => f.id === item.id).cheers.fire, 1);
  assert.equal((await ben.post(`/feed/${item.id}/cheer`, { kind: 'fire' })).status, 400);

  await ben.patch('/profile', { onLeaderboards: false });
  assert.deepEqual((await ada.get('/leaderboard')).body.map((r: any) => r.displayName), ['ada']);
  assert.equal((await ada.get('/feed')).body.length, 0);

  const benId = (await ada.get('/members')).body.find((m: any) => m.username === 'ben').id;
  await ada.patch(`/members/${benId}`, { disabled: true });
  assert.equal((await ben.get('/projects')).status, 401);
  await ada.patch(`/members/${benId}`, { disabled: false });
  const { temporaryPassword } = (await ada.post(`/members/${benId}/reset-password`)).body;
  assert.equal((await client().post('/session/sign-in', { username: 'ben', password: temporaryPassword })).status, 200);
});

test('admins can add and remove admins, but never the last one', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const [adaId, benId] = (await ada.get('/members')).body.map((m: any) => m.id);

  assert.equal((await ben.patch(`/members/${benId}`, { isAdmin: true })).status, 403);
  assert.equal((await ada.patch(`/members/${adaId}`, { isAdmin: false })).status, 409);
  assert.equal((await ada.patch(`/members/${benId}`, { isAdmin: true })).status, 200);
  assert.equal((await ben.get('/session')).body.user.isAdmin, true);

  // A paused admin doesn't count as the one who's left.
  await ada.patch(`/members/${benId}`, { disabled: true });
  assert.equal((await ada.get('/members')).body[1].isAdmin, true);
  assert.equal((await ada.patch(`/members/${adaId}`, { isAdmin: false })).status, 409);
  await ada.patch(`/members/${benId}`, { disabled: false });

  assert.equal((await ada.patch(`/members/${adaId}`, { isAdmin: false })).status, 200);
  assert.equal((await ada.get('/members')).status, 403);
});

test('inks unlock with levels', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  assert.equal((await ada.patch('/profile', { ink: 'crimson' })).status, 403);
  assert.equal((await ada.patch('/profile', { ink: 'violet' })).body.ink, 'violet');
});

test('API tokens: scopes, limits and revoking', async () => {
  const { client, join } = testApp();
  const ada = await join('ada');
  const make = async (access: string) => (await ada.post('/account/tokens', { name: access, access })).body;
  const reader = await make('read');
  const writer = await make('write');
  const read = client(reader.token);
  const write = client(writer.token);
  assert.equal((await read.get('/dashboard')).status, 200);
  assert.equal((await read.post('/projects', { title: 'x' })).status, 403);
  assert.equal((await write.post('/projects', { title: 'x' }, { 'x-inkwell': '' })).status, 200);
  for (const path of ['/account/tokens', '/members', '/invites']) assert.equal((await write.get(path)).status, 403);
  assert.equal((await write.post('/account/tokens', { name: 'more' })).status, 403);
  await ada.del(`/account/tokens/${writer.info.id}`);
  assert.equal((await write.get('/dashboard')).status, 401);
});

test('stats, goal history and export', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const projectId = (await ada.post('/projects', { title: 'Novel' })).body.id;
  const goal = (await ada.post('/goals', { type: 'total_words', target: 400, dueDate: addDays(today, 5) })).body;
  const res = (await ada.post('/entries', { projectId, words: 450 })).body;
  // 45 for the words and 8 for finishing the goal.
  assert.equal(res.rewards.xp, 53);
  const detail = (await ada.get(`/goals/${goal.id}`)).body;
  assert.deepEqual([detail.goal.status, detail.days.length], ['done', 1]);
  const stats = (await ada.get('/stats')).body;
  assert.equal(stats.days.length, 365);
  assert.equal(stats.bestDay.words, 450);
  assert.equal((await ada.get('/export')).body.entries.length, 1);
});

test('sign-in tries are limited per address and slowed down per username', async () => {
  const { client, join } = testApp({ trustProxy: true });
  await join('limits');
  const c = client();
  const signIn = async (username: string, password: string, from: string) =>
    (await c.post('/session/sign-in', { username, password }, { 'x-forwarded-for': from })).status;

  // Many usernames from one connection, which can use any address in its /64.
  const spray = await Promise.all(Array.from({ length: 35 }, (_, i) => signIn(`nobody${i}`, 'nope nope', `2001:db8:1:2::${i}`)));
  assert.ok(spray.every((status) => status === 401));
  for (let i = 35; i < 50; i++) assert.equal(await signIn(`nobody${i}`, 'nope nope', '2001:db8:1:2::1'), 401);
  assert.equal(await signIn('limits', 'correct horse', '2001:db8:1:2:ffff::9'), 429);
  assert.equal(await signIn('limits', 'correct horse', '2001:db8:1:3::1'), 200);

  // Many addresses trying one username never lock its owner out.
  for (let i = 0; i < 20; i++) assert.equal(await signIn('limits', 'nope nope', `10.0.0.${i}`), 401);
  const started = Date.now();
  assert.equal(await signIn('Limits', 'correct horse', '10.0.1.1'), 200);
  assert.ok(Date.now() - started >= 2900);
});

test('the visitor’s address is found behind one proxy or several, and can’t be made up', async () => {
  const { client, join } = testApp({ trustProxy: true });
  await join('hops');
  const c = client();
  const signIn = async (username: string, password: string, from: string) =>
    (await c.post('/session/sign-in', { username, password }, { 'x-forwarded-for': from })).status;
  for (let i = 0; i < 10; i++) assert.equal(await signIn('hops', 'nope nope', `198.51.100.${i}, 203.0.113.7, 127.0.0.1, ::1`), 401);
  assert.equal(await signIn('hops', 'correct horse', '203.0.113.7'), 429);
  assert.equal(await signIn('hops', 'correct horse', '203.0.113.8, 127.0.0.1, 127.0.0.1'), 200);
  assert.equal(await signIn('hops', 'correct horse', '127.0.0.1'), 200);
});

test('the slow lane takes turns and turns away a long line', async () => {
  const lane = new SlowLane(20, 2);
  const started = Date.now();
  assert.deepEqual(await Promise.all([lane.turn('a'), lane.turn('a'), lane.turn('a'), lane.turn('b')]), [true, true, false, true]);
  assert.ok(Date.now() - started >= 38);
  assert.equal(await lane.turn('a'), true);
});

test('only so many passwords are checked at once', async () => {
  const results = await Promise.allSettled(Array.from({ length: 60 }, () => checkPassword('x', undefined)));
  assert.equal(results.filter((r) => r.status === 'rejected').length, 18);
  assert.equal(await checkPassword('correct', await hashPassword('correct')), true);
});

test('addresses are counted by network', () => {
  for (const [address, network] of [
    ['203.0.113.9', '203.0.113.9'], ['::ffff:203.0.113.9', '203.0.113.9'], ['unknown', 'unknown'],
    ['2001:DB8:0001:2::9', '2001:db8:1:2::/64'], ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'], ['::1', '0:0:0:0::/64'], ['fe80::1%eth0', 'fe80:0:0:0::/64'], ['64:ff9b::1.2.3.4', '64:ff9b:0:0::/64'],
    ['2001:db8::', '2001:db8:0:0::/64'],
  ]) assert.equal(networkOf(address!), network);
});

test('a new password revokes API tokens unless asked not to', async () => {
  const { client, join } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const token = async (who: typeof ada) => client((await who.post('/account/tokens', { name: 'app' })).body.token);
  const app = await token(ada);
  const change = (currentPassword: string, newPassword: string, more = {}) =>
    ada.post('/account/password', { currentPassword, newPassword, ...more });
  assert.equal((await change('correct horse', 'battery staple', { disconnectApps: false })).status, 200);
  assert.equal((await app.get('/profile')).status, 200);
  assert.equal((await change('battery staple', 'correct horse')).status, 200);
  assert.equal((await app.get('/profile')).status, 401);
  assert.equal((await ada.get('/profile')).status, 200);

  const bens = await token(ben);
  const benId = (await ben.get('/profile')).body.id;
  assert.equal((await ada.post(`/members/${benId}/reset-password`)).status, 200);
  assert.equal((await bens.get('/profile')).status, 401);
});

test('a member can only have so many open challenges', async () => {
  const { db, join } = testApp();
  const ada = await join('ada');
  const make = async () => (await ada.post('/challenges', { name: 'Sprint', endDate: today })).status;
  for (let i = 0; i < 10; i++) assert.equal(await make(), 200);
  assert.equal(await make(), 409);
  db.run('UPDATE challenges SET start_date = ?, end_date = ? WHERE id = 1', addDays(today, -2), addDays(today, -1));
  assert.equal(await make(), 200);
});
