// Makes a safe copy of the database, even while Inkwell is running.
// Usage: pnpm backup [file]
// Without a file, it goes in the data folder, where only the newest are kept.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '..', 'data');
const source = join(dataDir, 'inkwell.db');
const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
const folder = join(dataDir, 'backups');
const target = resolve(process.argv[2] ?? join(folder, `inkwell-${stamp}.db`));
const keep = Number(process.env.BACKUPS_KEPT || 30);
if (!Number.isInteger(keep) || keep < 1) {
  console.error('BACKUPS_KEPT must be a whole number, 1 or more.');
  process.exit(1);
}
// It holds private notes, so only its owner may read it.
process.umask(0o077);

if (!existsSync(source)) {
  console.error(`There's no database at ${source}.`);
  process.exit(1);
}
if (existsSync(target)) {
  console.error(`${target} already exists.`);
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
const db = new DatabaseSync(source);
db.prepare('VACUUM INTO ?').run(target);
db.close();
console.log(`Saved a backup to ${target}`);

if (!process.argv[2]) {
  const old = readdirSync(folder).filter((name) => /^inkwell-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.db$/.test(name)).sort().slice(0, -keep);
  for (const name of old) rmSync(join(folder, name));
}
