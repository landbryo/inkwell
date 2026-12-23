import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { apiTokenUser, isLoopback, networkOf, SESSION_DAYS, sessionUserId } from './auth.ts';
import type { Access } from '../shared/schemas.ts';
import type { Db } from './db.ts';
import { mcpHandler } from './mcp.ts';
import type { SignInOptions } from './oidc.ts';
import { docsPage, openApi } from './openapi.ts';
import { ApiError, invoke, makeCtx, type HttpContext, type UserRow } from './operation.ts';
import { operations } from './operations.ts';
import { findUser } from './ops/account.ts';

const COOKIE = 'inkwell_session';
const FLOW_COOKIE = 'inkwell_sign_in';
const FLOW_PATH = '/api/v1/session/provider';

export interface AppOptions {
  version?: string;
  /** Folder with the built web app. Leave out to serve only the API and MCP. */
  webRoot?: string;
  /** Read the visitor's address from X-Forwarded-For. Only safe behind a reverse proxy. */
  trustProxy?: boolean;
  /** Leave out for passwords only. */
  signIn?: SignInOptions;
}

interface Caller {
  user: UserRow | undefined;
  via: 'token' | 'session' | null;
  access: Access;
  tokenId?: number;
}

export function createApp(db: Db, options: AppOptions = {}) {
  const version = options.version ?? '0.0.0';
  const signIn = options.signIn ?? { password: true, provider: null };
  // The page names its scripts and styles by their contents, so it changes whenever the web app does.
  const build = options.webRoot
    ? createHash('sha256').update(readFileSync(join(options.webRoot, 'index.html'))).digest('hex').slice(0, 12) : version;
  const app = new Hono();

  const clientIp = (c: Context): string => {
    if (options.trustProxy) {
      const hops = (c.req.header('x-forwarded-for') ?? '').split(',').map((hop) => hop.trim()).filter(Boolean);
      // Each proxy adds who connected to it, so only the end can be trusted, and one proxy
      // passing requests to another on the same machine adds a loopback address.
      const visitor = hops.findLast((hop) => !isLoopback(hop)) ?? hops.at(-1);
      if (visitor) return networkOf(visitor);
    }
    try {
      return networkOf(getConnInfo(c).remote.address ?? 'unknown');
    } catch {
      return 'unknown';
    }
  };

  const identify = (c: Context): Caller => {
    const header = c.req.header('authorization');
    if (header) {
      const found = apiTokenUser(db, header.replace(/^Bearer\s+/i, ''));
      if (!found) throw new ApiError(401, 'That API token isn’t valid.');
      return { user: findUser(db, found.userId), via: 'token', access: found.access, tokenId: found.id };
    }
    const cookie = getCookie(c, COOKIE);
    const userId = cookie ? sessionUserId(db, cookie) : undefined;
    return userId === undefined
      ? { user: undefined, via: null, access: 'write' }
      : { user: findUser(db, userId), via: 'session', access: 'write' };
  };

  const httpContext = (c: Context, caller: Caller): HttpContext => {
    const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
    return {
      sessionToken: getCookie(c, COOKIE),
      clientIp: clientIp(c),
      apiTokenId: caller.tokenId,
      setSession: (token) => setCookie(c, COOKIE, token ?? '', {
        httpOnly: true, sameSite: 'Lax', path: '/', secure, maxAge: token ? SESSION_DAYS * 86_400 : 0,
      }),
      signIn,
      signInFlow: getCookie(c, FLOW_COOKIE),
      setSignInFlow: (value) => setCookie(c, FLOW_COOKIE, value ?? '', {
        httpOnly: true, sameSite: 'Lax', path: FLOW_PATH, secure, maxAge: value ? 15 * 60 : 0,
      }),
    };
  };

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
    // Many home servers are plain http on the local network; the proxy sets this for https.
    strictTransportSecurity: false,
  }));
  // Lets the web app notice an update, and tell Inkwell's replies from those of a login proxy in front of it.
  app.use(async (c, next) => {
    c.header('X-Inkwell-Build', build);
    await next();
  });
  app.use(bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: 'That request is too large.' }, 413) }));

  const doc = openApi(operations, version);
  const docs = docsPage(operations, doc);
  app.get('/api/health', (c) => c.json({ ok: true, version }));
  app.get('/api/v1/openapi.json', (c) => c.json(doc));
  app.get('/api/docs', (c) => c.html(docs));

  for (const op of operations) {
    app.on(op.method.toUpperCase(), `/api/v1${op.path}`, async (c) => {
      c.header('Cache-Control', 'no-store');
      const caller = identify(c);
      const changes = op.method !== 'get';

      if (op.audience !== 'public') {
        if (!caller.user) throw new ApiError(401, 'Sign in first.');
        if (op.audience === 'token') {
          if (caller.via !== 'token') throw new ApiError(403, 'Only an API token can do this.');
        } else if (op.audience !== 'member' && caller.via === 'token') {
          throw new ApiError(403, 'API tokens can’t do this. Sign in to the web app instead.');
        }
        if (op.audience === 'admin' && !caller.user.is_admin) throw new ApiError(403, 'Only an admin can do this.');
      }
      if (caller.access === 'counts' && !op.counts && op.audience !== 'token') {
        throw new ApiError(403, 'This API token can only count words in linked docs.');
      }
      if (changes && caller.access === 'read' && op.audience !== 'token') throw new ApiError(403, 'This API token is read-only.');
      // Other sites can't send this header, so they can't act through a member's cookie.
      if (changes && caller.via !== 'token' && c.req.header('x-inkwell') !== '1') {
        throw new ApiError(403, 'Send the header "X-Inkwell: 1" when signing in or using a browser session.');
      }

      const input: Record<string, unknown> = {};
      if (changes) {
        const text = await c.req.text();
        if (text) {
          let body: unknown;
          try {
            body = JSON.parse(text);
          } catch {
            throw new ApiError(400, 'The request body isn’t valid JSON.');
          }
          if (typeof body !== 'object' || body === null || Array.isArray(body)) {
            throw new ApiError(400, 'The request body must be a JSON object.');
          }
          Object.assign(input, body);
        }
      }
      // Values from the URL arrive as text; ids and limits are numbers.
      const fromUrl = { ...(changes ? {} : c.req.query()), ...c.req.param() } as Record<string, string>;
      for (const [key, value] of Object.entries(fromUrl)) {
        input[key] = /^(id|limit|\w+Id)$/.test(key) ? Number(value) : value;
      }

      const http = httpContext(c, caller);
      const ctx = caller.user ? makeCtx(db, caller.user, http) : { db, http, today: '', user: undefined as never };
      return c.json(await invoke(op, ctx, input) as object);
    });
  }

  const mcp = mcpHandler(operations, version);
  app.all('/mcp', async (c) => {
    const origin = c.req.header('origin');
    if (origin && URL.parse(origin)?.host !== c.req.header('host')) throw new ApiError(403, 'That origin isn’t allowed.');
    // Tokens only: a browser cookie never reaches the tools.
    const header = c.req.header('authorization');
    const caller = header ? identify(c) : null;
    if (!caller?.user) {
      c.header('WWW-Authenticate', 'Bearer');
      return c.json({ error: 'Send an Inkwell API token as "Authorization: Bearer inkw_…".' }, 401);
    }
    if (caller.access === 'counts') throw new ApiError(403, 'This API token can only count words in linked docs.');
    return mcp.fetch(c.req.raw, {
      authInfo: {
        token: '', clientId: String(caller.user.id), scopes: caller.access === 'write' ? ['read', 'write'] : ['read'],
        extra: { ctx: makeCtx(db, caller.user, httpContext(c, caller)) },
      },
    });
  });

  app.all('/api/*', (c) => c.json({ error: 'There’s nothing at this address. See /api/docs.' }, 404));

  if (options.webRoot) {
    const root = options.webRoot;
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.get('/assets/*', serveStatic({ root, precompressed: true }), (c) => c.notFound());
    // Everything else keeps its name between versions, so browsers and proxies have to ask each time.
    app.use(async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-cache');
    });
    app.use(serveStatic({ root }));
    app.get('*', serveStatic({ root, path: 'index.html' }));
  }
  return app;
}
