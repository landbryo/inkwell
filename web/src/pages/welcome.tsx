import { useState } from 'preact/hooks';
import type { Session, User } from '../../../shared/schemas.ts';
import { post } from '../api.ts';
import { Bottle, Field, Form } from '../components/ui.tsx';
import { goToProvider, savedInvite } from '../provider.ts';

export function Welcome({ session, invite, onSignedIn }: { session: Session; invite: string; onSignedIn: (user: User) => void }) {
  const { needsSetup, signIn } = session;
  const [joining, setJoining] = useState(needsSetup || invite !== '');
  const [f, setF] = useState({ username: '', displayName: '', password: '', invite });
  const bind = (key: keyof typeof f) => ({ value: f[key], onInput: (e: { currentTarget: HTMLInputElement }) => setF({ ...f, [key]: e.currentTarget.value }) });
  const submit = async () => onSignedIn(joining
    ? await post<User>('/session/register', {
      username: f.username, displayName: f.displayName, password: f.password,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(needsSetup ? {} : { invite: f.invite }),
    })
    : await post<User>('/session/sign-in', { username: f.username, password: f.password }));
  // The admin account is always made with a password first.
  const provider = needsSetup ? null : signIn.provider;
  const withPassword = needsSetup || signIn.password;

  return (
    <main class="welcome">
      <Bottle fill={0.7} label="" />
      <h1>Inkwell</h1>
      <p>{needsSetup ? 'Set up your Inkwell. This first account looks after it.' : joining ? 'You’re invited. Pick a name and start writing.' : 'Pick up where you left off.'}</p>
      {provider && <Form submit={`Continue with ${provider}`} onSubmit={() => { savedInvite.set(f.invite); return goToProvider(); }}>{null}</Form>}
      {provider && withPassword && <p class="or"><span>or use a password</span></p>}
      {withPassword && <Form key={String(joining)} class={provider ? 'second' : ''} submit={joining ? 'Create account' : 'Sign in'} onSubmit={submit}>
        {joining && !needsSetup && <Field label="Invite code"><input required autoCapitalize="characters" {...bind('invite')} /></Field>}
        {joining && <Field label="Name friends see"><input required maxLength={40} autoComplete="nickname" {...bind('displayName')} /></Field>}
        <Field label="Username"><input required autoCapitalize="none" autoComplete="username" spellcheck={false} {...bind('username')}
          {...(joining ? { pattern: '[A-Za-z0-9_\\-]{3,24}', title: '3 to 24 letters, numbers, dashes or underscores' } : {})} /></Field>
        <Field label="Password" hint={joining ? 'At least 8 characters' : ''}>
          <input required type="password" minLength={joining ? 8 : undefined} autoComplete={joining ? 'new-password' : 'current-password'} {...bind('password')} /></Field>
      </Form>}
      {withPassword && !needsSetup && <button class="quiet" onClick={() => setJoining(!joining)}>{joining ? 'I have an account' : 'I have an invite code'}</button>}
    </main>
  );
}
