import { describe, expect, it } from 'vitest';
import {
  BTU_PER_TON,
  RackBuilder,
  RUNTIME_RATE_DERATING,
  btuPerHourToTons,
  computePowerFlow,
  computeStats,
  getItem,
  poeAllocation,
  upsRuntimeMinutes,
  wattsToBtuPerHour,
} from './index';
import type { Site } from './index';

const site230: Site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }, { id: 'B', breakerAmps: 16 }] };
const site1: Site = { voltage: 230, feeds: [{ id: 'A', breakerAmps: 16 }] };

describe('unit conversions', () => {
  it('converts W to BTU/h and tons (1 W = 3.412142 BTU/h, 1 ton = 12 000 BTU/h)', () => {
    expect(wattsToBtuPerHour(1000)).toBeCloseTo(3412.142, 3);
    expect(btuPerHourToTons(12000)).toBe(1);
    expect(btuPerHourToTons(wattsToBtuPerHour(3517))).toBeCloseTo(1, 2); // 1 ton = 3.517 kW
    expect(BTU_PER_TON).toBe(12000);
  });
});

describe('UPS runtime model', () => {
  const ups = getItem('ups-3000-230')!.ups!; // 450 Wh, 2700 W

  it('matches hand-computed values', () => {
    // (450 - 0.55 * (800/2700) * 450) * 60 / 800 = 376.667 * 0.075
    expect(upsRuntimeMinutes(ups, 800)).toBeCloseTo(28.25, 6);
    // at 1000 W: (450 - 91.667) * 0.06
    expect(upsRuntimeMinutes(ups, 1000)).toBeCloseTo(21.5, 6);
    // full load: (450 * 0.45) * 60 / 2700
    expect(upsRuntimeMinutes(ups, 2700)).toBeCloseTo(4.5, 6);
    // external pack of 900 Wh adds its full energy
    expect(upsRuntimeMinutes(ups, 800, 900)).toBeCloseTo(95.75, 6);
    expect(RUNTIME_RATE_DERATING).toBe(0.55);
  });

  it('returns null with no load and 0 when overloaded', () => {
    expect(upsRuntimeMinutes(ups, 0)).toBeNull();
    expect(upsRuntimeMinutes(ups, 2700.01)).toBe(0);
  });

  it('is calibrated near the documented 1500 VA / 1000 W example (about 7 min full, 23 min half)', () => {
    const small = getItem('ups-1500-230')!.ups!;
    expect(upsRuntimeMinutes(small, 1000)!).toBeCloseTo(7.3, 0);
    expect(upsRuntimeMinutes(small, 500)!).toBeGreaterThan(18);
    expect(upsRuntimeMinutes(small, 500)!).toBeLessThan(25);
  });

  it('falls with load and rises with battery (monotonicity)', () => {
    for (const id of ['ups-1500-230', 'ups-3000-230', 'ups-6000-230']) {
      const spec = getItem(id)!.ups!;
      let last = Infinity;
      for (let w = 50; w <= spec.ratedW; w += 50) {
        const m = upsRuntimeMinutes(spec, w)!;
        expect(m).toBeLessThan(last);
        expect(m).toBeGreaterThan(0);
        last = m;
        expect(upsRuntimeMinutes(spec, w, 500)!).toBeGreaterThan(m);
        expect(upsRuntimeMinutes(spec, w, 1000)!).toBeGreaterThan(upsRuntimeMinutes(spec, w, 500)!);
      }
    }
  });

  it('is more than proportional: doubling the load more than halves the runtime', () => {
    expect(upsRuntimeMinutes(ups, 2000)!).toBeLessThan(upsRuntimeMinutes(ups, 1000)! / 2);
  });
});

describe('PoE', () => {
  it('sums the plan and caps the delivery at the budget', () => {
    const b = new RackBuilder('rack-24u');
    const sw = b.place('sw-48-poe', 1);
    b.poe(sw, [{ pdTypeId: 'ip-phone', count: 20 }]);
    const p = b.state.placements[0];
    expect(poeAllocation(p, getItem('sw-48-poe')!)).toEqual({ plannedW: 140, devices: 20, highestClass: 2, deliveredW: 140 });
    b.poe(sw, [{ pdTypeId: 'ap-wifi', count: 30 }]); // 900 W > 740 W budget
    expect(poeAllocation(b.state.placements[0], getItem('sw-48-poe')!)).toMatchObject({ plannedW: 900, deliveredW: 740, highestClass: 4 });
  });

  it('PoE adds delivered power / 0.9 to the switch demand and does not heat the rack', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    const sw = b.place('sw-48-poe', 3);
    b.plugAll(sw, [pdu]).poe(sw, [{ pdTypeId: 'ip-phone', count: 20 }]);
    const stats = computeStats(b.state, site1);
    expect(stats.typical.watts).toBeCloseTo(60 + 140 / 0.9, 6); // 215.556 W
    expect(stats.peak.watts).toBeCloseTo(90 + 140 / 0.9, 6);
    expect(stats.poeWatts).toBe(140);
    expect(stats.poeBudgetW).toBe(740);
    expect(stats.heatTypicalW).toBeCloseTo(60 + 140 / 0.9 - 140, 6); // 75.556 W stays in the rack
  });
});

describe('statistics (hand-checked)', () => {
  // PDU 16 A (U1) + two 2U servers (U3-4, U5-6) with both PSUs on the PDU.
  const base = () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1);
    b.feed(pdu, 'A');
    b.plugAll(b.place('srv-2u', 3), [pdu]);
    b.plugAll(b.place('srv-2u', 5), [pdu]);
    return { b, pdu };
  };

  it('space and weight', () => {
    const { b } = base();
    const s = computeStats(b.state, site1);
    expect(s.usedU).toBe(5);
    expect(s.freeU).toBe(19);
    expect(s.largestFreeBlock).toEqual({ bottomU: 7, sizeU: 18 });
    expect(s.weightKg).toBe(57.5);
    expect(s.weightCapacityKg).toBe(500);
    // (1.5 * 0.5 + 28 * 3 + 28 * 5) / 57.5 : each item counts at the middle of its span, measured from the bottom of U1
    expect(s.centerOfGravityU).toBeCloseTo(224.75 / 57.5, 6);
  });

  it('power, current per PDU and per feed at the site voltage', () => {
    const { b, pdu } = base();
    const s = computeStats(b.state, site1);
    expect(s.typical.watts).toBe(800);
    expect(s.peak.watts).toBe(1600);
    expect(s.peak.va).toBeCloseTo(1600 / 0.95, 6);
    const p = s.pdus.find((x) => x.placementId === pdu)!;
    expect(p.ratedAmps).toBe(16);
    expect(p.limitAmps).toBeCloseTo(12.8, 9);
    expect(p.typicalAmps).toBeCloseTo(800 / 0.95 / 230, 6); // 3.661 A
    expect(p.peakAmps).toBeCloseTo(1600 / 0.95 / 230, 6); // 7.323 A
    expect(p.outletsTotal).toBe(8);
    expect(p.outletsUsed).toBe(4);
    expect(p.feed).toBe('A');
    expect(s.feeds[0].peakAmps).toBeCloseTo(p.peakAmps, 9);
    expect(s.feeds[0].limitAmps).toBeCloseTo(12.8, 9);
  });

  it('heat in BTU/h and tons', () => {
    const { b } = base();
    const s = computeStats(b.state, site1);
    expect(s.heatTypicalW).toBe(800);
    expect(s.btuPerHourTypical).toBeCloseTo(800 * 3.412142, 3); // 2729.7
    expect(s.coolingTonsTypical).toBeCloseTo((800 * 3.412142) / 12000, 6); // 0.2275
    expect(s.btuPerHourPeak).toBeCloseTo(1600 * 3.412142, 3);
  });

  it('PDU rating depends on the site voltage (208 V rating differs from 230 V)', () => {
    const { b, pdu } = base();
    const s = computeStats(b.state, { voltage: 208, feeds: [{ id: 'A', breakerAmps: 20 }] });
    expect(s.pdus.find((x) => x.placementId === pdu)!.ratedAmps).toBe(20);
    const wrong = computeStats(b.state, { voltage: 120, feeds: [{ id: 'A', breakerAmps: 20 }] });
    expect(wrong.pdus[0].ratedAmps).toBe(0);
  });

  it('UPS: input includes losses, ratio is the larger of W and VA, runtime at typical load', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-3000-230', 1);
    b.feed(ups, 'A');
    b.plugAll(b.place('srv-2u', 3), [ups]);
    b.plugAll(b.place('srv-2u', 5), [ups]);
    const s = computeStats(b.state, site1);
    const u = s.upses[0];
    expect(u.peak.watts).toBe(1600);
    expect(u.peakRatio).toBeCloseTo(1600 / 2700, 9); // W is the limit (VA ratio is 0.561)
    expect(u.runtimeMin).toBeCloseTo(28.25, 6);
    expect(u.runtimePeakMin).toBeCloseTo(upsRuntimeMinutes(getItem('ups-3000-230')!.ups!, 1600)!, 9);
    // Online UPS: input = output / 0.94 efficiency, VA = W / 0.99
    expect(s.feeds[0].peak.watts).toBeCloseTo(1600 / 0.94, 6);
    expect(s.feeds[0].peakAmps).toBeCloseTo(1600 / 0.94 / 0.99 / 230, 6);
    // Losses heat the rack
    expect(s.heatTypicalW).toBeCloseTo(800 / 0.94, 6);
  });

  it('battery packs extend the runtime of their UPS only when cabled', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-3000-230', 1);
    const pack = b.place('bp-3000', 3);
    b.feed(ups, 'A');
    b.plugAll(b.place('srv-2u', 5), [ups]);
    const before = computeStats(b.state, site1).upses[0];
    b.battery(pack, ups);
    const after = computeStats(b.state, site1).upses[0];
    expect(after.batteryPacks).toBe(1);
    expect(after.batteryWh).toBe(1350);
    expect(after.runtimeMin!).toBeGreaterThan(before.runtimeMin!);
    expect(after.runtimeMin).toBeCloseTo(((450 + 900 - 0.55 * (400 / 2700) * 450) * 60) / 400, 6);
  });

  it('empty rack gives zeros and null centre of gravity', () => {
    const s = computeStats(new RackBuilder('rack-42u').state, site1);
    expect(s.usedU).toBe(0);
    expect(s.freeU).toBe(42);
    expect(s.centerOfGravityU).toBeNull();
    expect(s.typical.watts).toBe(0);
    expect(s.largestFreeBlock).toEqual({ bottomU: 1, sizeU: 42 });
  });

  it('unpowered equipment is reported', () => {
    const b = new RackBuilder('rack-24u');
    const sw = b.place('sw-24', 1);
    expect(computeStats(b.state, site1).unpoweredIds).toEqual([sw]);
  });
});

describe('power flow scenarios', () => {
  // Dual-PSU server split across PDU A (feed A) and PDU B (feed B).
  const ab = () => {
    const b = new RackBuilder('rack-24u');
    const a = b.place('pdu-1u-230-16a', 1);
    const c = b.place('pdu-1u-230-16a', 2);
    b.feed(a, 'A').feed(c, 'B');
    const srv = b.place('srv-2u', 4);
    b.plugAll(srv, [a, c]);
    return { b, a, c, srv };
  };

  it('spreads demand evenly in normal operation', () => {
    const { b, a, c } = ab();
    const flow = computePowerFlow(b.state, site230, { basis: 'peak' });
    const ua = flow.units.find((u) => u.placementId === a)!;
    const uc = flow.units.find((u) => u.placementId === c)!;
    expect(ua.output.watts).toBe(400);
    expect(uc.output.watts).toBe(400);
    expect(flow.feeds.map((f) => f.load.watts)).toEqual([400, 400]);
  });

  it('a failed feed moves the whole load to the other one', () => {
    const { b, a, srv } = ab();
    const flow = computePowerFlow(b.state, site230, { basis: 'peak', scenario: 'feed-down', failedFeeds: ['B'] });
    expect(flow.units.find((u) => u.placementId === a)!.output.watts).toBe(800);
    expect(flow.feeds.find((f) => f.feed === 'A')!.amps).toBeCloseTo(800 / 0.95 / 230, 6);
    expect(flow.feeds.find((f) => f.feed === 'B')!.live).toBe(false);
    expect(flow.devices.find((d) => d.placementId === srv)!.powered).toBe(true);
    const both = computePowerFlow(b.state, site230, { basis: 'peak', scenario: 'feed-down', failedFeeds: ['A', 'B'] });
    expect(both.devices[0].powered).toBe(false);
  });

  it('in an outage only UPS-backed paths stay up and take nothing from upstream', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-3000-230', 1);
    const pdu = b.place('pdu-1u-230-16a', 3);
    b.feed(ups, 'A').feed(pdu, 'B');
    const backed = b.place('sw-24', 5);
    const bare = b.place('sw-24', 6);
    b.plugAll(backed, [ups]).plugAll(bare, [pdu]);
    const flow = computePowerFlow(b.state, site230, { basis: 'typical', scenario: 'outage' });
    expect(flow.devices.find((d) => d.placementId === backed)!.powered).toBe(true);
    expect(flow.devices.find((d) => d.placementId === bare)!.powered).toBe(false);
    expect(flow.units.find((u) => u.placementId === ups)!.output.watts).toBe(25);
    expect(flow.feeds.every((f) => f.load.watts === 0)).toBe(true);
  });

  it('a PDU behind a UPS loads the UPS, not the feed', () => {
    const b = new RackBuilder('rack-24u');
    const ups = b.place('ups-3000-230', 1);
    const pdu = b.place('pdu-1u-230-16a', 3); // C20 input -> UPS C19 outlet
    b.feed(ups, 'A').plug(pdu, 0, ups);
    b.plugAll(b.place('srv-1u', 5), [pdu]);
    const flow = computePowerFlow(b.state, site1, { basis: 'typical' });
    expect(flow.units.find((u) => u.placementId === pdu)!.upsId).toBe(ups);
    expect(flow.units.find((u) => u.placementId === ups)!.output.watts).toBe(250);
    expect(flow.feeds[0].load.watts).toBeCloseTo(250 / 0.94, 6);
  });

  it('a device with no live PSU is off and creates no load', () => {
    const b = new RackBuilder('rack-24u');
    const pdu = b.place('pdu-1u-230-16a', 1); // no feed
    b.plugAll(b.place('sw-24', 3), [pdu]);
    const flow = computePowerFlow(b.state, site1, { basis: 'peak' });
    expect(flow.devices[0].powered).toBe(false);
    expect(flow.units[0].output.watts).toBe(0);
  });
});
