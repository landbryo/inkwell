// Sign-in through an OpenID Connect provider, such as Pocket ID.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import { ApiError } from './operation.ts';

export const CALLBACK_PATH = '/sign-in/callback';

export interface ProviderOptions {
  issuer: string;
  clientId: string;
  clientSecret?: string | undefined;
  /** What the sign-in button calls it. */
  name: string;
  /** Only people in this provider group may sign in, and they need no invite. */
  group?: string | undefined;
  /** Where browsers open Inkwell. Never taken from the request, which a visitor controls. */
  publicUrl: string;
}

/** Who the provider says someone is. Only the issuer and subject together identify them. */
export interface Identity {
  issuer: string;
  subject: string;
  username: string;
  displayName: string;
}

export interface SignInOptions {
  password: boolean;
  provider: Provider | null;
}

interface Flow { step: 'started'; state: string; nonce: string; verifier: string }
interface Pending { step: 'proven'; identity: Identity }

const FLOW_MINUTES = 15;
const isLocal = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

// What a sign-in needs to remember goes in an encrypted cookie, so it works only in the
// browser that began it, and strangers can't fill up the server's memory.
const key = randomBytes(32);

export function seal(value: Flow | Pending): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const text = JSON.stringify({ value, expires: Date.now() + FLOW_MINUTES * 60_000 });
  return Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}

export function unseal<S extends 'started' | 'proven'>(sealed: string | undefined, step: S): Extract<Flow | Pending, { step: S }> | undefined {
  try {
    const bytes = Buffer.from(sealed ?? '', 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(-16));
    const text = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8');
    const { value, expires } = JSON.parse(text);
    return value.step === step && expires > Date.now() ? value : undefined;
  } catch {
    return undefined;
  }
}

export class Provider {
  readonly name: string;
  readonly group: string | undefined;
  readonly publicUrl: string;
  private options: ProviderOptions;
  private found: Promise<oidc.Configuration> | undefined;

  constructor(options: ProviderOptions) {
    this.options = options;
    this.name = options.name;
    this.group = options.group;
    this.publicUrl = options.publicUrl.replace(/\/$/, '');
  }

  /** Looks the provider up on first use, so Inkwell can start while the provider is down. */
  private async config(): Promise<oidc.Configuration> {
    const { issuer, clientId, clientSecret } = this.options;
    const url = new URL(issuer);
    this.found ??= oidc.discovery(url, clientId, undefined,
      clientSecret ? oidc.ClientSecretPost(clientSecret) : oidc.None(), {
        timeout: 10,
        execute: [oidc.enableNonRepudiationChecks, ...(url.protocol === 'http:' ? [oidc.allowInsecureRequests] : [])],
      });
    try {
      return await this.found;
    } catch (err) {
      this.found = undefined;
      throw this.unavailable(err);
    }
  }

  private unavailable(err: unknown): ApiError {
    console.error(`Signing in with ${this.name} failed:`, err);
    return new ApiError(502, `Inkwell couldn’t sign you in with ${this.name}. Try again in a moment.`);
  }

  async start(): Promise<{ url: string; flow: string }> {
    const config = await this.config();
    const flow: Flow = {
      step: 'started', state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.publicUrl + CALLBACK_PATH,
      scope: this.group ? 'openid profile groups' : 'openid profile',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
      code_challenge_method: 'S256',
    });
    return { url: url.href, flow: seal(flow) };
  }

  /** Checks the provider's answer, and that the person is in the group if there is one. */
  async finish(query: string, sealed: string | undefined): Promise<Identity> {
    const params = new URLSearchParams(query);
    const flow = unseal(sealed, 'started');
    if (!flow || params.get('state') !== flow.state) {
      throw new ApiError(400, `That sign-in has expired or began somewhere else. Open ${this.publicUrl} and try again.`);
    }
    if (params.has('error')) throw new ApiError(403, `${this.name} didn’t sign you in.`);

    const config = await this.config();
    let claims: Record<string, unknown>;
    try {
      const url = new URL(this.publicUrl + CALLBACK_PATH);
      url.search = params.toString();
      const tokens = await oidc.authorizationCodeGrant(config, url, {
        expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true,
      });
      const idToken = tokens.claims()!;
      claims = idToken;
      // Some providers leave these out of the ID token.
      const incomplete = !claims.preferred_username || (this.group && !claims.groups);
      if (incomplete && config.serverMetadata().userinfo_endpoint) {
        claims = { ...await oidc.fetchUserInfo(config, tokens.access_token, idToken.sub), ...idToken };
      }
    } catch (err) {
      throw this.unavailable(err);
    }

    const groups = [claims.groups].flat();
    if (this.group && !groups.includes(this.group)) {
      throw new ApiError(403, `Your ${this.name} account doesn’t have access to Inkwell. Ask whoever runs it to add you.`);
    }
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const username = text(claims.preferred_username).split('@')[0]!.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 24);
    return {
      issuer: String(claims.iss),
      subject: String(claims.sub),
      username: username.length >= 3 ? username : '',
      displayName: (text(claims.name) || username).slice(0, 40),
    };
  }
}

/** Reads the sign-in settings, and refuses to start on a mistake that would lock people out or let them in. */
export function signInFromEnv(env: Record<string, string | undefined>): SignInOptions {
  const password = env.PASSWORD_SIGN_IN || 'true';
  if (password !== 'true' && password !== 'false') throw new Error('PASSWORD_SIGN_IN must be true or false.');

  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, PUBLIC_URL: publicUrl } = env;
  if (!issuer) {
    const extra = Object.keys(env).find((name) => name.startsWith('OIDC_') && env[name]);
    if (extra) throw new Error(`${extra} is set, but OIDC_ISSUER is not.`);
    if (password === 'false') throw new Error('PASSWORD_SIGN_IN=false needs a sign-in provider. Set OIDC_ISSUER too.');
    return { password: true, provider: null };
  }
  if (!clientId || !publicUrl) throw new Error('OIDC_ISSUER needs OIDC_CLIENT_ID and PUBLIC_URL as well.');
  for (const [name, value] of Object.entries({ OIDC_ISSUER: issuer, PUBLIC_URL: publicUrl })) {
    const url = URL.parse(value);
    if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`${name} must be a full address, such as https://example.com.`);
    if (name === 'OIDC_ISSUER' && url.protocol === 'http:' && !isLocal(url)) throw new Error('OIDC_ISSUER must use https.');
    if (name === 'PUBLIC_URL' && (url.pathname !== '/' || url.search || url.hash)) {
      throw new Error('PUBLIC_URL must be only the address, such as https://inkwell.example.com, with nothing after it.');
    }
  }
  return {
    password: password === 'true',
    provider: new Provider({
      issuer, clientId, publicUrl, clientSecret: env.OIDC_CLIENT_SECRET || undefined,
      name: env.OIDC_NAME || 'single sign-on', group: env.OIDC_GROUP || undefined,
    }),
  };
}
