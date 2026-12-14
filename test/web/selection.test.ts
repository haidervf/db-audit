/** Object selection helpers (web/src/lib/selection.ts). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareObjects, forEachLimit, kindBreakdown, objectKey, type ObjectId } from '../../web/src/lib/selection';

const o = (kind: ObjectId['kind'], schema: string, name: string): ObjectId => ({ kind, schema, name });

describe('selection', () => {
  it('keys are unambiguous', () => {
    assert.notEqual(objectKey(o('table', 'a.b', 'c')), objectKey(o('table', 'a', 'b.c')));
    assert.notEqual(objectKey(o('table', 'a', 'b')), objectKey(o('view', 'a', 'b')));
    assert.equal(objectKey(o('table', 'a', 'b')), objectKey({ ...o('table', 'a', 'b'), rowCount: 1 } as ObjectId));
  });

  it('order: kind as in the sidebar, then schema, then name, whatever order they were ticked in', () => {
    const sorted = [o('procedure', 'dbo', 'b'), o('procedure', 'sales', 'a'), o('table', 'dbo', 'T2'), o('table', 'dbo', 'T10'), o('table', 'x', 'A'), o('view', 'dbo', 'v'), o('function', 'dbo', 'f'), o('trigger', 'dbo', 'tr')];
    assert.deepEqual([...sorted].reverse().sort(compareObjects), sorted);
    const caseOnly = [o('table', 'dbo', 't'), o('table', 'dbo', 'T')];
    assert.deepEqual([...caseOnly].sort(compareObjects), [...caseOnly].reverse().sort(compareObjects));
  });

  it('breakdown by kind', () => {
    assert.equal(kindBreakdown([o('table', 'dbo', 'a'), o('procedure', 'dbo', 'p'), o('table', 'dbo', 'b')]), '1 procedure, 2 tables');
    assert.equal(kindBreakdown([]), '');
  });

  it('forEachLimit runs everything, in order, never more than the limit at once', async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    await forEachLimit(
      Array.from({ length: 20 }, (_, i) => i),
      6,
      async (i) => {
        started.push(i);
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, i % 3));
        running--;
      },
    );
    assert.equal(most, 6);
    assert.deepEqual(started, Array.from({ length: 20 }, (_, i) => i));
    await forEachLimit([], 6, () => assert.fail('nothing to do'));
  });
});
