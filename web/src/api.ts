import { useCallback, useEffect, useState } from 'preact/hooks';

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
      headers: { 'Content-Type': 'application/json', 'X-Inkwell': '1' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new RequestError(0, 'Can’t reach Inkwell. Check your connection and try again.');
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

/** Loads from the API and keeps showing the old data while it reloads. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    get<T>(path).then(
      (data) => live && setState({ path, data }),
      (err: Error) => live && setState((s) => ({ ...s, path, error: err.message })),
    );
    return () => { live = false; };
  }, [path, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const { data, error } = state;
  return { data, error, reload };
}
