import { describe, expect, it } from 'vitest';
import { play } from './actions';
import { createBuild } from './build';
import { DIAGNOSTICS } from './diagnostics';
import { getProcedure, listProcedures, procedureProgress, referenceActions } from './procedures';
import { WORK_ORDERS, solveWorkOrder, validateWorkOrder } from './workOrders';

describe('guided procedures', () => {
  for (const proc of listProcedures()) {
    it(`${proc.id}: nothing done on a bare chassis, everything after the reference actions`, () => {
      const bare = createBuild(proc.platformId);
      const p0 = procedureProgress(proc, bare);
      expect(p0.completed).toBe(false);
      expect(p0.steps.filter((s) => s.done).map((s) => s.id)).toEqual([]);
      const done = play(bare, referenceActions(proc.platformId));
      const p1 = procedureProgress(proc, done);
      expect(p1.steps.filter((s) => !s.done).map((s) => s.id)).toEqual([]);
      expect(p1.completed).toBe(true);
    });
  }
  it('advances step by step', () => {
    const proc = getProcedure('tower-entry');
    let b = createBuild('tower-entry');
    const seen: number[] = [];
    for (const a of referenceActions('tower-entry')) {
      b = play(b, [a]);
      const cur = procedureProgress(proc, b).currentIndex;
      if (cur !== null) seen.push(cur);
    }
    expect(seen.every((v, i) => i === 0 || v >= (seen[i - 1] ?? 0))).toBe(true);
  });
});

describe('work orders (debug)', () => {
  for (const o of WORK_ORDERS) {
    it(`${o.id}`, () => {
      const r = validateWorkOrder(o, solveWorkOrder(o));
      expect(r.items.filter((i) => !i.met).map((i) => `${i.id}: ${i.detail}`)).toEqual([]);
      expect(r.cost).toBeLessThanOrEqual(o.budget);
      console.log(o.id, r.cost, o.budget);
    });
  }
});

describe('diagnostics (debug)', () => {
  for (const d of DIAGNOSTICS) {
    it(`${d.id}`, () => {
      const b = d.create();
      expect(d.isResolved(b)).toBe(false);
      const fixed = play(b, d.solution());
      expect(d.isResolved(fixed)).toBe(true);
    });
  }
});
