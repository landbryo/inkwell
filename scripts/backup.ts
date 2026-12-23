// Makes a safe copy of the database, even while Inkwell is running.
// Usage: npm run backup -- [file]
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '..', 'data');
const source = join(dataDir, 'inkwell.db');
const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
const target = resolve(process.argv[2] ?? join(dataDir, 'backups', `inkwell-${stamp}.db`));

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
