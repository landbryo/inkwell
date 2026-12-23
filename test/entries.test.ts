import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, todayIn } from '../server/dates.ts';
import { testApp } from './helpers.ts';

const today = todayIn('UTC');

test('a logged session can be corrected, and only by its writer', async () => {
  const { join } = testApp();
  const ada = await join('ada');
  const bea = await join('bea', ada);
  const { id: projectId } = (await ada.post('/projects', { title: 'Novel' })).body;
  const { id: otherId } = (await ada.post('/projects', { title: 'Story' })).body;
  assert.equal((await ada.get(`/projects/${projectId}`)).body.project.lastLoggedOn, null);
  const scene = (await ada.post(`/projects/${projectId}/scenes`, { title: 'One' })).body;
  const { id } = (await ada.post('/entries', { projectId, sceneId: scene.id, words: 5000, minutes: 10, note: 'typo' })).body.entry;

  const fixed = (await ada.patch(`/entries/${id}`, { words: 500, date: addDays(today, -1) })).body;
  assert.deepEqual([fixed.entry.words, fixed.entry.minutes, fixed.entry.note, fixed.entry.sceneId], [500, 10, 'typo', scene.id]);
  assert.equal(fixed.rewards.xp, -450);
  const project = (await ada.get(`/projects/${projectId}`)).body.project;
  assert.deepEqual([project.totalWords, project.lastLoggedOn], [500, addDays(today, -1)]);

  for (const bad of [
    { words: -5 }, { words: 0, minutes: 0 }, { date: addDays(today, 1) }, { projectId: otherId, sceneId: scene.id }, { extra: 1 },
  ]) assert.equal((await ada.patch(`/entries/${id}`, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await bea.patch(`/entries/${id}`, { words: 1 })).status, 404);
  const { id: beas } = (await bea.post('/projects', { title: 'Memoir' })).body;
  assert.equal((await ada.patch(`/entries/${id}`, { projectId: beas })).status, 404);

  const moved = (await ada.patch(`/entries/${id}`, { projectId: otherId })).body.entry;
  assert.deepEqual([moved.projectId, moved.sceneId, moved.words], [otherId, null, 500]);
});
