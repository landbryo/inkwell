import { useEffect, useState } from 'preact/hooks';
import type { Goal, GoalType, Project, ProjectDetail, Rewards } from '../../../shared/schemas.ts';
import { get, post } from '../api.ts';
import { daysUntil, dueText, num, plural, shortDate } from '../format.ts';
import { useGame } from '../game.ts';
import { Dialog, Field, Form, Meter } from './ui.tsx';

export const isSceneGoal = (g: { type: GoalType }) => g.type === 'scene_write' || g.type === 'scene_edit';

export function GoalCard({ goal, today, onChange }: { goal: Goal; today: string; onChange: () => void }) {
  const { celebrate } = useGame();
  const [error, setError] = useState('');
  const scene = isSceneGoal(goal);
  const finish = async () => {
    try {
      const { rewards } = await post<{ rewards: Rewards }>(`/goals/${goal.id}/complete`);
      celebrate(rewards);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const facts: string[] = [];
  if (goal.projectTitle) facts.push(goal.projectTitle);
  if (goal.type === 'daily_words') {
    if (goal.daysTotal > 0) facts.push(`Met ${goal.daysHit} of ${plural(goal.daysTotal, 'day')}`);
  } else if (goal.status === 'done') {
    facts.push(`Finished ${shortDate(goal.completedOn!)}`);
  } else if (goal.dueDate) {
    facts.push(goal.status === 'missed' && !scene ? `Ended ${shortDate(goal.dueDate)}` : dueText(today, goal.dueDate));
  }
  if (goal.neededPerDay !== null && goal.status === 'active') facts.push(`${num(goal.neededPerDay)} a day to finish on time`);
  const urgent = goal.status === 'missed' || (goal.status === 'active' && goal.dueDate !== null && daysUntil(today, goal.dueDate) <= 1);

  return (
    <li class={`goal ${goal.status}`}>
      {scene && (goal.status === 'done'
        ? <span class="tick-box done" aria-label="Finished">✓</span>
        : <button class="tick-box" aria-label={`Finish: ${goal.title}`} title="Mark as finished" onClick={finish} />)}
      <div class="goal-main">
        <a class="goal-title" href={`/goals/${goal.id}`}>{goal.title}</a>
        {goal.target !== null && (
          <div class="goal-meter">
            <Meter value={goal.progress} max={goal.target} label={goal.title} />
            <span>{num(goal.progress)} / {num(goal.target)}{goal.type === 'daily_words' ? ' today' : ''}</span>
          </div>
        )}
        {facts.length > 0 && <p class={urgent ? 'facts urgent' : 'facts'}>{facts.join(' · ')}</p>}
        {goal.notes && <p class="goal-notes">{goal.notes}</p>}
        {error && <p class="error" role="alert">{error}</p>}
      </div>
    </li>
  );
}

const KINDS: { type: GoalType; name: string; hint: string }[] = [
  { type: 'scene_write', name: 'Write a scene', hint: 'With notes and a date' },
  { type: 'scene_edit', name: 'Edit a scene', hint: 'With notes and a date' },
  { type: 'daily_words', name: 'Words every day', hint: 'A daily habit' },
  { type: 'total_words', name: 'Words by a date', hint: 'Like 10,000 by June' },
];

export function NewGoal({ today, onClose, onCreated, scene }: {
  today: string; onClose: () => void; onCreated: () => void; scene?: { projectId: number; id: number; type: GoalType };
}) {
  const [type, setType] = useState<GoalType>(scene?.type ?? 'scene_write');
  const [projects, setProjects] = useState<Project[]>();
  const [detail, setDetail] = useState<ProjectDetail>();
  const [projectId, setProjectId] = useState(scene ? String(scene.projectId) : '');
  const [sceneId, setSceneId] = useState(scene ? String(scene.id) : 'new');
  const [sceneTitle, setSceneTitle] = useState('');
  const [target, setTarget] = useState('');
  const [due, setDue] = useState('');
  const [notes, setNotes] = useState('');
  const isScene = type === 'scene_write' || type === 'scene_edit';

  useEffect(() => {
    void get<Project[]>('/projects').then((all) => setProjects(all.filter((p) => p.status === 'active')), () => setProjects([]));
  }, []);
  useEffect(() => {
    if (isScene && !projectId && projects?.[0]) setProjectId(String(projects[0].id));
  }, [isScene, projects, projectId]);
  useEffect(() => {
    setDetail(undefined);
    if (projectId) void get<ProjectDetail>(`/projects/${projectId}`).then(setDetail, () => undefined);
  }, [projectId]);

  const create = async () => {
    await post('/goals', {
      type, notes,
      ...(projectId ? { projectId: Number(projectId) } : {}),
      ...(isScene ? (sceneId === 'new' ? { sceneTitle } : { sceneId: Number(sceneId) }) : { target: Number(target) }),
      ...(due && type !== 'daily_words' ? { dueDate: due } : {}),
    });
    onCreated();
    onClose();
  };

  return (
    <Dialog title="New goal" onClose={onClose}>
      <Form onSubmit={create} submit="Set this goal">
        <fieldset class="kinds"><legend class="sr">Kind of goal</legend>
          {KINDS.map((k) => (
            <label key={k.type}><input type="radio" name="kind" checked={type === k.type}
              onChange={() => { setType(k.type); if (!k.type.startsWith('scene')) setProjectId(''); }} />
              <span><b>{k.name}</b><small>{k.hint}</small></span></label>
          ))}
        </fieldset>
        {isScene && projects?.length === 0
          ? <p>Scenes live in a project. <a href="/projects" onClick={onClose}>Create a project first</a>.</p>
          : (
            <Field label="Project">
              <select value={projectId} onChange={(e) => { setProjectId(e.currentTarget.value); setSceneId('new'); }}>
                {!isScene && <option value="">All my writing</option>}
                {projects?.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </Field>
          )}
        {isScene ? (
          <>
            <Field label="Scene">
              <select value={sceneId} onChange={(e) => setSceneId(e.currentTarget.value)}>
                <option value="new">A new scene…</option>
                {detail?.scenes.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </select>
            </Field>
            {sceneId === 'new' && (
              <Field label="Name the new scene">
                <input required maxLength={120} value={sceneTitle} onInput={(e) => setSceneTitle(e.currentTarget.value)} placeholder="The rooftop chase" />
              </Field>
            )}
          </>
        ) : (
          <Field label={type === 'daily_words' ? 'Words a day' : 'Words in all'}>
            <input required type="number" inputMode="numeric" min={1} max={10000000} value={target} onInput={(e) => setTarget(e.currentTarget.value)}
              placeholder={type === 'daily_words' ? '300' : '10000'} />
          </Field>
        )}
        {type !== 'daily_words' && (
          <Field label={isScene ? 'Finish by (optional)' : 'Finish by'}>
            <input type="date" min={today} required={!isScene} value={due} onInput={(e) => setDue(e.currentTarget.value)} />
          </Field>
        )}
        <Field label="Notes (optional)">
          <textarea rows={3} maxLength={5000} value={notes} onInput={(e) => setNotes(e.currentTarget.value)}
            placeholder={isScene ? 'What needs to happen? Who’s there?' : ''} />
        </Field>
      </Form>
    </Dialog>
  );
}
