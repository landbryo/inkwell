import { useEffect, useState } from 'preact/hooks';
import type { Entry, Project, ProjectDetail, Rewards } from '../../../shared/schemas.ts';
import { get, patch, post } from '../api.ts';
import { addDays, shortDate } from '../format.ts';
import { useGame } from '../game.ts';
import { Choice, Dialog, Field, Form } from './ui.tsx';

const SPRINT_KEY = 'inkwell-sprint-end';

/** A countdown that keeps going if the page is closed, and fills in the minutes when it ends. */
function Sprint({ onDone }: { onDone: (minutes: number) => void }) {
  const [sprint, setSprint] = useState<{ end: number; minutes: number } | null>(() => {
    try { return JSON.parse(localStorage.getItem(SPRINT_KEY) ?? 'null'); } catch { return null; }
  });
  const [now, setNow] = useState(Date.now());
  const save = (next: typeof sprint) => {
    if (next) localStorage.setItem(SPRINT_KEY, JSON.stringify(next));
    else localStorage.removeItem(SPRINT_KEY);
    setNow(Date.now());
    setSprint(next);
  };
  useEffect(() => {
    if (!sprint) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [sprint]);
  const left = sprint ? Math.max(0, Math.ceil((sprint.end - now) / 1000)) : 0;
  useEffect(() => {
    if (sprint && left === 0) { onDone(sprint.minutes); save(null); }
  }, [sprint, left]);

  if (!sprint) {
    return (
      <div class="sprint">
        <span>Sprint</span>
        <div class="sprint-times">{[10, 15, 25].map((m) => (
          <button key={m} type="button" class="small" onClick={() => save({ minutes: m, end: Date.now() + m * 60_000 })}>{m} min</button>
        ))}</div>
      </div>
    );
  }
  return (
    <div class="sprint running">
      <span class="clock" role="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
      <span>Go write. Don’t look back.</span>
      <button type="button" class="small" onClick={() => {
        const done = Math.floor(sprint.minutes - left / 60);
        if (done > 0) onDone(done);
        save(null);
      }}>Stop</button>
    </div>
  );
}

export function LogForm({ projects, lastProjectId, today, onLogged }: { projects: Project[]; lastProjectId: number | undefined; today: string; onLogged: () => void }) {
  const { celebrate } = useGame();
  const [projectId, setProjectId] = useState(String((projects.find((p) => p.id === lastProjectId) ?? projects[0]!).id));
  const [detail, setDetail] = useState<ProjectDetail>();
  const [sceneId, setSceneId] = useState('');
  const [kind, setKind] = useState<'write' | 'edit'>('write');
  const [count, setCount] = useState<'words' | 'total'>('words');
  const [amount, setAmount] = useState('');
  const [minutes, setMinutes] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [sprinted, setSprinted] = useState(false);

  useEffect(() => { setDate(today); }, [today]);
  useEffect(() => {
    void get<ProjectDetail>(`/projects/${projectId}`).then(setDetail, () => undefined);
  }, [projectId]);

  const yesterday = addDays(today, -1);

  const submit = async () => {
    const value = amount === '' ? undefined : Number(amount);
    const { rewards } = await post<{ rewards: Rewards }>('/entries', {
      projectId: Number(projectId), kind, date, note, minutes: Number(minutes || 0),
      ...(sceneId ? { sceneId: Number(sceneId) } : {}),
      ...(value === undefined ? {} : count === 'total' ? { projectTotal: value } : { words: value }),
    });
    setAmount('');
    setMinutes('');
    setNote('');
    setDate(today);
    setSprinted(false);
    celebrate(rewards);
    onLogged();
  };

  return (
    <Form onSubmit={submit} submit={kind === 'write' ? 'Log writing' : 'Log editing'} class="log">
      <div class="log-top">
        <Choice label="What did you do?" value={kind} onChange={setKind}
          options={[{ value: 'write', label: 'I wrote' }, { value: 'edit', label: 'I edited' }]} />
        <Sprint onDone={(m) => { setMinutes(String(m)); setSprinted(true); }} />
      </div>
      {sprinted && <p class="note" role="status">Sprint done! How many words did you get down?</p>}
      <div class="row pair">
        <Field label={count === 'total' ? 'New word total' : kind === 'write' ? 'Words' : 'Words added or cut'}>
          <input class="amount" type="number" inputMode="numeric" value={amount} onInput={(e) => setAmount(e.currentTarget.value)}
            placeholder={count === 'total' ? String(detail?.project.totalWords ?? 0) : kind === 'write' ? '250' : '-40'}
            min={kind === 'write' || count === 'total' ? 0 : undefined} required={kind === 'write' && !minutes} />
        </Field>
        <Field label={kind === 'edit' ? 'Minutes' : 'Minutes (optional)'}>
          <input type="number" inputMode="numeric" min={0} max={1440} value={minutes} onInput={(e) => setMinutes(e.currentTarget.value)} />
        </Field>
      </div>
      <label class="check"><input type="checkbox" checked={count === 'total'} onChange={(e) => setCount(e.currentTarget.checked ? 'total' : 'words')} />
        I only know the project’s new total</label>
      <div class="row">
        <Field label="Project">
          <select value={projectId} onChange={(e) => { setProjectId(e.currentTarget.value); setSceneId(''); }}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
        <Field label="Scene (optional)">
          <select value={sceneId} onChange={(e) => setSceneId(e.currentTarget.value)}>
            <option value="">No scene</option>
            {detail?.scenes.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </Field>
      </div>
      <div class="log-day">
        <Choice label="Which day was it?" value={date} onChange={setDate} options={[
          { value: today, label: 'Today' }, { value: yesterday, label: 'Yesterday' },
          ...(date && date !== today && date !== yesterday ? [{ value: date, label: shortDate(date) }] : []),
        ]} />
        <details>
          <summary>Note or date</summary>
          <div class="row">
            <Field label="Day"><input type="date" max={today} required value={date} onInput={(e) => setDate(e.currentTarget.value)} /></Field>
            <Field label="Note"><input maxLength={500} value={note} onInput={(e) => setNote(e.currentTarget.value)} /></Field>
          </div>
        </details>
      </div>
    </Form>
  );
}

/** Corrects a session that's already logged. */
export function EditEntry({ entry, today, onClose, onSaved }: { entry: Entry; today: string; onClose: () => void; onSaved: () => void }) {
  const { celebrate } = useGame();
  const [projects, setProjects] = useState<Project[]>();
  const [detail, setDetail] = useState<ProjectDetail>();
  const [f, setF] = useState({
    projectId: String(entry.projectId), sceneId: String(entry.sceneId ?? ''), words: String(entry.words), minutes: String(entry.minutes),
    date: entry.date, note: entry.note,
  });
  const [kind, setKind] = useState(entry.kind);
  const set = (key: keyof typeof f) => (e: { currentTarget: { value: string } }) => setF({ ...f, [key]: e.currentTarget.value });
  useEffect(() => { void get<Project[]>('/projects').then(setProjects, () => undefined); }, []);
  useEffect(() => {
    setDetail(undefined);
    void get<ProjectDetail>(`/projects/${f.projectId}`).then(setDetail, () => undefined);
  }, [f.projectId]);

  const save = async () => {
    const { rewards } = await patch<{ rewards: Rewards }>(`/entries/${entry.id}`, {
      projectId: Number(f.projectId), sceneId: f.sceneId ? Number(f.sceneId) : null, kind,
      words: Number(f.words || 0), minutes: Number(f.minutes || 0), date: f.date, note: f.note,
    });
    onSaved();
    onClose();
    celebrate(rewards);
  };
  return (
    <Dialog title="Edit session" onClose={onClose}>
      <Form submit="Save changes" onSubmit={save}>
        <Choice label="What did you do?" value={kind} onChange={setKind} options={[{ value: 'write', label: 'I wrote' }, { value: 'edit', label: 'I edited' }]} />
        <div class="row pair">
          <Field label={kind === 'write' ? 'Words' : 'Words added or cut'}>
            <input type="number" min={kind === 'write' ? 0 : undefined} value={f.words} onInput={set('words')} /></Field>
          <Field label="Minutes"><input type="number" inputMode="numeric" min={0} max={1440} value={f.minutes} onInput={set('minutes')} /></Field>
        </div>
        <Field label="Project">
          <select value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.currentTarget.value, sceneId: '' })}>
            {(projects ?? [{ id: entry.projectId, title: entry.projectTitle }]).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
        <Field label="Scene (optional)">
          <select value={f.sceneId} onChange={set('sceneId')}>
            <option value="">No scene</option>
            {(detail?.scenes ?? (f.sceneId ? [{ id: entry.sceneId!, title: entry.sceneTitle! }] : []))
              .map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </Field>
        <Field label="Day"><input type="date" required max={today} value={f.date} onInput={set('date')} /></Field>
        <Field label="Note (optional)"><input maxLength={500} value={f.note} onInput={set('note')} /></Field>
      </Form>
    </Dialog>
  );
}
