// Sets a temporary password from the server, for when the admin is locked out.
// Usage: npm run reset-password -- <username>
import { join } from 'node:path';
import { endOtherSessions, hashPassword, randomCode } from '../server/auth.ts';
import { Db } from '../server/db.ts';

const username = process.argv[2];
if (!username) {
  console.error('Usage: npm run reset-password -- <username>');
  process.exit(1);
}
const db = new Db(join(process.env.DATA_DIR ?? join(import.meta.dirname, '..', 'data'), 'inkwell.db'));
const user = db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', username);
if (!user) {
  console.error(`There's no member called "${username}".`);
  process.exit(1);
}
const password = randomCode(12);
db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(password), user.id);
endOtherSessions(db, user.id);
db.close();
console.log(`Temporary password for ${username}: ${password}`);
