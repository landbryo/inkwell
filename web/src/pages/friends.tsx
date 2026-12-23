import { useState } from 'preact/hooks';
import type { Challenge, ChallengeMode, CheerKind, FeedItem, Invite, LeaderRow, Metric, Rewards } from '../../../shared/schemas.ts';
import { del, post, useApi } from '../api.ts';
import { Bars, Name } from '../components/charts.tsx';
import { Avatar, Choice, Dialog, Empty, Field, Form, Loading, Meter, Page } from '../components/ui.tsx';
import { addDays, dueText, num, score, shortDate, todayIn } from '../format.ts';
import { useGame } from '../game.ts';
import { cheerTargets, winsByDay, type DayOfWins } from '../wins.ts';

const METRICS: { value: Metric; label: string }[] = [
  { value: 'words', label: 'Words' }, { value: 'xp', label: 'XP' }, { value: 'days', label: 'Days written' },
];

/** The unit is named once above the scores, which leaves room on phones for names. */
function Standings({ rows, metric }: { rows: LeaderRow[]; metric: Metric }) {
  const { user } = useGame();
  return <Bars unit={METRICS.find((m) => m.value === metric)!.label} rows={rows.map((r) => ({
    key: r.userId, value: r.score, text: num(r.score), dim: r.userId !== user.id,
    label: <><span class="rank">{r.rank}</span><Avatar ink={r.ink} level={r.level} /><Name>{r.userId === user.id ? 'You' : r.displayName}</Name></>,
  }))} />;
}

function ChallengeCard({ challenge: c, today, onChange }: { challenge: Challenge; today: string; onChange: () => void }) {
  const { celebrate } = useGame();
  const winners = c.rows.filter((r) => r.rank === 1 && r.score > 0);
  const when = c.state === 'upcoming' ? `Starts ${shortDate(c.startDate)}, ends ${shortDate(c.endDate)}`
    : c.state === 'running' ? dueText(today, c.endDate).replace('Due', 'Ends') : `Ended ${shortDate(c.endDate)}`;
  return (
    <li class={`card challenge ${c.state}`}>
      <header><h3>{c.name}</h3><span class="muted">{when}</span></header>
      {c.description && <p>{c.description}</p>}
      {c.mode === 'team' ? (
        <div class="goal-meter"><Meter value={c.total} max={c.teamTarget!} label="Team progress" />
          <span>{num(c.total)} / {score(c.teamTarget!, c.metric)}</span></div>
      ) : c.final && winners.length > 0 && c.rows.length > 1 && (
        <p><mark>{winners.map((w) => w.displayName).join(' and ')} won</mark></p>
      )}
      {c.state === 'ended' && !c.final && <p class="note">{c.closesOn === today
        ? `Forgot to log something? Writing up to ${shortDate(c.endDate)} still counts if you log it today.`
        : `The result is final once ${shortDate(c.closesOn)} is over for everyone in it.`}</p>}
      <Standings rows={c.rows} metric={c.metric} />
      <div class="actions">
        {c.state !== 'ended' && (c.joined
          ? <button class="quiet" onClick={async () => { await post(`/challenges/${c.id}/leave`); onChange(); }}>Leave</button>
          : <button class="primary" onClick={async () => {
            const { rewards } = await post<{ rewards: Rewards }>(`/challenges/${c.id}/join`);
            celebrate(rewards);
            onChange();
          }}>Join</button>)}
        {c.canDelete && <button class="quiet" onClick={async () => {
          if (confirm(`Delete “${c.name}” for everyone?`)) { await del(`/challenges/${c.id}`); onChange(); }
        }}>Delete</button>}
      </div>
    </li>
  );
}

function NewChallenge({ today, onClose, onCreated }: { today: string; onClose: () => void; onCreated: () => void }) {
  const { celebrate } = useGame();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<ChallengeMode>('race');
  const [metric, setMetric] = useState<Metric>('words');
  const [teamTarget, setTeamTarget] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDays(today, 6));
  return (
    <Dialog title="New challenge" onClose={onClose}>
      <Form submit="Start challenge" onSubmit={async () => {
        const { rewards } = await post<{ rewards: Rewards }>('/challenges', {
          name, mode, metric, startDate: start, endDate: end, ...(mode === 'team' ? { teamTarget: Number(teamTarget) } : {}),
        });
        onCreated();
        onClose();
        celebrate(rewards);
      }}>
        <Field label="Name"><input required maxLength={80} value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Weekend word war" /></Field>
        <Choice label="Kind" value={mode} onChange={setMode} options={[{ value: 'race', label: 'Race each other' }, { value: 'team', label: 'Work as a team' }]} />
        <Field label="Score by" hint={metric === 'days' ? 'Fair to slow and fast writers: showing up is what counts.' : metric === 'xp' ? 'Counts writing, editing and finished goals.' : ''}>
          <select value={metric} onChange={(e) => setMetric(e.currentTarget.value as Metric)}>{METRICS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>
        {mode === 'team' && <Field label="Target to reach together"><input required type="number" min={1} value={teamTarget} onInput={(e) => setTeamTarget(e.currentTarget.value)} /></Field>}
        <div class="row pair">
          <Field label="Starts"><input type="date" required min={today} value={start} onInput={(e) => setStart(e.currentTarget.value)} /></Field>
          <Field label="Last day"><input type="date" required min={start} value={end} onInput={(e) => setEnd(e.currentTarget.value)} /></Field>
        </div>
      </Form>
    </Dialog>
  );
}

const CHEERS: { kind: CheerKind; icon: string; label: string }[] = [
  { kind: 'clap', icon: '👏', label: 'Applaud' }, { kind: 'fire', icon: '🔥', label: 'On fire' }, { kind: 'heart', icon: '💜', label: 'Love it' },
];

const WINS_IN_VIEW = 3;
const DAYS_IN_VIEW = 5;

function Wins({ day, today, onChange }: { day: DayOfWins; today: string; onChange: () => void }) {
  const { celebrate } = useGame();
  const [first] = day.items;
  const { mine, displayName, ink, level, date } = first!;
  const when = date === today ? 'today' : shortDate(date);
  const list = (items: FeedItem[]) => <ul class="wins">{items.map((i) => <li key={i.id}>{i.text}</li>)}</ul>;
  const cheer = async (kind: CheerKind) => {
    const { ids, on } = cheerTargets(day, kind);
    for (const id of ids) celebrate((await post<{ rewards: Rewards }>(`/feed/${id}/cheer`, { kind, on })).rewards);
    onChange();
  };
  return (
    <li><Avatar ink={ink} level={level} />
      <div>
        {day.items.length === 1
          ? <p><b>{mine ? 'You' : displayName}</b> {first!.text} <span class="muted">{when}</span></p>
          : <><p><b>{mine ? 'You' : displayName}</b> <span class="muted">{day.items.length} wins {when}</span></p>
            {list(day.items.slice(0, WINS_IN_VIEW))}
            {day.items.length > WINS_IN_VIEW && <details><summary>{day.items.length - WINS_IN_VIEW} more</summary>{list(day.items.slice(WINS_IN_VIEW))}</details>}</>}
        <p class="cheers">{CHEERS.map(({ kind, icon, label }) => mine
          ? day.cheers[kind] > 0 && <span key={kind}>{icon} {day.cheers[kind]}</span>
          : <button key={kind} aria-label={`${label} (${day.cheers[kind]})`} aria-pressed={day.myCheers.includes(kind)} onClick={() => cheer(kind)}>
            {icon}{day.cheers[kind] > 0 && ` ${day.cheers[kind]}`}</button>)}</p>
      </div></li>
  );
}

function Feed({ items, today, onChange }: { items: FeedItem[]; today: string; onChange: () => void }) {
  const [all, setAll] = useState(false);
  const days = winsByDay(items);
  return (
    <>
      <ul class="feed">{(all ? days : days.slice(0, DAYS_IN_VIEW)).map((day) => (
        <Wins key={`${day.items[0]!.userId} ${day.items[0]!.date}`} day={day} today={today} onChange={onChange} />
      ))}</ul>
      {!all && days.length > DAYS_IN_VIEW && <div class="actions"><button class="small" onClick={() => setAll(true)}>Show more</button></div>}
    </>
  );
}

function Invites() {
  const { data, reload } = useApi<Invite[]>('/invites');
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const link = (code: string) => `${location.origin}/join/${code}`;
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(link(code));
      setCopied(code);
    } catch {
      // Browsers only allow copying over https.
      window.prompt('Copy this invite link:', link(code));
    }
  };
  return (
    <section>
      <header class="section-head"><h2>Invite friends</h2>
        <button class="small" onClick={async () => { try { await post<Invite>('/invites'); reload(); } catch (e) { setError((e as Error).message); } }}>Make an invite</button></header>
      {error && <p class="error" role="alert">{error}</p>}
      <p class="muted">Each invite lets one person join, and lasts 14 days. Friends see your words, level and seals, never your titles or notes.</p>
      <ul class="invites">{data?.map((i) => (
        <li key={i.code}><code>{i.code}</code>
          <button class="small" onClick={() => copy(i.code)}>{copied === i.code ? 'Copied' : 'Copy link'}</button>
          <button class="quiet" onClick={async () => { await del(`/invites/${i.code}`); reload(); }}>Cancel</button></li>
      ))}</ul>
    </section>
  );
}

export function Friends() {
  const { signIn } = useGame();
  const [period, setPeriod] = useState<'week' | 'month' | 'all'>('week');
  const [metric, setMetric] = useState<Metric>('words');
  const board = useApi<LeaderRow[]>(`/leaderboard?period=${period}&metric=${metric}`);
  // What the bars were counted in, so the unit never changes before the numbers do.
  const [shown, setShown] = useState<{ rows: LeaderRow[]; metric: Metric }>();
  if (board.data && board.data !== shown?.rows) setShown({ rows: board.data, metric });
  const challenges = useApi<Challenge[]>('/challenges');
  const feed = useApi<FeedItem[]>('/feed?limit=60');
  const today = todayIn(useGame().user.timeZone);
  const [adding, setAdding] = useState(false);
  if (!shown || !challenges.data || !feed.data) return <Loading error={board.error ?? challenges.error ?? feed.error} />;
  return (
    <Page title="Friends">
      <section>
        <header class="section-head wrap"><h2>Leaderboard</h2>
          <div class="filters">
            <Choice label="Period" value={period} onChange={setPeriod} options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'all', label: 'All time' }]} />
            <Choice label="Score by" value={metric} onChange={setMetric} options={METRICS} />
          </div></header>
        <Standings rows={shown.rows} metric={shown.metric} />
      </section>
      <section>
        <header class="section-head"><h2>Challenges</h2><button class="small" onClick={() => setAdding(true)}>New challenge</button></header>
        {challenges.data.length === 0 && <Empty title="No challenges yet">Race to the most words this week, or team up on one big target.</Empty>}
        <ul class="challenges">{challenges.data.map((c) => <ChallengeCard key={c.id} challenge={c} today={today} onChange={challenges.reload} />)}</ul>
      </section>
      <div class="columns">
        <section><h2>Latest wins</h2>
          {feed.data.length > 0 ? <Feed items={feed.data} today={today} onChange={feed.reload} />
            : <Empty title="Quiet so far">Levels, seals and finished goals show up here.</Empty>}</section>
        {signIn.invites && <Invites />}
      </div>
      {adding && <NewChallenge today={today} onClose={() => setAdding(false)} onCreated={challenges.reload} />}
    </Page>
  );
}

