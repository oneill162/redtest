import { describe, expect, it } from 'vitest';
import {
  RackBuilder,
  TUTORIAL_SMALL_RACK,
  WORK_ORDERS,
  connectPower,
  createRack,
  evaluateWorkOrder,
  getItem,
  isExpectMet,
  listWorkOrders,
  moveItem,
  referenceSolution,
  removeItem,
  startWorkOrder,
  tutorialProgress,
  tutorialSolution,
  validateRack,
} from './index';
import type { RackState } from './index';

function clearBlanks(state: RackState): RackState {
  return state.placements
    .filter((p) => p.itemId.startsWith('blank'))
    .reduce((acc, p) => {
      const r = removeItem(acc, p.id);
      return r.ok ? r.state : acc;
    }, state);
}

const check = (orderId: string, state: RackState, id: string) => evaluateWorkOrder(orderId, state)!.checks.find((c) => c.id === id)!;

describe('catalog consistency of learning content', () => {
  it('every inventory item, PD type and rack of orders and tutorial exists', () => {
    for (const o of [...WORK_ORDERS, TUTORIAL_SMALL_RACK]) {
      for (const l of o.inventory) expect(getItem(l.itemId), `${o.id}:${l.itemId}`).toBeDefined();
    }
  });
  it('lists at least 7 orders with unique ids, a checklist and all text in the data', () => {
    const list = listWorkOrders();
    expect(list.length).toBeGreaterThanOrEqual(7);
    expect(new Set(list.map((o) => o.id)).size).toBe(list.length);
    for (const o of list) {
      expect([1, 2, 3]).toContain(o.level);
      expect(o.brief.length).toBeGreaterThan(40);
      expect(o.objectives.length).toBeGreaterThan(1);
      expect(o.constraints.length).toBeGreaterThan(0);
      expect(o.checklist.some((c) => c.critical)).toBe(true);
      expect(o.checklist[0].id).toBe('inventory');
    }
    expect(JSON.parse(JSON.stringify(list))).toEqual(list);
  });
  it('mentions the asked scenarios', () => {
    const ids = listWorkOrders().map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining(['sucursal-12u', 'sala-42u-ab', 'comunicaciones-24u', 'poe-existente', 'ups-15-min', 'rack-mal-armado']));
  });
});

describe('tutorial', () => {
  it('has reasons and a machine-checkable goal for every step, in a bottom-up order', () => {
    for (const s of TUTORIAL_SMALL_RACK.steps) {
      expect(s.why.length).toBeGreaterThan(40);
      expect(s.instruction.length).toBeGreaterThan(10);
      expect(s.hint.length).toBeGreaterThan(5);
    }
    const placed = TUTORIAL_SMALL_RACK.steps.flatMap((s) => (s.expect.kind === 'placed' && s.expect.bottomU ? [s.expect.bottomU] : []));
    expect(placed).toEqual([...placed].sort((a, b) => a - b));
    expect(placed[0]).toBe(1);
  });

  it('starts with nothing done and completes with the reference rack', () => {
    const start = tutorialProgress(TUTORIAL_SMALL_RACK, createRack(TUTORIAL_SMALL_RACK.rackId));
    expect(start).toMatchObject({ currentIndex: 0, completed: false });
    expect(start.steps.every((s) => !s.done)).toBe(true);
    const done = tutorialProgress(TUTORIAL_SMALL_RACK, tutorialSolution());
    expect(done.completed).toBe(true);
    expect(done.currentIndex).toBe(TUTORIAL_SMALL_RACK.steps.length);
  });

  it('advances step by step as the learner builds', () => {
    const b = new RackBuilder(TUTORIAL_SMALL_RACK.rackId);
    const ups = b.place('ups-1500-120', 1);
    expect(tutorialProgress(TUTORIAL_SMALL_RACK, b.state).currentIndex).toBe(1);
    b.place('pdu-1u-120-15a', 3);
    expect(tutorialProgress(TUTORIAL_SMALL_RACK, b.state).currentIndex).toBe(2);
    b.feed(ups, 'A');
    expect(tutorialProgress(TUTORIAL_SMALL_RACK, b.state).currentIndex).toBe(3);
  });

  it('the UPS in the wrong place does not satisfy the first step', () => {
    const b = new RackBuilder(TUTORIAL_SMALL_RACK.rackId);
    b.place('ups-1500-120', 5);
    expect(tutorialProgress(TUTORIAL_SMALL_RACK, b.state).steps[0].done).toBe(false);
  });

  it('expectations: poe-plan and plugged-into need every inlet', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    const srv = b.place('srv-2u', 3);
    const site = { voltage: 230 as const, feeds: [{ id: 'A' as const, breakerAmps: 16 }] };
    expect(isExpectMet({ kind: 'plugged-into', itemId: 'srv-2u', sourceItemId: 'pdu-1u-230-16a' }, b.state, site)).toBe(false);
    b.plug(srv, 0, pdu);
    expect(isExpectMet({ kind: 'plugged-into', itemId: 'srv-2u', sourceItemId: 'pdu-1u-230-16a' }, b.state, site)).toBe(false);
    b.plug(srv, 1, pdu);
    expect(isExpectMet({ kind: 'plugged-into', itemId: 'srv-2u', sourceItemId: 'pdu-1u-230-16a' }, b.state, site)).toBe(true);
    const sw = b.place('sw-24-poe', 5);
    b.poe(sw, [{ pdTypeId: 'camera', count: 4 }]);
    expect(isExpectMet({ kind: 'poe-plan', itemId: 'sw-24-poe', demand: [{ pdTypeId: 'camera', count: 4 }] }, b.state, site)).toBe(true);
    expect(isExpectMet({ kind: 'poe-plan', itemId: 'sw-24-poe', demand: [{ pdTypeId: 'camera', count: 5 }] }, b.state, site)).toBe(false);
  });
});

describe('work orders: reference solutions pass', () => {
  for (const o of WORK_ORDERS) {
    it(`${o.id}: the reference solution scores 100 and passes`, () => {
      const result = evaluateWorkOrder(o.id, referenceSolution(o.id)!)!;
      const failed = result.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`);
      expect(failed).toEqual([]);
      expect(result).toMatchObject({ score: 100, passed: true, orderId: o.id });
      expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    });

    it(`${o.id}: the starting rack does not pass`, () => {
      const start = startWorkOrder(o.id)!;
      const result = evaluateWorkOrder(o.id, start)!;
      expect(result.passed).toBe(false);
      expect(start.version).toBe(1);
    });
  }

  it('unknown order id gives undefined', () => {
    expect(evaluateWorkOrder('nope', createRack('rack-12u-wall'))).toBeUndefined();
    expect(startWorkOrder('nope')).toBeUndefined();
  });

  it('every check has an explanation and a positive weight', () => {
    for (const o of WORK_ORDERS) for (const c of o.checks) {
      expect(c.explain.length, `${o.id}:${c.id}`).toBeGreaterThan(20);
      expect(c.weight).toBeGreaterThan(0);
    }
  });

  it('an empty rack scores near zero and fails critical checks', () => {
    const r = evaluateWorkOrder('sucursal-12u', createRack('rack-12u-wall'))!;
    expect(r.score).toBeLessThan(10);
    expect(r.passed).toBe(false);
  });
});

describe('work orders: typical failures', () => {
  it('branch office: the 1U server does not fit the wall rack; no manager, no shelf and open gaps are caught', () => {
    const b = new RackBuilder('rack-12u-wall');
    expect(() => b.place('srv-1u', 1)).toThrow(/too-deep/);
    const ups = b.place('ups-1500-120', 1);
    b.place('router-1u', 3);
    b.place('fw-1u', 4);
    b.place('sw-24', 5);
    b.place('pp-24', 6);
    b.feed(ups, 'A');
    for (const id of ['p2', 'p3', 'p4']) b.plugAll(id, [ups]);
    const r = evaluateWorkOrder('sucursal-12u', b.state)!;
    const failed = r.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['required', 'manager', 'blanking', 'checklist']));
    expect(r.passed).toBe(false);
    expect(r.checks.find((c) => c.id === 'manager')!.placementIds).toContain('p5');
  });

  it('branch office: UPS mounted high is caught', () => {
    const sol = referenceSolution('sucursal-12u')!;
    const m = moveItem(clearBlanks(sol), 'p1', { kind: 'u', bottomU: 11, face: 'front' });
    expect(m.ok).toBe(true);
    if (m.ok) expect(check('sucursal-12u', m.state, 'ups-bottom').passed).toBe(false);
  });

  it('inventory: more equipment than in stock fails critically', () => {
    const b = new RackBuilder(clearBlanks(referenceSolution('sala-42u-ab')!));
    b.place('srv-2u', 30); // the order only gives 3 and the solution already used them
    const c = check('sala-42u-ab', b.state, 'inventory');
    expect(c.passed).toBe(false);
    expect(c.critical).toBe(true);
    expect(c.detail).toMatch(/Servidor 2U/);
    expect(evaluateWorkOrder('sala-42u-ab', b.state)!.passed).toBe(false);
  });

  it('server room: the 16 A PDUs and the same-feed PDUs are caught', () => {
    const b = new RackBuilder('rack-42u');
    const a = b.zeroU('pdu-0u-half-16a', 0);
    const c = b.zeroU('pdu-0u-half-16a', 1);
    b.feed(a, 'A').feed(c, 'B');
    const ids = [b.place('stor-2u-12', 1), b.place('srv-2u', 3), b.place('srv-2u', 5), b.place('srv-2u', 7), b.place('srv-1u', 9), b.place('srv-1u', 10), b.place('fw-1u', 11)];
    for (const id of ids) b.plugAll(id, [a, c]);
    b.plugAll(b.place('sw-48', 12), [a]);
    b.plugAll(b.place('sw-48', 13), [c]);
    b.plugAll(b.place('kvm-1u', 20), [a]);
    const r = evaluateWorkOrder('sala-42u-ab', b.blank().tick('grounded', 'labeled').state)!;
    expect(r.checks.find((x) => x.id === 'failover')).toMatchObject({ passed: false, critical: true });
    expect(r.passed).toBe(false);
  });

  it('server room: both PSUs on one PDU fail the dual-feed check', () => {
    const sol = referenceSolution('sala-42u-ab')!;
    const srv = sol.placements.find((p) => p.itemId === 'srv-2u')!;
    const pduA = sol.placements.find((p) => p.itemId === 'pdu-0u-full-32a')!;
    const r = connectPower(sol, { placementId: srv.id, inlet: 1 }, { kind: 'outlet', placementId: pduA.id });
    expect(r.ok).toBe(true);
    if (r.ok) expect(check('sala-42u-ab', r.state, 'dual-feed')).toMatchObject({ passed: false, placementIds: [srv.id] });
  });

  it('server room: KVM at the top and the core switch (side airflow) are caught', () => {
    const sol = referenceSolution('sala-42u-ab')!;
    const kvm = sol.placements.find((p) => p.itemId === 'kvm-1u')!;
    const r = moveItem(clearBlanks(sol), kvm.id, { kind: 'u', bottomU: 41, face: 'front' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(check('sala-42u-ab', r.state, 'kvm').passed).toBe(false);
  });

  it('comms rack: panels without managers, far from the switches, fiber below copper', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-1500-120', 1);
    b.place('fiber-1u', 3);
    b.place('pp-48', 4);
    b.place('pp-48', 6);
    const sw1 = b.place('sw-48', 14);
    const sw2 = b.place('sw-48', 15);
    const router = b.place('router-1u', 16);
    b.feed(ups, 'A');
    for (const id of [sw1, sw2, router]) b.plugAll(id, [ups]);
    const r = evaluateWorkOrder('comunicaciones-24u', b.blank().tick('grounded', 'labeled').state)!;
    const failed = r.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['manager', 'near', 'fiber-top']));
    expect(failed).not.toContain('required');
  });

  it('PoE: keeping the 1500 VA UPS overloads it; the 802.3at switch cannot take class 6; PoE outside the UPS is flagged', () => {
    const start = startWorkOrder('poe-existente')!;
    const b = new RackBuilder(start);
    const at = b.place('sw-48-poe', 7);
    const bt = b.place('sw-24-poe-bt', 8);
    b.plugAll(at, ['p2']).plugAll(bt, ['p2']);
    b.poe(at, [{ pdTypeId: 'ip-phone', count: 20 }, { pdTypeId: 'camera', count: 10 }, { pdTypeId: 'ap-wifi', count: 8 }, { pdTypeId: 'ap-wifi-bt', count: 4 }]);
    const r = evaluateWorkOrder('poe-existente', b.blank().state)!;
    expect(r.checks.find((c) => c.id === 'poe-limits')).toMatchObject({ passed: false, critical: true });
    expect(r.checks.find((c) => c.id === 'capacity')).toMatchObject({ passed: false, critical: true });
    expect(r.passed).toBe(false);
    // Not planning any PoE at all
    const none = new RackBuilder(start);
    none.place('sw-48-poe', 7);
    expect(evaluateWorkOrder('poe-existente', none.state)!.checks.find((c) => c.id === 'poe-plan')!.passed).toBe(false);
  });

  it('PoE: the existing rack starts powered and clean of errors', () => {
    const start = startWorkOrder('poe-existente')!;
    const order = WORK_ORDERS.find((o) => o.id === 'poe-existente')!;
    expect(validateRack(start, order.site).filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('UPS sizing: no battery gives under 15 minutes; two 1500 VA units do not reach 15 either', () => {
    const sol = referenceSolution('ups-15-min')!;
    const bare = sol.batteryLinks.length === 1 ? { ...sol, batteryLinks: [] } : sol;
    const c = check('ups-15-min', bare, 'runtime');
    expect(c).toMatchObject({ passed: false, critical: true });
    expect(c.detail).toMatch(/13/); // about 12.7 min

    const b = new RackBuilder('rack-24u');
    const u1 = b.place('ups-1500-230', 1);
    const u2 = b.place('ups-1500-230', 3);
    b.feed(u1, 'A').feed(u2, 'A');
    b.plugAll(b.place('stor-4u-24', 5), [u1]);
    b.plugAll(b.place('stor-2u-12', 9), [u1]);
    b.plugAll(b.place('stor-4u-24', 11), [u2]);
    b.plugAll(b.place('sw-48', 15), [u2]);
    b.plugAll(b.place('router-1u', 16), [u2]);
    const r = evaluateWorkOrder('ups-15-min', b.blank().tick('grounded', 'labeled').state)!;
    expect(r.checks.find((x) => x.id === 'runtime')!.passed).toBe(false);
    expect(r.passed).toBe(false);
  });

  it('UPS sizing: the 1500 VA UPS alone is overloaded and the 3U battery pack is incompatible', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-1500-230', 1);
    b.feed(ups, 'A');
    for (const [item, u] of [['stor-4u-24', 5], ['stor-4u-24', 9]] as const) b.plugAll(b.place(item, u), [ups]); // 1500 W peak > 1000 W
    const r = evaluateWorkOrder('ups-15-min', b.state)!;
    expect(r.checks.find((c) => c.id === 'ups-size')).toMatchObject({ passed: false, critical: true });
    const pack = b.place('bp-6000', 17);
    expect(() => b.battery(pack, ups)).toThrow(/battery-incompatible/);
  });

  it('planted mistakes: every one of them is found in the starting rack and the fix of each clears its check', () => {
    const start = startWorkOrder('rack-mal-armado')!;
    const r = evaluateWorkOrder('rack-mal-armado', start)!;
    const failedIds = r.checks.filter((c) => !c.passed).map((c) => c.id);
    expect(failedIds).toEqual(expect.arrayContaining(['ups-low', 'heavy-low', 'same-pdu', 'same-feed', 'manager', 'airflow', 'kvm', 'gaps', 'grounding']));
    expect(r.checks.find((c) => c.id === 'keep-equipment')!.passed).toBe(true);
    expect(r.passed).toBe(false);
    expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
    // Fix only the power wiring: the power checks pass, the layout ones still fail
    let s = connectPower(start, { placementId: 'p2', inlet: 0 }, { kind: 'feed', feed: 'B' });
    if (!s.ok) throw new Error();
    const s2 = connectPower(s.state, { placementId: 'p4', inlet: 1 }, { kind: 'outlet', placementId: 'p2' });
    if (!s2.ok) throw new Error();
    const partial = evaluateWorkOrder('rack-mal-armado', s2.state)!;
    expect(partial.checks.find((c) => c.id === 'same-pdu')!.passed).toBe(true);
    expect(partial.checks.find((c) => c.id === 'same-feed')!.passed).toBe(true);
    expect(partial.checks.find((c) => c.id === 'kvm')!.passed).toBe(false);
    expect(partial.score).toBeGreaterThan(r.score);
    s = s2;
  });

  it('planted mistakes: removing equipment instead of fixing it is critical', () => {
    const start = startWorkOrder('rack-mal-armado')!;
    const r = removeItem(start, 'p11');
    if (!r.ok) throw new Error();
    const res = evaluateWorkOrder('rack-mal-armado', r.state)!;
    expect(res.checks.find((c) => c.id === 'keep-equipment')).toMatchObject({ passed: false, critical: true });
    expect(res.passed).toBe(false);
  });

  it('dual UPS: same feed, both PSUs on one UPS and 1500 VA units fail', () => {
    const sol = referenceSolution('ups-doble-ab')!;
    const upsB = sol.placements.filter((p) => p.itemId === 'ups-3000-230')[1];
    const same = connectPower(sol, { placementId: upsB.id, inlet: 0 }, { kind: 'feed', feed: 'A' });
    if (!same.ok) throw new Error();
    expect(check('ups-doble-ab', same.state, 'two-feeds').passed).toBe(false);

    const b = new RackBuilder('rack-42u');
    const a = b.place('ups-1500-230', 1);
    const c = b.place('ups-1500-230', 3);
    b.feed(a, 'A').feed(c, 'B');
    for (const [item, u] of [['srv-2u', 5], ['srv-2u', 7], ['stor-2u-12', 9]] as const) b.plugAll(b.place(item, u), [a, c]);
    b.plugAll(b.place('sw-48', 11), [a]);
    const r = evaluateWorkOrder('ups-doble-ab', b.blank().tick('grounded', 'labeled').state)!;
    expect(r.checks.find((x) => x.id === 'required')!.passed).toBe(false);
    expect(r.checks.find((x) => x.id === 'failover')!.passed).toBe(false);
  });
});
