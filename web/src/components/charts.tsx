import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DayPoint } from '../../../shared/schemas.ts';
import { addDays, dayAndDate, monthName, num, plural, shortDate } from '../format.ts';

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A tap leaves a value box open, so close it on the next tap elsewhere. A mouse closes it by leaving. */
function useTapAway(ref: { current: HTMLElement | null }, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current!.contains(e.target as Node)) close(); };
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [open]);
}
const unlessTouch = (close: () => void) => (e: PointerEvent) => { if (e.pointerType !== 'touch') close(); };

/** Round axis steps such as 0, 500, 1,000. */
function ticks(max: number): number[] {
  const rough = Math.max(max, 4) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough && Number.isInteger(s))!;
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step);
}
const axisLabel = (n: number, max: number) => (max >= 10_000 && n > 0 ? `${n / 1000}K` : num(n));

interface Tip { x: number; y: number; body: ComponentChildren }
const TipBox = ({ tip, width }: { tip: Tip | null; width: number }) => tip && (
  <div class="tip" role="status" style={{ left: `${Math.min(Math.max(tip.x, 75), width - 75)}px`, top: `${tip.y}px` }}>{tip.body}</div>
);

const DayTable = ({ days, rows }: { days: DayPoint[]; rows?: (d: DayPoint, i: number) => ComponentChildren[] }) => (
  <details class="as-table">
    <summary>Show as a table</summary>
    <div class="table-scroll"><table>
      <thead><tr><th>Day</th><th>Words</th><th>{rows ? 'Total' : 'Daily goal'}</th></tr></thead>
      <tbody>{days.map((d, i) => (
        <tr key={d.date}><td>{dayAndDate(d.date)}</td><td>{num(d.words)}</td>
          {rows ? rows(d, i).map((cell, j) => <td key={j}>{cell}</td>) : <td>{d.target ? num(d.target) : '–'}</td>}</tr>
      )).reverse()}</tbody>
    </table></div>
  </details>
);

/** Words per day, with the daily goal as a dashed line. */
export function DailyBars({ days, height = 190 }: { days: DayPoint[]; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  useTapAway(ref, hover !== null, () => setHover(null));
  const left = 44;
  const top = 20;
  const bottom = height - 24;
  const scale = ticks(Math.max(...days.map((d) => Math.max(d.words, d.target ?? 0))));
  const max = scale.at(-1)!;
  const lastTarget = days.at(-1)?.target;
  // Room beside the bars for the goal's name.
  const right = width - (lastTarget ? 46 : 0);
  const slot = Math.max(0, right - left) / days.length;
  const bar = Math.min(24, Math.max(2, slot - 2));
  const y = (n: number) => bottom - (n / max) * (bottom - top);
  const every = Math.ceil(days.length / Math.max(1, Math.floor((right - left) / 70)));

  // One dashed line for each stretch of days that shares a target.
  const spans: { from: number; to: number; target: number }[] = [];
  days.forEach((d, i) => {
    const last = spans.at(-1);
    if (!d.target) return;
    if (last && last.target === d.target && last.to === i) last.to = i + 1;
    else spans.push({ from: i, to: i + 1, target: d.target });
  });
  const shown = hover === null ? null : days[hover]!;
  const point = (e: { clientX: number; currentTarget: SVGSVGElement }) => {
    const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / slot);
    setHover(i >= 0 && i < days.length ? i : null);
  };

  return (
    <div class="chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`Words per day from ${shortDate(days[0]!.date)} to ${shortDate(days.at(-1)!.date)}`}
          onPointerLeave={unlessTouch(() => setHover(null))} onPointerCancel={() => setHover(null)} onPointerDown={point} onPointerMove={point}>
          {scale.map((n) => (
            <g key={n}><line class={n === 0 ? 'axis' : 'grid'} x1={left} x2={right} y1={y(n) + 0.5} y2={y(n) + 0.5} />
              <text class="tick" x={left - 8} y={y(n) + 4} text-anchor="end">{axisLabel(n, max)}</text></g>
          ))}
          {hover !== null && <rect class="band" x={left + hover * slot} width={slot} y={top} height={bottom - top} />}
          {days.map((d, i) => {
            if (d.words === 0) return null;
            const h = Math.max(2, bottom - y(d.words));
            const r = Math.min(4, bar / 2, h);
            const x = left + i * slot + (slot - bar) / 2;
            return <path key={d.date} class="mark" d={`M${x} ${bottom}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} />;
          })}
          {spans.map((s) => <line key={s.from} class="reference" x1={left + s.from * slot} x2={left + s.to * slot} y1={y(s.target)} y2={y(s.target)} />)}
          {lastTarget && <text class="reference-label" x={right + 6} y={y(lastTarget) - 3}>Goal<tspan x={right + 6} dy="15">{num(lastTarget)}</tspan></text>}
          {days.map((d, i) => i % every === 0 && left + i * slot < right - 36 && (
            <text key={d.date} class="tick" x={left + i * slot} y={height - 6}>{shortDate(d.date)}</text>
          ))}
        </svg>
      )}
      <TipBox width={width} tip={shown && {
        x: left + (hover! + 0.5) * slot, y: y(shown.words) - 8,
        body: <><b>{plural(shown.words, 'word')}</b><br />{dayAndDate(shown.date)}{shown.target ? <><br />Goal {num(shown.target)}</> : null}</>,
      }} />
      <DayTable days={days} />
    </div>
  );
}

/** Total words towards a target, against the steady pace that would finish on time. */
export function PaceChart({ days, target, start, due }: { days: DayPoint[]; target: number; start: string; due: string | null }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  useTapAway(ref, hover !== null, () => setHover(null));
  const height = 260;
  const left = 48;
  const right = 14;
  const top = 24;
  const bottom = height - 26;
  let running = 0;
  const totals = days.map((d) => (running += d.words));
  const end = due ?? days.at(-1)!.date;
  let length = days.length;
  while (addDays(start, length - 1) < end) length++;
  // Day 0 is the moment the goal began, so both lines start from zero.
  const x = (i: number) => left + (i / length) * (width - left - right);
  const scale = ticks(Math.max(target, running));
  const max = scale.at(-1)!;
  const y = (n: number) => bottom - (n / max) * (bottom - top);
  const line = `M${x(0)} ${y(0)}${totals.map((t, i) => `L${x(i + 1)} ${y(t)}`).join('')}`;
  const lastX = x(totals.length);
  const point = (e: { clientX: number; currentTarget: SVGSVGElement }) => {
    const at = (e.clientX - e.currentTarget.getBoundingClientRect().left - left) / (width - left - right);
    setHover(Math.min(totals.length - 1, Math.max(0, Math.round(at * length) - 1)));
  };
  const pace = (i: number) => Math.round((target * (i + 1)) / length);

  return (
    <div class="chart" ref={ref}>
      <ul class="legend"><li><i class="key-line" />Your words</li>{due && <li><i class="key-dash" />Steady pace</li>}</ul>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${num(running)} of ${num(target)} words`}
          onPointerLeave={unlessTouch(() => setHover(null))} onPointerCancel={() => setHover(null)} onPointerDown={point} onPointerMove={point}>
          {scale.map((n) => (
            <g key={n}><line class={n === 0 ? 'axis' : 'grid'} x1={left} x2={width - right} y1={y(n) + 0.5} y2={y(n) + 0.5} />
              <text class="tick" x={left - 8} y={y(n) + 4} text-anchor="end">{axisLabel(n, max)}</text></g>
          ))}
          <line class="target" x1={left} x2={width - right} y1={y(target)} y2={y(target)} />
          <text class="reference-label" x={left + 6} y={y(target) - 6}>Goal {num(target)}</text>
          {due && <line class="reference" x1={x(0)} y1={y(0)} x2={x(length)} y2={y(target)} />}
          <path class="wash" d={`${line}L${lastX} ${bottom}L${x(0)} ${bottom}z`} />
          <path class="line" d={line} />
          {hover !== null && <line class="crosshair" x1={x(hover + 1)} x2={x(hover + 1)} y1={top} y2={bottom} />}
          <circle class="dot" r="5" cx={x((hover ?? totals.length - 1) + 1)} cy={y(totals[hover ?? totals.length - 1]!)} />
          <text class="tick" x={left} y={height - 6}>{shortDate(start)}</text>
          <text class="tick" x={width - right} y={height - 6} text-anchor="end">{shortDate(end)}</text>
        </svg>
      )}
      <TipBox width={width} tip={hover === null ? null : {
        x: x(hover + 1), y: y(totals[hover]!) + 14,
        body: <><b>{plural(totals[hover]!, 'word')}</b><br />{dayAndDate(days[hover]!.date)}{due && <><br />Pace {num(pace(hover))}</>}</>,
      }} />
      <DayTable days={days} rows={(_, i) => [num(totals[i]!)]} />
    </div>
  );
}

/** A year of writing, one square a day, darker for more words. */
export function YearMap({ days }: { days: DayPoint[] }) {
  const [tip, setTip] = useState<(Tip & { date: string }) | null>(null);
  const [box, width] = useWidth();
  useTapAway(box, tip !== null, () => setTip(null));
  const scroller = useRef<HTMLDivElement>(null);
  const offset = (new Date(`${days[0]!.date}T00:00:00Z`).getUTCDay() + 6) % 7;
  // Shades are set by the writer's own busier days, so a slower year still shows its shape.
  const sorted = days.filter((d) => d.words > 0).map((d) => d.words).sort((a, b) => a - b);
  const cut = [0.25, 0.5, 0.8].map((q) => sorted[Math.floor(q * (sorted.length - 1))] ?? 0);
  const shade = (words: number) => (words === 0 ? 0 : 1 + cut.filter((c) => words > c).length);
  const columns = Math.ceil((days.length + offset) / 7);
  // Squares grow to fill a wide page. On a narrow one the year scrolls, starting from today.
  const step = Math.min(21, Math.max(14, Math.floor(width / columns)));
  const size = step - 2;
  const scrolls = columns * step > width;
  useLayoutEffect(() => { scroller.current!.scrollLeft = scroller.current!.scrollWidth; }, [step, scrolls]);
  const months = days.flatMap((d, i) => (d.date.endsWith('-01') ? [{ x: Math.floor((i + offset) / 7) * step, name: monthName(d.date) }] : []));

  return (
    <div class="chart" ref={box}>
      <div class="year" ref={scroller} onPointerLeave={unlessTouch(() => setTip(null))} onPointerCancel={() => setTip(null)}
        {...(scrolls ? { tabIndex: 0, role: 'group', 'aria-label': 'Your year, scrolls sideways' } : {})}>
        <svg width={columns * step} height={7 * step + 20} role="img" aria-label="Words written on each day of the past year">
          {months.map((m) => <text key={m.x} class="tick" x={m.x} y={11}>{m.name}</text>)}
          {days.map((d, i) => {
            const cell = i + offset;
            return (
              <rect key={d.date} class={`shade-${shade(d.words)}`} rx="3" width={size} height={size}
                x={Math.floor(cell / 7) * step} y={18 + (cell % 7) * step}
                onPointerEnter={(e) => {
                  const at = e.currentTarget.getBoundingClientRect();
                  const base = box.current!.getBoundingClientRect();
                  setTip({ date: d.date, x: at.left - base.left + size / 2, y: at.top - base.top - 6, body: <><b>{plural(d.words, 'word')}</b><br />{dayAndDate(d.date)}</> });
                }} />
            );
          })}
        </svg>
      </div>
      <TipBox tip={tip} width={width} />
      <p class="year-key" aria-hidden="true">Less {[0, 1, 2, 3, 4].map((n) => <svg key={n} width="12" height="12"><rect class={`shade-${n}`} width="12" height="12" rx="3" /></svg>)} More</p>
      <DayTable days={days.filter((d) => d.words > 0)} />
    </div>
  );
}

/** A person's name beside a bar. Long ones are cut short, with the whole name on hover. */
export const Name = ({ children }: { children: string }) => <span class="name" title={children}>{children}</span>;

/** Labelled horizontal bars, with the value at the end of each. */
export function Bars({ rows, unit }: { unit?: string | undefined; rows: { key: string | number; label: ComponentChildren; value: number; text: string; dim?: boolean }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul class="bars">
      {unit && <li class="bars-unit">{unit}</li>}
      {rows.map((r) => (
        <li key={r.key} class={r.dim ? 'dim' : ''}>
          <span class="bars-label">{r.label}</span>
          <span class="bars-track">{r.value > 0 && <i style={{ width: `${(r.value / max) * 100}%` }} />}</span>
          <span class="bars-value">{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
