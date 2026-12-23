import { useState } from 'preact/hooks';
import type { Dashboard, Entry, Project } from '../../../shared/schemas.ts';
import { del, post, useApi } from '../api.ts';
import { Bars, DailyBars, Name } from '../components/charts.tsx';
import { ExtensionHint, MoveToYesterday } from '../components/docs.tsx';
import { GoalCard, NewGoal } from '../components/goals.tsx';
import { InstallHint } from '../components/install.tsx';
import { EditEntry, LogForm } from '../components/log.tsx';
import { Avatar, Bottle, Empty, Field, Form, LevelBar, Loading, Menu, Page } from '../components/ui.tsx';
import { longDate, minutesText, num, plural, score, shortDate, weekdayLetter } from '../format.ts';
import { useGame } from '../game.ts';

function FirstProject({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [starting, setStarting] = useState('');
  return (
    <Form submit="Start writing" onSubmit={async () => {
      await post<Project>('/projects', { title, startingWords: Number(starting || 0) });
      onCreated();
    }}>
      <h2>What are you writing?</h2>
      <Field label="Project name"><input required maxLength={120} value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="A novel, a short story, anything" /></Field>
      <Field label="Words written so far (optional)"><input type="number" inputMode="numeric" min={0} value={starting} onInput={(e) => setStarting(e.currentTarget.value)} /></Field>
    </Form>
  );
}

function streakText({ streak }: Dashboard): string {
  if (streak.current === 0) return 'Log anything today to start a streak.';
  if (!streak.wroteToday) return `Write today to make it ${streak.current + 1}.${streak.restAvailable ? ' You have a rest day if you need it.' : ''}`;
  return streak.restAvailable ? 'You can miss one day and keep it.' : 'Rest day used. Write tomorrow to keep it going.';
}

export function Today() {
  const { user } = useGame();
  const { data: d, error, reload } = useApi<Dashboard>('/dashboard');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [moving, setMoving] = useState<Entry | null>(null);
  if (!d) return <Loading error={error} retry={reload} />;

  const target = d.dailyTarget;
  const left = target === null ? 0 : Math.max(0, target - d.wordsToday);
  const open = d.challenges.filter((c) => c.state !== 'upcoming' && !c.final && c.joined);

  return (
    <Page title={longDate(d.today)}>
      <section class="hero card">
        <div class="hero-bottle">
          <Bottle fill={target ? d.wordsToday / target : d.wordsToday > 0 ? 1 : 0}
            label={target ? `${d.wordsToday} of ${target} words today` : `${d.wordsToday} words today`} />
          <div>
            <p class="count">{num(d.wordsToday)}</p>
            <p>{target === null ? 'words today'
              : left > 0 ? <>of {num(target)} words. <b>{num(left)} to go.</b></>
              : <mark>Daily goal reached</mark>}</p>
            {target === null && d.projects.length > 0 && <button class="small" onClick={() => setAdding(true)}>Set a daily goal</button>}
          </div>
        </div>
        <div class="hero-log">
          {d.projects.length > 0
            ? <LogForm projects={d.projects} lastProjectId={d.recent[0]?.projectId} today={d.today} onLogged={reload} />
            : <FirstProject onCreated={reload} />}
        </div>
        <div class="hero-foot">
          <div class="streak">
            <p><strong>{d.streak.current > 0 ? `${num(d.streak.current)}-day streak` : 'No streak yet'}</strong> <span class="muted">{streakText(d)}</span></p>
            <ol class="week">
              {d.week.map((day) => (
                <li key={day.date} class={`${day.wrote ? 'wrote' : ''} ${day.date === d.today ? 'today' : ''}`}
                  title={`${shortDate(day.date)}: ${plural(day.words, 'word')}`}>
                  <svg viewBox="0 0 24 30" aria-hidden="true"><path d="M12 2C15 9 21 13 21 19.5a9 9 0 0 1-18 0C3 13 9 9 12 2z" /></svg>
                  <span>{weekdayLetter(day.date)}</span><span class="sr">{day.wrote ? 'wrote' : 'nothing logged'}</span>
                </li>
              ))}
            </ol>
          </div>
          <LevelBar level={d.level} />
        </div>
      </section>

      {d.projects.length > 0 && !d.extensionConnected && <ExtensionHint />}

      <div class="columns">
        <section>
          <header class="section-head"><h2>Goals</h2><button class="small" onClick={() => setAdding(true)}>New goal</button></header>
          {d.goals.length > 0
            ? <ul class="goals">{d.goals.map((g) => <GoalCard key={g.id} goal={g} today={d.today} onChange={reload} />)}</ul>
            : <Empty title="No goals yet">Pick a scene to finish or a number of words to hit.</Empty>}
        </section>
        {/* Only phones show this, and there the columns are stacked. */}
        {d.projects.length > 0 && <InstallHint />}
        <section>
          <header class="section-head"><h2>This week</h2><a href="/friends">All friends</a></header>
          {d.leaderboard.length > 1
            ? <Bars rows={d.leaderboard.slice(0, 6).map((r) => ({
              key: r.userId, value: r.score, text: num(r.score), dim: r.userId !== user.id,
              label: <><Avatar ink={r.ink} level={r.level} /><Name>{r.userId === user.id ? 'You' : r.displayName}</Name></>,
            }))} />
            : <Empty title="It’s just you so far"><a href="/friends">Invite a friend</a> and see who writes more this week.</Empty>}
          {open.map((c) => {
            const mine = c.rows.find((r) => r.userId === user.id)!;
            return (
              <a key={c.id} class="challenge-line" href="/friends"><b>{c.name}</b>
                <span>{c.mode === 'team' ? `${num(c.total)} of ${score(c.teamTarget!, c.metric)} together` : `You’re #${mine.rank} of ${c.rows.length}`}{c.state === 'ended' ? '. It’s over, but late writing still counts today' : `, ends ${shortDate(c.endDate)}`}</span></a>
            );
          })}
        </section>
      </div>

      <section>
        <h2>Last 30 days</h2>
        <DailyBars days={d.days} />
      </section>

      {d.recent.length > 0 && (
        <section>
          <h2>Recent sessions</h2>
          <ul class="entries">{d.recent.map((e) => (
            <li key={e.id}>
              <span class="entry-words">{e.words !== 0 ? `${e.kind === 'edit' && e.words > 0 ? '+' : ''}${plural(e.words, 'word')}` : minutesText(e.minutes)}</span>
              <span>{e.kind === 'edit' ? 'Edited ' : ''}{e.sceneTitle ? `${e.sceneTitle}, ` : ''}{e.projectTitle}{e.note && <small>{e.note}</small>}
                {e.docId !== null && e.kind === 'write' && e.date === d.today
                  && <button class="link" onClick={() => setMoving(e)}>Wrote some of this yesterday?</button>}</span>
              <span class="muted">{e.date === d.today ? 'Today' : shortDate(e.date)}</span>
              <Menu label={`Edit or remove this session in ${e.projectTitle}`} items={[
                { name: 'Edit', onSelect: () => setEditing(e) },
                { name: 'Remove', onSelect: async () => {
                  if (confirm('Remove this session? Its words and XP go too.')) { await del(`/entries/${e.id}`); reload(); }
                } },
              ]} />
            </li>
          ))}</ul>
        </section>
      )}
      {editing && <EditEntry entry={editing} today={d.today} onClose={() => setEditing(null)} onSaved={reload} />}
      {moving && <MoveToYesterday entry={moving} onClose={() => setMoving(null)} onMoved={reload} />}
      {adding && <NewGoal today={d.today} onClose={() => setAdding(false)} onCreated={reload} />}
    </Page>
  );
}
