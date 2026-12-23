// Everything Inkwell can do is an operation. The REST API, its OpenAPI document
// and the MCP tools are all generated from the same list, so a feature added
// here reaches every kind of client, and the web app gets no private shortcuts.

import { z } from 'zod';
import type { Db } from './db.ts';
import { todayIn } from './dates.ts';
import { closeChallenges } from './game.ts';
import type { SignInOptions } from './oidc.ts';

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  /** Empty for someone who only signs in through the provider. */
  password_hash: string;
  ink: string;
  tz: string;
  is_admin: number;
  disabled: number;
  on_leaderboards: number;
}

export interface Ctx {
  db: Db;
  user: UserRow;
  /** Today in the member's own time zone. */
  today: string;
  http: HttpContext;
}

/** The few things that only make sense for a browser session. */
export interface HttpContext {
  sessionToken: string | undefined;
  clientIp: string;
  setSession(token: string | null): void;
  /** How people can sign in to this server. */
  signIn: SignInOptions;
  /** The API token that made this request, if one did. */
  apiTokenId: number | undefined;
  /** A sign-in through the provider that is under way in this browser. */
  signInFlow: string | undefined;
  setSignInFlow(value: string | null): void;
}

/**
 * Who may call an operation:
 * - public: anyone, signed in or not
 * - account: a member in the browser. API tokens are refused, so a leaked token
 *   can't change a password or make more tokens
 * - member: any member, in the browser or with an API token
 * - admin: an admin in the browser
 * - token: any API token, about itself. Not offered over MCP
 */
export type Audience = 'public' | 'account' | 'member' | 'admin' | 'token';

export interface Operation {
  name: string;
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string;
  tag: string;
  title: string;
  description: string;
  audience: Audience;
  /** Also open to a token that may only count words. */
  counts?: boolean;
  input: z.ZodObject;
  output: z.ZodType;
  run(ctx: Ctx, input: any): unknown;
}

type Definition<I extends z.ZodObject, O extends z.ZodType> = Omit<Operation, 'input' | 'output' | 'run' | 'audience' | 'description'> & {
  description?: string;
  audience?: Audience;
  input?: I;
  output: O;
  run(ctx: Ctx, input: z.output<I>): z.input<O> | Promise<z.input<O>>;
};

export function operation<I extends z.ZodObject, O extends z.ZodType>(def: Definition<I, O>): Operation {
  return {
    audience: 'member',
    description: def.title,
    ...def,
    input: (def.input ?? z.object({})).strict(),
  } as Operation;
}

export class ApiError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 502;
  constructor(status: ApiError['status'], message: string) {
    super(message);
    this.status = status;
  }
}

export const notFound = (what: string) => new ApiError(404, `That ${what} doesn’t exist.`);

export function makeCtx(db: Db, user: UserRow, http: HttpContext): Ctx {
  return { db, user, http, today: todayIn(user.tz) };
}

/** Checks the input and runs the operation. Members' changes are all-or-nothing. */
export async function invoke(op: Operation, ctx: Ctx, input: unknown): Promise<unknown> {
  const parsed = op.input.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const where = issue.path.join('.');
    throw new ApiError(400, where ? `${where}: ${issue.message}` : issue.message);
  }
  // Before anything can change the log, so what is saved is the score at closing time.
  closeChallenges(ctx.db);
  if (op.audience === 'member' && op.method !== 'get') return ctx.db.tx(() => op.run(ctx, parsed.data));
  return op.run(ctx, parsed.data);
}
