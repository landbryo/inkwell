import { useEffect, useState } from 'preact/hooks';
import type { Project, ProjectDetail, Rewards } from '../../../shared/schemas.ts';
import { get, post } from '../api.ts';
import { useGame } from '../game.ts';
import { Choice, Field, Form } from './ui.tsx';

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
        <span>Writing sprint</span>
        {[10, 15, 25].map((m) => (
          <button key={m} type="button" class="small" onClick={() => save({ minutes: m, end: Date.now() + m * 60_000 })}>{m} min</button>
        ))}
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
      <div class="row">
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
      <details>
        <summary>Add a note or change the day</summary>
        <div class="row">
          <Field label="Day"><input type="date" max={today} required value={date} onInput={(e) => setDate(e.currentTarget.value)} /></Field>
          <Field label="Note"><input maxLength={500} value={note} onInput={(e) => setNote(e.currentTarget.value)} /></Field>
        </div>
      </details>
    </Form>
  );
}
