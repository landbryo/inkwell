import { z } from 'zod';
import { Doc, Ok, Rewards } from '../../shared/schemas.ts';
import { NO_REWARDS, withRewards } from '../game.ts';
import { ApiError, notFound, operation, type Ctx } from '../operation.ts';
import { getProject, MAX_WORDS } from './writing.ts';

const id = z.number().int().positive();

const DOC_SQL = `
  SELECT d.id, d.project_id AS projectId, p.title AS projectTitle, d.name, d.google_id AS googleId, d.words, d.checked_at AS checkedAt
  FROM docs d JOIN projects p ON p.id = d.project_id`;

export function listDocs(ctx: Ctx): Doc[] {
  return ctx.db.all<Doc>(`${DOC_SQL} WHERE d.user_id = ? ORDER BY d.id`, ctx.user.id);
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

/** Adds to the day's entry for this doc, so a day of frequent counts stays one line in the log. */
function addToDay(ctx: Ctx, doc: Doc, kind: 'write' | 'edit', words: number) {
  const entry = ctx.db.get<{ id: number }>(
    'SELECT id FROM entries WHERE doc_id = ? AND project_id = ? AND date = ? AND kind = ?', doc.id, doc.projectId, ctx.today, kind);
  if (entry) ctx.db.run('UPDATE entries SET words = words + ? WHERE id = ?', words, entry.id);
  else ctx.db.run(
    `INSERT INTO entries (user_id, project_id, doc_id, date, kind, words, note) VALUES (?, ?, ?, ?, ?, ?, 'Counted from Google Docs')`,
    ctx.user.id, doc.projectId, doc.id, ctx.today, kind, words);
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
