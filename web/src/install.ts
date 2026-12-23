import { useEffect, useState } from 'preact/hooks';

/** Chrome, Edge and other Chromium browsers offer this, and only once the app can be installed. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type Browser = 'ios' | 'android' | 'mac-safari' | 'chromium' | 'other';

const CHANGED = 'install-changed';
let prompt: InstallPrompt | null = null;
const appWindow = matchMedia('(display-mode: standalone)');
let installed = appWindow.matches || (navigator as { standalone?: boolean }).standalone === true;

const changed = () => window.dispatchEvent(new Event(CHANGED));
// This can come before anything is on screen, so listen from the start.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e as InstallPrompt; changed(); });
addEventListener('appinstalled', () => { prompt = null; installed = true; changed(); });

export function detectBrowser({ userAgent, maxTouchPoints }: { userAgent: string; maxTouchPoints: number }): Browser {
  // An iPad says it's a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  if (/Chrome\//.test(userAgent)) return 'chromium';
  return /Macintosh.*Safari\//.test(userAgent) ? 'mac-safari' : 'other';
}

async function install() {
  const asked = prompt;
  // A prompt only works once. The browser sends another if it was turned down.
  prompt = null;
  await asked?.prompt();
  changed();
}

export function useInstall() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const update = () => redraw((n) => n + 1);
    addEventListener(CHANGED, update);
    return () => removeEventListener(CHANGED, update);
  }, []);
  return { installed, install: prompt ? install : null, browser: detectBrowser(navigator) };
}
