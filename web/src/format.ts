import type { Metric } from '../../shared/schemas.ts';

export const num = (n: number) => n.toLocaleString();
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' });
  return (date: string) => f.format(parse(date));
};
export const shortDate = format({ month: 'short', day: 'numeric' });
export const longDate = format({ weekday: 'long', month: 'long', day: 'numeric' });
export const dayAndDate = format({ weekday: 'short', month: 'short', day: 'numeric' });
export const weekdayLetter = format({ weekday: 'narrow' });
export const monthName = format({ month: 'short' });

export const daysUntil = (from: string, to: string) => Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000);
export const addDays = (date: string, n: number) => new Date(parse(date).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** Today where the writer is, as Inkwell counts days. */
export function todayIn(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts();
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function dueText(today: string, due: string): string {
  const days = daysUntil(today, due);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days === -1) return 'Due yesterday';
  return days < 0 ? `${-days} days late` : days < 14 ? `Due in ${days} days` : `Due ${shortDate(due)}`;
}

export const score = (n: number, metric: Metric) =>
  metric === 'words' ? plural(n, 'word') : metric === 'xp' ? `${num(n)} XP` : plural(n, 'day');

export const minutesText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim());
