import { useEffect, useState } from 'preact/hooks';
import { serverStatus } from './server-status.ts';

const CHANGED = 'route-changed';
const keyNow = (): number => history.state?.key ?? 0;

// Pages load after the address changes, so the browser can't put the scroll position back by itself.
const scrolled = new Map<number, number>();
let current = keyNow();
let stopRestoring = () => {};
let arrived = false;
history.scrollRestoration = 'manual';
// Reloading the whole app is still the browser's job.
addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });
addEventListener('pageshow', () => { history.scrollRestoration = 'manual'; });

/** Scrolls to where the reader was, again each time the page grows, until it settles or they scroll themselves. */
function restoreScroll(top: number) {
  stopRestoring();
  const observer = new ResizeObserver(() => window.scrollTo(0, top));
  const timer = setTimeout(() => stopRestoring(), 2000);
  const touched = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  stopRestoring = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of touched) removeEventListener(type, stopRestoring);
    stopRestoring = () => {};
  };
  for (const type of touched) addEventListener(type, stopRestoring, { passive: true });
  observer.observe(document.body);
}

function arrive() {
  arrived = true;
  window.dispatchEvent(new Event(CHANGED));
}

/** True once after each change of page, for the new page to move the keyboard's focus to itself. */
export function takeArrival(): boolean {
  const was = arrived;
  arrived = false;
  return was;
}

addEventListener('popstate', () => {
  scrolled.set(current, window.scrollY);
  current = keyNow();
  arrive();
  restoreScroll(scrolled.get(current) ?? 0);
});

export function navigate(path: string) {
  // Changing pages is a good moment to pick up a new version.
  if (serverStatus() === 'update') { location.assign(path); return; }
  stopRestoring();
  if (path !== location.pathname + location.search) {
    scrolled.set(current, window.scrollY);
    current = Date.now();
    history.pushState({ key: current }, '', path);
    arrive();
  }
  window.scrollTo(0, 0);
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    // Plain links work everywhere; clicks inside the app skip the page load.
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a');
      if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (link.origin !== location.origin || link.target || link.hasAttribute('download') || link.pathname.startsWith('/api/')) return;
      e.preventDefault();
      navigate(link.pathname + link.search);
    };
    addEventListener(CHANGED, update);
    addEventListener('click', click);
    return () => { removeEventListener(CHANGED, update); removeEventListener('click', click); };
  }, []);
  return path;
}
