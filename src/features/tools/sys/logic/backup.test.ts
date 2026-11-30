import { describe, expect, it } from 'vitest';
import { compareBackupSchemes, evaluate321, evaluateRpoRto, planBackupStorage, planGfs, transferTime } from './backup';

const GB = 1e9;

describe('planBackupStorage', () => {
  it('full: 7 × 1 TB per cycle, 4 cycles = 28 TB', () => {
    const r = planBackupStorage({ dataSize: 1, unit: 'TB', scheme: 'full' });
    expect(r.ok && r.value.cycleBytes).toBeCloseTo(7e12, 0);
    expect(r.ok && r.value.retainedBytes).toBeCloseTo(28e12, 0);
    expect(r.ok && r.value.restoreSetsWorstCase).toBe(1);
  });
  it('incremental: full + 6 × 5 % of 1 TB = 1.3 TB per cycle', () => {
    const r = planBackupStorage({ dataSize: 1000, unit: 'GB', scheme: 'incremental', dailyChangePercent: 5 });
    expect(r.ok && r.value.cycleBytes).toBeCloseTo(1300 * GB, 0);
    expect(r.ok && r.value.restoreSetsWorstCase).toBe(7);
  });
  it('differential: 1000 + 50 × (1+2+..+6) = 2050 GB per cycle', () => {
    const r = planBackupStorage({ dataSize: 1000, unit: 'GB', scheme: 'differential', dailyChangePercent: 5 });
    expect(r.ok && r.value.cycleBytes).toBeCloseTo(2050 * GB, 0);
    expect(r.ok && r.value.restoreSetsWorstCase).toBe(2);
  });
  it('compression 2:1 halves everything', () => {
    const r = planBackupStorage({ dataSize: 1000, unit: 'GB', scheme: 'incremental', dailyChangePercent: 5, compressionRatio: 2 });
    expect(r.ok && r.value.cycleBytes).toBeCloseTo(650 * GB, 0);
  });
  it('differential is capped at a full', () => {
    const r = planBackupStorage({ dataSize: 100, unit: 'GB', scheme: 'differential', dailyChangePercent: 50, cycleDays: 5 });
    // full 100, diffs 50, 100(cap), 100(cap) ... day2=50 day3=100 day4=100(150 capped) day5=100
    expect(r.ok && r.value.cycleBytes).toBeCloseTo(450 * GB, 0);
  });
  it('validates input', () => {
    expect(planBackupStorage({ dataSize: 0, scheme: 'full' }).ok).toBe(false);
    expect(planBackupStorage({ dataSize: 1, scheme: 'full', dailyChangePercent: 101 }).ok).toBe(false);
    expect(planBackupStorage({ dataSize: 1, scheme: 'full', compressionRatio: 0.5 }).ok).toBe(false);
    expect(planBackupStorage({ dataSize: 1, scheme: 'full', cycleDays: 0 }).ok).toBe(false);
  });
  it('compares schemes', () => {
    const r = compareBackupSchemes({ dataSize: 1, unit: 'TB' });
    expect(r.ok && r.value.map((x) => x.scheme)).toEqual(['full', 'incremental', 'differential']);
  });
});

describe('planGfs', () => {
  it('defaults: 6 inc + 4 weekly + 12 monthly', () => {
    const r = planGfs({ dataSize: 1000, unit: 'GB', dailyChangePercent: 5 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 6×50 + 4×1000 + 12×1000 = 16300 GB
    expect(r.value.totalBytes).toBeCloseTo(16300 * GB, 0);
    expect(r.value.restorePoints).toBe(22);
    expect(r.value.oldestRestoreDays).toBe(360);
  });
  it('rejects empty retention', () => {
    expect(planGfs({ dataSize: 1, dailyKept: 0, weeklyKept: 0, monthlyKept: 0 }).ok).toBe(false);
  });
});

describe('transferTime', () => {
  it('1 TB at 100 MB/s = 10 000 s = 2 h 46 min 40 s', () => {
    const r = transferTime({ dataSize: 1, unit: 'TB', throughput: 100, windowHours: 8 });
    expect(r.ok && r.value.seconds).toBeCloseTo(10000, 3);
    expect(r.ok && r.value.text).toBe('2 h 46 min 40 s');
    expect(r.ok && r.value.fitsWindow).toBe(true);
  });
  it('1 Gbps = 125 MB/s; 10 TB does not fit 8 h', () => {
    const r = transferTime({ dataSize: 10, unit: 'TB', throughput: 1, throughputUnit: 'Gbps', windowHours: 8 });
    expect(r.ok && r.value.seconds).toBeCloseTo(80000, 3);
    expect(r.ok && r.value.fitsWindow).toBe(false);
    // needed: 10e12 / 28800 s = 347.2 MB/s = 2.78 Gbps
    expect(r.ok && r.value.requiredThroughput).toBeCloseTo(2.7778, 3);
  });
  it('validates', () => {
    expect(transferTime({ dataSize: 1, throughput: 0 }).ok).toBe(false);
    expect(transferTime({ dataSize: -1, throughput: 5 }).ok).toBe(false);
    expect(transferTime({ dataSize: 1, throughput: 5, efficiencyPercent: 0 }).ok).toBe(false);
    expect(transferTime({ dataSize: 1, throughput: 5, windowHours: 0 }).ok).toBe(false);
  });
});

describe('3-2-1', () => {
  it('passes with 3 copies, 2 media, 1 offsite', () => {
    const r = evaluate321({ totalCopies: 3, mediaTypes: 2, offsiteCopies: 1 });
    expect(r.ok && r.value.passes321).toBe(true);
    expect(r.ok && r.value.passes32110).toBe(false);
  });
  it('fails when only local copies', () => {
    const r = evaluate321({ totalCopies: 2, mediaTypes: 1, offsiteCopies: 0 });
    expect(r.ok && r.value.passes321).toBe(false);
    expect(r.ok && r.value.advice.length).toBe(5);
  });
  it('full 3-2-1-1-0', () => {
    const r = evaluate321({ totalCopies: 3, mediaTypes: 2, offsiteCopies: 1, hasImmutableOrOffline: true, restoreTestedWithoutErrors: true });
    expect(r.ok && r.value.passes32110).toBe(true);
  });
  it('rejects inconsistent', () => {
    expect(evaluate321({ totalCopies: 1, mediaTypes: 1, offsiteCopies: 2 }).ok).toBe(false);
    expect(evaluate321({ totalCopies: -1, mediaTypes: 1, offsiteCopies: 0 }).ok).toBe(false);
  });
});

describe('RPO / RTO', () => {
  it('daily backup fails a 1 h RPO', () => {
    const r = evaluateRpoRto({ backupIntervalHours: 24, restoreHours: 3, rpoHours: 1, rtoHours: 4 });
    expect(r.ok && r.value.meetsRpo).toBe(false);
    expect(r.ok && r.value.meetsRto).toBe(true);
  });
  it('validates', () => {
    expect(evaluateRpoRto({ backupIntervalHours: -1, restoreHours: 1, rpoHours: 1, rtoHours: 1 }).ok).toBe(false);
  });
});
