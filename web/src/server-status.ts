import { useEffect, useState } from 'preact/hooks';

/**
 * `update`: the server has a newer web app than the one running here.
 * `locked`: a login proxy in front of Inkwell wants a new sign-in.
 */
export type ServerStatus = 'ok' | 'update' | 'locked';

const CHANGED = 'server-status';
let build: string | null = null;
let current: ServerStatus = 'ok';

export const serverStatus = () => current;

function set(next: ServerStatus) {
  if (next === current) return;
  current = next;
  window.dispatchEvent(new Event(CHANGED));
}

/** Reads what a reply says about the server. Returns false if it came from something in front of Inkwell. */
export function noteReply(res: Response): boolean {
  const theirs = res.headers.get('x-inkwell-build');
  if (theirs) {
    // The page and its first reply arrive together, so that reply names the build running here.
    build ??= theirs;
    set(theirs === build ? 'ok' : 'update');
    return true;
  }
  // Login proxies redirect, refuse, or answer with a page of their own. Other errors mean Inkwell is down.
  if (res.type === 'opaqueredirect' || res.ok || res.status === 401 || res.status === 403) set('locked');
  return false;
}

export function useServerStatus(): ServerStatus {
  const [status, setStatus] = useState(current);
  useEffect(() => {
    const update = () => setStatus(current);
    update();
    addEventListener(CHANGED, update);
    return () => removeEventListener(CHANGED, update);
  }, []);
  return status;
}
