// Fills a separate demo database with made-up writers, so you can look around.
// Usage: npm run demo, then DATA_DIR=demo-data npm start
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { addDays, todayIn, weekStart } from '../server/dates.ts';
import { Db } from '../server/db.ts';

const dir = join(import.meta.dirname, '..', 'demo-data');
rmSync(dir, { recursive: true, force: true });
const db = new Db(join(dir, 'inkwell.db'));
const app = createApp(db);
const today = todayIn('UTC');
const ago = (days: number) => addDays(today, -days);
const PASSWORD = 'demo-password';

function writer() {
  let cookie = '';
  return async (method: string, path: string, body?: object): Promise<any> => {
    const res = await app.request(`/api/v1${path}`, {
      method, headers: { 'content-type': 'application/json', 'x-inkwell': '1', cookie }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${JSON.stringify(json)}`);
    return json;
  };
}

// A small repeatable random number generator, so every demo looks the same.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

async function history(call: ReturnType<typeof writer>, projectId: number, days: number, pace: number, chance: number, scenes: number[] = []) {
  for (let n = days; n >= 1; n--) {
    if (random() > chance && n > 6) continue;
    const sceneId = scenes.length ? scenes[Math.floor(((days - n) / days) * scenes.length)] : undefined;
    await call('POST', '/entries', {
      projectId, date: ago(n), words: Math.round(pace * (0.5 + random() * 1.1)), minutes: 20 + Math.round(random() * 40), ...(sceneId ? { sceneId } : {}),
    });
    if (n % 9 === 0) await call('POST', '/entries', { projectId, date: ago(n), kind: 'edit', words: -Math.round(random() * 90), minutes: 25 });
  }
}

const robin = writer();
await robin('POST', '/session/register', { username: 'robin', displayName: 'Robin', password: PASSWORD });
const novel = await robin('POST', '/projects', { title: 'The Lantern Coast', description: 'A lighthouse keeper finds an old map in familiar handwriting.', startingWords: 2400 });
const story = await robin('POST', '/projects', { title: 'Nine Letters to Mars' });
const scenes: any[] = [];
for (const [title, notes] of [
  ['The lamp goes out', 'Storm. Count the seconds between flashes. One too many.'],
  ['A stranger’s boat', 'He knows the keeper’s name. Nobody asks how.'],
  ['The map in the wall', 'The handwriting is right, but the ink is a century old.'],
  ['Low tide', 'They walk out to the wreck. Keep the dialogue short.'],
  ['The second lighthouse', ''],
]) scenes.push(await robin('POST', `/projects/${novel.id}/scenes`, { title, notes }));

const daily = await robin('POST', '/goals', { type: 'daily_words', target: 400 });
const total = await robin('POST', '/goals', { type: 'total_words', projectId: novel.id, target: 20_000, dueDate: addDays(today, 24) });
db.run('UPDATE goals SET start_date = ? WHERE id = ?', ago(29), daily.id);
db.run('UPDATE goals SET start_date = ? WHERE id = ?', ago(27), total.id);
await robin('POST', '/goals', { type: 'scene_write', sceneId: scenes[3].id, notes: 'Keep the dialogue short. End on the bell.', dueDate: addDays(today, 3) });
await robin('POST', '/goals', { type: 'scene_edit', sceneId: scenes[0].id, notes: 'Cut the weather report. Start with the count.', dueDate: addDays(today, 6) });

await history(robin, story.id, 170, 260, 0.45);
await history(robin, novel.id, 40, 470, 0.85, scenes.slice(0, 4).map((s) => s.id));
for (const scene of scenes.slice(0, 3)) await robin('PATCH', `/scenes/${scene.id}`, { status: 'drafted' });

const friends: [string, string, number, string][] = [['sam', 'Sam', 380, 'forest'], ['priya', 'Priya', 520, 'violet'], ['alex', 'Alex', 210, 'midnight']];
const calls = [];
for (const [username, displayName, pace, ink] of friends) {
  const { code } = await robin('POST', '/invites');
  const call = writer();
  await call('POST', '/session/register', { username, displayName, password: PASSWORD, invite: code });
  await call('PATCH', '/profile', { ink });
  const project = await call('POST', '/projects', { title: `${displayName}’s book` });
  await history(call, project.id, 35, pace, 0.7);
  calls.push(call);
}
const { challenge: race } = await robin('POST', '/challenges', { name: 'Winter word war', endDate: addDays(today, 5) });
const { challenge: team } = await robin('POST', '/challenges', { name: 'Fill the shelf', mode: 'team', teamTarget: 60_000, endDate: addDays(today, 12) });
db.run('UPDATE challenges SET start_date = ?', addDays(weekStart(today), -7));
for (const call of calls) {
  await call('POST', `/challenges/${race.id}/join`);
  await call('POST', `/challenges/${team.id}/join`);
  const [item] = (await call('GET', '/feed')).filter((f: any) => f.displayName === 'Robin');
  if (item) await call('POST', `/feed/${item.id}/cheer`, { kind: 'fire' });
}
await robin('POST', '/entries', { projectId: novel.id, sceneId: scenes[3].id, words: 265, minutes: 25 });
await robin('PATCH', '/profile', { ink: 'lagoon' }).catch(() => undefined);

db.close();
console.log(`Demo ready. Start it with:  DATA_DIR=demo-data npm start\nSign in as robin, sam, priya or alex with the password "${PASSWORD}".`);
