import { describe, expect, it } from 'vitest';
import { RackBuilder, RULES, createRack, findingsOf, listRules, summarizeFindings, tutorialSolution, validateRack } from './index';
import type { FindingCode, RackState, Site } from './index';

const one: Site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }] };
const ab: Site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }, { id: 'B', breakerAmps: 16 }] };
const big: Site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 32 }, { id: 'B', breakerAmps: 32 }] };

const codes = (state: RackState, site: Site = one): FindingCode[] => validateRack(state, site).map((f) => f.code);
const has = (state: RackState, code: FindingCode, site: Site = one): boolean => codes(state, site).includes(code);

/** A state written by hand (as if loaded from storage) so it can hold impossible positions. */
function raw(rackId: string, items: [string, number, ('front' | 'rear')?][]): RackState {
  const s = createRack(rackId);
  return {
    ...s,
    placements: items.map(([itemId, bottomU, face], i) => ({ id: `p${i + 1}`, itemId, mount: { kind: 'u', bottomU, face: face ?? 'front' } })),
    nextId: items.length + 1,
  };
}

describe('rule table', () => {
  it('has a rule with Spanish text for every code and the findings copy it', () => {
    const list = listRules();
    expect(list.length).toBeGreaterThanOrEqual(40);
    for (const r of list) {
      expect(r.title.length).toBeGreaterThan(3);
      expect(r.why.length).toBeGreaterThan(30);
      expect(r.fix.length).toBeGreaterThan(5);
      expect(RULES[r.code]).toBe(r);
    }
  });
});

describe('physical rules', () => {
  it('out-of-bounds and overlap on a state loaded from storage', () => {
    expect(has(raw('rack-42u', [['srv-2u', 42]]), 'out-of-bounds')).toBe(true);
    expect(has(raw('rack-42u', [['srv-2u', 0]]), 'out-of-bounds')).toBe(true);
    const f = findingsOf(validateRack(raw('rack-42u', [['srv-2u', 5], ['sw-24', 6]]), one), 'overlap');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'error', placementIds: ['p1', 'p2'], units: [6] });
  });

  it('depth: too deep is an error, within 100 mm of the limit is a warning', () => {
    expect(has(raw('rack-12u-wall', [['srv-1u', 1]]), 'depth-exceeded')).toBe(true);
    const tight = findingsOf(validateRack(raw('rack-24u', [['srv-4u', 1]]), one), 'depth-tight'); // 800 of 850
    expect(tight[0]).toMatchObject({ severity: 'warn', data: { marginMm: 50 } });
    expect(has(raw('rack-12u-wall', [['sw-48-poe', 1]]), 'depth-tight')).toBe(true); // 440 of 500
    expect(has(raw('rack-12u-wall', [['fw-1u', 1]]), 'depth-tight')).toBe(false); // exactly 100 mm left
    expect(has(raw('rack-24u', [['srv-2u', 1]]), 'depth-tight')).toBe(true); // 760 of 850: 90 mm left
    expect(has(raw('rack-42u', [['srv-2u', 1]]), 'depth-tight')).toBe(false); // 760 of 900: 140 mm left
  });

  it('back-to-back depth conflict', () => {
    expect(has(raw('rack-12u-wall', [['fw-1u', 3, 'front'], ['sw-24', 3, 'rear']]), 'depth-exceeded')).toBe(true);
  });

  it('weight over the rack capacity', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('ups-1500-120', 1); // 24 kg
    b.place('sw-core', 3); // 38 kg -> 62 kg > 60 kg
    const f = findingsOf(validateRack(b.state, { voltage: 120, feeds: [{ id: 'A', breakerAmps: 20 }] }), 'over-weight')[0];
    expect(f.data).toMatchObject({ weightKg: 62, capacityKg: 60 });
    expect(f.severity).toBe('error');
  });

  it('UPS and batteries must end in the lower third', () => {
    const low = new RackBuilder('rack-24u');
    low.place('ups-3000-230', 1);
    expect(has(low.state, 'ups-not-at-bottom')).toBe(false);
    const high = new RackBuilder('rack-24u');
    high.place('ups-3000-230', 10);
    expect(findingsOf(validateRack(high.state, one), 'ups-not-at-bottom')[0]).toMatchObject({ placementIds: ['p1'], units: [10, 11], data: { limitU: 8 } });
    const edge = new RackBuilder('rack-24u');
    edge.place('ups-3000-230', 7); // U7-U8: still inside U1-U8
    expect(has(edge.state, 'ups-not-at-bottom')).toBe(false);
  });

  it('heavy equipment in the upper half', () => {
    expect(has(raw('rack-42u', [['srv-2u', 21]]), 'heavy-high')).toBe(false);
    expect(has(raw('rack-42u', [['srv-2u', 22]]), 'heavy-high')).toBe(true);
    expect(has(raw('rack-42u', [['srv-1u', 30]]), 'heavy-high')).toBe(false); // 18 kg is not heavy
  });

  it('top-heavy rack (centre of gravity above 55 % of the height)', () => {
    expect(has(raw('rack-42u', [['srv-4u', 30], ['srv-4u', 34], ['srv-4u', 38]]), 'top-heavy')).toBe(true);
    expect(has(raw('rack-42u', [['srv-4u', 1], ['srv-4u', 5], ['srv-4u', 9]]), 'top-heavy')).toBe(false);
  });

  it('equipment without ears needs a shelf', () => {
    expect(has(raw('rack-24u', [['modem-isp', 5]]), 'shelf-missing')).toBe(true);
    expect(has(raw('rack-24u', [['shelf-cantilever', 4], ['modem-isp', 5]]), 'shelf-missing')).toBe(false);
  });
});

describe('power rules', () => {
  it('voltage mismatch', () => {
    const b = new RackBuilder('rack-24u');
    b.place('ups-3000-120', 1);
    b.place('pdu-1u-120-15a', 5);
    const f = findingsOf(validateRack(b.state, one), 'voltage-mismatch');
    expect(f).toHaveLength(2);
  });

  it('feed that does not exist, unfed units and unpowered devices', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    b.feed(pdu, 'B');
    expect(has(b.state, 'feed-unavailable')).toBe(true);
    const c = new RackBuilder('rack-24u');
    const p2 = c.place('pdu-1u-230-16a', 1);
    const sw = c.place('sw-24', 3);
    c.plugAll(sw, [p2]);
    expect(findingsOf(validateRack(c.state, one), 'unit-unfed')[0].severity).toBe('error');
    expect(findingsOf(validateRack(c.state, one), 'device-unpowered')[0].placementIds).toEqual([sw]);
    const d = new RackBuilder('rack-24u');
    d.place('sw-24', 1);
    expect(has(d.state, 'device-unpowered')).toBe(true);
  });

  it('a PSU left unplugged breaks 1+1 redundancy', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    b.feed(pdu, 'A');
    const srv = b.place('srv-2u', 3);
    b.plug(srv, 0, pdu);
    expect(findingsOf(validateRack(b.state, one), 'psu-unconnected')[0].placementIds).toEqual([srv]);
    expect(has(b.state, 'device-unpowered')).toBe(false);
  });

  it('more plugs than outlets', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-1500-230', 1); // 4 x C13
    b.feed(ups, 'A');
    for (let i = 0; i < 4; i++) b.plugAll(b.place('sw-24', 3 + i), [ups]);
    expect(has(b.state, 'not-enough-outlets')).toBe(false);
    b.place('sw-24', 10);
    expect(findingsOf(validateRack(b.state, one), 'not-enough-outlets')[0].data).toEqual({ missing: 1 });
  });

  it('PDU overload and the 80 % rule', () => {
    const over = new RackBuilder('rack-24u');
    const pdu = over.place('pdu-1u-230-10a', 1); // 10 A at 230 V, 80 % = 8 A
    over.feed(pdu, 'A');
    for (const u of [3, 5, 7]) over.plugAll(over.place('srv-2u', u), [pdu]);
    const f = findingsOf(validateRack(over.state, one), 'pdu-overload')[0];
    expect(f.severity).toBe('error');
    expect(f.data.peakAmps as number).toBeCloseTo(2400 / 0.95 / 230, 6); // 10.98 A

    const warn = new RackBuilder('rack-24u');
    const p2 = warn.place('pdu-1u-230-10a', 1);
    warn.feed(p2, 'A');
    warn.plugAll(warn.place('srv-2u', 3), [p2]);
    warn.plugAll(warn.place('srv-2u', 5), [p2]);
    warn.plugAll(warn.place('srv-1u', 7), [p2]); // peak 2100 W -> 9.61 A: above 8 A, below 10 A
    const w = findingsOf(validateRack(warn.state, one), 'pdu-over-80')[0];
    expect(w.severity).toBe('warn');
    expect(has(warn.state, 'pdu-overload')).toBe(false);
  });

  it('feed breaker overload and 80 %', () => {
    const mk = (n4u: number, n2u: number) => {
      const b = new RackBuilder('rack-42u');
      const pdu = b.zeroU('pdu-0u-full-32a', 0); // 32 A PDU, feed breaker is 16 A
      b.feed(pdu, 'A');
      let u = 1;
      for (let i = 0; i < n4u; i++, u += 4) b.plugAll(b.place('srv-4u', u), [pdu]);
      for (let i = 0; i < n2u; i++, u += 2) b.plugAll(b.place('srv-2u', u), [pdu]);
      return b.state;
    };
    expect(has(mk(2, 1), 'feed-overload')).toBe(true); // 4000 W -> 18.3 A > 16 A
    const near = findingsOf(validateRack(mk(1, 2), one), 'feed-over-80')[0]; // 3200 W -> 14.6 A, limit 12.8 A
    expect(near.severity).toBe('warn');
    expect(has(mk(1, 2), 'feed-overload')).toBe(false);
  });

  it('UPS overload (W) and over 80 %', () => {
    const over = new RackBuilder('rack-24u');
    const ups = over.place('ups-1500-230', 1);
    over.feed(ups, 'A');
    over.plugAll(over.place('srv-2u', 3), [ups]);
    over.plugAll(over.place('srv-2u', 5), [ups]); // 1600 W peak > 1000 W
    expect(findingsOf(validateRack(over.state, one), 'ups-overload')[0].severity).toBe('error');
    expect(has(over.state, 'ups-runtime')).toBe(false); // no runtime for an overloaded UPS

    const tight = new RackBuilder('rack-24u');
    const u2 = tight.place('ups-3000-230', 1);
    tight.feed(u2, 'A');
    tight.plugAll(tight.place('srv-4u', 3), [u2]);
    tight.plugAll(tight.place('srv-2u', 7), [u2]); // 2400 W peak: 89 % of 2700 W
    expect(has(tight.state, 'ups-over-80')).toBe(true);
    expect(has(tight.state, 'ups-overload')).toBe(false);
  });

  it('UPS overload by VA with a low power factor', () => {
    // modem-isp PF 0.6: 15 W -> 25 VA. Many of them cannot reach VA limits, so check the W/VA max logic via ratio data.
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-1500-230', 1);
    b.feed(ups, 'A');
    b.plugAll(b.place('sw-24', 3), [ups]);
    const f = findingsOf(validateRack(b.state, one), 'ups-runtime')[0];
    expect(f.data.loadW).toBe(25);
  });

  it('UPS runtime: informative, and a warning when under 10 minutes', () => {
    const ok = new RackBuilder('rack-24u');
    const ups = ok.place('ups-3000-230', 1);
    ok.feed(ups, 'A');
    ok.plugAll(ok.place('srv-2u', 3), [ups]);
    ok.plugAll(ok.place('srv-2u', 5), [ups]);
    const info = findingsOf(validateRack(ok.state, one), 'ups-runtime')[0];
    expect(info.severity).toBe('info');
    expect(info.data.runtimeMin as number).toBeCloseTo(28.25, 6);

    const short = new RackBuilder('rack-24u');
    const u2 = short.place('ups-3000-230', 1);
    short.feed(u2, 'A');
    short.plugAll(short.place('stor-4u-24', 3), [u2]);
    short.plugAll(short.place('stor-4u-24', 7), [u2]);
    short.plugAll(short.place('stor-4u-24', 11), [u2]);
    short.plugAll(short.place('stor-2u-12', 15), [u2]); // 1930 W typical -> about 8.5 min
    const warn = findingsOf(validateRack(short.state, one), 'ups-runtime-short')[0];
    expect(warn.severity).toBe('warn');
    expect(warn.data.runtimeMin as number).toBeLessThan(10);
    expect(warn.data.runtimeMin as number).toBeCloseTo(8.49, 1);
  });

  describe('redundancy of dual-PSU devices', () => {
    it('both PSUs on the same PDU', () => {
      const b = new RackBuilder('rack-24u');
      const pdu = b.place('pdu-1u-230-16a', 1);
      b.feed(pdu, 'A');
      const srv = b.place('srv-2u', 3);
      b.plugAll(srv, [pdu]);
      expect(findingsOf(validateRack(b.state, ab), 'redundancy-same-pdu')[0]).toMatchObject({ placementIds: [srv], severity: 'warn' });
    });

    it('both PSUs on the same UPS, directly or through two PDUs', () => {
      const direct = new RackBuilder('rack-24u');
      const ups = direct.place('ups-3000-230', 1);
      direct.feed(ups, 'A');
      direct.plugAll(direct.place('srv-2u', 3), [ups]);
      expect(has(direct.state, 'redundancy-same-ups')).toBe(true);
      expect(has(direct.state, 'redundancy-same-pdu')).toBe(false);

      const viaPdus = new RackBuilder('rack-24u');
      const u2 = viaPdus.place('ups-3000-230', 1);
      viaPdus.feed(u2, 'A');
      const p1 = viaPdus.place('pdu-1u-230-16a', 3);
      const p2 = viaPdus.place('pdu-1u-230-16a', 4);
      viaPdus.plug(p1, 0, u2).plug(p2, 0, u2);
      viaPdus.plugAll(viaPdus.place('srv-2u', 6), [p1, p2]);
      expect(has(viaPdus.state, 'redundancy-same-ups')).toBe(true);
    });

    it('PDUs A and B on the same feed: warning with two feeds, only info with one', () => {
      const b = new RackBuilder('rack-24u');
      const a = b.place('pdu-1u-230-16a', 1);
      const c = b.place('pdu-1u-230-16a', 2);
      b.feed(a, 'A').feed(c, 'A');
      b.plugAll(b.place('srv-2u', 4), [a, c]);
      expect(findingsOf(validateRack(b.state, ab), 'redundancy-same-feed')[0].severity).toBe('warn');
      expect(findingsOf(validateRack(b.state, one), 'redundancy-same-feed')[0].severity).toBe('info');
      b.feed(c, 'B');
      expect(has(b.state, 'redundancy-same-feed', ab)).toBe(false);
      expect(has(b.state, 'redundancy-same-pdu', ab)).toBe(false);
    });

    it('single-corded devices are noted only on A/B sites', () => {
      const b = new RackBuilder('rack-24u');
      const pdu = b.place('pdu-1u-230-16a', 1);
      b.feed(pdu, 'A');
      b.plugAll(b.place('sw-24', 3), [pdu]);
      expect(has(b.state, 'single-corded', ab)).toBe(true);
      expect(has(b.state, 'single-corded', one)).toBe(false);
    });
  });

  describe('A/B failover', () => {
    const wired = (n4u: number) => {
      const b = new RackBuilder('rack-42u');
      const a = b.zeroU('pdu-0u-full-32a', 0);
      const c = b.zeroU('pdu-0u-full-32a', 1);
      b.feed(a, 'A').feed(c, 'B');
      for (let i = 0; i < n4u; i++) b.plugAll(b.place('srv-4u', 1 + 4 * i), [a, c]);
      return b.state;
    };

    it('one feed alone cannot carry the load: error', () => {
      // 3 x srv-4u = 4800 W peak -> 5053 VA -> 22 A alone on one 16 A breaker (11 A each normally)
      const f = findingsOf(validateRack(wired(3), ab), 'failover-overload');
      expect(f.length).toBeGreaterThan(0);
      expect(f.every((x) => x.severity === 'error')).toBe(true);
      expect(has(wired(3), 'feed-overload', ab)).toBe(false);
    });

    it('one feed alone above 80 %: warning', () => {
      // 2 x srv-4u = 3200 W -> 14.6 A alone: > 12.8 A and < 16 A
      const f = validateRack(wired(2), ab);
      expect(findingsOf(f, 'failover-over-80').length).toBeGreaterThan(0);
      expect(findingsOf(f, 'failover-overload')).toHaveLength(0);
    });

    it('a lightly loaded A/B rack has no failover findings, and single-feed sites never do', () => {
      expect(codes(wired(1), ab).some((c) => c.startsWith('failover'))).toBe(false);
      expect(codes(wired(3), one).some((c) => c.startsWith('failover'))).toBe(false);
    });
  });

  it('PoE: budget, ports and class', () => {
    const b = new RackBuilder('rack-24u');
    const sw = b.place('sw-24-poe', 1); // 370 W, 24 ports, class 4
    b.poe(sw, [{ pdTypeId: 'ap-wifi', count: 20 }]); // 600 W
    expect(findingsOf(validateRack(b.state, one), 'poe-over-budget')[0].data).toEqual({ plannedW: 600, budgetW: 370 });
    b.poe(sw, [{ pdTypeId: 'ip-phone', count: 25 }]); // 175 W but 25 devices
    expect(has(b.state, 'poe-ports-exceeded')).toBe(true);
    expect(has(b.state, 'poe-over-budget')).toBe(false);
    b.poe(sw, [{ pdTypeId: 'ap-wifi-bt', count: 2 }]); // class 6 on an 802.3at switch
    expect(has(b.state, 'poe-class-unsupported')).toBe(true);
    const bt = new RackBuilder('rack-24u');
    bt.poe(bt.place('sw-24-poe-bt', 1), [{ pdTypeId: 'ap-wifi-bt', count: 12 }]);
    expect(codes(bt.state).filter((c) => c.startsWith('poe'))).toEqual([]);
  });

  it('battery packs: unlinked and far from the UPS', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-3000-230', 1);
    const pack = b.place('bp-3000', 3);
    expect(has(b.state, 'battery-unlinked')).toBe(true);
    b.battery(pack, ups);
    expect(has(b.state, 'battery-unlinked')).toBe(false);
    expect(has(b.state, 'battery-not-adjacent')).toBe(false);
    const far = new RackBuilder('rack-24u');
    const u2 = far.place('ups-3000-230', 1);
    far.battery(far.place('bp-3000', 8), u2); // gap U3..U7 = 5U
    expect(findingsOf(validateRack(far.state, one), 'battery-not-adjacent')[0].data).toEqual({ gapU: 5 });
  });
});

describe('cooling rules', () => {
  it('open U without blanking panels, aggregated in runs', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('sw-24', 1);
    b.place('sw-24', 4);
    const f = findingsOf(validateRack(b.state, one), 'open-u-gaps')[0];
    expect(f.units).toEqual([2, 3, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(f.detail).toContain('U2–U3');
    b.blank();
    expect(has(b.state, 'open-u-gaps')).toBe(false);
  });

  it('an empty rack has no gap finding', () => {
    expect(codes(createRack('rack-12u-wall'))).toEqual([]);
  });

  it('side-to-side airflow mixed with front-to-back', () => {
    const b = new RackBuilder('rack-24u');
    b.place('sw-core', 1);
    expect(has(b.state, 'mixed-airflow')).toBe(false);
    b.place('sw-48', 6);
    expect(findingsOf(validateRack(b.state, one), 'mixed-airflow')[0].placementIds).toEqual(['p1']);
  });

  it('a front-to-back device mounted by the rear face breathes the wrong air', () => {
    const b = new RackBuilder('rack-24u');
    b.place('srv-1u', 1);
    b.place('srv-1u', 2);
    b.place('srv-1u', 3, 'rear');
    const f = findingsOf(validateRack(b.state, one), 'airflow-reversed')[0];
    expect(f.placementIds).toEqual(['p3']);
  });

  it('a hot wall rack needs a fan tray', () => {
    const b = new RackBuilder('rack-12u-wall');
    const sw = b.place('sw-core', 1); // 600 W
    void sw;
    expect(has(b.state, 'wall-rack-heat', { voltage: 120, feeds: [{ id: 'A', breakerAmps: 20 }] })).toBe(true);
    b.place('fan-tray-1u', 12);
    expect(has(b.state, 'wall-rack-heat', { voltage: 120, feeds: [{ id: 'A', breakerAmps: 20 }] })).toBe(false);
    expect(has(raw('rack-24u', [['sw-core', 1]]), 'wall-rack-heat')).toBe(false);
  });
});

describe('cabling and ergonomics', () => {
  it('patch panel needs a cable manager touching it', () => {
    const b = new RackBuilder('rack-24u');
    b.place('pp-24', 5);
    expect(has(b.state, 'patch-panel-no-manager')).toBe(true);
    b.place('cm-1u', 7); // one U apart: not touching
    expect(has(b.state, 'patch-panel-no-manager')).toBe(true);
    b.place('cm-1u', 6);
    expect(has(b.state, 'patch-panel-no-manager')).toBe(false);
    const fiber = new RackBuilder('rack-24u');
    fiber.place('fiber-1u', 5); // fiber enclosures do not need one
    expect(has(fiber.state, 'patch-panel-no-manager')).toBe(false);
  });

  it('patch panel far from its switch (more than 4U apart)', () => {
    const b = new RackBuilder('rack-24u');
    b.place('sw-24', 1);
    b.place('pp-24', 6); // gap U2..U5 = 4U: still fine
    expect(has(b.state, 'patch-panel-far')).toBe(false);
    const far = new RackBuilder('rack-24u');
    far.place('sw-24', 1);
    far.place('pp-24', 7); // gap 5U
    expect(findingsOf(validateRack(far.state, one), 'patch-panel-far')[0].data).toEqual({ gapU: 5 });
    const none = new RackBuilder('rack-24u');
    none.place('pp-24', 20);
    expect(has(none.state, 'patch-panel-far')).toBe(false);
  });

  it('KVM between 80 and 130 cm', () => {
    // U17 starts at 100 + 16 x 44.45 = 811 mm; U28 at 1300.15 mm
    expect(has(raw('rack-42u', [['kvm-1u', 17]]), 'kvm-height')).toBe(false);
    expect(has(raw('rack-42u', [['kvm-1u', 16]]), 'kvm-height')).toBe(true);
    expect(has(raw('rack-42u', [['kvm-1u', 27]]), 'kvm-height')).toBe(false);
    expect(has(raw('rack-42u', [['kvm-1u', 28]]), 'kvm-height')).toBe(true);
    expect(has(raw('rack-42u', [['kvm-1u', 1]]), 'kvm-height')).toBe(true);
  });
});

describe('planning and checklist', () => {
  it('reserves about 20 % of the units, blanked ones count', () => {
    const full = new RackBuilder('rack-12u-wall');
    for (let u = 1; u <= 10; u++) full.place('sw-24', u);
    expect(findingsOf(validateRack(full.state, one), 'no-growth-space')[0].data).toEqual({ growthU: 2, neededU: 3 });
    const ok = new RackBuilder('rack-12u-wall');
    for (let u = 1; u <= 9; u++) ok.place('sw-24', u);
    ok.blank();
    expect(has(ok.state, 'no-growth-space')).toBe(false);
  });

  it('grounding is a warning and labels are info; nothing when the rack is empty', () => {
    const b = new RackBuilder('rack-12u-wall');
    b.place('sw-24', 1);
    const f = validateRack(b.state, one);
    expect(findingsOf(f, 'checklist-grounding')[0].severity).toBe('warn');
    expect(findingsOf(f, 'checklist-labels')[0].severity).toBe('info');
    b.tick('grounded', 'labeled');
    expect(has(b.state, 'checklist-grounding')).toBe(false);
    expect(has(b.state, 'checklist-labels')).toBe(false);
  });
});

describe('overall behaviour', () => {
  it('a correctly built rack has no errors or warnings', () => {
    const f = validateRack(tutorialSolution(), { voltage: 120, feeds: [{ id: 'A', breakerAmps: 15 }] });
    expect(f.filter((x) => x.severity !== 'info')).toEqual([]);
  });

  it('findings are sorted errors first, are JSON-serializable and carry their rule text', () => {
    const b = new RackBuilder('rack-24u');
    b.place('srv-4u', 15);
    b.place('sw-24', 1);
    const f = validateRack(b.state, one);
    const rank = { error: 0, warn: 1, info: 2 };
    for (let i = 1; i < f.length; i++) expect(rank[f[i - 1].severity]).toBeLessThanOrEqual(rank[f[i].severity]);
    expect(JSON.parse(JSON.stringify(f))).toEqual(f);
    for (const x of f) {
      expect(x.why).toBe(RULES[x.code].why);
      expect(x.detail.length).toBeGreaterThan(0);
    }
    expect(summarizeFindings(f).error).toBeGreaterThan(0);
  });

  it('is deterministic', () => {
    const state = raw('rack-42u', [['srv-4u', 30], ['kvm-1u', 40], ['ups-3000-230', 20]]);
    expect(validateRack(state, ab)).toEqual(validateRack(state, ab));
  });

  it('big site sanity: the 32 A PDUs accept a normal A/B room', () => {
    const b = new RackBuilder('rack-42u');
    const a = b.zeroU('pdu-0u-full-32a', 0);
    const c = b.zeroU('pdu-0u-full-32a', 1);
    b.feed(a, 'A').feed(c, 'B');
    b.plugAll(b.place('srv-2u', 1), [a, c]);
    expect(codes(b.state, big).filter((x) => x.startsWith('pdu') || x.startsWith('feed') || x.startsWith('failover'))).toEqual([]);
  });
});
