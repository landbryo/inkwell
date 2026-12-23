import { z } from 'zod';
import { Doc, Ok, Rewards } from '../../shared/schemas.ts';
import { addDays } from '../dates.ts';
import { NO_REWARDS, withRewards } from '../game.ts';
import { ApiError, notFound, operation, type Ctx } from '../operation.ts';
import { getEntry, getProject, MAX_WORDS } from './writing.ts';

const id = z.number().int().positive();

const DOC_SQL = `
  SELECT d.id, d.project_id AS projectId, p.title AS projectTitle, d.name, d.google_id AS googleId, d.words, d.checked_at AS checkedAt
  FROM docs d JOIN projects p ON p.id = d.project_id`;

export function listDocs(ctx: Ctx): Doc[] {
  return ctx.db.all<Doc>(`${DOC_SQL} WHERE d.user_id = ? ORDER BY d.id`, ctx.user.id);
}

/** Stays true after disconnecting, as long as a linked doc has been counted. */
export function extensionConnected(ctx: Ctx): boolean {
  return ctx.db.get(
    `SELECT 1 FROM api_tokens WHERE user_id = ?1 AND (access = 'counts' OR name = 'Google Docs extension')
     UNION ALL SELECT 1 FROM docs WHERE user_id = ?1 AND words IS NOT NULL LIMIT 1`, ctx.user.id) !== undefined;
}

function getDoc(ctx: Ctx, docId: number): Doc {
  const doc = ctx.db.get<Doc>(`${DOC_SQL} WHERE d.id = ? AND d.user_id = ?`, docId, ctx.user.id);
  if (!doc) throw notFound('linked doc');
  return doc;
}

/** Reads the id from an address such as https://docs.google.com/document/u/1/d/abc123/edit */
function googleIdFrom(url: string): string {
  const found = /^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/.exec(url);
  // Published pages have the address /d/e/…, which can't be exported.
  if (!found) throw new ApiError(400, 'That isn’t a Google Docs link. Open your story and copy the address from the top of the browser.');
  return found[1]!;
}

/** Adds to a day's entry for a doc, so a day of frequent counts stays one line in the log. */
function addToDay(ctx: Ctx, doc: { id: number; projectId: number }, kind: 'write' | 'edit', words: number, date = ctx.today) {
  const entry = ctx.db.get<{ id: number }>(
    'SELECT id FROM entries WHERE doc_id = ? AND project_id = ? AND date = ? AND kind = ?', doc.id, doc.projectId, date, kind);
  if (entry) ctx.db.run('UPDATE entries SET words = words + ? WHERE id = ?', words, entry.id);
  else ctx.db.run(
    `INSERT INTO entries (user_id, project_id, doc_id, date, kind, words, note) VALUES (?, ?, ?, ?, ?, ?, 'Counted from Google Docs')`,
    ctx.user.id, doc.projectId, doc.id, date, kind, words);
}

export const docOps = [
  operation({
    name: 'list_docs', method: 'get', path: '/docs', tag: 'Google Docs',
    counts: true,
    title: 'List linked Google Docs', description: 'List the Google Docs whose words the browser extension counts.',
    output: z.array(Doc),
    run: (ctx) => listDocs(ctx),
  }),
  operation({
    name: 'link_doc', method: 'post', path: '/projects/:projectId/docs', tag: 'Google Docs',
    title: 'Link a Google Doc to a project',
    description: 'Have the browser extension count the words in a Google Doc. Inkwell only ever receives the count, never the text.',
    input: z.object({
      projectId: id,
      url: z.string().trim().max(2000).describe('The doc’s address, such as https://docs.google.com/document/d/…/edit'),
      name: z.string().trim().max(120).default('').describe('Optional, to tell several docs in one project apart'),
    }),
    output: Doc,
    run: (ctx, input) => {
      getProject(ctx, input.projectId);
      const googleId = googleIdFrom(input.url);
      const linked = ctx.db.get<{ title: string }>(
        'SELECT p.title FROM docs d JOIN projects p ON p.id = d.project_id WHERE d.user_id = ? AND d.google_id = ?', ctx.user.id, googleId);
      if (linked) throw new ApiError(409, `That doc is already linked to “${linked.title}”.`);
      return getDoc(ctx, ctx.db.run(
        'INSERT INTO docs (user_id, project_id, google_id, name) VALUES (?, ?, ?, ?)',
        ctx.user.id, input.projectId, googleId, input.name).id);
    },
  }),
  operation({
    name: 'record_doc_words', method: 'post', path: '/docs/:id/words', tag: 'Google Docs',
    counts: true,
    title: 'Record a linked doc’s word count',
    description: 'Send a linked doc’s word count now; the extension does this every few minutes. The first count is a starting point and earns nothing. After that, added words are logged as writing today and removed words as editing.',
    input: z.object({ id, words: z.number().int().min(0).max(10_000_000) }),
    output: z.object({ doc: Doc, rewards: Rewards }),
    run: (ctx, input) => {
      const doc = getDoc(ctx, input.id);
      ctx.db.run('UPDATE docs SET words = ?, checked_at = ? WHERE id = ?', input.words, new Date().toISOString(), doc.id);
      // Most counts find nothing new, so don't work out rewards for those.
      if (input.words === doc.words) return { doc: getDoc(ctx, doc.id), rewards: NO_REWARDS };
      return withRewards(ctx, () => {
        const change = input.words - (doc.words ?? 0);
        if (doc.words === null) {
          // Some of these words may have been logged by hand already, so only add what the project is missing.
          const counted = ctx.db.get<{ n: number }>('SELECT SUM(words) AS n FROM docs WHERE project_id = ?', doc.projectId)!.n;
          const missing = counted - getProject(ctx, doc.projectId).totalWords;
          if (missing > 0) ctx.db.run('UPDATE projects SET starting_words = starting_words + ? WHERE id = ?', missing, doc.projectId);
        } else if (change > MAX_WORDS) {
          // Nobody writes this much between two counts: older work was pasted in.
          ctx.db.run('UPDATE projects SET starting_words = starting_words + ? WHERE id = ?', change, doc.projectId);
        } else {
          addToDay(ctx, doc, change > 0 ? 'write' : 'edit', change);
        }
        return { doc: getDoc(ctx, doc.id) };
      });
    },
  }),
  operation({
    name: 'move_doc_words', method: 'post', path: '/entries/:id/move', tag: 'Google Docs',
    title: 'Move Google Docs words to the day before',
    description: 'Move some or all of the words in a Google Docs writing session to the day before, for writing that was only counted after midnight. XP, streaks and goals are recalculated.',
    input: z.object({ id, words: z.number().int().min(1).max(10_000_000).describe('How many of the session’s words to move') }),
    output: z.object({ rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const entry = getEntry(ctx, input.id);
      if (entry.docId === null || entry.kind !== 'write') throw new ApiError(400, 'Only writing counted from a Google Doc can be moved this way. Edit the session’s day instead.');
      if (input.words > entry.words) throw new ApiError(400, `This session only has ${entry.words} words.`);
      addToDay(ctx, { id: entry.docId, projectId: entry.projectId }, 'write', input.words, addDays(entry.date, -1));
      if (input.words === entry.words && entry.minutes === 0) ctx.db.run('DELETE FROM entries WHERE id = ?', entry.id);
      else ctx.db.run('UPDATE entries SET words = words - ? WHERE id = ?', input.words, entry.id);
      return {};
    }),
  }),
  operation({
    name: 'unlink_doc', method: 'delete', path: '/docs/:id', tag: 'Google Docs',
    title: 'Unlink a Google Doc', description: 'Stop counting a doc. Words already logged from it stay.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      getDoc(ctx, input.id);
      ctx.db.run('DELETE FROM docs WHERE id = ?', input.id);
      return { ok: true as const };
    },
  }),
];
