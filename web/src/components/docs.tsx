import { useState } from 'preact/hooks';
import type { Doc, Entry, Rewards } from '../../../shared/schemas.ts';
import { del, post, useApi } from '../api.ts';
import { num, plural } from '../format.ts';
import { useGame } from '../game.ts';
import { Dialog, Field, Form } from './ui.tsx';

// Not listed in the store's search, so this link is the way to find it.
const STORE = 'https://chromewebstore.google.com/detail/inkwell-for-google-docs/aeaelhpedcclldiojfloeapfhgjlchch';

const checked = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function GetExtension({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Get the extension" onClose={onClose}>
      <p>You need Chrome, Edge or a similar browser on a computer. The extension counts the words there and sends Inkwell only the number, never your writing.</p>
      <p><a class="button primary" href={STORE} target="_blank" rel="noreferrer">Get it from the Chrome Web Store</a></p>
      <ol class="steps">
        <li>Add it to your browser. Edge may first ask you to allow extensions from other stores.</li>
        <li>Come back to this tab, click the Inkwell icon in the browser’s toolbar, and choose <b>Connect</b>. The icon may be inside the puzzle-piece menu.</li>
        <li>Open a project and paste the link to your Google Doc under <b>Google Docs</b>, if you haven’t yet.</li>
      </ol>
    </Dialog>
  );
}

/** For Settings, where it can always be found. */
export function ExtensionSection() {
  const [installing, setInstalling] = useState(false);
  return (
    <section>
      <h3>Google Docs extension</h3>
      <p>Write in Google Docs on a computer and have your words logged for you. Link your docs on a <a href="/projects">project’s page</a>.</p>
      <div class="actions"><button onClick={() => setInstalling(true)}>Get the extension</button></div>
      {installing && <GetExtension onClose={() => setInstalling(false)} />}
    </section>
  );
}

const DISMISSED = 'inkwell-extension-dismissed';

/** A reminder on computers, until the extension is connected or this is sent away. */
export function ExtensionHint() {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED) !== null);
  const [installing, setInstalling] = useState(false);
  // Phones and tablets can't install it.
  if (dismissed || !matchMedia('(hover: hover) and (pointer: fine)').matches) return null;
  return (
    <aside class="hint card">
      <p><b>Do you write in Google Docs?</b><br />Add the browser extension and your words are logged for you.</p>
      <div class="actions">
        <button class="primary small" onClick={() => setInstalling(true)}>Get the extension</button>
        <button class="quiet small" onClick={() => { localStorage.setItem(DISMISSED, '1'); setDismissed(true); }}>Not now</button>
      </div>
      {installing && <GetExtension onClose={() => setInstalling(false)} />}
    </aside>
  );
}

/** For words typed before midnight that the extension only counted the next day. */
export function MoveToYesterday({ entry, onClose, onMoved }: { entry: Entry; onClose: () => void; onMoved: () => void }) {
  const { celebrate } = useGame();
  const [words, setWords] = useState('');
  return (
    <Dialog title="Move words to yesterday" onClose={onClose}>
      <p>The extension puts words on the day it counts them, so late-night writing can land on the next day. Today’s count for {entry.projectTitle} is {plural(entry.words, 'word')}.</p>
      <Form submit="Move to yesterday" onSubmit={async () => {
        const { rewards } = await post<{ rewards: Rewards }>(`/entries/${entry.id}/move`, { words: Number(words) });
        onMoved();
        onClose();
        celebrate(rewards);
      }}>
        <Field label="How many did you write yesterday?">
          <input type="number" inputMode="numeric" required min={1} max={entry.words} placeholder={num(entry.words)} value={words} onInput={(e) => setWords(e.currentTarget.value)} /></Field>
      </Form>
    </Dialog>
  );
}

export function LinkedDocs({ projectId, onChange }: { projectId: number; onChange: () => void }) {
  const { data, error, reload } = useApi<Doc[]>('/docs');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [installing, setInstalling] = useState(false);
  const docs = data?.filter((d) => d.projectId === projectId) ?? [];
  return (
    <section>
      <h2>Google Docs</h2>
      <p>Write in Google Docs and have your words logged for you. Link your story here, then add the Inkwell extension to your browser.</p>
      {error && <p class="error" role="alert">{error}</p>}
      {docs.length > 0 && <ul class="list">{docs.map((d) => (
        <li key={d.id}>
          <span><a href={`https://docs.google.com/document/d/${d.googleId}/edit`} target="_blank" rel="noreferrer">{d.name || 'Google Doc'}</a>{' '}
            <span class="muted">{d.checkedAt
              ? `${plural(d.words ?? 0, 'word')} · Counted ${checked.format(new Date(d.checkedAt))}`
              : 'Waiting for the extension’s first count'}</span></span>
          <button class="quiet" onClick={async () => {
            if (confirm('Stop counting this doc? Words already logged from it stay.')) { await del(`/docs/${d.id}`); reload(); onChange(); }
          }}>Unlink</button>
        </li>
      ))}</ul>}
      <Form submit="Link doc" secondary={<button type="button" onClick={() => setInstalling(true)}>Get the extension</button>} onSubmit={async () => {
        await post(`/projects/${projectId}/docs`, { url, name });
        setUrl('');
        setName('');
        reload();
      }}>
        <div class="row">
          <Field label="Link to the doc"><input required type="url" maxLength={2000} placeholder="https://docs.google.com/document/d/…" value={url} onInput={(e) => setUrl(e.currentTarget.value)} /></Field>
          <Field label="Name (optional)"><input maxLength={120} placeholder="Part one" value={name} onInput={(e) => setName(e.currentTarget.value)} /></Field>
        </div>
      </Form>
      {installing && <GetExtension onClose={() => setInstalling(false)} />}
    </section>
  );
}
