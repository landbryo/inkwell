import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { Db } from './db.ts';
import { signInFromEnv, type SignInOptions } from './oidc.ts';

const root = join(import.meta.dirname, '..');
const dataDir = process.env.DATA_DIR ?? join(root, 'data');
const port = Number(process.env.PORT ?? 3000);
const webRoot = join(root, 'dist');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

let signIn: SignInOptions;
try {
  signIn = signInFromEnv(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const db = new Db(join(dataDir, 'inkwell.db'));
const hasWeb = existsSync(join(webRoot, 'index.html'));
if (!hasWeb) console.warn('The web app isn’t built, so only the API and MCP are running. Run "pnpm build" to add it.');

const app = createApp(db, {
  version,
  signIn,
  trustProxy: process.env.TRUST_PROXY === 'true',
  ...(hasWeb ? { webRoot } : {}),
});

// With no HOST, Node listens on IPv6 and IPv4 together, or on IPv4 alone where there is no IPv6.
// "localhost" can mean either one.
const hostname = process.env.HOST || undefined;
const server = serve({ fetch: app.fetch, port, ...(hostname ? { hostname } : {}) }, () => {
  console.log(`Inkwell ${version} is running at http://localhost:${port}`);
});

function stop() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // Don't wait for idle browser connections.
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
