import type { CheerKind, FeedItem } from '../../shared/schemas.ts';

export interface DayOfWins {
  /** Newest first. */
  items: FeedItem[];
  cheers: Record<CheerKind, number>;
  myCheers: CheerKind[];
}

const KINDS: CheerKind[] = ['clap', 'fire', 'heart'];

/** Puts everything one person won on one day together, in the order of their latest win. */
export function winsByDay(feed: FeedItem[]): DayOfWins[] {
  const days = new Map<string, FeedItem[]>();
  for (const item of feed) {
    const key = `${item.userId} ${item.date}`;
    const day = days.get(key);
    if (day) day.push(item);
    else days.set(key, [item]);
  }
  return [...days.values()].map((items) => ({
    items,
    cheers: Object.fromEntries(KINDS.map((k) => [k, items.reduce((sum, i) => sum + i.cheers[k], 0)])) as Record<CheerKind, number>,
    myCheers: KINDS.filter((k) => items.some((i) => i.myCheers.includes(k))),
  }));
}

/**
 * Which wins to change when a day's cheer is switched. A cheer goes to the day's first win, which stays the same as
 * more are added. Taking it back clears it from every win that has it.
 */
export function cheerTargets(day: DayOfWins, kind: CheerKind): { ids: number[]; on: boolean } {
  return day.myCheers.includes(kind)
    ? { ids: day.items.filter((i) => i.myCheers.includes(kind)).map((i) => i.id), on: false }
    : { ids: [day.items.at(-1)!.id], on: true };
}
