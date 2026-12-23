import { useState } from 'preact/hooks';
import { useInstall } from '../install.ts';
import { Dialog } from './ui.tsx';

function Steps() {
  const { browser } = useInstall();
  if (browser === 'ios') {
    return (
      <ol class="steps">
        <li>In Safari, tap the <b>Share</b> button. It may be inside the <b>•••</b> menu next to the address.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>If you see <b>Open as Web App</b>, leave it on. Then tap <b>Add</b>.</li>
      </ol>
    );
  }
  if (browser === 'mac-safari') return <p>In Safari’s menu bar, choose <b>File</b>, then <b>Add to Dock</b>.</p>;
  if (!isSecureContext) return <p>Your browser only installs apps from an <code>https</code> address, and this one isn’t. Ask whoever runs this Inkwell.</p>;
  if (browser === 'android') return <p>Open your browser’s menu and tap <b>Add to Home screen</b> or <b>Install app</b>. If you’re asked, choose <b>Install</b>.</p>;
  if (browser === 'chromium') {
    return <p>Look for the install icon at the end of the address bar. It’s also in the browser’s menu: under <b>Cast, save and share</b> in
      Chrome, or <b>Apps</b> in Edge. If neither offers it, Inkwell may already be installed.</p>;
  }
  return <p>This browser may not install apps. Open this page in Chrome, Edge or Safari instead.</p>;
}

/** For Settings. Says nothing inside the installed app. */
export function InstallSection() {
  const { installed, install } = useInstall();
  if (installed) return null;
  return (
    <section>
      <h2>Install the app</h2>
      <p>Give Inkwell its own icon and window on this device. You may have to sign in once more there.</p>
      {install ? <div class="actions"><button class="primary" onClick={install}>Install Inkwell</button></div> : <Steps />}
    </section>
  );
}

const DISMISSED = 'inkwell-install-dismissed';

/** A reminder for phones, until it's installed or sent away. */
export function InstallHint() {
  const { installed, install } = useInstall();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) !== null);
  const [showing, setShowing] = useState(false);
  if (installed || dismissed || !matchMedia('(max-width: 760px) and (pointer: coarse)').matches) return null;
  return (
    <aside class="install-hint card">
      <p><b>Put Inkwell on your home screen</b><br />It opens like any other app.</p>
      <div class="actions">
        <button class="primary small" onClick={install ?? (() => setShowing(true))}>{install ? 'Install' : 'Show me how'}</button>
        <button class="quiet small" onClick={() => { localStorage.setItem(DISMISSED, '1'); setDismissed(true); }}>Not now</button>
      </div>
      {showing && <Dialog title="Install Inkwell" onClose={() => setShowing(false)}><Steps /></Dialog>}
    </aside>
  );
}
