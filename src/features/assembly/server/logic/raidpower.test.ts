import { describe, expect, it } from 'vitest';
import { createBuild } from './build';
import { estimatePower, BTU_PER_WATT_HOUR } from './power';
import { eligibleDrives, estimateRebuildHours, formatCapacity, gbToGib, previewRaid, raidLayout, raidOverview, raidSurvives, RAID_LEVELS } from './raid';
import { drop, edit, put, tower, u1, u2 } from './testkit';
import { analyze } from './analysis';
import { REFERENCE_BLUEPRINTS } from './procedures';
import { assemble } from './blueprint';
import type { RaidLevel } from './types';

describe('RAID capacity math for every level', () => {
  const cases: [RaidLevel, number[], number, number, number][] = [
    // level, sizes, usable, faultTolerance, bestCase
    [0, [2000, 2000], 4000, 0, 0],
    [0, [2000, 2000, 4000], 6000, 0, 0],
    [1, [4000, 4000], 4000, 1, 1],
    [1, [2000, 4000], 2000, 1, 1],
    [5, [2000, 2000, 2000], 4000, 1, 1],
    [5, [2000, 2000, 2000, 2000], 6000, 1, 1],
    [5, [2000, 2000, 4000, 4000], 6000, 1, 1],
    [6, [2000, 2000, 2000, 2000], 4000, 2, 2],
    [6, [8000, 8000, 8000, 8000, 8000, 8000, 8000, 8000], 48000, 2, 2],
    [10, [1000, 1000, 1000, 1000], 2000, 1, 2],
    [10, [1000, 1000, 1000, 1000, 1000, 1000], 3000, 1, 3],
  ];
  for (const [level, sizes, usable, ft, best] of cases) {
    it(`RAID ${level} of ${sizes.join('+')} GB`, () => {
      const l = raidLayout(level, sizes);
      expect(l.ok).toBe(true);
      expect(l.usableGb).toBe(usable);
      expect(l.faultTolerance).toBe(ft);
      expect(l.bestCaseFaultTolerance).toBe(best);
      expect(l.rawGb).toBe(sizes.reduce((a, b) => a + b, 0));
      expect(l.wastedGb).toBe(l.rawGb - Math.min(...sizes) * sizes.length);
      expect(l.efficiency).toBeCloseTo(usable / l.rawGb, 6);
    });
  }
  it('rejects bad drive counts with a Spanish reason', () => {
    expect(raidLayout(1, [1000]).ok).toBe(false);
    expect(raidLayout(1, [1000, 1000, 1000]).error).toMatch(/exactamente 2/);
    expect(raidLayout(5, [1000, 1000]).error).toMatch(/al menos 3/);
    expect(raidLayout(6, [1000, 1000, 1000]).error).toMatch(/al menos 4/);
    expect(raidLayout(10, [1000, 1000, 1000, 1000, 1000]).error).toMatch(/par/);
    expect(raidLayout(0, [1000]).error).toMatch(/al menos 2/);
    expect(raidLayout(0, [1000, 0]).ok).toBe(false);
  });
  it('knows the survival rules (RAID 10 depends on which mirror loses drives)', () => {
    expect(raidSurvives(0, [false, false])).toBe(true);
    expect(raidSurvives(0, [true, false])).toBe(false);
    expect(raidSurvives(1, [true, false])).toBe(true);
    expect(raidSurvives(1, [true, true])).toBe(false);
    expect(raidSurvives(5, [true, false, false])).toBe(true);
    expect(raidSurvives(5, [true, true, false])).toBe(false);
    expect(raidSurvives(6, [true, true, false, false])).toBe(true);
    expect(raidSurvives(6, [true, true, true, false])).toBe(false);
    expect(raidSurvives(10, [true, false, true, false])).toBe(true); // one per mirror
    expect(raidSurvives(10, [true, true, false, false])).toBe(false); // a whole mirror
  });
  it('lists the five levels with Spanish text and estimates rebuild time', () => {
    expect(RAID_LEVELS.map((l) => l.level)).toEqual([0, 1, 5, 6, 10]);
    expect(estimateRebuildHours(8000, 'HDD')).toBeCloseTo(22.2, 1);
    expect(estimateRebuildHours(960, 'SSD')).toBeLessThan(1.5);
  });
  it('formats capacities', () => {
    expect(formatCapacity(480)).toBe('480 GB');
    expect(formatCapacity(1920)).toBe('1.92 TB');
    expect(formatCapacity(48000)).toBe('48 TB');
    expect(gbToGib(1000)).toBeCloseTo(931.32, 1);
  });
});

describe('RAID utility (read side)', () => {
  const b = () => u2({ cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2, 3, 4].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', os: null });
  it('lists eligible drives and previews a layout', () => {
    expect(eligibleDrives(b(), 'pcie:2')).toEqual(['bay:1', 'bay:2', 'bay:3', 'bay:4']);
    const p = previewRaid(b(), 'pcie:2', 5, ['bay:1', 'bay:2', 'bay:3']);
    expect(p.errors).toEqual([]);
    expect(p.layout.usableGb).toBe(4000);
    expect(previewRaid(b(), 'pcie:2', 5, ['bay:1', 'bay:2']).errors.length).toBeGreaterThan(0);
    expect(previewRaid(b(), 'pcie:2', 0, ['bay:1', 'bay:2']).notes.join(' ')).toMatch(/RAID 0/);
  });
  it('overview reports the lost member and the rebuild estimate', () => {
    const built = assemble({ ...REFERENCE_BLUEPRINTS['rack-2u'], cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2, 3].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', raid: [{ controller: 'pcie:2', level: 5, bays: [1, 2, 3] }], os: { vd: 0 } });
    expect(raidOverview(built)[0]).toMatchObject({ state: 'optimal', lostMembers: [], rebuildHours: null, remainingTolerance: 1 });
    const sick = put(built, 'bay:2', 'hdd-lff-sata-2tb', { damaged: true, damageCause: 'wear' });
    const o = raidOverview(sick)[0];
    expect(o?.state).toBe('degraded');
    expect(o?.lostMembers).toEqual([1]);
    expect(o?.rebuildHours).toBeGreaterThan(5);
    expect(o?.remainingTolerance).toBe(0);
  });
});

describe('estimatePower', () => {
  it('sums the base board and every part: idle ≤ typical ≤ peak', () => {
    const p = estimatePower(tower());
    expect(p.lines[0]?.source).toBe('platform');
    expect(p.idleW).toBeLessThan(p.typicalW);
    expect(p.typicalW).toBeLessThan(p.peakW);
    // 28 board + 65 CPU + 2×4 DIMM + 4 fans... computed by hand: see catalog
    expect(p.peakW).toBeCloseTo(28 + 65 + 8 + 8 + 8.5 + 3, 0); // board + CPU + 2 DIMM(4 W) + 2 fans(4 W) + HDD + ... see below
  });
  it('wall power and heat follow the efficiency of the weakest PSU', () => {
    const p = estimatePower(tower());
    expect(p.efficiency).toBe(0.85); // 80 PLUS Bronze, fixed
    expect(p.wallPeakW).toBeCloseTo(p.peakW / 0.85, 0);
    expect(p.btuPerHourPeak).toBe(Math.round(p.wallPeakW * BTU_PER_WATT_HOUR));
    const hp = estimatePower(u1());
    expect(hp.efficiency).toBe(0.94); // Platinum hot-plug
  });
  it('sizes redundancy: capacity of one PSU when there are two, total when there is one', () => {
    const two = estimatePower(u1()).psu;
    expect(two).toMatchObject({ installed: 2, totalW: 1100, redundantW: 550, sizingW: 550, redundancy: 'redundant' });
    expect(two.margin).toBeGreaterThan(0.2);
    const one = estimatePower(drop(u1(), 'psu:2')).psu;
    expect(one).toMatchObject({ installed: 1, totalW: 550, redundantW: 0, sizingW: 550, redundancy: 'none' });
  });
  it('damaged or unseated PSUs do not count', () => {
    const b = put(u1(), 'psu:2', 'psu-hp-550-plat', { damaged: true });
    expect(estimatePower(b).psu.totalW).toBe(550);
    expect(estimatePower(put(u1(), 'psu:2', 'psu-hp-550-plat', { seated: false })).psu.installed).toBe(2);
  });
  it('no PSU: null margin and the default efficiency', () => {
    const p = estimatePower(drop(tower(), 'psu:1'));
    expect(p.psu.margin).toBeNull();
    expect(p.efficiency).toBe(0.9);
  });
  it('recommends the smallest catalog PSU with 20 % headroom', () => {
    const p = estimatePower(tower());
    expect(p.recommendedPsuW).toBe(300);
    const big = estimatePower(assemble({ ...REFERENCE_BLUEPRINTS['rack-1u'], cpus: ['cpu-4677-32c', 'cpu-4677-32c'], heatsink: 'hs-4677-1u-perf', dimms: [{ part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 }, { part: 'dimm-ddr5-rdimm-32', cpu: 2, count: 4 }], psus: ['psu-hp-1100-tit', 'psu-hp-1100-tit'] }));
    expect(big.peakW).toBeGreaterThan(600);
    expect(big.recommendedPsuW).toBeGreaterThanOrEqual(big.peakW / 0.8);
  });
  it('an empty chassis only draws the base board', () => {
    const p = estimatePower(createBuild('rack-2u'));
    expect(p.peakW).toBe(75);
    expect(p.idleW).toBe(50);
  });
  it('analysis agrees with the estimate', () => {
    expect(analyze(u2()).power.peakW).toBe(estimatePower(u2()).peakW);
    void edit;
  });
});
