import { useState } from 'preact/hooks';
import type { Doc } from '../../../shared/schemas.ts';
import { del, post, useApi } from '../api.ts';
import { plural } from '../format.ts';
import { Dialog, Field, Form } from './ui.tsx';

const checked = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function GetExtension({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Get the extension" onClose={onClose}>
      <p>You need Chrome, Edge or a similar browser on a computer. The extension counts the words there and sends Inkwell only the number, never your writing.</p>
      <p><a class="button primary" href="/inkwell-extension.zip" download="inkwell-extension.zip">Download the extension</a></p>
      <ol class="steps">
        <li>Unzip the download, and keep the folder somewhere it won’t be deleted.</li>
        <li>Open <code>chrome://extensions</code> (or <code>edge://extensions</code>) and turn on <b>Developer mode</b>.</li>
        <li>Choose <b>Load unpacked</b> and pick the <b>inkwell-extension</b> folder.</li>
        <li>Come back to this tab, click the Inkwell icon in the browser’s toolbar, and choose <b>Connect</b>. The icon may be inside the puzzle-piece menu.</li>
      </ol>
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
