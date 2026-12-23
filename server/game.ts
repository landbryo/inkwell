// Loads what a member has logged and turns it into levels, badges and rankings.

import { INKS } from '../shared/inks.ts';
import type { InkId } from '../shared/inks.ts';
import type { Badge, Challenge, LeaderRow, LevelInfo, Metric, Rewards, Streak } from '../shared/schemas.ts';
import { addDays, weekStart } from './dates.ts';
import type { Db } from './db.ts';
import type { Ctx } from './operation.ts';
import {
  goalProgress, levelFor, streakFor, sumBetween, totalsByDay, xpByDay,
  type DayTotals, type EntryRow, type GoalRow,
} from './progress.ts';

export interface Snapshot {
  goals: GoalRow[];
  days: Map<string, DayTotals>;
  xp: Map<string, number>;
  level: LevelInfo;
  streak: Streak;
}

export function loadGoals(db: Db, userId: number): GoalRow[] {
  return db.all<GoalRow>(
    `SELECT g.*, p.title AS project_title, s.title AS scene_title
     FROM goals g LEFT JOIN projects p ON p.id = g.project_id LEFT JOIN scenes s ON s.id = g.scene_id
     WHERE g.user_id = ? ORDER BY g.id`, userId);
}

export function snapshot(db: Db, userId: number, today: string): Snapshot {
  const entries = db.all<EntryRow>(
    'SELECT date, kind, words, minutes, project_id FROM entries WHERE user_id = ?', userId);
  const goals = loadGoals(db, userId);
  const days = totalsByDay(entries);
  const xp = xpByDay(days, goals, today);
  let total = 0;
  for (const n of xp.values()) total += n;
  return { goals, days, xp, level: levelFor(total), streak: streakFor(days, today) };
}

/** Loads what other members have logged, each of them once however many rankings they are in. */
export type Histories = (userId: number) => Snapshot;

export function histories(db: Db, today: string): Histories {
  const loaded = new Map<number, Snapshot>();
  // Someone further east may already be on tomorrow.
  const latest = addDays(today, 1);
  return (userId) => {
    let snap = loaded.get(userId);
    if (!snap) loaded.set(userId, (snap = snapshot(db, userId, latest)));
    return snap;
  };
}

interface BadgeDef { id: string; name: string; mark: string; description: string; target: number; value(f: Facts): number }

interface Facts {
  words: number;
  bestDay: number;
  bestStreak: number;
  scenesDrafted: number;
  editMinutes: number;
  goalsDone: number;
  goalsEarly: number;
  challenges: number;
  wins: number;
  cheers: number;
}

const words = (id: string, mark: string, name: string, target: number): BadgeDef =>
  ({ id, mark, name, target, description: `Write ${target.toLocaleString('en-US')} words in all`, value: (f) => f.words });
const streak = (id: string, mark: string, name: string, target: number): BadgeDef =>
  ({ id, mark, name, target, description: `Reach a ${target}-day streak`, value: (f) => f.bestStreak });

const BADGES: BadgeDef[] = [
  words('words-1k', '1K', 'First Drops', 1_000),
  words('words-5k', '5K', 'Short Story', 5_000),
  words('words-10k', '10K', 'Finding a Voice', 10_000),
  words('words-25k', '25K', 'Novella', 25_000),
  words('words-50k', '50K', 'That’s a Novel', 50_000),
  words('words-100k', '100K', 'Doorstopper', 100_000),
  streak('streak-3', '3d', 'Warming Up', 3),
  streak('streak-7', '7d', 'Whole Week', 7),
  streak('streak-14', '14d', 'Fortnight', 14),
  streak('streak-30', '30d', 'Habit Formed', 30),
  streak('streak-100', '100d', 'Unstoppable', 100),
  { id: 'day-1k', mark: '1K+', name: 'Big Day', description: 'Write 1,000 words in one day', target: 1000, value: (f) => f.bestDay },
  { id: 'day-2k', mark: '2K+', name: 'On Fire', description: 'Write 2,000 words in one day', target: 2000, value: (f) => f.bestDay },
  { id: 'scenes-1', mark: 'I', name: 'Scene One', description: 'Finish drafting a scene', target: 1, value: (f) => f.scenesDrafted },
  { id: 'scenes-10', mark: 'X', name: 'Act One', description: 'Finish drafting 10 scenes', target: 10, value: (f) => f.scenesDrafted },
  { id: 'scenes-25', mark: 'XXV', name: 'The End Is Near', description: 'Finish drafting 25 scenes', target: 25, value: (f) => f.scenesDrafted },
  { id: 'edit-1h', mark: '1h', name: 'Red Pen', description: 'Spend an hour editing', target: 60, value: (f) => f.editMinutes },
  { id: 'edit-10h', mark: '10h', name: 'Kill Your Darlings', description: 'Spend 10 hours editing', target: 600, value: (f) => f.editMinutes },
  { id: 'goals-1', mark: '✓', name: 'Said and Done', description: 'Finish a goal', target: 1, value: (f) => f.goalsDone },
  { id: 'goals-10', mark: '✓10', name: 'Follow-Through', description: 'Finish 10 goals', target: 10, value: (f) => f.goalsDone },
  { id: 'early', mark: '−1d', name: 'Ahead of Deadline', description: 'Finish a goal before its due date', target: 1, value: (f) => f.goalsEarly },
  { id: 'challenge', mark: 'vs', name: 'Game On', description: 'Join a challenge', target: 1, value: (f) => f.challenges },
  { id: 'winner', mark: '1st', name: 'Champion', description: 'Win a race against a friend', target: 1, value: (f) => f.wins },
  { id: 'cheers', mark: '+1', name: 'Biggest Fan', description: 'Cheer for friends 10 times', target: 10, value: (f) => f.cheers },
];

export function badgesFor(db: Db, userId: number, snap: Snapshot, today: string): Badge[] {
  const earned = new Map(db.all<{ badge_id: string; earned_on: string }>(
    'SELECT badge_id, earned_on FROM badges WHERE user_id = ?', userId).map((b) => [b.badge_id, b.earned_on]));
  const one = (sql: string) => db.get<{ n: number }>(sql, userId)!.n;
  const totals = [...snap.days.values()];
  const finished = snap.goals.filter((g) => g.type !== 'daily_words')
    .map((g) => goalProgress(g, snap.days, today)).filter((g) => g.completedOn);
  const facts: Facts = {
    words: totals.reduce((sum, d) => sum + d.words, 0),
    bestDay: totals.reduce((max, d) => Math.max(max, d.words), 0),
    bestStreak: snap.streak.best,
    editMinutes: totals.reduce((sum, d) => sum + d.editMinutes, 0),
    scenesDrafted: one(`SELECT COUNT(*) AS n FROM scenes s JOIN projects p ON p.id = s.project_id
      WHERE p.user_id = ? AND s.status IN ('drafted', 'editing', 'done')`),
    goalsDone: finished.length,
    goalsEarly: finished.filter((g) => g.dueDate && g.completedOn! < g.dueDate).length,
    challenges: one('SELECT COUNT(*) AS n FROM challenge_members WHERE user_id = ?'),
    // Looking through finished races is slow, and a seal is never taken back.
    wins: Number(earned.has('winner') || hasWonRace(db, userId, today)),
    cheers: one('SELECT COUNT(DISTINCT event_id) AS n FROM cheers WHERE user_id = ?'),
  };
  return BADGES.map(({ value, ...def }) => ({
    ...def,
    earnedOn: earned.get(def.id) ?? null,
    value: Math.min(value(facts), def.target),
  }));
}

export const NO_REWARDS: Rewards = { xp: 0, levelUp: null, badges: [], newInks: [] };

/** Runs a change, then hands out whatever it earned. */
export function withRewards<T extends object>(ctx: Ctx, change: () => T): T & { rewards: Rewards } {
  const { db, user, today } = ctx;
  const before = snapshot(db, user.id, today);
  const result = change();
  const after = snapshot(db, user.id, today);

  const announce = (ref: string, text: string) => db.run(
    'INSERT OR IGNORE INTO events (user_id, ref, text, date) VALUES (?, ?, ?, ?)', user.id, ref, text, today);

  const wasDone = new Set(before.goals.filter((g) => goalProgress(g, before.days, today).completedOn).map((g) => g.id));
  for (const row of after.goals) {
    if (wasDone.has(row.id) || !goalProgress(row, after.days, today).completedOn) continue;
    // Friends see that a goal was finished, never its title or notes.
    announce(`goal:${row.id}`,
      row.type === 'scene_write' ? 'finished writing a scene'
      : row.type === 'scene_edit' ? 'finished editing a scene'
      : 'reached a word count goal');
  }

  const badges = badgesFor(db, user.id, after, today)
    .filter((b) => !b.earnedOn && b.value >= b.target)
    .map((b) => {
      db.run('INSERT INTO badges (user_id, badge_id, earned_on) VALUES (?, ?, ?)', user.id, b.id, today);
      announce(`badge:${b.id}`, `earned the “${b.name}” seal`);
      return { ...b, earnedOn: today };
    });

  const levelUp = after.level.level > before.level.level ? after.level : null;
  if (levelUp) announce(`level:${levelUp.level}`, `reached level ${levelUp.level}, ${levelUp.title}`);
  const newInks: InkId[] = INKS
    .filter((ink) => ink.level > before.level.level && ink.level <= after.level.level).map((ink) => ink.id);

  return { ...result, rewards: { xp: after.level.xp - before.level.xp, levelUp, badges, newInks } };
}

interface Person { id: number; display_name: string; ink: InkId }

function rank(historyOf: Histories, people: Person[], metric: Metric, from: string, to: string): LeaderRow[] {
  const rows = people.map((p) => {
    const snap = historyOf(p.id);
    let score = 0;
    if (metric === 'xp') score = sumBetween(snap.xp, from, to);
    else for (const [date, d] of snap.days) {
      if (date < from || date > to) continue;
      score += metric === 'words' ? d.words : d.active ? 1 : 0;
    }
    return { userId: p.id, displayName: p.display_name, ink: p.ink, level: snap.level.level, score, rank: 1 };
  }).sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));
  // Equal scores share a rank.
  rows.forEach((row, i) => (row.rank = i > 0 && rows[i - 1]!.score === row.score ? rows[i - 1]!.rank : i + 1));
  return rows;
}

export function leaderboard(ctx: Ctx, period: 'week' | 'month' | 'all', metric: Metric, historyOf = histories(ctx.db, ctx.today)): LeaderRow[] {
  const from = period === 'week' ? weekStart(ctx.today) : period === 'month' ? `${ctx.today.slice(0, 7)}-01` : '0000-01-01';
  const people = ctx.db.all<Person>(
    'SELECT id, display_name, ink FROM users WHERE disabled = 0 AND (on_leaderboards = 1 OR id = ?)', ctx.user.id);
  return rank(historyOf, people, metric, from, ctx.today);
}

export interface ChallengeRow {
  id: number;
  created_by: number;
  creator: string;
  name: string;
  description: string;
  metric: Metric;
  mode: 'race' | 'team';
  team_target: number | null;
  start_date: string;
  end_date: string;
}

export const CHALLENGE_SQL = 'SELECT c.*, u.display_name AS creator FROM challenges c JOIN users u ON u.id = c.created_by';

export function challengeView(ctx: Ctx, row: ChallengeRow, historyOf = histories(ctx.db, ctx.today)): Challenge {
  const people = challengePeople(ctx.db, row.id);
  const rows = rank(historyOf, people, row.metric, row.start_date, row.end_date);
  return {
    id: row.id, name: row.name, description: row.description, metric: row.metric, mode: row.mode,
    teamTarget: row.team_target, startDate: row.start_date, endDate: row.end_date,
    state: ctx.today < row.start_date ? 'upcoming' : ctx.today > row.end_date ? 'ended' : 'running',
    joined: people.some((p) => p.id === ctx.user.id),
    canDelete: row.created_by === ctx.user.id || ctx.user.is_admin === 1,
    createdBy: row.creator,
    rows,
    total: rows.reduce((sum, r) => sum + r.score, 0),
  };
}

const challengePeople = (db: Db, id: number) => db.all<Person>(
  `SELECT u.id, u.display_name, u.ink FROM challenge_members m JOIN users u ON u.id = m.user_id
   WHERE m.challenge_id = ? AND u.disabled = 0`, id);

function hasWonRace(db: Db, userId: number, today: string): boolean {
  const historyOf = histories(db, today);
  const ended = db.all<ChallengeRow>(
    `${CHALLENGE_SQL} JOIN challenge_members m ON m.challenge_id = c.id
     WHERE m.user_id = ? AND c.mode = 'race' AND c.end_date < ?`, userId, today);
  return ended.some((c) => {
    const rows = rank(historyOf, challengePeople(db, c.id), c.metric, c.start_date, c.end_date);
    const mine = rows.find((r) => r.userId === userId);
    return rows.length > 1 && mine?.rank === 1 && mine.score > 0;
  });
}
