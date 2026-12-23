import { useEffect, useRef, useState } from 'preact/hooks';
import type { ProviderResult, SignIn, User } from '../../../shared/schemas.ts';
import { post } from '../api.ts';
import { Bottle, Field, Form, Loading } from '../components/ui.tsx';
import { savedInvite } from '../provider.ts';

/** Where the sign-in provider sends people back to. */
export function Callback({ user, signIn, onSignedIn }: { user: User | null; signIn: SignIn; onSignedIn: (user: User, to: string) => void }) {
  const [profile, setProfile] = useState<ProviderResult['profile']>(null);
  const [error, setError] = useState('');
  const sent = useRef(false);
  const home = user ? '/settings' : '/';
  useEffect(() => {
    // The provider's answer only works once.
    if (sent.current) return;
    sent.current = true;
    const query = location.search.slice(1);
    history.replaceState(null, '', location.pathname);
    post<ProviderResult>('/session/provider/finish', { query }).then((result) => {
      if (result.user) onSignedIn(result.user, home);
      else setProfile(result.profile);
    }, (err: Error) => setError(err.message));
  }, []);

  if (error) {
    return (
      <main class="welcome">
        <h1>You’re not signed in yet</h1>
        <p role="alert">{error}</p>
        <a href={home}>{user ? 'Back to Settings' : 'Back to sign in'}</a>
      </main>
    );
  }
  if (!profile) return <Loading />;
  return <NewSignIn profile={profile} user={user} provider={signIn.provider!} onSignedIn={(u) => onSignedIn(u, home)} />;
}

/** A provider account Inkwell hasn't seen before: make an account for it, or connect it to one. */
function NewSignIn({ profile, user, provider, onSignedIn }: {
  profile: NonNullable<ProviderResult['profile']>; user: User | null; provider: string; onSignedIn: (user: User) => void;
}) {
  const [connecting, setConnecting] = useState(user !== null);
  const [f, setF] = useState({
    username: profile.username, displayName: profile.displayName, invite: savedInvite.get(), account: user?.username ?? '', password: '',
  });
  const bind = (key: keyof typeof f) => ({ value: f[key], onInput: (e: { currentTarget: HTMLInputElement }) => setF({ ...f, [key]: e.currentTarget.value }) });
  const who = profile.displayName || profile.username;

  if (connecting) {
    return (
      <main class="welcome">
        <Bottle fill={0.7} label="" />
        <h1>Connect your account</h1>
        <p>Enter your Inkwell password once. After this, {provider}{who && ` (${who})`} signs you in, and your writing stays as it is.</p>
        <Form key="connect" submit={`Connect ${provider}`} onSubmit={async () => onSignedIn(await post<User>('/session/provider/connect', { username: f.account, password: f.password }))}>
          <Field label="Inkwell username"><input required readOnly={user !== null} autoCapitalize="none" autoComplete="username" spellcheck={false} {...bind('account')} /></Field>
          <Field label="Inkwell password"><input required type="password" autoComplete="current-password" {...bind('password')} /></Field>
        </Form>
        {user ? <a href="/settings">Cancel</a> : <button class="quiet" onClick={() => setConnecting(false)}>I’m new here</button>}
      </main>
    );
  }
  return (
    <main class="welcome">
      <Bottle fill={0.7} label="" />
      <h1>Welcome to Inkwell</h1>
      <p>Pick a name and start writing.</p>
      <Form key="join" submit="Create account" onSubmit={async () => {
        const joined = await post<User>('/session/provider/join', {
          username: f.username, displayName: f.displayName, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(profile.needsInvite ? { invite: f.invite } : {}),
        });
        savedInvite.set('');
        onSignedIn(joined);
      }}>
        {profile.needsInvite && <Field label="Invite code"><input required autoCapitalize="characters" {...bind('invite')} /></Field>}
        <Field label="Name friends see"><input required maxLength={40} autoComplete="nickname" {...bind('displayName')} /></Field>
        <Field label="Username"><input required autoCapitalize="none" autoComplete="username" spellcheck={false} {...bind('username')}
          pattern="[A-Za-z0-9_\-]{3,24}" title="3 to 24 letters, numbers, dashes or underscores" /></Field>
      </Form>
      <button class="quiet" onClick={() => setConnecting(true)}>I already have an Inkwell account</button>
    </main>
  );
}
