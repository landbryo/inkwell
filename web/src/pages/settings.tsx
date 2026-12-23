import { useState } from 'preact/hooks';
import { INKS } from '../../../shared/inks.ts';
import type { ApiToken, LevelInfo, Member, SignInMethods, User } from '../../../shared/schemas.ts';
import { del, get, patch, post, useApi } from '../api.ts';
import { ExtensionSection } from '../components/docs.tsx';
import { InstallSection } from '../components/install.tsx';
import { Avatar, Choice, Field, Form, Group, Page } from '../components/ui.tsx';
import { shortDate } from '../format.ts';
import { useGame } from '../game.ts';
import { goToProvider } from '../provider.ts';
import { savedTheme, saveTheme } from '../theme.ts';

const ACCESS = { read: 'Read only', write: 'Read and change', counts: 'Only sends word counts' };

function download(name: string, type: string, text: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const cell = (value: unknown) => {
    let text = String(value ?? '');
    // Stops a spreadsheet from running text as a formula.
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const keys = Object.keys(rows[0]!);
  return [keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\r\n');
}

function ProviderSignIn({ provider, methods, onChange }: { provider: string; methods: SignInMethods; onChange: () => void }) {
  const [disconnecting, setDisconnecting] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  return (
    <section>
      <h3>{provider}</h3>
      {!methods.providerConnected ? <>
        <p>Connect {provider} to sign in without your Inkwell password. Your account and writing stay the same.</p>
        <Form submit={`Connect ${provider}`} onSubmit={goToProvider}>{null}</Form>
      </> : disconnecting ? (
        <Form submit="Disconnect" secondary={<button type="button" class="quiet" onClick={() => setDisconnecting(false)}>Cancel</button>} onSubmit={async () => {
          await post('/account/provider/disconnect', { currentPassword });
          setCurrentPassword('');
          setDisconnecting(false);
          onChange();
        }}>
          <Field label="Current password"><input type="password" required autoComplete="current-password" value={currentPassword} onInput={(e) => setCurrentPassword(e.currentTarget.value)} /></Field>
        </Form>
      ) : <>
        <p>You sign in with {provider}.</p>
        {methods.hasPassword && <div class="actions"><button onClick={() => setDisconnecting(true)}>Disconnect</button></div>}
      </>}
    </section>
  );
}

function Tokens() {
  const { data, reload } = useApi<ApiToken[]>('/account/tokens');
  const [name, setName] = useState('');
  const [access, setAccess] = useState<'read' | 'write'>('write');
  const [made, setMade] = useState('');
  return (
    <section>
      <h3>Apps and assistants</h3>
      <p>Connect a script or an AI assistant to your writing log. Everything in Inkwell works through its <a href="/api/docs">API</a>,
        and through MCP at <code>{location.origin}/mcp</code>.</p>
      <Form submit="Make a token" onSubmit={async () => {
        const { token } = await post<{ token: string }>('/account/tokens', { name, access });
        setMade(token);
        setName('');
        reload();
      }}>
        <div class="row">
          <Field label="What’s it for?"><input required maxLength={60} value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="My assistant" /></Field>
          <Choice label="Access" value={access} onChange={setAccess} options={[{ value: 'write', label: 'Read and change' }, { value: 'read', label: 'Read only' }]} />
        </div>
      </Form>
      {made && <div class="note" role="status"><p>Copy this token now. It won’t be shown again.</p><code class="secret">{made}</code></div>}
      <ul class="list">{data?.map((t) => (
        <li key={t.id}><span><b>{t.name}</b> <span class="muted">{ACCESS[t.access]} · {t.lastUsedOn ? `Used ${shortDate(t.lastUsedOn)}` : 'Never used'}</span></span>
          <button class="quiet" onClick={async () => { await del(`/account/tokens/${t.id}`); reload(); }}>Revoke</button></li>
      ))}</ul>
    </section>
  );
}

function Members() {
  const { user, setUser } = useGame();
  const { data, reload } = useApi<Member[]>('/members');
  const [error, setError] = useState('');
  const update = async (m: Member, change: { isAdmin?: boolean; disabled?: boolean }) => {
    setError('');
    try {
      await patch(`/members/${m.id}`, change);
      // Giving up your own admin role hides this list.
      if (m.id === user.id) setUser(await get<User>('/profile'));
      else reload();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const toggleAdmin = (m: Member) => {
    const question = m.id === user.id ? 'Stop being an admin? Another admin would have to make you one again.'
      : m.isAdmin ? `Remove ${m.displayName} as an admin?`
      : `Make ${m.displayName} an admin? They’ll be able to pause members, reset passwords, and add or remove admins, including you.`;
    if (confirm(question)) void update(m, { isAdmin: !m.isAdmin });
  };
  const activeAdmins = data?.filter((m) => m.isAdmin && !m.disabled).length ?? 0;
  const [temporary, setTemporary] = useState<{ name: string; password: string }>();
  return (
    <section>
      <h3>Members</h3>
      {error && <p class="error" role="alert">{error}</p>}
      {temporary && <div class="note" role="status"><p>Give {temporary.name} this temporary password. It won’t be shown again.</p><code class="secret">{temporary.password}</code></div>}
      <ul class="list">{data?.map((m) => (
        <li key={m.id}><span><b>{m.displayName}</b> <span class="muted">{m.username}{m.isAdmin ? ' · Admin' : ''}{m.disabled ? ' · Paused' : ''}</span></span>
          <span class="actions">
            {(m.isAdmin ? m.id !== user.id || activeAdmins > 1 : !m.disabled)
              && <button class="quiet" onClick={() => toggleAdmin(m)}>{m.isAdmin ? 'Remove admin' : 'Make admin'}</button>}
            {m.id !== user.id && <>
            <button class="quiet" onClick={async () => {
              if (!confirm(`Reset the password for ${m.displayName}? They’ll be signed out, and their apps and assistants disconnected.`)) return;
              const { temporaryPassword } = await post<{ temporaryPassword: string }>(`/members/${m.id}/reset-password`);
              setTemporary({ name: m.displayName, password: temporaryPassword });
            }}>Reset password</button>
            <button class="quiet" onClick={() => update(m, { disabled: !m.disabled })}>{m.disabled ? 'Restore' : 'Pause'}</button></>}
          </span></li>
      ))}</ul>
    </section>
  );
}

export function Settings({ onSignOut }: { onSignOut: () => void }) {
  const { user, setUser, signIn } = useGame();
  const { data: methods, reload: reloadMethods } = useApi<SignInMethods>('/account/sign-in-methods');
  const { data: progress } = useApi<LevelInfo>('/level');
  const [name, setName] = useState(user.displayName);
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [theme, setTheme] = useState(savedTheme);
  const [disconnectApps, setDisconnectApps] = useState(true);
  const [message, setMessage] = useState('');
  const level = progress?.level ?? 1;
  const update = async (change: object) => setUser(await patch<User>('/profile', change));

  return (
    <Page title="Settings" action={<button onClick={async () => { await post('/session/sign-out'); onSignOut(); }}>Sign out</button>}>
      <Group title="Profile"><section>
        <h3>Your ink</h3>
        <ul class="inks">{INKS.map((ink) => {
          const locked = level < ink.level;
          return (
            <li key={ink.id}><button disabled={locked} aria-pressed={user.ink === ink.id} onClick={() => update({ ink: ink.id })}>
              <Avatar ink={ink.id} /><b>{ink.name}</b><small>{locked ? `Level ${ink.level}` : user.ink === ink.id ? 'In use' : 'Unlocked'}</small></button></li>
          );
        })}</ul>
      </section>
      <section>
        <h3>Your name</h3>
        <Form submit="Save name" class="inline" onSubmit={() => update({ displayName: name })}>
          <Field label="Name friends see"><input required maxLength={40} value={name} onInput={(e) => setName(e.currentTarget.value)} /></Field>
        </Form>
        <label class="check"><input type="checkbox" checked={user.onLeaderboards} onChange={(e) => update({ onLeaderboards: e.currentTarget.checked })} />
          Show me on the leaderboard and in friends’ feeds</label>
      </section>
      <section>
        <h3>Light or dark</h3>
        <Choice label="Light or dark, on this device" value={theme} onChange={(t) => { saveTheme(t); setTheme(t); }}
          options={[{ value: 'device', label: 'Match device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
      </section>
      <InstallSection /></Group>
      {methods && (signIn.provider || methods.hasPassword) && <Group title="Sign-in">
      {signIn.provider && <ProviderSignIn provider={signIn.provider} methods={methods} onChange={reloadMethods} />}
      {methods.hasPassword && <section>
        <h3>Password</h3>
        <Form submit="Change password" onSubmit={async () => {
          setMessage('');
          await post('/account/password', { ...passwords, disconnectApps });
          setPasswords({ currentPassword: '', newPassword: '' });
          setMessage(`Password changed. You’ve been signed out on other devices${disconnectApps ? ', and apps and assistants are disconnected' : ''}.`);
        }}>
          <div class="row">
            <Field label="Current password"><input type="password" required autoComplete="current-password" value={passwords.currentPassword} onInput={(e) => setPasswords({ ...passwords, currentPassword: e.currentTarget.value })} /></Field>
            <Field label="New password"><input type="password" required minLength={8} autoComplete="new-password" value={passwords.newPassword} onInput={(e) => setPasswords({ ...passwords, newPassword: e.currentTarget.value })} /></Field>
          </div>
          <label class="check"><input type="checkbox" checked={disconnectApps} onChange={(e) => setDisconnectApps(e.currentTarget.checked)} />
            Also disconnect apps, assistants and the Google Docs extension</label>
          {message && <p role="status">{message}</p>}
        </Form>
      </section>}</Group>}
      <Group title="Connections"><ExtensionSection /><Tokens /></Group>
      <Group title="Your data"><section>
        <h3>Download your writing log</h3>
        <div class="actions">
          <button onClick={async () => download('inkwell.json', 'application/json', JSON.stringify(await get('/export'), null, 2))}>Download everything</button>
          <button onClick={async () => download('inkwell-sessions.csv', 'text/csv', toCsv((await get<{ entries: Record<string, unknown>[] }>('/export')).entries))}>Download sessions as a spreadsheet</button>
        </div>
      </section></Group>
      {user.isAdmin && <Group title="Admin"><Members /></Group>}
    </Page>
  );
}
