import { z } from 'zod';
import { Badge, Dashboard, DateString, Goal, GoalDetail, GoalType, LevelInfo, Ok, Rewards, Stats, type DayPoint } from '../../shared/schemas.ts';
import { addDays, dateRange, weekStart } from '../dates.ts';
import {
  badgesFor, CHALLENGE_SQL, challengeView, histories, leaderboard, loadGoals, snapshot, withRewards, type ChallengeRow, type Snapshot,
} from '../game.ts';
import { ApiError, notFound, operation, type Ctx } from '../operation.ts';
import { dailyTargetOn, goalProgress, type GoalRow } from '../progress.ts';
import { extensionConnected } from './docs.ts';
import { addScene, getProject, getScene, listEntries, listProjects, setSceneStatus } from './writing.ts';

const id = z.number().int().positive();
const target = z.number().int().min(1).max(10_000_000);
const title = z.string().trim().max(120);
const notes = z.string().trim().max(5000);

function ownGoal(ctx: Ctx, goalId: number): GoalRow {
  const row = loadGoals(ctx.db, ctx.user.id).find((g) => g.id === goalId && !g.hidden);
  if (!row) throw notFound('goal');
  return row;
}

const view = (ctx: Ctx, goalId: number): Goal =>
  goalProgress(ownGoal(ctx, goalId), snapshot(ctx.db, ctx.user.id, ctx.today).days, ctx.today);

function visibleGoals(ctx: Ctx, snap: Snapshot): Goal[] {
  const order = { missed: 0, active: 1, done: 2, stopped: 3 };
  return snap.goals.filter((g) => !g.hidden)
    .map((g) => goalProgress(g, snap.days, ctx.today))
    .sort((a, b) => order[a.status] - order[b.status]
      || (a.status === 'done' ? b.completedOn!.localeCompare(a.completedOn!) : 0)
      || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || b.id - a.id);
}

function dayPoints(snap: Snapshot, from: string, to: string, projectId: number | null = null, target?: number): DayPoint[] {
  return dateRange(from, to).map((date) => {
    const day = snap.days.get(date);
    return {
      date,
      words: (projectId === null ? day?.words : day?.wordsByProject.get(projectId)) ?? 0,
      target: target ?? dailyTargetOn(snap.goals, date),
    };
  });
}

function insertGoal(ctx: Ctx, g: {
  type: string; title: string; notes: string; projectId: number | null; sceneId: number | null;
  target: number | null; startDate: string; dueDate: string | null;
}): number {
  return ctx.db.run(
    `INSERT INTO goals (user_id, type, title, notes, project_id, scene_id, target, start_date, due_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.user.id, g.type, g.title, g.notes, g.projectId, g.sceneId, g.target, g.startDate, g.dueDate).id;
}

export const goalOps = [
  operation({
    name: 'get_dashboard', method: 'get', path: '/dashboard', tag: 'Progress',
    title: 'Get today’s overview',
    description: 'Everything about today in one call: words, streak, level, goals, recent sessions, this week’s leaderboard, and challenges that are running, coming up or still open for late writing.',
    output: Dashboard,
    run: (ctx) => {
      const { today } = ctx;
      const snap = snapshot(ctx.db, ctx.user.id, today);
      const monday = weekStart(today);
      const historyOf = histories(ctx.db, today);
      return {
        today,
        level: snap.level,
        streak: snap.streak,
        wordsToday: snap.days.get(today)?.words ?? 0,
        xpToday: snap.xp.get(today) ?? 0,
        dailyTarget: dailyTargetOn(snap.goals, today),
        week: dateRange(monday, addDays(monday, 6)).map((date) => ({
          date, wrote: snap.days.get(date)?.active ?? false, words: snap.days.get(date)?.words ?? 0,
        })),
        days: dayPoints(snap, addDays(today, -29), today),
        goals: visibleGoals(ctx, snap).filter((g) => g.status === 'active' || g.status === 'missed'),
        projects: listProjects(ctx).filter((p) => p.status === 'active'),
        leaderboard: leaderboard(ctx, 'week', 'words', historyOf),
        challenges: ctx.db.all<ChallengeRow>(
          `${CHALLENGE_SQL} WHERE c.end_date >= ? ORDER BY c.end_date`, addDays(today, -1)).map((c) => challengeView(ctx, c, historyOf)),
        recent: listEntries(ctx, 5),
        extensionConnected: extensionConnected(ctx),
      };
    },
  }),
  operation({
    name: 'get_level', method: 'get', path: '/level', tag: 'Progress',
    title: 'Get your level and XP',
    output: LevelInfo,
    run: (ctx) => snapshot(ctx.db, ctx.user.id, ctx.today).level,
  }),
  operation({
    name: 'get_stats', method: 'get', path: '/stats', tag: 'Progress',
    title: 'Get writing statistics',
    description: 'Words per day for the past year, words by project and weekday, best day and averages.',
    output: Stats,
    run: (ctx) => {
      const snap = snapshot(ctx.db, ctx.user.id, ctx.today);
      const days = dayPoints(snap, addDays(ctx.today, -364), ctx.today);
      const all = [...snap.days].map(([date, d]) => ({ date, words: d.words, target: null }));
      const writing = all.filter((d) => d.words > 0);
      const totalWords = writing.reduce((sum, d) => sum + d.words, 0);
      const byProject = ctx.db.all<{ title: string; words: number }>(
        `SELECT p.title, SUM(e.words) AS words FROM entries e JOIN projects p ON p.id = e.project_id
         WHERE e.user_id = ? AND e.kind = 'write' GROUP BY p.id HAVING SUM(e.words) > 0 ORDER BY words DESC`, ctx.user.id);
      const byWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => {
        const same = writing.filter((d) => (new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7 === i);
        return { day, average: same.length ? Math.round(same.reduce((s, d) => s + d.words, 0) / same.length) : 0 };
      });
      return {
        today: ctx.today, days, byProject, byWeekday, totalWords,
        bestDay: writing.reduce<DayPoint | null>((best, d) => (!best || d.words > best.words ? d : best), null),
        averageOnWritingDays: writing.length ? Math.round(totalWords / writing.length) : 0,
        writingDays: writing.length,
        editMinutes: [...snap.days.values()].reduce((sum, d) => sum + d.editMinutes, 0),
      };
    },
  }),
  operation({
    name: 'list_badges', method: 'get', path: '/badges', tag: 'Progress',
    title: 'List seals', description: 'List every seal (badge), whether you have earned it, and how close you are.',
    output: z.array(Badge),
    run: (ctx) => badgesFor(ctx.db, ctx.user.id, snapshot(ctx.db, ctx.user.id, ctx.today), ctx.today),
  }),
  operation({
    name: 'list_goals', method: 'get', path: '/goals', tag: 'Goals',
    title: 'List goals', description: 'List your goals with their progress. Goals that need attention come first.',
    output: z.array(Goal),
    run: (ctx) => visibleGoals(ctx, snapshot(ctx.db, ctx.user.id, ctx.today)),
  }),
  operation({
    name: 'create_goal', method: 'post', path: '/goals', tag: 'Goals',
    title: 'Create a goal',
    description: [
      'Create a goal of one of four types:',
      '"scene_write" to write a scene and "scene_edit" to edit one, each with notes and an optional due date;',
      '"daily_words" for a number of words every day;',
      '"total_words" for a number of words by a due date.',
      'For a scene goal give sceneId, or projectId with sceneTitle to add the scene at the same time.',
      'A word goal covers all projects unless projectId is given.',
    ].join(' '),
    input: z.object({
      type: GoalType,
      title: title.default('').describe('Optional; a clear title is made from the goal when left out'),
      notes: notes.default(''),
      projectId: id.optional(),
      sceneId: id.optional(),
      sceneTitle: z.string().trim().min(1).max(120).optional(),
      target: target.optional().describe('Number of words, for word goals'),
      dueDate: DateString.optional(),
    }),
    output: Goal,
    run: (ctx, input) => {
      if (input.dueDate && input.dueDate < ctx.today) throw new ApiError(400, 'Pick a due date that hasn’t passed.');
      let projectId = input.projectId ?? null;
      let sceneId: number | null = null;
      if (input.type === 'scene_write' || input.type === 'scene_edit') {
        if (input.sceneId !== undefined) sceneId = input.sceneId;
        else if (projectId !== null && input.sceneTitle) sceneId = addScene(ctx, projectId, input.sceneTitle).id;
        else throw new ApiError(400, 'Choose a scene, or name a new one.');
        projectId = getScene(ctx, sceneId).projectId;
      } else {
        if (!input.target) throw new ApiError(400, 'Set how many words you’re aiming for.');
        if (projectId !== null) getProject(ctx, projectId);
        if (input.type === 'daily_words' && input.dueDate) throw new ApiError(400, 'A daily goal has no due date.');
      }
      return view(ctx, insertGoal(ctx, {
        type: input.type, title: input.title, notes: input.notes, projectId, sceneId,
        target: sceneId === null ? input.target! : null, startDate: ctx.today, dueDate: input.dueDate ?? null,
      }));
    },
  }),
  operation({
    name: 'get_goal', method: 'get', path: '/goals/:id', tag: 'Goals',
    title: 'Get a goal and its history', description: 'Get a goal with the words written on each day it has been running.',
    input: z.object({ id }),
    output: GoalDetail,
    run: (ctx, input) => {
      const row = ownGoal(ctx, input.id);
      const snap = snapshot(ctx.db, ctx.user.id, ctx.today);
      const goal = goalProgress(row, snap.days, ctx.today);
      if (row.target === null) return { goal, days: [] };
      const last = [ctx.today, row.end_date, row.due_date].filter((d) => d !== null).sort()[0]!;
      return { goal, days: dayPoints(snap, row.start_date, last, row.project_id, row.target) };
    },
  }),
  operation({
    name: 'update_goal', method: 'patch', path: '/goals/:id', tag: 'Goals',
    title: 'Update a goal',
    description: 'Change a goal’s title, notes, target or due date. A new daily target counts from today and leaves past days as they were, so the goal gets a new id.',
    input: z.object({
      id, title: title.optional(), notes: notes.optional(), target: target.optional(),
      dueDate: DateString.nullable().optional().describe('Use null to remove the due date'),
    }),
    output: z.object({ goal: Goal, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const old = ownGoal(ctx, input.id);
      const daily = old.type === 'daily_words';
      if (input.target !== undefined && old.target === null) throw new ApiError(400, 'A scene goal has no word target.');
      if (input.dueDate && daily) throw new ApiError(400, 'A daily goal has no due date.');
      if (input.dueDate && input.dueDate < old.start_date) throw new ApiError(400, 'The due date is before the goal began.');
      const next = {
        title: input.title ?? old.title,
        notes: input.notes ?? old.notes,
        target: input.target ?? old.target,
        dueDate: input.dueDate === undefined ? old.due_date : input.dueDate,
      };
      if (daily && next.target !== old.target && old.start_date < ctx.today) {
        if (old.end_date) throw new ApiError(409, 'This goal has been stopped.');
        ctx.db.run('UPDATE goals SET end_date = ?, hidden = 1 WHERE id = ?', addDays(ctx.today, -1), old.id);
        const newId = insertGoal(ctx, {
          ...next, type: old.type, projectId: old.project_id, sceneId: null, startDate: ctx.today,
        });
        return { goal: view(ctx, newId) };
      }
      ctx.db.run('UPDATE goals SET title = ?, notes = ?, target = ?, due_date = ? WHERE id = ?',
        next.title, next.notes, next.target, next.dueDate, old.id);
      return { goal: view(ctx, old.id) };
    }),
  }),
  operation({
    name: 'complete_goal', method: 'post', path: '/goals/:id/complete', tag: 'Goals',
    title: 'Finish a scene goal',
    description: 'Mark a scene goal as done and move its scene along. Word goals finish by themselves when enough words are logged.',
    input: z.object({ id }),
    output: z.object({ goal: Goal, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const row = ownGoal(ctx, input.id);
      if (row.target !== null) throw new ApiError(400, 'Word goals finish by themselves when you log enough words.');
      if (row.completed_on) throw new ApiError(409, 'This goal is already done.');
      ctx.db.run('UPDATE goals SET completed_on = ? WHERE id = ?', ctx.today, row.id);
      if (row.scene_id !== null) {
        const { status } = getScene(ctx, row.scene_id);
        if (row.type === 'scene_edit') setSceneStatus(ctx, row.scene_id, 'done');
        else if (status === 'idea' || status === 'writing') setSceneStatus(ctx, row.scene_id, 'drafted');
      }
      return { goal: view(ctx, row.id) };
    }),
  }),
  operation({
    name: 'reopen_goal', method: 'post', path: '/goals/:id/reopen', tag: 'Goals',
    title: 'Reopen a scene goal', description: 'Undo finishing a scene goal. The XP it gave is taken back.',
    input: z.object({ id }),
    output: Goal,
    run: (ctx, input) => {
      const row = ownGoal(ctx, input.id);
      if (!row.completed_on) throw new ApiError(409, 'This goal isn’t finished.');
      ctx.db.run('UPDATE goals SET completed_on = NULL WHERE id = ?', row.id);
      ctx.db.run('DELETE FROM events WHERE user_id = ? AND ref = ?', ctx.user.id, `goal:${row.id}`);
      return view(ctx, row.id);
    },
  }),
  operation({
    name: 'delete_goal', method: 'delete', path: '/goals/:id', tag: 'Goals',
    title: 'Remove a goal',
    description: 'Remove a goal from your list. XP already earned from it is kept.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      const goal = view(ctx, input.id);
      if (goal.type === 'daily_words' ? goal.daysHit > 0 : goal.completedOn) {
        // Keep the row for the XP it earned. A daily goal stops, counting today only if it was met.
        const metToday = goal.progress >= (goal.target ?? 0);
        ctx.db.run('UPDATE goals SET hidden = 1, end_date = COALESCE(end_date, ?) WHERE id = ?',
          metToday ? ctx.today : addDays(ctx.today, -1), goal.id);
      } else {
        ctx.db.run('DELETE FROM goals WHERE id = ?', goal.id);
      }
      return { ok: true as const };
    },
  }),
];
