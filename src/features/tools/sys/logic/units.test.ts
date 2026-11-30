import { describe, expect, it } from 'vitest';
import { THOUSANDS_SEPARATOR as S } from './format';
import {
  DECIMAL_VS_BINARY_GAP,
  STORAGE_UNITS,
  binaryCounterpart,
  convertStorage,
  convertToAll,
  decimalCounterpart,
  estimateFilesystemOverhead,
  explainAdvertisedCapacity,
  formatBytes,
  fromBytes,
  parseSize,
  parseStorageUnit,
  sizeView,
  toBytes,
} from './units';
import type { StorageUnit } from './units';

function value<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
}

describe('unit table', () => {
  it('has exact byte sizes', () => {
    const bytes = Object.fromEntries(STORAGE_UNITS.map((u) => [u.unit, u.bytes]));
    expect(bytes).toEqual({
      B: 1,
      kB: 1000,
      MB: 1_000_000,
      GB: 1_000_000_000,
      TB: 1_000_000_000_000,
      PB: 1_000_000_000_000_000,
      KiB: 1024,
      MiB: 1_048_576,
      GiB: 1_073_741_824,
      TiB: 1_099_511_627_776,
      PiB: 1_125_899_906_842_624,
    });
  });
  it('maps decimal and binary counterparts', () => {
    expect(binaryCounterpart('TB')).toBe('TiB');
    expect(binaryCounterpart('kB')).toBe('KiB');
    expect(decimalCounterpart('GiB')).toBe('GB');
  });
  it('knows the gap between each decimal unit and its binary counterpart', () => {
    const gaps = Object.fromEntries(DECIMAL_VS_BINARY_GAP.map((g) => [g.decimal, Number(g.gapPercent.toFixed(2))]));
    // 1 − (1000/1024)^n for n = 1…5
    expect(gaps).toEqual({ kB: 2.34, MB: 4.63, GB: 6.87, TB: 9.05, PB: 11.18 });
  });
});

describe('toBytes / fromBytes', () => {
  it('converts to and from bytes', () => {
    expect(value(toBytes(4, 'TB'))).toBe(4_000_000_000_000);
    expect(value(toBytes(1, 'TiB'))).toBe(1_099_511_627_776);
    expect(value(toBytes(1.5, 'MiB'))).toBe(1_572_864);
    expect(value(fromBytes(4e12, 'TiB'))).toBeCloseTo(3.637978807, 9);
  });
  it('rejects invalid input with Spanish messages', () => {
    const neg = toBytes(-1, 'GB');
    expect(neg.ok).toBe(false);
    if (!neg.ok) {
      expect(neg.error.code).toBe('negative-value');
      expect(neg.error.message).toMatch(/negativo/);
    }
    const nan = toBytes(Number.NaN, 'GB');
    expect(nan.ok === false && nan.error.code).toBe('invalid-value');
    const unit = toBytes(1, 'XB' as StorageUnit);
    expect(unit.ok === false && unit.error.code).toBe('unknown-unit');
    expect(fromBytes(Number.POSITIVE_INFINITY, 'GB').ok).toBe(false);
  });
});

describe('convertStorage', () => {
  it('converts 500 GB to GiB (500 × 10⁹ ÷ 2³⁰)', () => {
    const c = value(convertStorage(500, 'GB', 'GiB'));
    expect(c.bytes).toBe(500_000_000_000);
    expect(c.output.value).toBeCloseTo(465.6612873, 6);
    expect(c.output.text).toBe('465.66 GiB');
    expect(c.crossesSystems).toBe(true);
    expect(c.steps).toHaveLength(3);
    expect(c.steps[0].formula).toBe('500 × 1000³');
    expect(c.steps[0].result).toBe(`500${S}000${S}000${S}000 B`);
    expect(c.steps[1].formula).toBe(`500${S}000${S}000${S}000 ÷ 1024³`);
  });
  it('converts 1 GiB to MB and 1.5 MiB to kB', () => {
    expect(value(convertStorage(1, 'GiB', 'MB')).output.text).toBe('1073.74 MB');
    expect(value(convertStorage(1.5, 'MiB', 'kB')).output.value).toBeCloseTo(1572.864, 9);
  });
  it('stays inside one system without the cross-system note', () => {
    const c = value(convertStorage(2048, 'MiB', 'GiB'));
    expect(c.output.value).toBe(2);
    expect(c.crossesSystems).toBe(false);
    expect(c.steps).toHaveLength(2);
    expect(c.factor).toBe(1 / 1024);
  });
  it('handles bytes on either side and zero', () => {
    expect(value(convertStorage(1024, 'B', 'KiB')).output.value).toBe(1);
    expect(value(convertStorage(1, 'kB', 'B')).output.text).toBe('1000 B');
    expect(value(convertStorage(0, 'TB', 'TiB')).output.value).toBe(0);
  });
  it('returns the amount in every unit', () => {
    const c = value(convertStorage(1, 'TiB', 'GB'));
    expect(c.table).toHaveLength(11);
    const row = (u: string) => c.table.find((r) => r.unit === u)!;
    expect(row('GiB').value).toBe(1024);
    expect(row('TB').value).toBeCloseTo(1.099511627776, 12);
    expect(row('B').text).toBe(`1${S}099${S}511${S}627${S}776 B`);
    expect(value(convertToAll(1, 'TiB'))).toEqual(c.table);
  });
  it('rejects invalid input', () => {
    expect(convertStorage(-5, 'GB', 'GiB').ok).toBe(false);
    const bad = convertStorage(5, 'GB', 'Gib' as StorageUnit);
    expect(bad.ok === false && bad.error.field).toBe('to');
  });
});

describe('formatBytes / sizeView', () => {
  it('auto-scales in each system', () => {
    expect(formatBytes(4e12, 'decimal').text).toBe('4 TB');
    expect(formatBytes(4e12, 'binary').text).toBe('3.64 TiB');
    expect(formatBytes(999, 'decimal').text).toBe('999 B');
    expect(formatBytes(1000, 'decimal').text).toBe('1 kB');
    expect(formatBytes(1023, 'binary').text).toBe('1023 B');
    expect(formatBytes(1536, 'binary').text).toBe('1.5 KiB');
    expect(formatBytes(0).text).toBe('0 B');
    expect(formatBytes(Number.NaN).text).toBe('0 B');
  });
  it('builds both views of a size', () => {
    const v = sizeView(12e12);
    expect(v.decimal.text).toBe('12 TB');
    // 12e12 / 2^40 = 10.9139…
    expect(v.binary.text).toBe('10.91 TiB');
  });
});

describe('parsing text', () => {
  it('recognises units ignoring case', () => {
    expect(parseStorageUnit('gb')).toBe('GB');
    expect(parseStorageUnit('TIB')).toBe('TiB');
    expect(parseStorageUnit('KB')).toBe('kB');
    expect(parseStorageUnit('bytes')).toBe('B');
    expect(parseStorageUnit('G')).toBeNull();
  });
  it('parses sizes with units', () => {
    expect(value(parseSize('4 TB'))).toEqual({ value: 4, unit: 'TB', bytes: 4e12 });
    expect(value(parseSize('3,64TiB')).value).toBe(3.64);
    expect(value(parseSize('500gb')).unit).toBe('GB');
  });
  it('rejects malformed sizes', () => {
    const a = parseSize('TB');
    expect(a.ok === false && a.error.code).toBe('invalid-text');
    const b = parseSize('4 XB');
    expect(b.ok === false && b.error.code).toBe('unknown-unit');
    const c = parseSize('-4 TB');
    expect(c.ok === false && c.error.code).toBe('negative-value');
  });
});

describe('explainAdvertisedCapacity', () => {
  it('explains why a 4 TB disk shows 3.64 TiB', () => {
    const e = value(explainAdvertisedCapacity(4, 'TB'));
    expect(e.bytes).toBe(4_000_000_000_000);
    expect(e.shown.unit).toBe('TiB');
    expect(e.shown.text).toBe('3.64 TiB');
    // (1000/1024)^4
    expect(e.ratio).toBeCloseTo(0.9094947018, 9);
    expect(e.differencePercent).toBeCloseTo(9.0505, 3);
    expect(e.apparentLoss).toBeCloseTo(0.3620212, 6);
    expect(e.steps).toHaveLength(3);
    expect(e.byOs.map((o) => o.shows)).toEqual(['3.64 TB', '3.64 TiB', '4 TB']);
    expect(e.explanation).toContain('3.64 TiB');
  });
  it('works for GB (a 500 GB disk shows 465.66 GiB)', () => {
    const e = value(explainAdvertisedCapacity(500, 'GB'));
    expect(e.shown.text).toBe('465.66 GiB');
    expect(e.differencePercent).toBeCloseTo(6.8677, 3);
  });
  it('only accepts decimal units', () => {
    const r = explainAdvertisedCapacity(4, 'TiB' as never);
    expect(r.ok === false && r.error.code).toBe('unit-not-decimal');
    expect(explainAdvertisedCapacity(-1, 'TB').ok).toBe(false);
  });
});

describe('estimateFilesystemOverhead', () => {
  it('estimates ext4 on a 4 TB volume (1.6 % structures + 5 % reserved)', () => {
    const e = value(estimateFilesystemOverhead(4, 'TB', 'ext4'));
    expect(e.isRuleOfThumb).toBe(true);
    expect(e.metadata.bytes).toBeCloseTo(64e9, 0);
    expect(e.reserved.bytes).toBeCloseTo(200e9, 0);
    expect(e.formatted.bytes).toBeCloseTo(3.936e12, 0);
    expect(e.available.bytes).toBeCloseTo(3.736e12, 0);
    expect(e.available.binary.text).toBe('3.4 TiB');
    expect(e.availablePercent).toBeCloseTo(93.4, 9);
    expect(e.label).toMatch(/regla práctica/);
  });
  it('uses the profile of each filesystem', () => {
    const xfs = value(estimateFilesystemOverhead(1, 'TiB', 'xfs'));
    expect(xfs.reserved.bytes).toBe(0);
    expect(xfs.available.bytes).toBeCloseTo(1_099_511_627_776 * 0.99, 0);
    const zfs = value(estimateFilesystemOverhead(32, 'GiB', 'zfs'));
    // slop space: 1/32 of the pool
    expect(zfs.reserved.binary.text).toBe('1 GiB');
  });
  it('rejects unknown filesystems and bad sizes', () => {
    const r = estimateFilesystemOverhead(1, 'TB', 'fat' as never);
    expect(r.ok === false && r.error.code).toBe('unknown-filesystem');
    expect(estimateFilesystemOverhead(-1, 'TB', 'ext4').ok).toBe(false);
  });
});
