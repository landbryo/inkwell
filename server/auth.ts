import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.ts';

export const SESSION_DAYS = 60;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) =>
      err ? reject(err) : resolve(key));
  });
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

export function endOtherSessions(db: Db, userId: number, keepToken = '') {
  db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, hashToken(keepToken));
}

/** Personal access tokens let scripts and AI assistants act as a member. */
export function createApiToken(db: Db, userId: number, name: string, access: 'read' | 'write', today: string) {
  const token = `inkw_${randomBytes(32).toString('base64url')}`;
  const { id } = db.run(
    'INSERT INTO api_tokens (user_id, name, token_hash, access, created_on) VALUES (?, ?, ?, ?, ?)',
    userId, name, hashToken(token), access, today);
  return { id, token };
}

export function apiTokenUser(db: Db, token: string): { userId: number; access: 'read' | 'write' } | undefined {
  const row = db.get<{ id: number; user_id: number; access: 'read' | 'write'; last_used_on: string | null }>(
    `SELECT t.id, t.user_id, t.access, t.last_used_on FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND u.disabled = 0`, hashToken(token));
  if (!row) return undefined;
  const now = new Date().toISOString().slice(0, 10);
  if (row.last_used_on !== now) db.run('UPDATE api_tokens SET last_used_on = ? WHERE id = ?', now, row.id);
  return { userId: row.user_id, access: row.access };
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

/** Slows down password guessing. Kept in memory, so a restart clears it. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private max: number;
  private windowMs: number;

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  /** Counts an attempt and says whether it is allowed. */
  take(key: string, now = Date.now()): boolean {
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (v.resetAt < now) this.hits.delete(k);
    }
    const hit = this.hits.get(key);
    if (!hit || hit.resetAt < now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    hit.count++;
    return hit.count <= this.max;
  }

  clear(key: string) {
    this.hits.delete(key);
  }
}
