import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedItem } from '../shared/schemas.ts';
import { cheerTargets, winsByDay } from '../web/src/wins.ts';

const win = (id: number, userId: number, date: string, change: Partial<FeedItem> = {}): FeedItem => ({
  id, userId, date, displayName: 'Sam', ink: 'midnight', level: 1, text: 'did it', mine: false,
  cheers: { clap: 0, fire: 0, heart: 0 }, myCheers: [], ...change,
});

test('a person’s wins on one day become one entry', () => {
  const days = winsByDay([win(5, 1, '2026-01-02'), win(4, 2, '2026-01-02'), win(3, 1, '2026-01-02'), win(2, 1, '2026-01-01')]);
  assert.deepEqual(days.map((d) => d.items.map((i) => i.id)), [[5, 3], [4], [2]]);
});

test('a cheer goes to the day’s first win, and taking it back clears every one', () => {
  const [fresh] = winsByDay([win(9, 1, '2026-01-02'), win(8, 1, '2026-01-02', { cheers: { clap: 2, fire: 0, heart: 0 } })]);
  assert.equal(fresh!.cheers.clap, 2);
  assert.deepEqual(cheerTargets(fresh!, 'clap'), { ids: [8], on: true });
  const [cheered] = winsByDay([win(9, 1, '2026-01-02', { myCheers: ['fire'] }), win(8, 1, '2026-01-02', { myCheers: ['fire'] })]);
  assert.deepEqual(cheerTargets(cheered!, 'fire'), { ids: [9, 8], on: false });
});
