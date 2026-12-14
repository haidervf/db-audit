import type { ObjectKind } from '../api/types';
import { plural } from './format';
import { KIND_META, OBJECT_KINDS } from './kinds';

/** What identifies an object within a connection. */
export interface ObjectId {
  kind: ObjectKind;
  schema: string;
  name: string;
}

/** Unambiguous, unlike `schema.name`: both parts may contain dots. */
export function objectKey(o: ObjectId): string {
  return JSON.stringify([o.kind, o.schema, o.name]);
}

const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** Kind (as in the sidebar), then schema, then name. */
export function compareObjects(a: ObjectId, b: ObjectId): number {
  return OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) || text(a.schema, b.schema) || text(a.name, b.name);
}

/** "1 procedure, 2 tables" */
export function kindBreakdown(objects: readonly ObjectId[]): string {
  return OBJECT_KINDS.map((k) => ({ k, n: objects.filter((o) => o.kind === k).length }))
    .filter(({ n }) => n)
    .map(({ k, n }) => plural(n, KIND_META[k].label.toLowerCase(), KIND_META[k].plural.toLowerCase()))
    .join(', ');
}

/** Runs `task` for every item, at most `limit` at a time, starting them in order. `task` must not reject. */
export async function forEachLimit<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
