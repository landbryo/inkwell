import type { Badge, Stats } from '../../../shared/schemas.ts';
import { useApi } from '../api.ts';
import { Bars, DailyBars, YearMap } from '../components/charts.tsx';
import { Empty, Loading, Meter, Page, Seal } from '../components/ui.tsx';
import { minutesText, num, shortDate } from '../format.ts';

export function Progress() {
  const { data: s, error, reload } = useApi<Stats>('/stats');
  const { data: badges } = useApi<Badge[]>('/badges');
  if (!s || !badges) return <Loading error={error} retry={reload} />;
  const earned = badges.filter((b) => b.earnedOn);
  return (
    <Page title="Progress">
      {s.totalWords === 0 ? <Empty title="Your charts start with your first session">Log some writing on the Today page and come back.</Empty> : (
        <>
          <dl class="figures">
            <div><dt>Words written</dt><dd>{num(s.totalWords)}</dd></div>
            <div><dt>Days written</dt><dd>{num(s.writingDays)}</dd></div>
            <div><dt>Average on those days</dt><dd>{num(s.averageOnWritingDays)}</dd></div>
            {s.bestDay && <div><dt>Best day, {shortDate(s.bestDay.date)}</dt><dd>{num(s.bestDay.words)}</dd></div>}
            {s.editMinutes > 0 && <div><dt>Time editing</dt><dd>{minutesText(s.editMinutes)}</dd></div>}
          </dl>
          <section><h2>Your year</h2><YearMap days={s.days} /></section>
          <section><h2>Words a day and your daily goal, last 90 days</h2><DailyBars days={s.days.slice(-90)} height={220} /></section>
          <div class="columns">
            <section><h2>Average words by weekday</h2>
              <Bars rows={s.byWeekday.map((d) => ({ key: d.day, label: d.day, value: d.average, text: num(d.average) }))} /></section>
            <section><h2>Words by project</h2>
              <Bars rows={s.byProject.map((p, i) => ({ key: i, label: p.title, value: p.words, text: num(p.words) }))} /></section>
          </div>
        </>
      )}
      <section><h2>Seals <span class="muted">{earned.length} of {badges.length}</span></h2>
        <ul class="seals">{badges.map((b) => (
          <li key={b.id} class={b.earnedOn ? 'earned' : ''}><Seal mark={b.mark} earned={b.earnedOn !== null} />
            <b>{b.name}</b><small>{b.description}</small>
            {b.earnedOn ? <small>Earned {shortDate(b.earnedOn)}</small>
              : <Meter value={b.value} max={b.target} label={`${num(b.value)} of ${num(b.target)}`} />}</li>
        ))}</ul></section>
    </Page>
  );
}
