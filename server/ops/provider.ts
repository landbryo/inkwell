import { z } from 'zod';
import { Ok, ProviderResult, SignInMethods, User } from '../../shared/schemas.ts';
import { createSession, endOtherSessions } from '../auth.ts';
import { seal, unseal, type Identity, type Provider } from '../oidc.ts';
import { ApiError, operation, type Ctx, type UserRow } from '../operation.ts';
import {
  createUser, displayName, findUser, needsSetup, passwordUser, requirePassword, takeSignUp, timeZone, username, useInvite, userView,
} from './account.ts';

function requireProvider(ctx: Ctx): Provider {
  const { provider } = ctx.http.signIn;
  if (!provider) throw new ApiError(404, 'This Inkwell has no sign-in provider.');
  return provider;
}

/** The identity this browser has just proven, waiting to be given an account. */
function provenIdentity(ctx: Ctx): Identity {
  requireProvider(ctx);
  const pending = unseal(ctx.http.signInFlow, 'proven');
  if (!pending) throw new ApiError(400, 'That sign-in has expired. Start again.');
  return pending.identity;
}

// Matched on the provider's permanent id alone. Names and email addresses can be
// changed or reused, so they never decide whose account it is.
const identityUser = (ctx: Ctx, identity: Identity) => ctx.db.get<UserRow>(
  'SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.issuer = ? AND i.subject = ?',
  identity.issuer, identity.subject);

function addIdentity(ctx: Ctx, identity: Identity, userId: number) {
  if (identityUser(ctx, identity)) throw new ApiError(409, 'That sign-in already belongs to an Inkwell account.');
  ctx.db.run('INSERT INTO identities (issuer, subject, user_id) VALUES (?, ?, ?)', identity.issuer, identity.subject, userId);
}

function signIn(ctx: Ctx, userId: number): User {
  ctx.http.setSignInFlow(null);
  ctx.http.setSession(createSession(ctx.db, userId));
  return userView(findUser(ctx.db, userId)!);
}

export const providerOps = [
  operation({
    name: 'start_provider_sign_in', method: 'post', path: '/session/provider/start', tag: 'Account', audience: 'public',
    title: 'Start signing in with the provider',
    description: 'Get the address to send the browser to. The provider sends it back to /sign-in/callback, and the query string there goes to finish_provider_sign_in.',
    output: z.object({ url: z.string() }),
    run: async (ctx) => {
      const provider = requireProvider(ctx);
      // The first account runs the place, so it never goes to whoever happens to sign in first.
      if (needsSetup(ctx.db)) throw new ApiError(409, 'Create the admin account first.');
      const { url, flow } = await provider.start();
      ctx.http.setSignInFlow(flow);
      return { url };
    },
  }),
  operation({
    name: 'finish_provider_sign_in', method: 'post', path: '/session/provider/finish', tag: 'Account', audience: 'public',
    title: 'Finish signing in with the provider',
    description: 'Signs in someone whose account is connected. Anyone else gets a suggested profile, to use with join_with_provider or connect_provider within 15 minutes.',
    input: z.object({ query: z.string().max(8000).describe('The query string the provider added to the callback address') }),
    output: ProviderResult,
    run: async (ctx, input) => {
      const provider = requireProvider(ctx);
      const flow = ctx.http.signInFlow;
      ctx.http.setSignInFlow(null);
      const identity = await provider.finish(input.query, flow);
      const user = identityUser(ctx, identity);
      if (user?.disabled) throw new ApiError(403, 'Your account is paused. Ask an admin to restore it.');
      if (user && ctx.user && user.id !== ctx.user.id) {
        throw new ApiError(409, `That ${provider.name} account is connected to someone else’s Inkwell account.`);
      }
      if (user) return { user: signIn(ctx, user.id), profile: null };
      ctx.http.setSignInFlow(seal({ step: 'proven', identity }));
      return {
        user: null,
        profile: { username: identity.username, displayName: identity.displayName, needsInvite: !provider.group },
      };
    },
  }),
  operation({
    name: 'join_with_provider', method: 'post', path: '/session/provider/join', tag: 'Account', audience: 'public',
    title: 'Create an account with the provider',
    description: 'Create an account, with no password, for the person who just signed in with the provider. An invite is needed unless sign-in is limited to a provider group.',
    input: z.object({
      username, displayName, timeZone: timeZone.default('UTC'), invite: z.string().trim().toUpperCase().max(40).optional(),
    }),
    output: User,
    run: (ctx, input) => {
      const identity = provenIdentity(ctx);
      takeSignUp(ctx);
      const userId = ctx.db.tx(() => {
        if (needsSetup(ctx.db)) throw new ApiError(409, 'Create the admin account first.');
        if (!requireProvider(ctx).group) useInvite(ctx, input.invite);
        const id = createUser(ctx, input, '', false);
        addIdentity(ctx, identity, id);
        return id;
      });
      return signIn(ctx, userId);
    },
  }),
  operation({
    name: 'connect_provider', method: 'post', path: '/session/provider/connect', tag: 'Account', audience: 'public',
    title: 'Connect the provider to an existing account',
    description: 'Connect the provider account that just signed in to an Inkwell account, proven with its password, and sign in. This replaces any provider account connected before.',
    input: z.object({ username: z.string().trim().max(100), password: z.string().max(200) }),
    output: User,
    run: async (ctx, input) => {
      const identity = provenIdentity(ctx);
      const user = await passwordUser(ctx, input.username, input.password);
      ctx.db.tx(() => {
        // Whoever used the old connection shouldn't stay signed in.
        if (ctx.db.run('DELETE FROM identities WHERE user_id = ?', user.id).changes) endOtherSessions(ctx.db, user.id);
        addIdentity(ctx, identity, user.id);
      });
      return signIn(ctx, user.id);
    },
  }),
  operation({
    name: 'get_sign_in_methods', method: 'get', path: '/account/sign-in-methods', tag: 'Account', audience: 'account',
    title: 'See how you can sign in',
    output: SignInMethods,
    run: (ctx) => ({
      hasPassword: ctx.user.password_hash !== '',
      providerConnected: ctx.db.get('SELECT 1 FROM identities WHERE user_id = ?', ctx.user.id) !== undefined,
    }),
  }),
  operation({
    name: 'disconnect_provider', method: 'post', path: '/account/provider/disconnect', tag: 'Account', audience: 'account',
    title: 'Disconnect the provider', description: 'Stop signing in with the provider. Needs a password, so you can still get in.',
    input: z.object({ currentPassword: z.string().max(200) }),
    output: Ok,
    run: async (ctx, input) => {
      await requirePassword(ctx, input.currentPassword);
      ctx.db.run('DELETE FROM identities WHERE user_id = ?', ctx.user.id);
      endOtherSessions(ctx.db, ctx.user.id, ctx.http.sessionToken);
      return { ok: true as const };
    },
  }),
];
