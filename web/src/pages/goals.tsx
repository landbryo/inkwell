import { useState } from 'preact/hooks';
import type { Dashboard, Goal, GoalDetail, Rewards } from '../../../shared/schemas.ts';
import { del, patch, post, useApi } from '../api.ts';
import { DailyBars, PaceChart } from '../components/charts.tsx';
import { GoalCard, isSceneGoal, NewGoal } from '../components/goals.tsx';
import { Empty, Field, Form, Loading, Page } from '../components/ui.tsx';
import { addDays, daysUntil, dueText, num, plural, shortDate } from '../format.ts';
import { useGame } from '../game.ts';
import { navigate } from '../router.ts';

export function Goals() {
  const { data: goals, error, reload } = useApi<Goal[]>('/goals');
  const { data: dash } = useApi<Dashboard>('/dashboard');
  const [adding, setAdding] = useState(false);
  if (!goals || !dash) return <Loading error={error} retry={reload} />;
  const open = goals.filter((g) => g.status === 'active' || (g.status === 'missed' && isSceneGoal(g)));
  const groups = [
    { name: 'Scenes', items: open.filter(isSceneGoal) },
    { name: 'Word counts', items: open.filter((g) => !isSceneGoal(g)) },
    { name: 'Finished', items: goals.filter((g) => g.status === 'done') },
    { name: 'Out of time', items: goals.filter((g) => g.status === 'missed' && !isSceneGoal(g)) },
  ].filter((g) => g.items.length > 0);
  return (
    <Page title="Goals" action={<button class="primary" onClick={() => setAdding(true)}>New goal</button>}>
      {groups.length === 0 && <Empty title="No goals yet">Aim for a scene by Friday, 300 words a day, or 10,000 words by the end of next month.</Empty>}
      {groups.map((group) => (
        <section key={group.name}><h2>{group.name}</h2>
          <ul class="goals wide">{group.items.map((g) => <GoalCard key={g.id} goal={g} today={dash.today} onChange={reload} />)}</ul>
        </section>
      ))}
      {adding && <NewGoal today={dash.today} onClose={() => setAdding(false)} onCreated={reload} />}
    </Page>
  );
}

function paceText(goal: Goal, today: string, days: number): string {
  if (goal.status === 'done') return `You got there on ${shortDate(goal.completedOn!)}.`;
  if (goal.status === 'missed') return `Time ran out ${num(goal.target! - goal.progress)} words short. Move the date to keep going.`;
  const average = goal.progress / Math.max(1, days);
  if (average < 1) return 'Log some writing to see when you’ll finish.';
  const finish = addDays(today, Math.ceil((goal.target! - goal.progress) / average));
  if (daysUntil(today, finish) > 1500) return `You’re averaging ${num(Math.round(average))} words a day.`;
  const when = `At ${num(Math.round(average))} words a day, you’ll finish around ${shortDate(finish)}`;
  if (!goal.dueDate) return `${when}.`;
  const spare = daysUntil(finish, goal.dueDate);
  return spare >= 0 ? `${when}${spare > 0 ? `, ${plural(spare, 'day')} early` : ', right on time'}.`
    : `${when}. Write ${num(goal.neededPerDay!)} a day to make it.`;
}

export function GoalPage({ id }: { id: number }) {
  const { celebrate } = useGame();
  const { data, error, reload } = useApi<GoalDetail>(`/goals/${id}`);
  const { data: dash } = useApi<Dashboard>('/dashboard');
  const [draft, setDraft] = useState<{ title: string; notes: string; target: string; due: string } | null>(null);
  if (!data || !dash) return <Loading error={error} retry={reload} />;
  const { goal, days } = data;
  const scene = isSceneGoal(goal);
  const daily = goal.type === 'daily_words';

  const save = async () => {
    const { goal: next, rewards } = await patch<{ goal: Goal; rewards: Rewards }>(`/goals/${id}`, {
      notes: draft!.notes,
      ...(goal.target !== null ? { target: Number(draft!.target) } : {}),
      ...(daily ? {} : { dueDate: draft!.due || null }),
    });
    celebrate(rewards);
    setDraft(null);
    if (next.id === id) reload();
    else navigate(`/goals/${next.id}`);
  };
  const remove = async () => {
    if (!confirm(daily ? 'Stop this daily goal? You keep the XP you’ve earned.' : 'Remove this goal? You keep any XP you’ve earned.')) return;
    await del(`/goals/${id}`);
    navigate('/goals');
  };

  return (
    <Page title={goal.title}>
      <p class="facts">{[goal.projectTitle, `Started ${shortDate(goal.startDate)}`,
        goal.dueDate && goal.status !== 'done' && dueText(dash.today, goal.dueDate),
        scene && goal.completedOn && `Finished ${shortDate(goal.completedOn)}`].filter(Boolean).join(' · ')}</p>

      {goal.target !== null && days.length > 0 && (
        <section>
          <dl class="figures">
            {daily ? (
              <><div><dt>Today</dt><dd>{num(goal.progress)}<small> of {num(goal.target)}</small></dd></div>
                <div><dt>Days met</dt><dd>{goal.daysHit}<small> of {goal.daysTotal}</small></dd></div></>
            ) : (
              <><div><dt>Written</dt><dd>{num(goal.progress)}<small> of {num(goal.target)}</small></dd></div>
                {goal.neededPerDay !== null && <div><dt>Needed each day</dt><dd>{num(goal.neededPerDay)}</dd></div>}</>
            )}
          </dl>
          {daily ? <DailyBars days={days.slice(-60)} height={230} /> : (
            <><p>{paceText(goal, dash.today, days.length)}</p>
              <PaceChart days={days} target={goal.target} start={goal.startDate} due={goal.dueDate} /></>
          )}
        </section>
      )}

      {draft ? (
        <Form submit="Save changes" onSubmit={save} class="card" secondary={<button type="button" onClick={() => setDraft(null)}>Cancel</button>}>
          {goal.target !== null && <Field label={daily ? 'Words a day' : 'Words in all'} hint={daily ? 'A new target counts from today. Past days keep the old one.' : ''}>
            <input required type="number" min={1} value={draft.target} onInput={(e) => setDraft({ ...draft, target: e.currentTarget.value })} /></Field>}
          {!daily && <Field label="Finish by"><input type="date" min={goal.startDate} value={draft.due} onInput={(e) => setDraft({ ...draft, due: e.currentTarget.value })} /></Field>}
          <Field label="Notes"><textarea rows={6} maxLength={5000} value={draft.notes} onInput={(e) => setDraft({ ...draft, notes: e.currentTarget.value })} /></Field>
        </Form>
      ) : (
        <>
          {goal.notes && <section><h2>Notes</h2><p class="prose">{goal.notes}</p></section>}
          <div class="actions">
            {scene && goal.status !== 'done' && <button class="primary" onClick={async () => {
              const { rewards } = await post<{ rewards: Rewards }>(`/goals/${id}/complete`);
              celebrate(rewards);
              reload();
            }}>Mark as finished</button>}
            {scene && goal.status === 'done' && <button onClick={async () => { await post(`/goals/${id}/reopen`); reload(); }}>Reopen</button>}
            <button onClick={() => setDraft({ title: goal.title, notes: goal.notes, target: String(goal.target ?? ''), due: goal.dueDate ?? '' })}>Edit</button>
            <button class="quiet" onClick={remove}>{daily ? 'Stop this goal' : 'Remove'}</button>
          </div>
        </>
      )}
    </Page>
  );
}
