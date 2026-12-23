import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/literata';
import './style.css';
import { render, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Rewards, Session, User } from '../../shared/schemas.ts';
import { forgetPages, get, patch } from './api.ts';
import { Avatar, Celebration, focusHeading, Loading, nothingWon, Page } from './components/ui.tsx';
import { num } from './format.ts';
import { GameContext } from './game.ts';
import { Callback } from './pages/callback.tsx';
import { Friends } from './pages/friends.tsx';
import { GoalPage, Goals } from './pages/goals.tsx';
import { Progress } from './pages/progress.tsx';
import { ProjectPage, Projects } from './pages/projects.tsx';
import { Settings } from './pages/settings.tsx';
import { Today } from './pages/today.tsx';
import { Welcome } from './pages/welcome.tsx';
import { CALLBACK_PATH } from './provider.ts';
import { navigate, usePath } from './router.ts';
import { useServerStatus } from './server-status.ts';
import { applyTheme } from './theme.ts';

applyTheme();

if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => undefined);

const NAV: { path: string; name: string; icon: ComponentChildren }[] = [
  { path: '/', name: 'Today', icon: <path d="M12 3c2.5 5.5 6.5 8 6.5 12a6.5 6.5 0 0 1-13 0c0-4 4-6.5 6.5-12z" /> },
  { path: '/goals', name: 'Goals', icon: <><path d="M5 21V4" /><path d="M5 4h13l-3 4.5 3 4.5H5" /></> },
  { path: '/projects', name: 'Projects', icon: <><path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z" /><path d="M12 6v14" /></> },
  { path: '/friends', name: 'Friends', icon: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2.2.8 3.5 2.7 3.5 5.5" /></> },
  { path: '/progress', name: 'Progress', icon: <path d="M4 20V11M10 20V4M16 20v-7M21 20H3" /> },
];

function Route({ path, onSignOut }: { path: string; onSignOut: () => void }) {
  const [, section, id] = path.split('/');
  const number = Number(id);
  if (!section || section === 'join') return <Today />;
  if (section === 'goals') return id ? <GoalPage key={id} id={number} /> : <Goals />;
  if (section === 'projects') return id ? <ProjectPage key={id} id={number} /> : <Projects />;
  if (section === 'friends') return <Friends />;
  if (section === 'progress') return <Progress />;
  if (section === 'settings') return <Settings onSignOut={onSignOut} />;
  return <Page title="Page not found"><p>There’s nothing here. <a href="/">Go to Today</a></p></Page>;
}

function StatusBar() {
  const status = useServerStatus();
  if (status === 'ok') return null;
  return (
    <div class="status-bar" role="status">
      <p>{status === 'update' ? 'There’s a new version of Inkwell.' : 'You need to sign in again to reach Inkwell. Anything unsaved on this page will be lost.'}</p>
      <button class="small" onClick={() => location.reload()}>{status === 'update' ? 'Update' : 'Sign in again'}</button>
    </div>
  );
}

function App() {
  const path = usePath();
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const [rewards, setRewards] = useState<Rewards | null>(null);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const user = session?.user;

  const load = () => { setError(''); get<Session>('/session').then(setSession, (e: Error) => setError(e.message)); };
  const signedIn = (next: User) => { forgetPages(); setUser(next); };
  const signedOut = () => { forgetPages(); setSession((s) => s && { ...s, user: null }); navigate('/'); };
  const setUser = (next: User) => setSession((s) => s && { ...s, user: next, needsSetup: false });
  useEffect(() => {
    load();
    addEventListener('signed-out', signedOut);
    return () => removeEventListener('signed-out', signedOut);
  }, []);

  // "Today" follows the writer when they travel.
  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (user && timeZone && user.timeZone !== timeZone) patch<User>('/profile', { timeZone }).then(setUser, () => undefined);
  }, [user?.id]);
  useEffect(() => { document.documentElement.dataset.ink = user?.ink ?? 'midnight'; }, [user?.ink]);

  const celebrate = (r: Rewards) => {
    if (!nothingWon(r)) { setRewards(r); return; }
    if (r.xp <= 0) return;
    setToast(`+${num(r.xp)} XP`);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 2500);
  };

  if (!session) return <Loading error={error || undefined} retry={load} />;
  if (path === CALLBACK_PATH) {
    return <Callback user={session.user} signIn={session.signIn} onSignedIn={(u, to) => { signedIn(u); navigate(to); }} />;
  }
  if (!user) {
    const invite = path.startsWith('/join/') ? path.slice(6) : '';
    return <Welcome session={session} invite={invite} onSignedIn={(u) => { signedIn(u); if (invite) navigate('/'); }} />;
  }
  const active = (p: string) => (p === '/' ? path === '/' : path.startsWith(p));
  return (
    <GameContext.Provider value={{ user, signIn: session.signIn, setUser, celebrate }}>
      <a class="skip button" href="#main" onClick={(e) => { e.preventDefault(); focusHeading(); }}>Skip to the page</a>
      <nav aria-label="Main">
        <a class="brand" href="/">Inkwell</a>
        {NAV.map((n) => (
          <a key={n.path} class="tab" href={n.path} aria-current={active(n.path) ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{n.icon}</svg>{n.name}</a>
        ))}
        <a class="me" href="/settings" aria-label={`${user.displayName}, settings`} title={user.displayName} aria-current={active('/settings') ? 'page' : undefined}><Avatar ink={user.ink} /><span>{user.displayName}</span></a>
      </nav>
      <Route path={path} onSignOut={signedOut} />
      {rewards && <Celebration rewards={rewards} onClose={() => setRewards(null)} />}
      <div class="toast" role="status">{toast && <mark>{toast}</mark>}</div>
    </GameContext.Provider>
  );
}

render(<><StatusBar /><App /></>, document.getElementById('app')!);
