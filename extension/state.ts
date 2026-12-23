import type { Doc } from '../shared/schemas.ts';

/** What this browser knows about a linked doc, beyond what Inkwell stores. */
export interface DocState {
  error?: string;
  /** Which of the browser's Google accounts opened it last, such as "u/1/". */
  account?: string;
  /** When the count was first seen to go down, until that is confirmed. */
  droppedAt?: number;
}

export interface State {
  server?: string;
  token?: string;
  writer?: string;
  /** The tab and address being connected, kept because the popup can close while Chrome asks for permission. */
  connecting?: { server: string; tabId: number };
  error?: string;
  docs?: Doc[];
  docStates?: Record<number, DocState>;
}

export const load = () => chrome.storage.local.get() as Promise<State>;
export const save = (change: Partial<State>) => chrome.storage.local.set(change);
export const originPattern = (server: string) => `${server}/*`;
