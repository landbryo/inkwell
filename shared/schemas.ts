// What the API returns. The OpenAPI document is generated from these, and the
// web app uses the inferred types, so all three always agree.

import { z } from 'zod';
import { INK_IDS } from './inks.ts';

const int = z.number().int();
const count = int.min(0);
const id = int.positive();

export const DateString = z.iso.date().describe('Calendar day, YYYY-MM-DD');
export const Ink = z.enum(INK_IDS);
export const ProjectStatus = z.enum(['active', 'finished', 'archived']);
export const SceneStatus = z.enum(['idea', 'writing', 'drafted', 'editing', 'done']);
export const EntryKind = z.enum(['write', 'edit']);
export const GoalType = z.enum(['scene_write', 'scene_edit', 'daily_words', 'total_words']);
export const GoalStatus = z.enum(['active', 'done', 'missed', 'stopped']);
export const Metric = z.enum(['words', 'xp', 'days']);
export const ChallengeMode = z.enum(['race', 'team']);
export const CheerKind = z.enum(['clap', 'fire', 'heart']);
export const Period = z.enum(['week', 'month', 'all']);
export const Access = z.enum(['read', 'write', 'counts'])
  .describe('"counts" only lists linked Google Docs and sends their word counts');

export const User = z.object({
  id,
  username: z.string(),
  displayName: z.string(),
  ink: Ink,
  timeZone: z.string(),
  isAdmin: z.boolean(),
  onLeaderboards: z.boolean(),
}).meta({ id: 'User' });

export const ProviderResult = z.object({
  user: User.nullable().describe('Who is now signed in, or null if no account is connected yet'),
  profile: z.object({
    username: z.string(),
    displayName: z.string(),
    needsInvite: z.boolean(),
  }).nullable().describe('Suggestions for a new account, or null if signed in'),
}).meta({ id: 'ProviderResult' });

export const SignInMethods = z.object({
  hasPassword: z.boolean(),
  providerConnected: z.boolean(),
}).meta({ id: 'SignInMethods' });

export const LevelInfo = z.object({
  level: id,
  title: z.string(),
  xp: count,
  into: count.describe('XP earned since this level began'),
  span: id.describe('XP this whole level takes'),
}).meta({ id: 'LevelInfo' });

export const Project = z.object({
  id,
  title: z.string(),
  description: z.string(),
  status: ProjectStatus,
  startingWords: count,
  totalWords: int.describe('Starting words plus everything logged, including words cut while editing'),
  sceneCount: count,
  scenesDrafted: count,
  lastLoggedOn: DateString.nullable().describe('The last day with writing or editing logged'),
}).meta({ id: 'Project' });

export const Scene = z.object({
  id,
  projectId: id,
  title: z.string(),
  notes: z.string(),
  status: SceneStatus,
  words: int,
}).meta({ id: 'Scene' });

export const ProjectDetail = z.object({ project: Project, scenes: z.array(Scene) }).meta({ id: 'ProjectDetail' });

export const Entry = z.object({
  id,
  date: DateString,
  kind: EntryKind,
  words: int,
  minutes: count,
  note: z.string(),
  projectId: id,
  projectTitle: z.string(),
  sceneId: id.nullable(),
  sceneTitle: z.string().nullable(),
  docId: id.nullable().describe('The linked Google Doc these words were counted in, or null if they were logged another way'),
}).meta({ id: 'Entry' });

export const Doc = z.object({
  id,
  projectId: id,
  projectTitle: z.string(),
  name: z.string().describe('What the writer calls it, or empty'),
  googleId: z.string().describe('The document’s id in its Google Docs address'),
  words: count.nullable().describe('Words at the last count, or null if it hasn’t been counted yet'),
  checkedAt: z.iso.datetime().nullable(),
}).meta({ id: 'Doc' });

export const Goal = z.object({
  id,
  type: GoalType,
  title: z.string(),
  notes: z.string(),
  projectId: id.nullable(),
  projectTitle: z.string().nullable(),
  sceneId: id.nullable(),
  target: id.nullable(),
  startDate: DateString,
  dueDate: DateString.nullable(),
  status: GoalStatus,
  completedOn: DateString.nullable(),
  progress: count.describe("Words so far: today's for a daily goal, all since the start for a total goal"),
  daysHit: count.describe('Daily goals: days the target was met'),
  daysTotal: count.describe('Daily goals: days counted so far'),
  neededPerDay: count.nullable().describe('Total goals with a date: words per remaining day needed to finish on time'),
}).meta({ id: 'Goal' });

export const DayPoint = z.object({
  date: DateString,
  words: count,
  target: count.nullable().describe('Daily target in force that day, if there was one'),
}).meta({ id: 'DayPoint' });

export const GoalDetail = z.object({ goal: Goal, days: z.array(DayPoint) }).meta({ id: 'GoalDetail' });

export const Badge = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  mark: z.string().describe('Short text pressed into the seal, such as "10K"'),
  earnedOn: DateString.nullable(),
  value: count,
  target: id,
}).meta({ id: 'Badge' });

export const Rewards = z.object({
  xp: int.describe('XP gained by this change'),
  levelUp: LevelInfo.nullable(),
  badges: z.array(Badge),
  newInks: z.array(Ink),
}).meta({ id: 'Rewards' });

export const Streak = z.object({
  current: count,
  best: count,
  restAvailable: z.boolean().describe('True when a missed day would be absorbed as a rest day'),
  wroteToday: z.boolean(),
}).meta({ id: 'Streak' });

export const LeaderRow = z.object({
  userId: id,
  displayName: z.string(),
  ink: Ink,
  level: id,
  score: count,
  rank: id,
}).meta({ id: 'LeaderRow' });

export const Challenge = z.object({
  id,
  name: z.string(),
  description: z.string(),
  metric: Metric,
  mode: ChallengeMode,
  teamTarget: id.nullable(),
  startDate: DateString,
  endDate: DateString,
  state: z.enum(['upcoming', 'running', 'ended']),
  closesOn: DateString.describe('The day after the last day. Late writing can still be logged until the end of it'),
  final: z.boolean().describe('True once it has closed. Nothing logged, changed or deleted after that alters the result'),
  joined: z.boolean(),
  canDelete: z.boolean(),
  createdBy: z.string(),
  rows: z.array(LeaderRow),
  total: count,
}).meta({ id: 'Challenge' });

export const FeedItem = z.object({
  id,
  userId: id,
  displayName: z.string(),
  ink: Ink,
  level: id,
  text: z.string(),
  date: DateString,
  mine: z.boolean(),
  cheers: z.object({ clap: count, fire: count, heart: count }),
  myCheers: z.array(CheerKind),
}).meta({ id: 'FeedItem' });

export const Dashboard = z.object({
  today: DateString,
  level: LevelInfo,
  streak: Streak,
  wordsToday: count,
  xpToday: count,
  dailyTarget: count.nullable(),
  week: z.array(z.object({ date: DateString, wrote: z.boolean(), words: count })),
  days: z.array(DayPoint).describe('The last 30 days'),
  goals: z.array(Goal),
  projects: z.array(Project),
  leaderboard: z.array(LeaderRow).describe("This week's words"),
  challenges: z.array(Challenge),
  recent: z.array(Entry),
  extensionConnected: z.boolean().describe('Whether the Google Docs extension is connected, or has counted a doc that is still linked'),
}).meta({ id: 'Dashboard' });

export const Stats = z.object({
  today: DateString,
  days: z.array(DayPoint).describe('The last 365 days'),
  byProject: z.array(z.object({ title: z.string(), words: count })),
  byWeekday: z.array(z.object({ day: z.string(), average: count })),
  totalWords: count,
  bestDay: DayPoint.nullable(),
  averageOnWritingDays: count,
  writingDays: count,
  editMinutes: count,
}).meta({ id: 'Stats' });

export const Invite = z.object({
  code: z.string(),
  createdBy: z.string(),
  expiresAt: z.iso.datetime(),
}).meta({ id: 'Invite' });

export const Member = z.object({
  id,
  username: z.string(),
  displayName: z.string(),
  isAdmin: z.boolean(),
  disabled: z.boolean(),
}).meta({ id: 'Member' });

export const ApiToken = z.object({
  id,
  name: z.string(),
  access: Access,
  createdOn: DateString,
  lastUsedOn: DateString.nullable(),
}).meta({ id: 'ApiToken' });

export const SignIn = z.object({
  password: z.boolean().describe('Whether members can sign in with a password'),
  provider: z.string().nullable().describe('Name of the sign-in provider, or null if there is none'),
  invites: z.boolean().describe('Whether invites are of any use here'),
}).meta({ id: 'SignIn' });

export const Session = z.object({
  user: User.nullable(),
  needsSetup: z.boolean().describe('True until the first account, the admin, is created'),
  signIn: SignIn,
}).meta({ id: 'Session' });

export const Ok = z.object({ ok: z.literal(true) }).meta({ id: 'Ok' });

export type Access = z.infer<typeof Access>;
export type User = z.infer<typeof User>;
export type LevelInfo = z.infer<typeof LevelInfo>;
export type ProjectStatus = z.infer<typeof ProjectStatus>;
export type SceneStatus = z.infer<typeof SceneStatus>;
export type Project = z.infer<typeof Project>;
export type Scene = z.infer<typeof Scene>;
export type ProjectDetail = z.infer<typeof ProjectDetail>;
export type Entry = z.infer<typeof Entry>;
export type Doc = z.infer<typeof Doc>;
export type GoalType = z.infer<typeof GoalType>;
export type GoalStatus = z.infer<typeof GoalStatus>;
export type Goal = z.infer<typeof Goal>;
export type DayPoint = z.infer<typeof DayPoint>;
export type GoalDetail = z.infer<typeof GoalDetail>;
export type Badge = z.infer<typeof Badge>;
export type Rewards = z.infer<typeof Rewards>;
export type Streak = z.infer<typeof Streak>;
export type LeaderRow = z.infer<typeof LeaderRow>;
export type Metric = z.infer<typeof Metric>;
export type ChallengeMode = z.infer<typeof ChallengeMode>;
export type Challenge = z.infer<typeof Challenge>;
export type CheerKind = z.infer<typeof CheerKind>;
export type FeedItem = z.infer<typeof FeedItem>;
export type Dashboard = z.infer<typeof Dashboard>;
export type Stats = z.infer<typeof Stats>;
export type Invite = z.infer<typeof Invite>;
export type Member = z.infer<typeof Member>;
export type ApiToken = z.infer<typeof ApiToken>;
export type Session = z.infer<typeof Session>;
export type SignIn = z.infer<typeof SignIn>;
export type SignInMethods = z.infer<typeof SignInMethods>;
export type ProviderResult = z.infer<typeof ProviderResult>;
