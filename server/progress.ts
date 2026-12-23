// The rules of the game. XP, streaks and goal progress are worked out from what
// was logged and never stored, so fixing or deleting an entry always corrects them.

import type { Goal, GoalStatus, GoalType, LevelInfo, Streak } from '../shared/schemas.ts';
import { addDays, dateRange, daysBetween } from './dates.ts';

export interface EntryRow {
  date: string;
  kind: 'write' | 'edit';
  words: number;
  minutes: number;
  project_id: number;
}

export interface GoalRow {
  id: number;
  type: GoalType;
  title: string;
  notes: string;
  project_id: number | null;
  project_title: string | null;
  scene_id: number | null;
  scene_title: string | null;
  target: number | null;
  start_date: string;
  due_date: string | null;
  end_date: string | null;
  completed_on: string | null;
  hidden: number;
}

export interface DayTotals {
  words: number;
  editMinutes: number;
  active: boolean;
  wordsByProject: Map<number, number>;
}

export const XP = {
  wordsPerPoint: 10,
  maxWordPointsPerDay: 500,
  maxEditPointsPerDay: 120,
  sceneGoal: 100,
  sceneGoalOnTime: 50,
  goalsPerDay: 3,
};

const TITLES: [number, string][] = [
  [1, 'Blank Page'], [2, 'Scribbler'], [4, 'Note Passer'], [6, 'Diarist'], [8, 'Storyteller'],
  [11, 'Plot Weaver'], [14, 'World Builder'], [18, 'Wordsmith'], [23, 'Novelist'],
  [30, 'Bestseller'], [40, 'Living Legend'],
];

/** Level n takes 100 + 50(n - 1) XP, so early levels come quickly. */
export function levelFor(xp: number): LevelInfo {
  let level = 1;
  let into = xp;
  let span = 100;
  while (into >= span) {
    into -= span;
    level++;
    span += 50;
  }
  const title = TITLES.findLast(([from]) => level >= from)![1];
  return { level, title, xp, into, span };
}

/**
 * Only words from writing sessions count here. Words cut while editing change a
 * project's total, but never cost anyone a daily goal, a streak or XP.
 */
export function totalsByDay(entries: EntryRow[]): Map<string, DayTotals> {
  const days = new Map<string, DayTotals>();
  for (const e of entries) {
    let day = days.get(e.date);
    if (!day) days.set(e.date, (day = { words: 0, editMinutes: 0, active: false, wordsByProject: new Map() }));
    if (e.kind === 'write') {
      day.words += e.words;
      day.wordsByProject.set(e.project_id, (day.wordsByProject.get(e.project_id) ?? 0) + e.words);
    } else {
      day.editMinutes += e.minutes;
    }
    if (e.words !== 0 || e.minutes > 0) day.active = true;
  }
  return days;
}

const wordsOn = (days: Map<string, DayTotals>, date: string, projectId: number | null): number => {
  const day = days.get(date);
  if (!day) return 0;
  return projectId === null ? day.words : (day.wordsByProject.get(projectId) ?? 0);
};

/**
 * A streak counts days with something logged. One missed day in any seven is a
 * rest day: it adds nothing, but it doesn't end the streak.
 */
export function streakFor(days: Map<string, DayTotals>, today: string): Streak {
  const active = [...days].filter(([date, d]) => d.active && date <= today).map(([date]) => date).sort();
  const wroteToday = active.at(-1) === today;
  if (active.length === 0) return { current: 0, best: 0, restAvailable: false, wroteToday };

  let run = 0;
  let best = 0;
  let last: string | null = null;
  let lastRest: string | null = null;
  const canRest = (day: string) => lastRest === null || daysBetween(lastRest, day) >= 7;

  for (const date of active) {
    const gap = last === null ? 0 : daysBetween(last, date);
    if (gap === 1) {
      run++;
    } else if (gap === 2 && canRest(addDays(date, -1))) {
      lastRest = addDays(date, -1);
      run++;
    } else {
      run = 1;
      lastRest = null;
    }
    best = Math.max(best, run);
    last = date;
  }

  const since = daysBetween(last!, today);
  const alive = since <= 1 || (since === 2 && canRest(addDays(today, -1)));
  return {
    current: alive ? run : 0,
    best,
    restAvailable: alive && since <= 1 && canRest(addDays(today, wroteToday ? 1 : 0)),
    wroteToday,
  };
}

export function goalProgress(row: GoalRow, days: Map<string, DayTotals>, today: string): Goal {
  let status: GoalStatus = 'active';
  let completedOn = row.completed_on;
  let progress = 0;
  let daysHit = 0;
  let daysTotal = 0;
  let neededPerDay: number | null = null;

  if (row.type === 'daily_words') {
    const last = row.end_date && row.end_date < today ? row.end_date : today;
    for (const date of dateRange(row.start_date, last)) {
      const hit = wordsOn(days, date, row.project_id) >= row.target!;
      if (hit) daysHit++;
      // Today is only counted once it has been met; there is still time.
      if (hit || date !== today) daysTotal++;
    }
    progress = wordsOn(days, today, row.project_id);
    if (row.end_date) status = 'stopped';
  } else if (row.type === 'total_words') {
    completedOn = null;
    const last = row.due_date && row.due_date < today ? row.due_date : today;
    const dates = [...days.keys()].filter((d) => d >= row.start_date && d <= last).sort();
    for (const date of dates) {
      progress += wordsOn(days, date, row.project_id);
      if (completedOn === null && progress >= row.target!) completedOn = date;
    }
    if (completedOn) status = 'done';
    else if (row.due_date && row.due_date < today) status = 'missed';
    else if (row.due_date) {
      const from = today < row.start_date ? row.start_date : today;
      neededPerDay = Math.ceil((row.target! - progress) / (daysBetween(from, row.due_date) + 1));
    }
  } else if (completedOn) {
    status = 'done';
  } else if (row.due_date && row.due_date < today) {
    // A late scene goal can still be finished, so it stays on the list.
    status = 'missed';
  }

  const verb = row.type === 'scene_edit' ? 'Edit' : 'Write';
  const amount = row.target?.toLocaleString('en-US');
  const automatic =
    row.type === 'daily_words' ? `${amount} words a day`
    : row.type === 'total_words' ? `Write ${amount} words`
    : `${verb} “${row.scene_title ?? 'a scene'}”`;

  return {
    id: row.id, type: row.type, notes: row.notes,
    title: row.title || automatic,
    projectId: row.project_id, projectTitle: row.project_title, sceneId: row.scene_id,
    target: row.target, startDate: row.start_date, dueDate: row.due_date,
    status, completedOn, progress, daysHit, daysTotal, neededPerDay,
  };
}

/** The combined daily target in force on a date, or null when there was none. */
export function dailyTargetOn(goals: GoalRow[], date: string): number | null {
  // An overall goal already covers words on every project, so take whichever asks for more.
  let overall = 0;
  let perProject = 0;
  for (const g of goals) {
    if (g.type !== 'daily_words' || date < g.start_date || (g.end_date && date > g.end_date)) continue;
    if (g.project_id === null) overall = Math.max(overall, g.target!);
    else perProject += g.target!;
  }
  return Math.max(overall, perProject) || null;
}

/** XP earned on each day. */
export function xpByDay(days: Map<string, DayTotals>, goalRows: GoalRow[], today: string): Map<string, number> {
  const xp = new Map<string, number>();
  const add = (date: string, amount: number) => {
    if (amount > 0) xp.set(date, (xp.get(date) ?? 0) + amount);
  };

  const dailyGoals = goalRows.filter((g) => g.type === 'daily_words');
  for (const [date, day] of days) {
    if (date > today) continue;
    add(date, Math.min(XP.maxWordPointsPerDay, Math.floor(day.words / XP.wordsPerPoint)));
    add(date, Math.min(XP.maxEditPointsPerDay, day.editMinutes));

    // Bonus for meeting every daily goal. It grows with the target, up to 50 at 500 words.
    const running = dailyGoals.filter((g) => date >= g.start_date && (!g.end_date || date <= g.end_date));
    if (running.length > 0 && running.every((g) => wordsOn(days, date, g.project_id) >= g.target!)) {
      add(date, Math.min(50, Math.floor(dailyTargetOn(running, date)! / 10)));
    }
  }

  const rewards = new Map<string, number[]>();
  for (const row of goalRows) {
    if (row.type === 'daily_words') continue;
    const goal = goalProgress(row, days, today);
    if (!goal.completedOn) continue;
    const onTime = goal.dueDate !== null && goal.completedOn <= goal.dueDate;
    const reward = row.type === 'total_words'
      ? Math.min(1000, Math.floor(row.target! / 50))
      : XP.sceneGoal + (onTime ? XP.sceneGoalOnTime : 0);
    rewards.set(goal.completedOn, [...(rewards.get(goal.completedOn) ?? []), reward]);
  }
  // Only a day's three biggest goals pay out, so splitting work into tiny goals doesn't win.
  for (const [date, list] of rewards) {
    for (const reward of list.sort((a, b) => b - a).slice(0, XP.goalsPerDay)) add(date, reward);
  }
  return xp;
}

export function sumBetween(byDay: Map<string, number>, from: string, to: string): number {
  let sum = 0;
  for (const [date, n] of byDay) if (date >= from && date <= to) sum += n;
  return sum;
}
