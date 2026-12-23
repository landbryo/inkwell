import type { Operation } from './operation.ts';
import { accountOps } from './ops/account.ts';
import { friendOps } from './ops/friends.ts';
import { goalOps } from './ops/goals.ts';
import { writingOps } from './ops/writing.ts';

export const operations: Operation[] = [...writingOps, ...goalOps, ...friendOps, ...accountOps];
