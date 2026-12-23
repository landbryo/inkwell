import { useState } from 'preact/hooks';
import type { Dashboard, GoalType, Project, ProjectDetail, Rewards, Scene, SceneStatus } from '../../../shared/schemas.ts';
import { del, patch, post, useApi } from '../api.ts';
import { LinkedDocs } from '../components/docs.tsx';
import { NewGoal } from '../components/goals.tsx';
import { Dialog, Empty, Field, Form, Loading, Meter, Page, useDraft } from '../components/ui.tsx';
import { num, plural, shortDate } from '../format.ts';
import { useGame } from '../game.ts';
import { navigate } from '../router.ts';

const STATUSES: { value: SceneStatus; label: string }[] = [
  { value: 'idea', label: 'Idea' }, { value: 'writing', label: 'Writing' }, { value: 'drafted', label: 'Drafted' },
  { value: 'editing', label: 'Editing' }, { value: 'done', label: 'Done' },
];

function ProjectForm({ project, onDone }: { project?: Project; onDone: (p: Project) => void }) {
  const [title, setTitle] = useState(project?.title ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [starting, setStarting] = useState(String(project?.startingWords || ''));
  return (
    <Form submit={project ? 'Save changes' : 'Create project'} onSubmit={async () => {
      const body = { title, description, startingWords: Number(starting || 0) };
      onDone(project ? await patch<Project>(`/projects/${project.id}`, body) : await post<Project>('/projects', body));
    }}>
      <Field label="Name"><input required maxLength={120} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></Field>
      <Field label="What’s it about? (optional)"><textarea rows={3} maxLength={5000} value={description} onInput={(e) => setDescription(e.currentTarget.value)} /></Field>
      <Field label="Words written before Inkwell" hint="Counts towards the project’s total, but earns no XP.">
        <input type="number" inputMode="numeric" min={0} value={starting} onInput={(e) => setStarting(e.currentTarget.value)} /></Field>
    </Form>
  );
}

export function Projects() {
  const { data, error, reload } = useApi<Project[]>('/projects');
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading error={error} retry={reload} />;
  const label = { active: '', finished: 'Finished', archived: 'Archived' };
  return (
    <Page title="Projects" action={<button class="primary" onClick={() => setAdding(true)}>New project</button>}>
      {data.length === 0 && <Empty title="Nothing here yet">Add the novel, story or script you’re working on.</Empty>}
      <ul class="projects">{data.map((p) => (
        <li key={p.id} class={p.status}><a href={`/projects/${p.id}`}>
          <h2>{p.title}</h2>
          <p><b>{num(p.totalWords)}</b> words</p>
          {p.sceneCount > 0 && <Meter value={p.scenesDrafted} max={p.sceneCount} label="Scenes drafted" />}
          <p class="muted">{p.sceneCount > 0 ? `${p.scenesDrafted} of ${plural(p.sceneCount, 'scene')} drafted` : 'No scenes yet'}</p>
          <p class="muted">{[label[p.status], p.lastLoggedOn ? `Last worked on ${shortDate(p.lastLoggedOn)}` : 'Nothing logged yet'].filter(Boolean).join(' · ')}</p>
        </a></li>
      ))}</ul>
      {adding && <Dialog title="New project" onClose={() => setAdding(false)}><ProjectForm onDone={(p) => navigate(`/projects/${p.id}`)} /></Dialog>}
    </Page>
  );
}

function SceneRow({ scene, index, count, onChange, onGoal }: {
  scene: Scene; index: number; count: number; onChange: () => void; onGoal: (type: GoalType) => void;
}) {
  const { celebrate } = useGame();
  const [title, setTitle] = useDraft(scene.title);
  const [notes, setNotes] = useDraft(scene.notes);
  const update = async (change: object) => {
    const { rewards } = await patch<{ rewards: Rewards }>(`/scenes/${scene.id}`, change);
    celebrate(rewards);
    onChange();
  };
  const finished = scene.status === 'drafted' || scene.status === 'editing' || scene.status === 'done';
  return (
    <li class="scene">
      <details>
        <summary>
          <span class="scene-number">{index + 1}</span>
          <span class="scene-title">{scene.title}{scene.notes && <small>{scene.notes}</small>}</span>
          <span class="muted">{scene.words !== 0 && plural(scene.words, 'word')}</span>
          <span class={`status ${scene.status}`}>{STATUSES.find((s) => s.value === scene.status)!.label}</span>
        </summary>
        <Form submit="Save scene" onSubmit={() => update({ title, notes })} secondary={<>
          <button type="button" onClick={() => onGoal(finished ? 'scene_edit' : 'scene_write')}>{finished ? 'Set an editing goal' : 'Set a writing goal'}</button>
          <button type="button" class="quiet" disabled={index === 0} onClick={() => update({ position: index })}>Move up</button>
          <button type="button" class="quiet" disabled={index === count - 1} onClick={() => update({ position: index + 2 })}>Move down</button>
          <button type="button" class="quiet" onClick={async () => {
            if (confirm(`Delete “${scene.title}” and its notes? Words you logged stay with the project.`)) { await del(`/scenes/${scene.id}`); onChange(); }
          }}>Delete</button></>}>
          <div class="row">
            <Field label="Title"><input required maxLength={120} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></Field>
            <Field label="Status"><select value={scene.status} onChange={(e) => update({ status: e.currentTarget.value })}>
              {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
          </div>
          <Field label="Notes"><textarea rows={5} maxLength={5000} value={notes} onInput={(e) => setNotes(e.currentTarget.value)} /></Field>
        </Form>
      </details>
    </li>
  );
}

export function ProjectPage({ id }: { id: number }) {
  const { data, error, reload } = useApi<ProjectDetail>(`/projects/${id}`);
  const { data: dash } = useApi<Dashboard>('/dashboard');
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState<{ scene: Scene; type: GoalType } | null>(null);
  if (!data || !dash) return <Loading error={error} retry={reload} />;
  const { project, scenes } = data;
  const setStatus = async (status: Project['status']) => { await patch(`/projects/${id}`, { status }); reload(); };
  return (
    <Page title={project.title} action={<button onClick={() => setEditing(true)}>Edit</button>}>
      {project.description && <p class="prose">{project.description}</p>}
      <dl class="figures">
        <div><dt>Words</dt><dd>{num(project.totalWords)}</dd></div>
        <div><dt>Scenes drafted</dt><dd>{project.scenesDrafted}<small> of {project.sceneCount}</small></dd></div>
      </dl>
      <section>
        <h2>Scenes</h2>
        {scenes.length === 0 && <Empty title="No scenes yet">Break the story into scenes, then set a goal to write each one.</Empty>}
        <ol class="scenes">{scenes.map((s, i) => (
          <SceneRow key={s.id} scene={s} index={i} count={scenes.length} onChange={reload} onGoal={(type) => setGoal({ scene: s, type })} />
        ))}</ol>
        <Form submit="Add scene" class="inline" onSubmit={async () => { await post(`/projects/${id}/scenes`, { title }); setTitle(''); reload(); }}>
          <Field label="New scene"><input required maxLength={120} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></Field>
        </Form>
      </section>
      <LinkedDocs projectId={id} onChange={reload} />
      <div class="actions">
        {project.status === 'active'
          ? <><button onClick={() => setStatus('finished')}>Mark as finished</button><button class="quiet" onClick={() => setStatus('archived')}>Archive</button></>
          : <button onClick={() => setStatus('active')}>Work on this again</button>}
      </div>
      {editing && <Dialog title="Edit project" onClose={() => setEditing(false)}><ProjectForm project={project} onDone={() => { setEditing(false); reload(); }} /></Dialog>}
      {goal && <NewGoal today={dash.today} scene={{ projectId: id, id: goal.scene.id, type: goal.type }} onClose={() => setGoal(null)} onCreated={() => navigate('/goals')} />}
    </Page>
  );
}
