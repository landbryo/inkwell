import { createApp } from '../server/app.ts';
import { Db } from '../server/db.ts';
import { operations } from '../server/operations.ts';

type Json = Record<string, any>;

export function testApp() {
  const db = new Db(':memory:');
  const app = createApp(db, { version: 'test' });

  /** A client that keeps its cookie or token, and checks every reply against its documented schema. */
  function client(token?: string) {
    let cookie = '';
    async function call(method: string, path: string, body?: Json, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
      const res = await app.request(`/api/v1${path}`, {
        method,
        headers: {
          'content-type': 'application/json', 'x-inkwell': '1',
          ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0]!;
      const json = await res.json();
      if (res.status === 200) {
        const op = operations.find((o) => o.method === method.toLowerCase()
          && new RegExp(`^${o.path.replace(/:\w+/g, '[^/]+')}$`).test(path.split('?')[0]!));
        op?.output.parse(json);
      }
      return { status: res.status, body: json };
    }
    return {
      get: (path: string) => call('GET', path),
      post: (path: string, body?: Json, headers?: Record<string, string>) => call('POST', path, body, headers),
      patch: (path: string, body?: Json) => call('PATCH', path, body),
      del: (path: string) => call('DELETE', path),
    };
  }

  /** Signs up the admin, or a friend invited by someone who is already in. */
  async function join(username: string, inviter?: ReturnType<typeof client>) {
    const c = client();
    const invite = inviter ? (await inviter.post('/invites')).body.code : undefined;
    const res = await c.post('/session/register', { username, displayName: username, password: 'correct horse', invite });
    if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    return c;
  }
  return { db, app, client, join };
}
