// A small OpenID Connect provider for the tests. It checks what a real one checks: the
// callback address, the client secret, PKCE, and that a code is used once.
import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Claims = Record<string, unknown>;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

export async function mockProvider(client: { id: string; secret: string; redirectUri: string }) {
  const codes = new Map<string, { claims: Claims; userInfo: Claims; challenge: string; nonce: string; forged: boolean }>();
  const tokens = new Map<string, Claims>();

  const server = createServer(async (req, res) => {
    const reply = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    if (req.url === '/.well-known/openid-configuration') {
      return reply(200, {
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/jwks`, response_types_supported: ['code'],
        subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      });
    }
    if (req.url === '/jwks') return reply(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
    if (req.url === '/userinfo') return reply(200, tokens.get(req.headers.authorization!.replace(/^Bearer /i, ''))!);
    if (req.url !== '/token') return reply(404, {});

    let text = '';
    for await (const chunk of req) text += chunk;
    const form = new URLSearchParams(text);
    const grant = codes.get(form.get('code') ?? '');
    codes.delete(form.get('code') ?? '');
    const verifier = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    if (!grant || verifier !== grant.challenge || form.get('redirect_uri') !== client.redirectUri
      || form.get('client_id') !== client.id || form.get('client_secret') !== client.secret) {
      return reply(400, { error: 'invalid_grant' });
    }
    const now = Math.floor(Date.now() / 1000);
    const body = `${encode({ alg: 'RS256', kid: 'k' })}.${encode({ iss: issuer, aud: client.id, iat: now, exp: now + 300, nonce: grant.nonce, ...grant.claims })}`;
    const signature = createSign('RSA-SHA256').update(body).sign(grant.forged ? stranger : privateKey, 'base64url');
    const accessToken = randomUUID();
    tokens.set(accessToken, { ...grant.claims, ...grant.userInfo });
    reply(200, { access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: `${body}.${signature}` });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    issuer,
    close: () => { server.closeAllConnections(); server.close(); },
    /** Acts as someone approving the sign-in, and returns the query string sent back to Inkwell. */
    approve(url: string, claims: Claims, { userInfo = {}, forged = false }: { userInfo?: Claims; forged?: boolean } = {}): string {
      const asked = new URL(url).searchParams;
      if (asked.get('redirect_uri') !== client.redirectUri) throw new Error('Unknown callback address');
      const code = randomUUID();
      codes.set(code, { claims, userInfo, forged, challenge: asked.get('code_challenge')!, nonce: asked.get('nonce')! });
      return new URLSearchParams({ code, state: asked.get('state')! }).toString();
    },
  };
}
