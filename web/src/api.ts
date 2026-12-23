import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { noteReply, serverStatus } from './server-status.ts';

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The web app uses the same public API as everyone else. See /api/docs. */
export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Inkwell': '1' },
      // Inkwell's API never redirects, so a redirect is a login proxy asking for a new sign-in.
      redirect: 'manual',
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new RequestError(0, 'Can’t reach Inkwell. Check your connection and try again.');
  }
  if (!noteReply(res)) {
    throw new RequestError(0, serverStatus() === 'locked'
      ? 'You need to sign in again to reach Inkwell.' : 'Inkwell isn’t answering right now. Try again in a minute.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/session')) window.dispatchEvent(new Event('signed-out'));
    throw new RequestError(res.status, data.error ?? 'Something went wrong. Try again.');
  }
  return data as T;
}

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T>(path: string, body?: object) => api<T>('POST', path, body);
export const patch = <T>(path: string, body: object) => api<T>('PATCH', path, body);
export const del = (path: string) => api<{ ok: true }>('DELETE', path);

const STALE_MS = 60_000;
const KEEP_MS = 10 * 60_000;
const kept = new Map<string, { data: unknown; at: number }>();
const recall = <T>(path: string) => {
  const found = kept.get(path);
  return found && Date.now() - found.at < KEEP_MS ? (found.data as T) : undefined;
};
/** Call when someone signs in or out, so nobody sees another member's pages. */
export const forgetPages = () => kept.clear();

/**
 * Loads from the API and keeps showing the old data while it reloads. A page visited again within a few minutes shows
 * what it had at once, which also lets the Back button return to the same place. It also reloads when someone comes back to the
 * app, since an installed one can stay open for days and has no reload button.
 */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T | undefined; error?: string }>(() => ({ path, data: recall<T>(path) }));
  const [version, setVersion] = useState(0);
  const loadedAt = useRef(0);
  useEffect(() => {
    let live = true;
    loadedAt.current = Date.now();
    get<T>(path).then(
      (data) => {
        if (!live) return;
        kept.set(path, { data, at: Date.now() });
        setState({ path, data });
      },
      (err: Error) => live && setState((s) => ({ ...s, path, error: err.message })),
    );
    return () => { live = false; };
  }, [path, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE_MS) reload(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [reload]);
  const { error } = state;
  const data = state.path === path ? state.data : recall<T>(path) ?? state.data;
  return { data, error, reload };
}
