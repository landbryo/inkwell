import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

// Each item upgrades the schema by one version. Only ever add to the end.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    ink TEXT NOT NULL DEFAULT 'midnight',
    tz TEXT NOT NULL DEFAULT 'UTC',
    is_admin INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    on_leaderboards INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE api_tokens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    access TEXT NOT NULL,
    created_on TEXT NOT NULL,
    last_used_on TEXT
  );
  CREATE TABLE invites (
    code TEXT PRIMARY KEY,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    starting_words INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX projects_user ON projects(user_id);
  CREATE TABLE scenes (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idea',
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX scenes_project ON scenes(project_id, position);
  CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    words INTEGER NOT NULL DEFAULT 0,
    minutes INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX entries_user_date ON entries(user_id, date);
  CREATE INDEX entries_project ON entries(project_id);
  CREATE INDEX entries_scene ON entries(scene_id);
  CREATE TABLE goals (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    scene_id INTEGER REFERENCES scenes(id) ON DELETE SET NULL,
    target INTEGER,
    start_date TEXT NOT NULL,
    due_date TEXT,
    end_date TEXT,
    completed_on TEXT,
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX goals_user ON goals(user_id);
  CREATE TABLE badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id TEXT NOT NULL,
    earned_on TEXT NOT NULL,
    PRIMARY KEY (user_id, badge_id)
  ) WITHOUT ROWID;
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ref TEXT NOT NULL,
    text TEXT NOT NULL,
    date TEXT NOT NULL,
    UNIQUE (user_id, ref)
  );
  CREATE TABLE cheers (
    event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    PRIMARY KEY (event_id, user_id, kind)
  ) WITHOUT ROWID;
  CREATE TABLE challenges (
    id INTEGER PRIMARY KEY,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    metric TEXT NOT NULL,
    mode TEXT NOT NULL,
    team_target INTEGER,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL
  );
  CREATE TABLE challenge_members (
    challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (challenge_id, user_id)
  ) WITHOUT ROWID;
  `,
  // People who sign in through a provider. Those with no password have an empty password_hash.
  `
  CREATE TABLE identities (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (issuer, subject)
  ) WITHOUT ROWID;
  `,
  // Google Docs whose words the browser extension counts. An entry points at the doc it was counted from.
  `
  CREATE TABLE docs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    google_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    words INTEGER,
    checked_at TEXT,
    UNIQUE (user_id, google_id)
  );
  CREATE INDEX docs_project ON docs(project_id);
  ALTER TABLE entries ADD COLUMN doc_id INTEGER REFERENCES docs(id) ON DELETE SET NULL;
  CREATE INDEX entries_doc ON entries(doc_id);
  `,
  // Tokens made by the browser extension get the narrower access it needs.
  `
  CREATE INDEX cheers_user ON cheers(user_id);
  CREATE INDEX challenge_members_user ON challenge_members(user_id);
  CREATE INDEX goals_scene ON goals(scene_id);
  UPDATE api_tokens SET access = 'counts' WHERE access = 'write' AND name = 'Google Docs extension';
  `,
  // Scores as they stood when a challenge closed, so later changes to the log can't alter a result.
  `
  ALTER TABLE challenges ADD COLUMN final INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE challenge_members ADD COLUMN final_score INTEGER;
  `,
];

export class Db {
  readonly raw: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      // It holds private notes, so only its owner may read it. SQLite gives the files beside it the same access.
      closeSync(openSync(path, 'a', 0o600));
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        try {
          if (existsSync(file)) chmodSync(file, 0o600);
        } catch (err) {
          // Some shared folders don't allow it. That's no reason not to start.
          console.warn(`Couldn’t make ${file} private: ${(err as Error).message}`);
        }
      }
    }
    this.raw = new DatabaseSync(path);
    this.raw.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    this.migrate();
  }

  private migrate() {
    const { user_version } = this.get<{ user_version: number }>('PRAGMA user_version')!;
    if (user_version > MIGRATIONS.length) {
      throw new Error('This database was created by a newer version of Inkwell. Please update the app.');
    }
    for (let v = user_version; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.raw.exec(MIGRATIONS[v]!);
        this.raw.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  /** Runs a write and returns the new row id and the number of rows changed. */
  run(sql: string, ...params: SQLInputValue[]): { id: number; changes: number } {
    const result = this.raw.prepare(sql).run(...params);
    return { id: Number(result.lastInsertRowid), changes: Number(result.changes) };
  }

  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.raw.close();
  }
}
