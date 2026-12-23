import { z } from 'zod';
import { Challenge, ChallengeMode, CheerKind, DateString, FeedItem, LeaderRow, Metric, Ok, Period, Rewards } from '../../shared/schemas.ts';
import { addDays, daysBetween } from '../dates.ts';
import { CHALLENGE_SQL, challengeView, histories, leaderboard, withRewards, type ChallengeRow } from '../game.ts';
import { ApiError, notFound, operation, type Ctx } from '../operation.ts';

const id = z.number().int().positive();
const MAX_OPEN_CHALLENGES = 10;

function challengeRow(ctx: Ctx, challengeId: number): ChallengeRow {
  const row = ctx.db.get<ChallengeRow>(`${CHALLENGE_SQL} WHERE c.id = ?`, challengeId);
  if (!row) throw notFound('challenge');
  return row;
}

export const friendOps = [
  operation({
    name: 'get_leaderboard', method: 'get', path: '/leaderboard', tag: 'Friends',
    title: 'Get the leaderboard',
    description: 'Rank everyone on this Inkwell by words, XP or days written, for this week, this month or all time.',
    input: z.object({ period: Period.default('week'), metric: Metric.default('words') }),
    output: z.array(LeaderRow),
    run: (ctx, input) => leaderboard(ctx, input.period, input.metric),
  }),
  operation({
    name: 'get_feed', method: 'get', path: '/feed', tag: 'Friends',
    title: 'Get friends’ recent wins',
    description: 'Recent levels, seals and finished goals. Goal and scene titles stay private.',
    input: z.object({ limit: z.number().int().min(1).max(100).default(30) }),
    output: z.array(FeedItem),
    run: (ctx, input) => {
      const rows = ctx.db.all<{ id: number; user_id: number; display_name: string; ink: FeedItem['ink']; text: string; date: string }>(
        `SELECT e.id, e.user_id, e.text, e.date, u.display_name, u.ink FROM events e JOIN users u ON u.id = e.user_id
         WHERE u.disabled = 0 AND (u.on_leaderboards = 1 OR u.id = ?) ORDER BY e.id DESC LIMIT ?`, ctx.user.id, input.limit);
      const historyOf = histories(ctx.db, ctx.today);
      return rows.map((row) => {
        const cheers = ctx.db.all<{ user_id: number; kind: CheerKind }>(
          'SELECT user_id, kind FROM cheers WHERE event_id = ?', row.id);
        const count = (kind: CheerKind) => cheers.filter((c) => c.kind === kind).length;
        return {
          id: row.id, userId: row.user_id, displayName: row.display_name, ink: row.ink, level: historyOf(row.user_id).level.level,
          text: row.text, date: row.date, mine: row.user_id === ctx.user.id,
          cheers: { clap: count('clap'), fire: count('fire'), heart: count('heart') },
          myCheers: cheers.filter((c) => c.user_id === ctx.user.id).map((c) => c.kind),
        };
      });
    },
  }),
  operation({
    name: 'cheer', method: 'post', path: '/feed/:id/cheer', tag: 'Friends',
    title: 'Cheer for a friend', description: 'Add a cheer to something in the feed, or take it back with on: false.',
    input: z.object({ id, kind: CheerKind, on: z.boolean().default(true) }),
    output: z.object({ ok: z.literal(true), rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const event = ctx.db.get<{ user_id: number }>(
        `SELECT e.user_id FROM events e JOIN users u ON u.id = e.user_id
         WHERE e.id = ? AND u.disabled = 0 AND (u.on_leaderboards = 1 OR u.id = ?)`, input.id, ctx.user.id);
      if (!event) throw notFound('feed item');
      if (event.user_id === ctx.user.id) throw new ApiError(400, 'Cheers are for your friends.');
      ctx.db.run(input.on
        ? 'INSERT OR IGNORE INTO cheers (event_id, user_id, kind) VALUES (?, ?, ?)'
        : 'DELETE FROM cheers WHERE event_id = ? AND user_id = ? AND kind = ?', input.id, ctx.user.id, input.kind);
      return { ok: true as const };
    }),
  }),
  operation({
    name: 'list_challenges', method: 'get', path: '/challenges', tag: 'Friends',
    title: 'List challenges', description: 'List challenges that are running, coming up, or ended in the last 60 days, with their standings. Writing from a challenge’s days can still be logged on the day after it ends; then its result is final.',
    output: z.array(Challenge),
    run: (ctx) => {
      const historyOf = histories(ctx.db, ctx.today);
      return ctx.db.all<ChallengeRow>(
        `${CHALLENGE_SQL} WHERE c.end_date >= ? ORDER BY c.end_date < ?, c.start_date`, addDays(ctx.today, -60), ctx.today)
        .map((row) => challengeView(ctx, row, historyOf));
    },
  }),
  operation({
    name: 'create_challenge', method: 'post', path: '/challenges', tag: 'Friends',
    title: 'Create a challenge',
    description: `Start a challenge that anyone on this Inkwell can join. A "race" ranks people; a "team" challenge adds everyone’s score towards teamTarget. "days" is the fairest metric when people write at different speeds. Each member can have ${MAX_OPEN_CHALLENGES} open at once.`,
    input: z.object({
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(500).default(''),
      metric: Metric.default('words'),
      mode: ChallengeMode.default('race'),
      teamTarget: z.number().int().min(1).max(100_000_000).optional(),
      startDate: DateString.optional().describe('Defaults to today'),
      endDate: DateString.describe('Last day, included'),
    }),
    output: z.object({ challenge: Challenge, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const start = input.startDate ?? ctx.today;
      if (start < ctx.today) throw new ApiError(400, 'A challenge can’t start in the past.');
      if (input.endDate < start) throw new ApiError(400, 'The challenge ends before it starts.');
      if (daysBetween(start, input.endDate) > 366) throw new ApiError(400, 'A challenge can last up to a year.');
      if (input.mode === 'team' && !input.teamTarget) throw new ApiError(400, 'Set a target for the team to reach together.');
      const open = ctx.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM challenges WHERE created_by = ? AND end_date >= ?', ctx.user.id, ctx.today)!.n;
      if (open >= MAX_OPEN_CHALLENGES) {
        throw new ApiError(409, `You already have ${MAX_OPEN_CHALLENGES} open challenges. Wait for one to end, or delete one.`);
      }
      const { id: challengeId } = ctx.db.run(
        `INSERT INTO challenges (created_by, name, description, metric, mode, team_target, start_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ctx.user.id, input.name, input.description, input.metric, input.mode,
        input.mode === 'team' ? input.teamTarget! : null, start, input.endDate);
      ctx.db.run('INSERT INTO challenge_members (challenge_id, user_id) VALUES (?, ?)', challengeId, ctx.user.id);
      return { challenge: challengeView(ctx, challengeRow(ctx, challengeId)) };
    }),
  }),
  operation({
    name: 'join_challenge', method: 'post', path: '/challenges/:id/join', tag: 'Friends',
    title: 'Join a challenge', description: 'Join a challenge. What you wrote since it started counts.',
    input: z.object({ id }),
    output: z.object({ challenge: Challenge, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const row = challengeRow(ctx, input.id);
      if (row.end_date < ctx.today) throw new ApiError(409, 'This challenge has ended.');
      ctx.db.run('INSERT OR IGNORE INTO challenge_members (challenge_id, user_id) VALUES (?, ?)', row.id, ctx.user.id);
      return { challenge: challengeView(ctx, row) };
    }),
  }),
  operation({
    name: 'leave_challenge', method: 'post', path: '/challenges/:id/leave', tag: 'Friends',
    title: 'Leave a challenge',
    input: z.object({ id }),
    output: Challenge,
    run: (ctx, input) => {
      const row = challengeRow(ctx, input.id);
      if (row.end_date < ctx.today) throw new ApiError(409, 'This challenge has ended.');
      ctx.db.run('DELETE FROM challenge_members WHERE challenge_id = ? AND user_id = ?', row.id, ctx.user.id);
      return challengeView(ctx, row);
    },
  }),
  operation({
    name: 'delete_challenge', method: 'delete', path: '/challenges/:id', tag: 'Friends',
    title: 'Delete a challenge', description: 'Delete a challenge for everyone in it. Only its creator or an admin can.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      const row = challengeRow(ctx, input.id);
      if (row.created_by !== ctx.user.id && !ctx.user.is_admin) {
        throw new ApiError(403, 'Only the person who made this challenge can delete it.');
      }
      ctx.db.run('DELETE FROM challenges WHERE id = ?', row.id);
      return { ok: true as const };
    },
  }),
];
