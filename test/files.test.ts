import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Db } from '../server/db.ts';

const dir = mkdtempSync(join(tmpdir(), 'inkwell-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const mode = (path: string) => statSync(path).mode & 0o777;

test('only the owner can read the database and its backups, and old backups go', () => {
  const data = join(dir, 'data');
  const path = join(data, 'inkwell.db');
  new Db(path).close();
  assert.deepEqual([mode(data), mode(path)], [0o700, 0o600]);

  // One made by an older version is tightened.
  chmodSync(path, 0o644);
  const db = new Db(path);
  db.run("INSERT INTO users (username, display_name, password_hash) VALUES ('ada', 'Ada', '')");
  for (const file of [path, `${path}-wal`, `${path}-shm`]) assert.equal(mode(file), 0o600, file);

  const env = { ...process.env, DATA_DIR: data, BACKUPS_KEPT: '2' };
  const backup = (...args: string[]) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/backup.ts', ...args], { env });
  backup();
  const backups = join(data, 'backups');
  const [first] = readdirSync(backups);
  assert.deepEqual([mode(backups), mode(join(backups, first!))], [0o700, 0o600]);
  for (const name of ['inkwell-2020-01-01T00-00-00.db', 'inkwell-2020-01-02T00-00-00.db', 'mine.db']) writeFileSync(join(backups, name), '');
  // A backup somewhere else deletes nothing.
  backup(join(dir, 'elsewhere.db'));
  assert.equal(readdirSync(backups).length, 4);
  rmSync(join(backups, first!));
  backup();
  assert.equal(existsSync(join(backups, 'mine.db')), true);
  assert.equal(existsSync(join(backups, 'inkwell-2020-01-01T00-00-00.db')), false);
  assert.equal(readdirSync(backups).length, 3);
  db.close();
});
