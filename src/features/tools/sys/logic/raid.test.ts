import { describe, expect, it } from 'vitest';
import { RAID_LEVELS, RAID_LEVEL_INFO, calculateRaid, compareRaidLevels, uniformDisks, ureProbability, validSpanCounts, validateRaidDiskCount } from './raid';
import type { RaidInput, RaidResult } from './raid';

const TB = 1e12;

function calc(input: RaidInput): RaidResult {
  const r = calculateRaid(input);
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.message}`);
  return r.value;
}

function errorCode(input: RaidInput): string {
  const r = calculateRaid(input);
  return r.ok ? 'ok' : r.error.code;
}

describe('calculateRaid — capacity and fault tolerance per level', () => {
  it('RAID 0: 3 × 500 GB = 1.5 TB, no fault tolerance', () => {
    const r = calc({ level: '0', diskSizes: [500, 500, 500], unit: 'GB' });
    expect(r.usable.bytes).toBe(1.5 * TB);
    expect(r.usable.decimal.text).toBe('1.5 TB');
    expect(r.overhead.bytes).toBe(0);
    expect(r.efficiencyPercent).toBe(100);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 0, bestCase: 0 });
    expect(r.rebuild.canRebuild).toBe(false);
    expect(r.rebuild.risk).toBe('critical');
    expect(r.rebuild.riskLabel).toBe('crítico');
  });

  it('RAID 1: 2 × 1 TB = 1 TB, tolerates 1', () => {
    const r = calc({ level: '1', diskSizes: [1, 1] });
    expect(r.usable.bytes).toBe(1 * TB);
    expect(r.breakdown.mirror.bytes).toBe(1 * TB);
    expect(r.efficiencyPercent).toBe(50);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 1, bestCase: 1 });
    expect(r.layout.map((d) => d.role)).toEqual(['data', 'mirror']);
  });

  it('RAID 1 as a 3-way mirror tolerates 2 and warns about controllers', () => {
    const r = calc({ level: '1', diskSizes: [1, 1, 1] });
    expect(r.usable.bytes).toBe(1 * TB);
    expect(r.faultTolerance.guaranteed).toBe(2);
    expect(r.rebuild.redundancyDuringRebuild).toBe(1);
    expect(r.warnings.some((w) => w.includes('más de 2 disks'))).toBe(true);
  });

  it('RAID 5: 4 × 4 TB = 12 TB (10.91 TiB), tolerates 1', () => {
    const r = calc({ level: '5', diskSizes: uniformDisks(4, 4) });
    expect(r.usable.bytes).toBe(12 * TB);
    expect(r.usable.binary.text).toBe('10.91 TiB');
    expect(r.raw.bytes).toBe(16 * TB);
    expect(r.overhead.bytes).toBe(4 * TB);
    expect(r.breakdown.parity.bytes).toBe(4 * TB);
    expect(r.efficiencyPercent).toBe(75);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 1, bestCase: 1 });
    expect(r.osView.binary).toBe('10.91 TiB');
    expect(r.osView.explanation).toContain('10.91 TB');
  });

  it('RAID 6: 6 × 4 TB = 16 TB, tolerates 2', () => {
    const r = calc({ level: '6', diskSizes: uniformDisks(6, 4) });
    expect(r.usable.bytes).toBe(16 * TB);
    expect(r.breakdown.parity.bytes).toBe(8 * TB);
    expect(r.efficiencyPercent).toBeCloseTo(66.6667, 3);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 2, bestCase: 2 });
  });

  it('RAID 10: 6 × 2 TB = 6 TB, guaranteed 1, best case 3', () => {
    const r = calc({ level: '10', diskSizes: uniformDisks(6, 2) });
    expect(r.usable.bytes).toBe(6 * TB);
    expect(r.breakdown.mirror.bytes).toBe(6 * TB);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 1, bestCase: 3 });
    expect(r.layout.map((d) => d.group)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(r.layout.map((d) => d.role)).toEqual(['data', 'mirror', 'data', 'mirror', 'data', 'mirror']);
  });

  it('RAID 50: 6 × 4 TB in 2 spans of 3 = 16 TB, guaranteed 1, best case 2', () => {
    const r = calc({ level: '50', diskSizes: uniformDisks(6, 4) });
    expect(r.spans).toBe(2);
    expect(r.disksPerSpan).toBe(3);
    expect(r.usable.bytes).toBe(16 * TB);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 1, bestCase: 2 });
    expect(r.layout.map((d) => d.group)).toEqual([0, 0, 0, 1, 1, 1]);
  });

  it('RAID 50 picks the smallest valid span count (9 disks → 3 spans of 3)', () => {
    const r = calc({ level: '50', diskSizes: uniformDisks(9, 4) });
    expect(r.spans).toBe(3);
    expect(r.usable.bytes).toBe(24 * TB);
    expect(r.validSpanCounts).toEqual([3]);
  });

  it('RAID 50 honours an explicit span count (12 disks, 4 spans → 32 TB)', () => {
    const r = calc({ level: '50', diskSizes: uniformDisks(12, 4), spans: 4 });
    expect(r.disksPerSpan).toBe(3);
    expect(r.usable.bytes).toBe(32 * TB);
    expect(r.faultTolerance.bestCase).toBe(4);
    expect(r.validSpanCounts).toEqual([2, 3, 4]);
  });

  it('RAID 60: 8 × 4 TB in 2 spans of 4 = 16 TB, guaranteed 2, best case 4', () => {
    const r = calc({ level: '60', diskSizes: uniformDisks(8, 4) });
    expect(r.spans).toBe(2);
    expect(r.usable.bytes).toBe(16 * TB);
    expect(r.breakdown.parity.bytes).toBe(16 * TB);
    expect(r.faultTolerance).toMatchObject({ guaranteed: 2, bestCase: 4 });
  });

  it('JBOD adds every disk in full, even with mixed sizes', () => {
    const r = calc({ level: 'JBOD', diskSizes: [1, 2, 4] });
    expect(r.usable.bytes).toBe(7 * TB);
    expect(r.breakdown.unused.bytes).toBe(0);
    expect(r.faultTolerance.guaranteed).toBe(0);
    expect(r.layout.every((d) => d.unusedBytes === 0)).toBe(true);
    expect(calc({ level: 'JBOD', diskSizes: [8] }).usable.bytes).toBe(8 * TB);
  });
});

describe('calculateRaid — mixed sizes and hot spares', () => {
  it('uses the smallest disk for every member', () => {
    const r = calc({ level: '5', diskSizes: [2, 4, 4, 4] });
    expect(r.mixedSizes).toBe(true);
    expect(r.memberSize.bytes).toBe(2 * TB);
    expect(r.usable.bytes).toBe(6 * TB);
    expect(r.raw.bytes).toBe(14 * TB);
    expect(r.breakdown.unused.bytes).toBe(6 * TB);
    expect(r.breakdown.parity.bytes).toBe(2 * TB);
    expect(r.overhead.bytes).toBe(8 * TB);
    expect(r.layout[1].unusedBytes).toBe(2 * TB);
    expect(r.layout[1].segments.map((s) => s.kind)).toEqual(['data', 'parity', 'unused']);
    expect(r.warnings.some((w) => w.includes('tamaños distintos'))).toBe(true);
  });

  it('takes hot spares out of the array (5 × 4 TB RAID 5 with 1 spare = 12 TB)', () => {
    const r = calc({ level: '5', diskSizes: uniformDisks(5, 4), hotSpares: 1 });
    expect(r.totalDisks).toBe(5);
    expect(r.arrayDisks).toBe(4);
    expect(r.usable.bytes).toBe(12 * TB);
    expect(r.raw.bytes).toBe(20 * TB);
    expect(r.overhead.bytes).toBe(8 * TB);
    expect(r.breakdown.spare.bytes).toBe(4 * TB);
    expect(r.layout[4].role).toBe('spare');
    expect(r.layout[4].segments).toEqual([{ kind: 'spare', fraction: 1, bytes: 4 * TB }]);
    expect(r.stripes[0].cells[4]).toEqual({ kind: 'spare', label: 'HS' });
    expect(r.faultTolerance.guaranteed).toBe(1);
    expect(r.faultTolerance.explanation).toContain('hot spare');
  });

  it('chooses the largest disks as spares so they can replace any member', () => {
    const r = calc({ level: '5', diskSizes: [2, 4, 4, 4], hotSpares: 1 });
    expect(r.layout.map((d) => d.role)).toEqual(['data+parity', 'data+parity', 'data+parity', 'spare']);
    expect(r.usable.bytes).toBe(4 * TB);
    const big = calc({ level: '1', diskSizes: [8, 2, 2], hotSpares: 1 });
    expect(big.layout[0].role).toBe('spare');
    expect(big.usable.bytes).toBe(2 * TB);
  });

  it('the breakdown always adds up to the raw capacity', () => {
    const cases: RaidInput[] = [
      { level: '5', diskSizes: [2, 4, 4, 4], hotSpares: 1 },
      { level: '6', diskSizes: [3, 4, 6, 8, 8] },
      { level: '10', diskSizes: [1, 2, 3, 4, 5, 6, 7], hotSpares: 1 },
      { level: '60', diskSizes: uniformDisks(13, 10), hotSpares: 1, spans: 3 },
      { level: 'JBOD', diskSizes: [1, 2, 3] },
    ];
    for (const c of cases) {
      const r = calc(c);
      const b = r.breakdown;
      expect(b.data.bytes + b.parity.bytes + b.mirror.bytes + b.spare.bytes + b.unused.bytes).toBeCloseTo(r.raw.bytes, 0);
      for (const disk of r.layout) {
        expect(disk.segments.reduce((a, s) => a + s.fraction, 0)).toBeCloseTo(1, 12);
        expect(disk.segments.reduce((a, s) => a + s.bytes, 0)).toBeCloseTo(disk.sizeBytes, 0);
      }
    }
  });
});

describe('calculateRaid — layout and stripes', () => {
  it('RAID 5 spreads parity evenly over the members', () => {
    const r = calc({ level: '5', diskSizes: uniformDisks(4, 4) });
    for (const disk of r.layout) {
      expect(disk.role).toBe('data+parity');
      expect(disk.segments).toEqual([
        { kind: 'data', fraction: 0.75, bytes: 3 * TB },
        { kind: 'parity', fraction: 0.25, bytes: 1 * TB },
      ]);
    }
  });

  const labels = (r: RaidResult) => r.stripes.map((row) => row.cells.map((c) => c.label).join(' '));

  it('draws the classic RAID 5 rotation', () => {
    expect(labels(calc({ level: '5', diskSizes: uniformDisks(4, 1) }))).toEqual(['A1 A2 A3 Ap', 'B1 B2 Bp B3', 'C1 Cp C2 C3', 'Dp D1 D2 D3']);
  });
  it('draws the classic RAID 6 rotation', () => {
    expect(labels(calc({ level: '6', diskSizes: uniformDisks(5, 1) }))).toEqual(['A1 A2 A3 Ap Aq', 'B1 B2 Bp Bq B3', 'C1 Cp Cq C2 C3', 'Dp Dq D1 D2 D3']);
  });
  it('draws RAID 0, 1, 10, 50 and JBOD', () => {
    expect(labels(calc({ level: '0', diskSizes: uniformDisks(3, 1) }))[0]).toBe('A1 A2 A3');
    expect(labels(calc({ level: '1', diskSizes: uniformDisks(2, 1) }))[1]).toBe('B1 B1');
    expect(labels(calc({ level: '10', diskSizes: uniformDisks(4, 1) }))[0]).toBe('A1 A1 A2 A2');
    expect(labels(calc({ level: '50', diskSizes: uniformDisks(6, 1) }))[0]).toBe('A1 A2 Ap A3 A4 Ap');
    expect(labels(calc({ level: 'JBOD', diskSizes: [1, 1] }))).toEqual(['1 5', '2 6', '3 7', '4 8']);
  });
  it('marks cell kinds', () => {
    const r = calc({ level: '10', diskSizes: uniformDisks(4, 1) });
    expect(r.stripes[0].cells.map((c) => c.kind)).toEqual(['data', 'mirror', 'data', 'mirror']);
    const r6 = calc({ level: '6', diskSizes: uniformDisks(4, 1) });
    expect(r6.stripes[0].cells.map((c) => c.kind)).toEqual(['data', 'data', 'parity', 'parity']);
  });
});

describe('calculateRaid — performance and rebuild', () => {
  it('reports rule-of-thumb factors', () => {
    const r5 = calc({ level: '5', diskSizes: uniformDisks(4, 4) });
    expect(r5.performance.writePenalty).toBe(4);
    expect(r5.performance.readFactor).toBe(3);
    expect(r5.performance.randomWriteFactor).toBe(1);
    const r10 = calc({ level: '10', diskSizes: uniformDisks(4, 4) });
    expect(r10.performance.writePenalty).toBe(2);
    expect(r10.performance.randomWriteFactor).toBe(2);
    const r6 = calc({ level: '6', diskSizes: uniformDisks(6, 4) });
    expect(r6.performance.writePenalty).toBe(6);
    expect(r6.performance.randomWriteFactor).toBe(1);
    expect(calc({ level: '0', diskSizes: uniformDisks(4, 4) }).performance.randomWriteFactor).toBe(4);
    // mirrors: every write goes to all copies, so the array writes like a single disk
    const r1 = calc({ level: '1', diskSizes: uniformDisks(2, 4) });
    expect(r1.performance.writePenalty).toBe(2);
    expect(r1.performance.randomWriteFactor).toBe(1);
    const r1x3 = calc({ level: '1', diskSizes: uniformDisks(3, 4) });
    expect(r1x3.performance.writePenalty).toBe(3);
    expect(r1x3.performance.randomWriteFactor).toBe(1);
  });

  it('estimates the RAID 5 rebuild: 4 TB at 100 MB/s = 11.1 h, reads 12 TB, URE risk high', () => {
    const r = calc({ level: '5', diskSizes: uniformDisks(4, 4) });
    expect(r.rebuild.canRebuild).toBe(true);
    expect(r.rebuild.disksRead).toBe(3);
    expect(r.rebuild.dataToRead.bytes).toBe(12 * TB);
    // 4e12 B ÷ 1e8 B/s = 40 000 s = 11.11 h
    expect(r.rebuild.estimatedHours).toBeCloseTo(11.1111, 3);
    // 12e12 B × 8 = 9.6e13 bits; 1 − e^(−0.96) = 0.6171 and 1 − e^(−0.096) = 0.0915
    expect(r.rebuild.ureProbability?.desktop).toBeCloseTo(0.6171, 4);
    expect(r.rebuild.ureProbability?.enterprise).toBeCloseTo(0.0915, 4);
    expect(r.rebuild.risk).toBe('high');
    expect(r.rebuild.redundancyDuringRebuild).toBe(0);
    expect(r.warnings).toContain(r.rebuild.note);
  });

  it('grades the risk by remaining redundancy and data to read', () => {
    expect(calc({ level: '6', diskSizes: uniformDisks(6, 12) }).rebuild.risk).toBe('low');
    // RAID 1, 2 × 4 TB: reads 4 TB → 1 − e^(−0.32) = 0.274 → medium
    const mirror = calc({ level: '1', diskSizes: [4, 4] });
    expect(mirror.rebuild.ureProbability?.desktop).toBeCloseTo(0.2739, 4);
    expect(mirror.rebuild.risk).toBe('medium');
    // RAID 5, 3 × 500 GB: reads 1 TB → 1 − e^(−0.08) = 0.0769 → low
    const small = calc({ level: '5', diskSizes: [500, 500, 500], unit: 'GB' });
    expect(small.rebuild.ureProbability?.desktop).toBeCloseTo(0.0769, 4);
    expect(small.rebuild.risk).toBe('low');
    // RAID 50 only reads the other members of the same span
    expect(calc({ level: '50', diskSizes: uniformDisks(6, 4) }).rebuild.disksRead).toBe(2);
    expect(calc({ level: '10', diskSizes: uniformDisks(4, 4) }).rebuild.disksRead).toBe(1);
  });

  it('uses the given rebuild rate', () => {
    const r = calc({ level: '5', diskSizes: uniformDisks(3, 2), rebuildRateMBps: 200 });
    // 2e12 ÷ 2e8 = 10 000 s
    expect(r.rebuild.estimatedHours).toBeCloseTo(10000 / 3600, 9);
    expect(errorCode({ level: '5', diskSizes: uniformDisks(3, 2), rebuildRateMBps: 0 })).toBe('invalid-rate');
  });

  it('ureProbability handles edge cases', () => {
    expect(ureProbability(0, 1e-14)).toBe(0);
    expect(ureProbability(12.5e12, 1e-14)).toBeCloseTo(1 - Math.exp(-1), 6);
  });
});

describe('calculateRaid — steps', () => {
  it('explains how the capacity is obtained', () => {
    const r = calc({ level: '6', diskSizes: uniformDisks(6, 4) });
    const capacity = r.steps.find((s) => s.title === 'Capacidad utilizable');
    expect(capacity?.formula).toBe('(6 − 2) × 4 TB');
    expect(capacity?.result).toBe('16 TB');
    expect(r.steps[r.steps.length - 1].result).toBe('14.55 TiB');
    const r50 = calc({ level: '50', diskSizes: uniformDisks(6, 4) });
    expect(r50.steps.some((s) => s.result === '3 disks por span')).toBe(true);
  });
});

describe('calculateRaid — validation', () => {
  it('rejects too few disks with the minimum in the message', () => {
    const r = calculateRaid({ level: '5', diskSizes: [4, 4] });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('too-few-disks');
      expect(r.error.message).toContain('al menos 3 disks');
    }
    expect(errorCode({ level: '6', diskSizes: uniformDisks(3, 1) })).toBe('too-few-disks');
    expect(errorCode({ level: '10', diskSizes: uniformDisks(2, 1) })).toBe('too-few-disks');
    expect(errorCode({ level: '0', diskSizes: [1] })).toBe('too-few-disks');
    // spares do not count towards the minimum
    expect(errorCode({ level: '5', diskSizes: uniformDisks(3, 1), hotSpares: 1 })).toBe('too-few-disks');
  });
  it('rejects an odd RAID 10', () => {
    expect(errorCode({ level: '10', diskSizes: uniformDisks(5, 1) })).toBe('odd-disk-count');
    expect(errorCode({ level: '10', diskSizes: uniformDisks(5, 1), hotSpares: 1 })).toBe('ok');
  });
  it('rejects impossible span layouts', () => {
    const r = calculateRaid({ level: '50', diskSizes: uniformDisks(7, 1) });
    expect(r.ok === false && r.error.code).toBe('invalid-spans');
    expect(r.ok === false && r.error.message).toContain('8 disks');
    expect(errorCode({ level: '50', diskSizes: uniformDisks(8, 1), spans: 3 })).toBe('invalid-spans');
    expect(errorCode({ level: '50', diskSizes: uniformDisks(8, 1), spans: 4 })).toBe('invalid-spans');
    expect(errorCode({ level: '60', diskSizes: uniformDisks(8, 1), spans: 1 })).toBe('invalid-spans');
    expect(errorCode({ level: '60', diskSizes: uniformDisks(6, 1) })).toBe('too-few-disks');
  });
  it('rejects bad sizes, spares and levels', () => {
    expect(errorCode({ level: '5', diskSizes: [] })).toBe('no-disks');
    expect(errorCode({ level: '5', diskSizes: [4, 0, 4] })).toBe('invalid-size');
    expect(errorCode({ level: '5', diskSizes: [4, Number.NaN, 4] })).toBe('invalid-size');
    expect(errorCode({ level: '5', diskSizes: [4, -4, 4] })).toBe('invalid-size');
    expect(errorCode({ level: '5', diskSizes: uniformDisks(4, 1), hotSpares: -1 })).toBe('invalid-spares');
    expect(errorCode({ level: '5', diskSizes: uniformDisks(4, 1), hotSpares: 1.5 })).toBe('invalid-spares');
    expect(errorCode({ level: '5', diskSizes: uniformDisks(4, 1), hotSpares: 4 })).toBe('invalid-spares');
    expect(errorCode({ level: '7' as never, diskSizes: uniformDisks(4, 1) })).toBe('unknown-level');
    expect(errorCode({ level: '5', diskSizes: uniformDisks(4, 1), unit: 'XB' as never })).toBe('invalid-unit');
    expect(errorCode({ level: '0', diskSizes: uniformDisks(257, 1) })).toBe('too-many-disks');
  });
});

describe('helpers', () => {
  it('lists valid span counts', () => {
    expect(validSpanCounts('50', 6)).toEqual([2]);
    expect(validSpanCounts('50', 12)).toEqual([2, 3, 4]);
    expect(validSpanCounts('60', 12)).toEqual([2, 3]);
    expect(validSpanCounts('60', 7)).toEqual([]);
    expect(validSpanCounts('5', 12)).toEqual([]);
  });
  it('validates member counts on its own', () => {
    expect(validateRaidDiskCount('5', 3).ok).toBe(true);
    expect(validateRaidDiskCount('JBOD', 1).ok).toBe(true);
    const r = validateRaidDiskCount('60', 12, 3);
    expect(r.ok && r.value.disksPerSpan).toBe(4);
  });
  it('documents every level', () => {
    expect(Object.keys(RAID_LEVEL_INFO).sort()).toEqual([...RAID_LEVELS].sort());
    expect(RAID_LEVELS.map((l) => RAID_LEVEL_INFO[l].minDisks)).toEqual([2, 2, 3, 4, 4, 6, 8, 1]);
    expect(uniformDisks(0, 4)).toEqual([]);
  });
});

describe('compareRaidLevels', () => {
  it('compares every level for 4 × 4 TB', () => {
    const r = compareRaidLevels({ diskSizes: uniformDisks(4, 4) });
    if (!r.ok) throw new Error(r.error.message);
    const usable = Object.fromEntries(r.value.rows.map((row) => [row.level, row.valid ? row.result.usable.bytes / TB : null]));
    expect(usable).toEqual({ '0': 16, '1': 4, '5': 12, '6': 8, '10': 8, '50': null, '60': null, JBOD: 16 });
    expect(r.value.validLevels).toEqual(['0', '1', '5', '6', '10', 'JBOD']);
    const fifty = r.value.rows.find((row) => row.level === '50');
    expect(fifty && !fifty.valid && fifty.code).toBe('too-few-disks');
    expect(r.value.highlights.mostCapacityWithRedundancy).toBe('5');
    // RAID 1 with 4 disks is a 4-way mirror: tolerates 3
    expect(r.value.highlights.mostFaultTolerant).toBe('1');
    // random-write factors: RAID 1 = 4/4 = 1, RAID 5 = 4/4 = 1, RAID 6 = 4/6, RAID 10 = 4/2 = 2
    expect(r.value.highlights.fastestWritesWithRedundancy).toBe('10');
  });
  it('compares 8 disks including nested levels', () => {
    const r = compareRaidLevels({ diskSizes: uniformDisks(8, 2) });
    if (!r.ok) throw new Error(r.error.message);
    const usable = Object.fromEntries(r.value.rows.map((row) => [row.level, row.valid ? row.result.usable.bytes / TB : null]));
    expect(usable).toEqual({ '0': 16, '1': 2, '5': 14, '6': 12, '10': 8, '50': 12, '60': 8, JBOD: 16 });
    // RAID 10 = 8/2 = 4 beats RAID 50 = 8/4 = 2
    expect(r.value.highlights.fastestWritesWithRedundancy).toBe('10');
    expect(r.value.highlights.mostCapacityWithRedundancy).toBe('5');
  });
  it('fails as a whole when the input itself is wrong', () => {
    expect(compareRaidLevels({ diskSizes: [] }).ok).toBe(false);
    expect(compareRaidLevels({ diskSizes: [1, -1] }).ok).toBe(false);
    const single = compareRaidLevels({ diskSizes: [4] });
    expect(single.ok && single.value.validLevels).toEqual(['JBOD']);
    expect(single.ok && single.value.highlights.mostCapacityWithRedundancy).toBeNull();
  });
});
