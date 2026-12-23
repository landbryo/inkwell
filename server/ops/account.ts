import { z } from 'zod';
import { INK_IDS, INKS } from '../../shared/inks.ts';
import {
  Access, ApiToken, Doc, Entry, Goal, Invite, Member, Ok, Project, Scene, Session, User,
} from '../../shared/schemas.ts';
import {
  checkPassword, createApiToken, createSession, endApiTokens, endOtherSessions, endSession, hashPassword, randomCode,
  RateLimiter, SlowLane,
} from '../auth.ts';
import { isTimeZone } from '../dates.ts';
import type { Db } from '../db.ts';
import { snapshot } from '../game.ts';
import { ApiError, notFound, operation, type Ctx, type UserRow } from '../operation.ts';
import { goalProgress } from '../progress.ts';
import { listDocs } from './docs.ts';
import { listEntries, listProjects } from './writing.ts';

export const username = z.string().trim().regex(/^[A-Za-z0-9_-]{3,24}$/, 'Use 3 to 24 letters, numbers, dashes or underscores.');
export const displayName = z.string().trim().min(1).max(40);
const password = z.string().min(8, 'Use at least 8 characters.').max(200);
export const timeZone = z.string().refine(isTimeZone, 'Unknown time zone.').describe('IANA name, such as America/Chicago');
const INVITE_DAYS = 14;

export const userView = (u: UserRow): User => ({
  id: u.id, username: u.username, displayName: u.display_name, ink: u.ink as User['ink'], timeZone: u.tz,
  isAdmin: u.is_admin === 1, onLeaderboards: u.on_leaderboards === 1,
});

export const findUser = (db: Db, id: number) => db.get<UserRow>('SELECT * FROM users WHERE id = ?', id);

export const needsSetup = (db: Db) => db.get('SELECT 1 FROM users LIMIT 1') === undefined;
const reload = (ctx: Ctx) => userView(findUser(ctx.db, ctx.user.id)!);

export async function requirePassword(ctx: Ctx, value: string) {
  if (!passwordAttempts.take(`check|${ctx.user.id}`)) throw tooMany();
  if (!await checkPassword(value, ctx.user.password_hash)) throw new ApiError(403, 'That’s not your current password.');
  passwordAttempts.clear(`check|${ctx.user.id}`);
}

const passwordAttempts = new RateLimiter(10, 15 * 60_000);
// One address trying many usernames, and many addresses trying one username.
const addressAttempts = new RateLimiter(50, 15 * 60_000);
const usernameAttempts = new RateLimiter(20, 15 * 60_000);
// A username under attack is slowed down but never locked, so strangers can't keep its owner out.
const slowLane = new SlowLane(3000, 5);
const signUps = new RateLimiter(30, 60 * 60_000);
const tooMany = () => new ApiError(429, 'Too many tries. Wait 15 minutes and try again.');

export function takeSignUp(ctx: Ctx) {
  if (!signUps.take(ctx.http.clientIp)) throw tooMany();
}

/** Finds the member with this username and password, and slows down guessing. */
export async function passwordUser(ctx: Ctx, name: string, value: string): Promise<UserRow> {
  const { clientIp } = ctx.http;
  const username = name.toLowerCase();
  const key = `${username}|${clientIp}`;
  if (!passwordAttempts.take(key) || !addressAttempts.take(clientIp)) throw tooMany();
  if (!usernameAttempts.take(username) && !await slowLane.turn(username)) {
    throw new ApiError(429, 'Too many people are trying this username. Try again in a minute.');
  }
  const user = ctx.db.get<UserRow>('SELECT * FROM users WHERE username = ? AND disabled = 0', name);
  if (!await checkPassword(value, user?.password_hash)) throw new ApiError(401, 'That username and password don’t match.');
  passwordAttempts.clear(key);
  addressAttempts.giveBack(clientIp);
  usernameAttempts.giveBack(username);
  return user!;
}

// Call these two in one transaction, so one code can't make two accounts and a taken name doesn't use it up.
export function useInvite(ctx: Ctx, code = '') {
  if (!ctx.db.run('DELETE FROM invites WHERE code = ? AND expires_at > ?', code, Date.now()).changes) {
    throw new ApiError(403, 'That invite code has been used, has expired, or isn’t right. Ask for a new one.');
  }
}

export function createUser(ctx: Ctx, who: { username: string; displayName: string; timeZone: string }, hash: string, isAdmin: boolean): number {
  if (ctx.db.get('SELECT 1 FROM users WHERE username = ?', who.username)) throw new ApiError(409, 'That username is taken.');
  return ctx.db.run('INSERT INTO users (username, display_name, password_hash, tz, is_admin) VALUES (?, ?, ?, ?, ?)',
    who.username, who.displayName, hash, who.timeZone, Number(isAdmin)).id;
}

/** Nobody can use an invite when the only way in is a provider group. */
const invitesWork = ({ http: { signIn } }: Ctx) => signIn.password || !signIn.provider?.group;

function requirePasswordSignIn({ http: { signIn } }: Ctx) {
  if (!signIn.password) throw new ApiError(403, `Sign in with ${signIn.provider!.name} instead.`);
}

export const accountOps = [
  operation({
    name: 'get_session', method: 'get', path: '/session', tag: 'Account', audience: 'public',
    title: 'See who is signed in',
    output: Session,
    run: (ctx) => ({
      user: ctx.user ? userView(ctx.user) : null,
      needsSetup: needsSetup(ctx.db),
      signIn: { password: ctx.http.signIn.password, provider: ctx.http.signIn.provider?.name ?? null, invites: invitesWork(ctx) },
    }),
  }),
  operation({
    name: 'register', method: 'post', path: '/session/register', tag: 'Account', audience: 'public',
    title: 'Create an account',
    description: 'Create an account and sign in. The first account becomes the admin; everyone after needs an invite code.',
    input: z.object({
      username, displayName, password, timeZone: timeZone.default('UTC'),
      invite: z.string().trim().toUpperCase().max(40).optional(),
    }),
    output: User,
    run: async (ctx, input) => {
      takeSignUp(ctx);
      const { db } = ctx;
      const hash = await hashPassword(input.password);
      const userId = db.tx(() => {
        const first = needsSetup(db);
        if (!first) {
          requirePasswordSignIn(ctx);
          useInvite(ctx, input.invite);
        }
        return createUser(ctx, input, hash, first);
      });
      ctx.http.setSession(createSession(db, userId));
      return userView(findUser(db, userId)!);
    },
  }),
  operation({
    name: 'sign_in', method: 'post', path: '/session/sign-in', tag: 'Account', audience: 'public',
    title: 'Sign in',
    input: z.object({ username: z.string().trim().max(100), password: z.string().max(200) }),
    output: User,
    run: async (ctx, input) => {
      requirePasswordSignIn(ctx);
      const user = await passwordUser(ctx, input.username, input.password);
      ctx.http.setSession(createSession(ctx.db, user.id));
      return userView(user);
    },
  }),
  operation({
    name: 'sign_out', method: 'post', path: '/session/sign-out', tag: 'Account', audience: 'account',
    title: 'Sign out',
    output: Ok,
    run: (ctx) => {
      if (ctx.http.sessionToken) endSession(ctx.db, ctx.http.sessionToken);
      ctx.http.setSession(null);
      return { ok: true as const };
    },
  }),
  operation({
    name: 'change_password', method: 'post', path: '/account/password', tag: 'Account', audience: 'account',
    title: 'Change your password', description: 'Change your password and sign out everywhere else.',
    input: z.object({
      currentPassword: z.string().max(200), newPassword: password,
      disconnectApps: z.boolean().default(true).describe('Also revoke every API token'),
    }),
    output: Ok,
    run: async (ctx, input) => {
      await requirePassword(ctx, input.currentPassword);
      const hash = await hashPassword(input.newPassword);
      ctx.db.tx(() => {
        ctx.db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, ctx.user.id);
        endOtherSessions(ctx.db, ctx.user.id, ctx.http.sessionToken);
        if (input.disconnectApps) endApiTokens(ctx.db, ctx.user.id);
      });
      return { ok: true as const };
    },
  }),
  operation({
    name: 'list_tokens', method: 'get', path: '/account/tokens', tag: 'Account', audience: 'account',
    title: 'List your API tokens',
    output: z.array(ApiToken),
    run: (ctx) => ctx.db.all<ApiToken>(
      `SELECT id, name, access, created_on AS createdOn, last_used_on AS lastUsedOn
       FROM api_tokens WHERE user_id = ? ORDER BY id DESC`, ctx.user.id),
  }),
  operation({
    name: 'create_token', method: 'post', path: '/account/tokens', tag: 'Account', audience: 'account',
    title: 'Create an API token', description: 'Create a token for a script or AI assistant. It is shown once and only its hash is kept.',
    input: z.object({ name: z.string().trim().min(1).max(60), access: Access.default('write') }),
    output: z.object({ token: z.string(), info: ApiToken }),
    run: (ctx, input) => {
      const { id, token } = createApiToken(ctx.db, ctx.user.id, input.name, input.access, ctx.today);
      return { token, info: { id, name: input.name, access: input.access, createdOn: ctx.today, lastUsedOn: null } };
    },
  }),
  operation({
    name: 'delete_token', method: 'delete', path: '/account/tokens/:id', tag: 'Account', audience: 'account',
    title: 'Revoke an API token',
    input: z.object({ id: z.number().int().positive() }),
    output: Ok,
    run: (ctx, input) => {
      if (!ctx.db.run('DELETE FROM api_tokens WHERE id = ? AND user_id = ?', input.id, ctx.user.id).changes) throw notFound('token');
      return { ok: true as const };
    },
  }),
  operation({
    name: 'revoke_this_token', method: 'post', path: '/token/revoke', tag: 'Account', audience: 'token',
    title: 'Revoke the token in use', description: 'Lets an app give up its own API token when someone disconnects it.',
    output: Ok,
    run: (ctx) => {
      ctx.db.run('DELETE FROM api_tokens WHERE id = ?', ctx.http.apiTokenId!);
      return { ok: true as const };
    },
  }),
  operation({
    name: 'get_profile', method: 'get', path: '/profile', tag: 'Profile',
    title: 'Get your profile',
    output: User,
    run: (ctx) => userView(ctx.user),
  }),
  operation({
    name: 'update_profile', method: 'patch', path: '/profile', tag: 'Profile',
    title: 'Update your profile',
    description: 'Change your display name, ink colour, time zone, or whether friends see you on leaderboards and in the feed. Some inks unlock at higher levels.',
    input: z.object({
      displayName: displayName.optional(), ink: z.enum(INK_IDS).optional(),
      timeZone: timeZone.optional(), onLeaderboards: z.boolean().optional(),
    }),
    output: User,
    run: (ctx, input) => {
      if (input.ink) {
        const ink = INKS.find((i) => i.id === input.ink)!;
        if (snapshot(ctx.db, ctx.user.id, ctx.today).level.level < ink.level) {
          throw new ApiError(403, `${ink.name} ink unlocks at level ${ink.level}.`);
        }
      }
      const u = ctx.user;
      ctx.db.run('UPDATE users SET display_name = ?, ink = ?, tz = ?, on_leaderboards = ? WHERE id = ?',
        input.displayName ?? u.display_name, input.ink ?? u.ink, input.timeZone ?? u.tz,
        input.onLeaderboards === undefined ? u.on_leaderboards : Number(input.onLeaderboards), u.id);
      return reload(ctx);
    },
  }),
  operation({
    name: 'export_data', method: 'get', path: '/export', tag: 'Profile',
    title: 'Export everything', description: 'Get all of your projects, scenes, goals, logged sessions and linked docs as JSON.',
    output: z.object({
      exportedOn: z.string(), projects: z.array(Project), scenes: z.array(Scene), goals: z.array(Goal), entries: z.array(Entry),
      docs: z.array(Doc),
    }),
    run: (ctx) => {
      const snap = snapshot(ctx.db, ctx.user.id, ctx.today);
      return {
        exportedOn: ctx.today,
        projects: listProjects(ctx),
        scenes: ctx.db.all<Scene>(
          `SELECT s.id, s.project_id AS projectId, s.title, s.notes, s.status,
             (SELECT COALESCE(SUM(words), 0) FROM entries WHERE scene_id = s.id) AS words
           FROM scenes s JOIN projects p ON p.id = s.project_id WHERE p.user_id = ? ORDER BY s.project_id, s.position`, ctx.user.id),
        goals: snap.goals.map((g) => goalProgress(g, snap.days, ctx.today)),
        entries: listEntries(ctx, -1),
        docs: listDocs(ctx),
      };
    },
  }),
  operation({
    name: 'list_invites', method: 'get', path: '/invites', tag: 'Members', audience: 'account',
    title: 'List open invites', description: 'List invites you made that are still unused. Admins see everyone’s.',
    output: z.array(Invite),
    run: (ctx) => ctx.db.all<{ code: string; creator: string; expires_at: number }>(
      `SELECT i.code, i.expires_at, u.display_name AS creator FROM invites i JOIN users u ON u.id = i.created_by
       WHERE i.expires_at > ? AND (i.created_by = ? OR ?) ORDER BY i.expires_at DESC`,
      Date.now(), ctx.user.id, ctx.user.is_admin)
      .map((i) => ({ code: i.code, createdBy: i.creator, expiresAt: new Date(i.expires_at).toISOString() })),
  }),
  operation({
    name: 'create_invite', method: 'post', path: '/invites', tag: 'Members', audience: 'account',
    title: 'Invite a friend', description: `Make a code that lets one person create an account. It lasts ${INVITE_DAYS} days.`,
    output: Invite,
    run: (ctx) => {
      if (!invitesWork(ctx)) throw new ApiError(409, `Friends join by signing in with ${ctx.http.signIn.provider!.name}, so they need no invite.`);
      ctx.db.run('DELETE FROM invites WHERE expires_at < ?', Date.now());
      const open = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM invites WHERE created_by = ?', ctx.user.id)!.n;
      if (open >= 20) throw new ApiError(409, 'You already have 20 unused invites. Use or cancel one first.');
      const code = randomCode(10);
      const expires = Date.now() + INVITE_DAYS * 86_400_000;
      ctx.db.run('INSERT INTO invites (code, created_by, expires_at) VALUES (?, ?, ?)', code, ctx.user.id, expires);
      return { code, createdBy: ctx.user.display_name, expiresAt: new Date(expires).toISOString() };
    },
  }),
  operation({
    name: 'delete_invite', method: 'delete', path: '/invites/:code', tag: 'Members', audience: 'account',
    title: 'Cancel an invite',
    input: z.object({ code: z.string().max(40) }),
    output: Ok,
    run: (ctx, input) => {
      if (!ctx.db.run('DELETE FROM invites WHERE code = ? AND (created_by = ? OR ?)',
        input.code, ctx.user.id, ctx.user.is_admin).changes) throw notFound('invite');
      return { ok: true as const };
    },
  }),
  operation({
    name: 'list_members', method: 'get', path: '/members', tag: 'Members', audience: 'admin',
    title: 'List members',
    output: z.array(Member),
    run: (ctx) => ctx.db.all<UserRow>('SELECT * FROM users ORDER BY id').map((u) => ({
      id: u.id, username: u.username, displayName: u.display_name, isAdmin: u.is_admin === 1, disabled: u.disabled === 1,
    })),
  }),
  operation({
    name: 'update_member', method: 'patch', path: '/members/:id', tag: 'Members', audience: 'admin',
    title: 'Update a member',
    description: 'Make a member an admin or take that away, or pause and restore them. A paused member is signed out and hidden from friends, and their writing is kept. There is always at least one active admin.',
    input: z.object({ id: z.number().int().positive(), isAdmin: z.boolean().optional(), disabled: z.boolean().optional() }),
    output: Ok,
    run: (ctx, input) => {
      const member = findUser(ctx.db, input.id);
      if (!member) throw notFound('member');
      if (input.disabled && member.id === ctx.user.id) throw new ApiError(400, 'You can’t pause your own account.');
      const isAdmin = input.isAdmin === undefined ? member.is_admin : Number(input.isAdmin);
      const disabled = input.disabled === undefined ? member.disabled : Number(input.disabled);
      const otherAdmin = ctx.db.get('SELECT 1 FROM users WHERE is_admin = 1 AND disabled = 0 AND id <> ? LIMIT 1', member.id);
      if (!otherAdmin && !(isAdmin && !disabled)) {
        throw new ApiError(409, 'Inkwell needs at least one admin. Make someone else an admin first.');
      }
      ctx.db.run('UPDATE users SET is_admin = ?, disabled = ? WHERE id = ?', isAdmin, disabled, member.id);
      if (disabled) endOtherSessions(ctx.db, member.id);
      return { ok: true as const };
    },
  }),
  operation({
    name: 'reset_member_password', method: 'post', path: '/members/:id/reset-password', tag: 'Members', audience: 'admin',
    title: 'Reset a member’s password', description: 'Set a temporary password, shown once, for a member who is locked out. This signs them out everywhere and revokes their API tokens.',
    input: z.object({ id: z.number().int().positive() }),
    output: z.object({ temporaryPassword: z.string() }),
    run: async (ctx, input) => {
      if (!findUser(ctx.db, input.id)) throw notFound('member');
      const temporaryPassword = randomCode(12);
      const hash = await hashPassword(temporaryPassword);
      ctx.db.tx(() => {
        ctx.db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, input.id);
        endOtherSessions(ctx.db, input.id);
        endApiTokens(ctx.db, input.id);
      });
      return { temporaryPassword };
    },
  }),
];
