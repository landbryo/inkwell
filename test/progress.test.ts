import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, isDate, todayIn, weekStart } from '../server/dates.ts';
import {
  dailyTargetOn, goalProgress, levelFor, streakFor, totalsByDay, xpByDay, type EntryRow, type GoalRow,
} from '../server/progress.ts';

const D = '2026-03-10';
const write = (date: string, words: number, project_id = 1): EntryRow => ({ date, kind: 'write', words, minutes: 0, project_id });
const streakOf = (offsets: number[], today = D) =>
  streakFor(totalsByDay(offsets.map((n) => write(addDays(D, n), 100))), today);
const goal = (g: Partial<GoalRow>): GoalRow => ({
  id: 1, type: 'daily_words', title: '', notes: '', project_id: null, project_title: null, scene_id: null, scene_title: null,
  target: 500, start_date: D, due_date: null, end_date: null, completed_on: null, hidden: 0, ...g,
});

test('dates', () => {
  assert.equal(weekStart('2026-03-15'), '2026-03-09');
  assert.equal(weekStart('2026-03-09'), '2026-03-09');
  assert.equal(isDate('2026-02-30'), false);
  const late = new Date('2026-03-10T03:00:00Z');
  assert.equal(todayIn('America/Chicago', late), '2026-03-09');
  assert.equal(todayIn('Asia/Tokyo', late), '2026-03-10');
});

test('levels', () => {
  assert.deepEqual([levelFor(0).level, levelFor(99).level, levelFor(100).level, levelFor(249).level, levelFor(250).level], [1, 1, 2, 2, 3]);
  assert.equal(levelFor(120).into, 20);
});

test('a streak counts days in a row and survives until today is over', () => {
  assert.equal(streakOf([-2, -1, 0]).current, 3);
  assert.equal(streakOf([-3, -2, -1]).current, 3);
  assert.equal(streakOf([]).current, 0);
});

test('one missed day is a rest day, a second within a week ends the streak', () => {
  assert.equal(streakOf([-4, -3, -1, 0]).current, 4);
  assert.equal(streakOf([-5, -3, -1, 0]).current, 2);
  assert.equal(streakOf([-10, -8, -7, -6, -5, -4, -3, -2, 0]).current, 9);
  assert.equal(streakOf([-3, -2]).current, 2);
  assert.equal(streakOf([-4, -3]).current, 0);
  assert.equal(streakOf([-4, -2]).current, 0);
  assert.equal(streakOf([-5, -4, -3, 0]).best, 3);
});

test('a rest day is offered only when a missed day would really be absorbed', () => {
  assert.equal(streakOf([-1, 0]).restAvailable, true);
  assert.equal(streakOf([-2, 0]).restAvailable, false);
  // Nothing yet today, and yesterday was already a rest day.
  assert.equal(streakOf([-3, -2]).restAvailable, false);
});

test('cut words never count against the writer', () => {
  const days = totalsByDay([write(D, 600), { date: D, kind: 'edit', words: -500, minutes: 30, project_id: 1 }]);
  assert.equal(days.get(D)!.words, 600);
  // 60 for words, 30 for editing, 50 for the daily goal.
  assert.equal(xpByDay(days, [goal({})], D).get(D), 140);
});

test('XP has a daily ceiling for words and for finished goals', () => {
  const days = totalsByDay([write(D, 90_000)]);
  assert.equal(xpByDay(days, [], D).get(D), 500);
  const many = [1, 2, 3, 4, 5].map((id) => goal({ id, type: 'scene_write', target: null, completed_on: D }));
  assert.equal(xpByDay(new Map(), many, D).get(D), 300);
});

test('a small daily goal gives a small bonus', () => {
  const days = totalsByDay([write(D, 10)]);
  assert.equal(xpByDay(days, [goal({ target: 10 })], D).get(D), 2);
});

test('daily goal days are counted, and today only once it is met', () => {
  const row = goal({ start_date: addDays(D, -2) });
  const g = goalProgress(row, totalsByDay([write(addDays(D, -2), 500), write(D, 100)]), D);
  assert.deepEqual([g.daysHit, g.daysTotal, g.progress], [1, 2, 100]);
});

test('project goals only count their own project, and daily targets combine sensibly', () => {
  const days = totalsByDay([write(D, 300, 1), write(D, 300, 2)]);
  assert.equal(goalProgress(goal({ project_id: 2 }), days, D).progress, 300);
  assert.equal(dailyTargetOn([goal({}), goal({ project_id: 1, target: 200 })], D), 500);
  assert.equal(dailyTargetOn([goal({ project_id: 2, target: 400 }), goal({ project_id: 1, target: 200 })], D), 600);
  assert.equal(dailyTargetOn([], D), null);
});

test('a total goal finishes on the day it was reached, or is missed', () => {
  const row = goal({ type: 'total_words', target: 1000, start_date: addDays(D, -4), due_date: addDays(D, -1) });
  const done = goalProgress(row, totalsByDay([write(addDays(D, -3), 600), write(addDays(D, -2), 600)]), D);
  assert.deepEqual([done.status, done.completedOn], ['done', addDays(D, -2)]);
  assert.equal(goalProgress(row, totalsByDay([write(addDays(D, -3), 600), write(D, 600)]), D).status, 'missed');
  const open = goalProgress({ ...row, due_date: addDays(D, 4) }, totalsByDay([write(D, 500)]), D);
  assert.deepEqual([open.status, open.neededPerDay], ['active', 100]);
});
