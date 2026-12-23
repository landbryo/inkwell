import { z } from 'zod';
import {
  DateString, Entry, EntryKind, Ok, Project, ProjectDetail, ProjectStatus, Rewards, Scene, SceneStatus,
} from '../../shared/schemas.ts';
import { addDays } from '../dates.ts';
import { withRewards } from '../game.ts';
import { ApiError, notFound, operation, type Ctx } from '../operation.ts';

const id = z.number().int().positive();
const title = z.string().trim().min(1, 'Give it a name.').max(120);
const longText = z.string().trim().max(5000);
export const MAX_WORDS = 100_000;

const PROJECT_SQL = `
  SELECT p.id, p.title, p.description, p.status, p.starting_words AS startingWords,
    p.starting_words + (SELECT COALESCE(SUM(words), 0) FROM entries WHERE project_id = p.id) AS totalWords,
    (SELECT COUNT(*) FROM scenes WHERE project_id = p.id) AS sceneCount,
    (SELECT COUNT(*) FROM scenes WHERE project_id = p.id AND status IN ('drafted', 'editing', 'done')) AS scenesDrafted,
    (SELECT MAX(date) FROM entries WHERE project_id = p.id) AS lastLoggedOn
  FROM projects p`;

const SCENE_SQL = `
  SELECT s.id, s.project_id AS projectId, s.title, s.notes, s.status,
    (SELECT COALESCE(SUM(words), 0) FROM entries WHERE scene_id = s.id) AS words
  FROM scenes s JOIN projects p ON p.id = s.project_id`;

const ENTRY_SQL = `
  SELECT e.id, e.date, e.kind, e.words, e.minutes, e.note, e.project_id AS projectId, p.title AS projectTitle,
    e.scene_id AS sceneId, s.title AS sceneTitle, e.doc_id AS docId
  FROM entries e JOIN projects p ON p.id = e.project_id LEFT JOIN scenes s ON s.id = e.scene_id`;

export function listProjects(ctx: Ctx): Project[] {
  return ctx.db.all<Project>(
    `${PROJECT_SQL} WHERE p.user_id = ? ORDER BY p.status = 'archived', p.status = 'finished', p.id DESC`, ctx.user.id);
}

export function getProject(ctx: Ctx, projectId: number): Project {
  const project = ctx.db.get<Project>(`${PROJECT_SQL} WHERE p.id = ? AND p.user_id = ?`, projectId, ctx.user.id);
  if (!project) throw notFound('project');
  return project;
}

export function getScene(ctx: Ctx, sceneId: number): Scene {
  const scene = ctx.db.get<Scene>(`${SCENE_SQL} WHERE s.id = ? AND p.user_id = ?`, sceneId, ctx.user.id);
  if (!scene) throw notFound('scene');
  return scene;
}

export function addScene(ctx: Ctx, projectId: number, sceneTitle: string, notes = ''): Scene {
  getProject(ctx, projectId);
  const { id: sceneId } = ctx.db.run(
    `INSERT INTO scenes (project_id, title, notes, position)
     VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(position), 0) + 1 FROM scenes WHERE project_id = ?1))`,
    projectId, sceneTitle, notes);
  return getScene(ctx, sceneId);
}

export function setSceneStatus(ctx: Ctx, sceneId: number, status: Scene['status']) {
  ctx.db.run('UPDATE scenes SET status = ? WHERE id = ?', status, sceneId);
}

export function getEntry(ctx: Ctx, entryId: number): Entry {
  const entry = ctx.db.get<Entry>(`${ENTRY_SQL} WHERE e.id = ? AND e.user_id = ?`, entryId, ctx.user.id);
  if (!entry) throw notFound('entry');
  return entry;
}

export function listEntries(ctx: Ctx, limit: number, projectId?: number): Entry[] {
  return ctx.db.all<Entry>(
    `${ENTRY_SQL} WHERE e.user_id = ? AND (?2 IS NULL OR e.project_id = ?2) ORDER BY e.date DESC, e.id DESC LIMIT ?3`,
    ctx.user.id, projectId ?? null, limit);
}

/** What must hold for any session, whether it's new or being corrected. */
function checkSession(ctx: Ctx, s: { projectId: number; sceneId: number | null; kind: Entry['kind']; words: number; minutes: number; date: string }): Scene | null {
  if (s.date > ctx.today) throw new ApiError(400, 'You can’t log writing for a day that hasn’t happened yet.');
  if (s.date < addDays(ctx.today, -3660)) throw new ApiError(400, 'That date is too long ago.');
  if (s.kind === 'write' && s.words < 0) throw new ApiError(400, 'Log cut words as editing.');
  if (s.words === 0 && s.minutes === 0) throw new ApiError(400, 'Add some words or minutes first.');
  if (s.sceneId === null) return null;
  const scene = getScene(ctx, s.sceneId);
  if (scene.projectId !== s.projectId) throw new ApiError(400, 'That scene belongs to another project.');
  return scene;
}

export const writingOps = [
  operation({
    name: 'list_projects', method: 'get', path: '/projects', tag: 'Projects',
    title: 'List projects', description: 'List your writing projects with their word totals and scene counts.',
    output: z.array(Project),
    run: (ctx) => listProjects(ctx),
  }),
  operation({
    name: 'create_project', method: 'post', path: '/projects', tag: 'Projects',
    title: 'Create a project', description: 'Start a new project, such as a novel or short story.',
    input: z.object({
      title,
      description: longText.default(''),
      startingWords: z.number().int().min(0).max(10_000_000).default(0)
        .describe('Words written before tracking began. They count towards the project total but earn no XP.'),
    }),
    output: Project,
    run: (ctx, input) => getProject(ctx, ctx.db.run(
      'INSERT INTO projects (user_id, title, description, starting_words) VALUES (?, ?, ?, ?)',
      ctx.user.id, input.title, input.description, input.startingWords).id),
  }),
  operation({
    name: 'get_project', method: 'get', path: '/projects/:id', tag: 'Projects',
    title: 'Get a project and its scenes',
    input: z.object({ id }),
    output: ProjectDetail,
    run: (ctx, input) => ({
      project: getProject(ctx, input.id),
      scenes: ctx.db.all<Scene>(`${SCENE_SQL} WHERE s.project_id = ? ORDER BY s.position, s.id`, input.id),
    }),
  }),
  operation({
    name: 'update_project', method: 'patch', path: '/projects/:id', tag: 'Projects',
    title: 'Update a project', description: 'Rename a project, change its description, or mark it finished or archived.',
    input: z.object({
      id, title: title.optional(), description: longText.optional(), status: ProjectStatus.optional(),
      startingWords: z.number().int().min(0).max(10_000_000).optional(),
    }),
    output: Project,
    run: (ctx, input) => {
      const old = getProject(ctx, input.id);
      ctx.db.run('UPDATE projects SET title = ?, description = ?, status = ?, starting_words = ? WHERE id = ?',
        input.title ?? old.title, input.description ?? old.description, input.status ?? old.status,
        input.startingWords ?? old.startingWords, input.id);
      return getProject(ctx, input.id);
    },
  }),
  operation({
    name: 'delete_project', method: 'delete', path: '/projects/:id', tag: 'Projects',
    title: 'Delete an empty project',
    description: 'Delete a project that has nothing logged. A project with logged writing can only be archived, so history is never lost.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      getProject(ctx, input.id);
      if (ctx.db.get('SELECT 1 FROM entries WHERE project_id = ? LIMIT 1', input.id)) {
        throw new ApiError(409, 'This project has writing logged, so archive it instead.');
      }
      ctx.db.run('DELETE FROM projects WHERE id = ?', input.id);
      return { ok: true as const };
    },
  }),
  operation({
    name: 'create_scene', method: 'post', path: '/projects/:projectId/scenes', tag: 'Scenes',
    title: 'Add a scene to a project',
    input: z.object({ projectId: id, title, notes: longText.default('') }),
    output: Scene,
    run: (ctx, input) => addScene(ctx, input.projectId, input.title, input.notes),
  }),
  operation({
    name: 'update_scene', method: 'patch', path: '/scenes/:id', tag: 'Scenes',
    title: 'Update a scene',
    description: 'Change a scene’s title, notes, status or place in the order. Moving it to "drafted" finishes any goal to write it, and "done" also finishes any goal to edit it.',
    input: z.object({
      id, title: title.optional(), notes: longText.optional(), status: SceneStatus.optional(),
      position: z.number().int().min(1).optional().describe('New place in the project’s scene list, starting at 1'),
    }),
    output: z.object({ scene: Scene, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const old = getScene(ctx, input.id);
      ctx.db.run('UPDATE scenes SET title = ?, notes = ? WHERE id = ?',
        input.title ?? old.title, input.notes ?? old.notes, input.id);
      if (input.status) {
        setSceneStatus(ctx, input.id, input.status);
        const finished = input.status === 'done' ? ['scene_write', 'scene_edit']
          : input.status === 'drafted' || input.status === 'editing' ? ['scene_write'] : [];
        for (const type of finished) {
          ctx.db.run('UPDATE goals SET completed_on = ? WHERE scene_id = ? AND type = ? AND completed_on IS NULL',
            ctx.today, input.id, type);
        }
      }
      if (input.position) {
        const order = ctx.db.all<{ id: number }>(
          'SELECT id FROM scenes WHERE project_id = ? AND id <> ? ORDER BY position, id', old.projectId, input.id)
          .map((s) => s.id);
        order.splice(input.position - 1, 0, input.id);
        order.forEach((sceneId, i) => ctx.db.run('UPDATE scenes SET position = ? WHERE id = ?', i + 1, sceneId));
      }
      return { scene: getScene(ctx, input.id) };
    }),
  }),
  operation({
    name: 'delete_scene', method: 'delete', path: '/scenes/:id', tag: 'Scenes',
    title: 'Delete a scene', description: 'Delete a scene and its notes. Words logged for it stay with the project.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      const scene = getScene(ctx, input.id);
      // An open goal for a deleted scene has nothing left to finish.
      ctx.db.run('DELETE FROM goals WHERE scene_id = ? AND completed_on IS NULL', input.id);
      ctx.db.run(`UPDATE goals SET title = (CASE type WHEN 'scene_edit' THEN 'Edit' ELSE 'Write' END) || ' “' || ? || '”'
        WHERE scene_id = ? AND title = ''`, scene.title, input.id);
      ctx.db.run('DELETE FROM scenes WHERE id = ?', input.id);
      return { ok: true as const };
    },
  }),
  operation({
    name: 'list_entries', method: 'get', path: '/entries', tag: 'Writing log',
    title: 'List logged writing', description: 'List your logged writing and editing sessions, newest first.',
    input: z.object({ limit: z.number().int().min(1).max(500).default(50), projectId: id.optional() }),
    output: z.array(Entry),
    run: (ctx, input) => listEntries(ctx, input.limit, input.projectId),
  }),
  operation({
    name: 'log_writing', method: 'post', path: '/entries', tag: 'Writing log',
    title: 'Log writing or editing',
    description: 'Log a writing or editing session. Give either the words written, or the project’s new total word count and the difference is worked out. Returns the XP, level and seals it earned.',
    input: z.object({
      projectId: id,
      sceneId: id.optional(),
      kind: EntryKind.default('write').describe('Editing sessions can have negative words, for text that was cut'),
      words: z.number().int().min(-MAX_WORDS).max(MAX_WORDS).optional(),
      projectTotal: z.number().int().min(0).max(10_000_000).optional().describe('The project’s word count now, instead of words'),
      minutes: z.number().int().min(0).max(1440).default(0),
      date: DateString.optional().describe('The day it was written. Defaults to today; use an earlier day for writing that wasn’t logged at the time'),
      note: z.string().trim().max(500).default('').describe('Private note about the session'),
    }),
    output: z.object({ entry: Entry, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const project = getProject(ctx, input.projectId);
      const date = input.date ?? ctx.today;
      if (input.words !== undefined && input.projectTotal !== undefined) {
        throw new ApiError(400, 'Give either words or projectTotal, not both.');
      }
      let kind = input.kind;
      let words = input.words ?? 0;
      if (input.projectTotal !== undefined) {
        words = input.projectTotal - project.totalWords;
        if (Math.abs(words) > MAX_WORDS) {
          throw new ApiError(400, 'That’s a jump of over 100,000 words. Change the project’s starting words instead.');
        }
        // A shorter manuscript means text was cut, which is editing.
        if (words < 0) kind = 'edit';
      }
      const scene = checkSession(ctx, {
        projectId: input.projectId, sceneId: input.sceneId ?? null, kind, words, minutes: input.minutes, date,
      });
      if (scene) {
        if (kind === 'write' && scene.status === 'idea') setSceneStatus(ctx, scene.id, 'writing');
        if (kind === 'edit' && scene.status === 'drafted') setSceneStatus(ctx, scene.id, 'editing');
      }
      const { id: entryId } = ctx.db.run(
        `INSERT INTO entries (user_id, project_id, scene_id, date, kind, words, minutes, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ctx.user.id, input.projectId, input.sceneId ?? null, date, kind, words, input.minutes, input.note);
      return { entry: getEntry(ctx, entryId) };
    }),
  }),
  operation({
    name: 'update_entry', method: 'patch', path: '/entries/:id', tag: 'Writing log',
    title: 'Correct a logged session',
    description: 'Change a logged session. Anything left out stays as it was, except that moving it to another project clears its scene. XP, streaks and goals are recalculated.',
    input: z.object({
      id, projectId: id.optional(),
      sceneId: id.nullable().optional().describe('null for no scene'),
      kind: EntryKind.optional(),
      words: z.number().int().min(-MAX_WORDS).max(MAX_WORDS).optional(),
      minutes: z.number().int().min(0).max(1440).optional(),
      date: DateString.optional(),
      note: z.string().trim().max(500).optional(),
    }),
    output: z.object({ entry: Entry, rewards: Rewards }),
    run: (ctx, input) => withRewards(ctx, () => {
      const old = getEntry(ctx, input.id);
      const { id: projectId } = getProject(ctx, input.projectId ?? old.projectId);
      const next = {
        projectId,
        sceneId: input.sceneId !== undefined ? input.sceneId : projectId === old.projectId ? old.sceneId : null,
        kind: input.kind ?? old.kind, words: input.words ?? old.words, minutes: input.minutes ?? old.minutes,
        date: input.date ?? old.date,
      };
      checkSession(ctx, next);
      ctx.db.run('UPDATE entries SET project_id = ?, scene_id = ?, kind = ?, words = ?, minutes = ?, date = ?, note = ? WHERE id = ?',
        next.projectId, next.sceneId, next.kind, next.words, next.minutes, next.date, input.note ?? old.note, input.id);
      return { entry: getEntry(ctx, input.id) };
    }),
  }),
  operation({
    name: 'delete_entry', method: 'delete', path: '/entries/:id', tag: 'Writing log',
    title: 'Delete a logged session', description: 'Delete a logged session. XP, streaks and goals are recalculated without it.',
    input: z.object({ id }),
    output: Ok,
    run: (ctx, input) => {
      if (!ctx.db.run('DELETE FROM entries WHERE id = ? AND user_id = ?', input.id, ctx.user.id).changes) {
        throw notFound('entry');
      }
      return { ok: true as const };
    },
  }),
];
