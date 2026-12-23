import { useEffect, useState } from 'preact/hooks';
import { serverStatus } from './server-status.ts';

export function navigate(path: string) {
  // Changing pages is a good moment to pick up a new version.
  if (serverStatus() === 'update') { location.assign(path); return; }
  if (path !== location.pathname + location.search) history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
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
    addEventListener('popstate', update);
    addEventListener('click', click);
    return () => { removeEventListener('popstate', update); removeEventListener('click', click); };
  }, []);
  return path;
}
