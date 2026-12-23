import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, todayIn } from '../server/dates.ts';
import { closeChallenges } from '../server/game.ts';
import { testApp } from './helpers.ts';

const today = todayIn('UTC');
const yesterday = addDays(today, -1);
const twoDaysAgo = addDays(today, -2);

async function race(metric = 'words') {
  const { db, join } = testApp();
  const ada = await join('ada');
  const ben = await join('ben', ada);
  const pa = (await ada.post('/projects', { title: 'A' })).body.id;
  const pb = (await ben.post('/projects', { title: 'B' })).body.id;
  const { id } = (await ada.post('/challenges', { name: 'Sprint', metric, endDate: today })).body.challenge;
  await ben.post(`/challenges/${id}/join`);
  const endOn = (date: string) => db.run('UPDATE challenges SET start_date = ?, end_date = ?', addDays(date, -3), date);
  const view = async () => (await ada.get('/challenges')).body[0];
  const scores = async () => (await view()).rows.map((r: any) => [r.displayName, r.score, r.rank]);
  const champion = async (who: typeof ada) => (await who.get('/badges')).body.find((b: any) => b.id === 'winner').earnedOn;
  return { db, ada, ben, pa, pb, endOn, view, scores, champion };
}

test('the day after a race ends, late writing still counts and nobody has won yet', async () => {
  const { ada, ben, pa, pb, endOn, view, scores, champion } = await race();
  endOn(yesterday);
  await ada.post('/entries', { projectId: pa, words: 300, date: yesterday });
  assert.equal(await champion(ada), null);
  await ben.post('/entries', { projectId: pb, words: 400, date: yesterday });
  await ben.post('/entries', { projectId: pb, words: 999 });
  assert.deepEqual(await scores(), [['ben', 400, 1], ['ada', 300, 2]]);
  const { state, final, closesOn } = await view();
  assert.deepEqual([state, final, closesOn], ['ended', false, today]);
  assert.equal((await ada.get('/dashboard')).body.challenges.length, 1);
  assert.equal(await champion(ben), null);
});

test('once a race has closed, nothing logged, corrected or deleted changes its result', async () => {
  const { db, ada, ben, pa, pb, endOn, view, scores, champion } = await race();
  const adas = (await ada.post('/entries', { projectId: pa, words: 500, date: twoDaysAgo })).body.entry.id;
  const bens = (await ben.post('/entries', { projectId: pb, words: 400, date: twoDaysAgo })).body.entry.id;
  endOn(twoDaysAgo);

  // The first change after closing time comes too late, even before anyone has looked at the result.
  await ben.post('/entries', { projectId: pb, words: 5000, date: twoDaysAgo });
  const result = [['ada', 500, 1], ['ben', 400, 2]];
  assert.deepEqual(await scores(), result);
  assert.equal((await view()).final, true);
  await ben.patch(`/entries/${bens}`, { words: 9000 });
  await ada.del(`/entries/${adas}`);
  assert.deepEqual(await scores(), result);
  assert.equal((await ada.get('/dashboard')).body.challenges.length, 0);

  // Their own totals still follow the log.
  assert.equal((await ben.get('/leaderboard?period=all')).body[0].score, 14_000);
  await ada.post('/entries', { projectId: pa, words: 10 });
  await ben.post('/entries', { projectId: pb, words: 10 });
  assert.equal(await champion(ada), today);
  assert.equal(await champion(ben), null);

  db.run("UPDATE users SET disabled = 1 WHERE username = 'ada'");
  assert.deepEqual((await ben.get('/challenges')).body[0].rows.map((r: any) => [r.displayName, r.rank]), [['ben', 2]]);
});

test('moving Google Docs words to the day before counts until a race closes', async () => {
  const { db, ada, pa, endOn, scores } = await race();
  const doc = (await ada.post(`/projects/${pa}/docs`, { url: `https://docs.google.com/document/d/${'a'.repeat(44)}/edit` })).body.id;
  await ada.post(`/docs/${doc}/words`, { words: 0 });
  await ada.post(`/docs/${doc}/words`, { words: 500 });
  const { id } = (await ada.get('/entries')).body[0];
  endOn(yesterday);
  assert.equal((await ada.post(`/entries/${id}/move`, { words: 200 })).status, 200);
  assert.deepEqual((await scores())[0], ['ada', 200, 1]);

  db.run('UPDATE entries SET date = ? WHERE date = ?', twoDaysAgo, yesterday);
  db.run('UPDATE entries SET date = ? WHERE id = ?', yesterday, id);
  endOn(twoDaysAgo);
  assert.equal((await ada.post(`/entries/${id}/move`, { words: 300 })).status, 200);
  assert.deepEqual((await scores())[0], ['ada', 200, 1]);
});

test('XP races close too, whatever happens to goals later', async () => {
  const { ada, pa, endOn, scores } = await race('xp');
  await ada.post('/entries', { projectId: pa, words: 1000, date: twoDaysAgo });
  endOn(twoDaysAgo);
  assert.deepEqual(await scores(), [['ada', 100, 1], ['ben', 0, 2]]);
  await ada.post('/entries', { projectId: pa, kind: 'edit', minutes: 60, date: twoDaysAgo });
  assert.deepEqual(await scores(), [['ada', 100, 1], ['ben', 0, 2]]);
});

test('a race closes when the day after it is over for everyone in it', async () => {
  const { db, endOn } = await race();
  const isFinal = () => db.get<{ final: number }>('SELECT final FROM challenges')!.final === 1;
  endOn('2026-03-10');
  db.run("UPDATE users SET tz = 'Asia/Tokyo' WHERE username = 'ada'");
  db.run("UPDATE users SET tz = 'America/Denver' WHERE username = 'ben'");
  closeChallenges(db, new Date('2026-03-11T23:00:00Z')); // The 12th in Tokyo, still the 11th in Denver.
  assert.equal(isFinal(), false);
  closeChallenges(db, new Date('2026-03-12T05:59:00Z'));
  assert.equal(isFinal(), false);
  closeChallenges(db, new Date('2026-03-12T06:00:00Z')); // Midnight in Denver.
  assert.equal(isFinal(), true);
});
