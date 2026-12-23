import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Access } from '../shared/schemas.ts';
import type { Db } from './db.ts';
import { ApiError } from './operation.ts';

export const SESSION_DAYS = 60;

// Node reads files with the same four workers that check passwords, so passwords never get them all.
const MAX_HASHING = 2;
const MAX_WAITING = 40;
let hashing = 0;
const waiting: (() => void)[] = [];

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (hashing < MAX_HASHING) hashing++;
  else if (waiting.length < MAX_WAITING) await new Promise<void>((resolve) => waiting.push(resolve));
  else throw new ApiError(429, 'Too many people are signing in right now. Try again in a moment.');
  try {
    return await new Promise((resolve, reject) => {
      scrypt(password.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) =>
        err ? reject(err) : resolve(key));
    });
  } finally {
    // Whoever waited longest takes over this place.
    const next = waiting.shift();
    if (next) next();
    else hashing--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

// Checked when the username is unknown or has no password, so all cases take the same time.
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`;

export async function checkPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, key] = (stored || DUMMY).split(':') as [string, string];
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return timingSafeEqual(actual, Buffer.from(key, 'hex')) && Boolean(stored);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(db: Db, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    hashToken(token), userId, Date.now() + SESSION_DAYS * 86_400_000);
  return token;
}

export function sessionUserId(db: Db, token: string): number | undefined {
  return db.get<{ user_id: number }>(
    `SELECT s.user_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    hashToken(token), Date.now())?.user_id;
}

export function endSession(db: Db, token: string) {
  db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
}

export function endApiTokens(db: Db, userId: number) {
  db.run('DELETE FROM api_tokens WHERE user_id = ?', userId);
}

export function endOtherSessions(db: Db, userId: number, keepToken = '') {
  db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, hashToken(keepToken));
}

/** Personal access tokens let scripts and AI assistants act as a member. */
export function createApiToken(db: Db, userId: number, name: string, access: Access, today: string) {
  const token = `inkw_${randomBytes(32).toString('base64url')}`;
  const { id } = db.run(
    'INSERT INTO api_tokens (user_id, name, token_hash, access, created_on) VALUES (?, ?, ?, ?, ?)',
    userId, name, hashToken(token), access, today);
  return { id, token };
}

export function apiTokenUser(db: Db, token: string): { id: number; userId: number; access: Access } | undefined {
  const row = db.get<{ id: number; user_id: number; access: Access; last_used_on: string | null }>(
    `SELECT t.id, t.user_id, t.access, t.last_used_on FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND u.disabled = 0`, hashToken(token));
  if (!row) return undefined;
  const now = new Date().toISOString().slice(0, 10);
  if (row.last_used_on !== now) db.run('UPDATE api_tokens SET last_used_on = ? WHERE id = ?', now, row.id);
  return { id: row.id, userId: row.user_id, access: row.access };
}

/** Easy to read aloud: no 0/O or 1/I/L. */
export function randomCode(length: number): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  while (out.length < length) {
    const byte = randomBytes(1)[0]!;
    if (byte < alphabet.length * 8) out += alphabet[byte % alphabet.length];
  }
  return out;
}

/** Counts tries in memory, so a restart clears them. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;
  private maxKeys: number;

  constructor(max: number, windowMs: number, maxKeys = 10_000) {
    this.max = max;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  /** Counts a try and says whether it is within the limit. */
  take(key: string, now = Date.now()): boolean {
    let hit = this.hits.get(key);
    if (!hit || hit.resetAt < now) {
      hit = { count: 0, resetAt: now + this.windowMs };
      this.hits.delete(key);
      this.hits.set(key, hit);
      // Every key lasts equally long, so the first is always the closest to expiring.
      if (this.hits.size > this.maxKeys) this.hits.delete(this.hits.keys().next().value!);
    }
    hit.count++;
    return hit.count <= this.max;
  }

  /** Takes back a try that turned out to be fine. */
  giveBack(key: string) {
    const hit = this.hits.get(key);
    if (hit && hit.count > 0) hit.count--;
  }

  clear(key: string) {
    this.hits.delete(key);
  }
}

/** Lets work through one at a time for each key, with a pause before each, and turns away a long line. */
export class SlowLane {
  private lines = new Map<string, { waiting: number; last: Promise<void> }>();
  private pauseMs: number;
  private maxWaiting: number;

  constructor(pauseMs: number, maxWaiting: number) {
    this.pauseMs = pauseMs;
    this.maxWaiting = maxWaiting;
  }

  /** Resolves when it's this caller's turn, or returns false at once if the line is full. */
  async turn(key: string): Promise<boolean> {
    const line = this.lines.get(key) ?? { waiting: 0, last: Promise.resolve() };
    if (line.waiting >= this.maxWaiting) return false;
    this.lines.set(key, line);
    line.waiting++;
    line.last = line.last.then(() => new Promise((resolve) => setTimeout(resolve, this.pauseMs)));
    await line.last;
    if (--line.waiting === 0) this.lines.delete(key);
    return true;
  }
}

export const isLoopback = (address: string) => /^(::ffff:)?127\.|^::1$/i.test(address);

/**
 * What to count an address under. One home or phone connection has a whole IPv6 /64 to pick
 * addresses from, so those count as one.
 */
export function networkOf(address: string): string {
  const ip = address.replace(/%.*$/, '').toLowerCase();
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (v4) return v4;
  if (isIP(ip) !== 6) return ip;
  const [start, end] = ip.split('::').map((half) => (half ? half.split(':') : []));
  const groups = start!;
  if (end) {
    // An IPv4 ending takes the place of two groups.
    const used = groups.length + end.length + (end.at(-1)?.includes('.') ? 1 : 0);
    groups.push(...Array<string>(8 - used).fill('0'), ...end);
  }
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}
