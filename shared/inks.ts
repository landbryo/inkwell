/** Ink colours a writer can choose. Later ones unlock as they level up. */
export const INKS = [
  { id: 'midnight', name: 'Midnight', level: 1 },
  { id: 'violet', name: 'Violet', level: 1 },
  { id: 'forest', name: 'Forest', level: 1 },
  { id: 'crimson', name: 'Crimson', level: 3 },
  { id: 'lagoon', name: 'Lagoon', level: 5 },
  { id: 'magenta', name: 'Magenta', level: 8 },
  { id: 'copper', name: 'Copper', level: 12 },
  { id: 'graphite', name: 'Graphite', level: 16 },
] as const;

export const INK_IDS = INKS.map((i) => i.id) as [InkId, ...InkId[]];
export type InkId = (typeof INKS)[number]['id'];
