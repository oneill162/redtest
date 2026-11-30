import { describe, expect, it } from 'vitest';
import { THOUSANDS_SEPARATOR as S, formatDuration, formatNumber, formatPercent, joinList, parseDecimal, plural, roundTo, splitDuration } from './format';
import { createRng, hashSeed } from './prng';
import { fail, ok } from './result';

describe('formatNumber', () => {
  it('rounds and trims trailing zeros', () => {
    expect(formatNumber(3.637978807091713, 2)).toBe('3.64');
    expect(formatNumber(3.6, 2)).toBe('3.6');
    expect(formatNumber(12, 2)).toBe('12');
    expect(formatNumber(1.005, 2)).toBe('1.01');
    expect(formatNumber(0.125, 2)).toBe('0.13');
    expect(formatNumber(2.5, 0)).toBe('3');
  });
  it('keeps a minimum number of decimals when asked', () => {
    expect(formatNumber(3.6, 2, { minDecimals: 2 })).toBe('3.60');
    expect(formatNumber(12, 2, { minDecimals: 1 })).toBe('12.0');
  });
  it('groups integers with five or more digits only', () => {
    expect(formatNumber(1234.5, 2)).toBe('1234.5');
    expect(formatNumber(12345.678, 2)).toBe(`12${S}345.68`);
    expect(formatNumber(4e12, 0)).toBe(`4${S}000${S}000${S}000${S}000`);
    expect(formatNumber(4e12, 0, { group: false })).toBe('4000000000000');
  });
  it('handles negatives, negative zero and non-finite values', () => {
    expect(formatNumber(-12.345, 2)).toBe('-12.35');
    expect(formatNumber(-0.001, 2)).toBe('0');
    expect(formatNumber(Number.NaN)).toBe('—');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('∞');
  });
  it('formats percentages', () => {
    expect(formatPercent(99.95, 3)).toBe('99.95 %');
  });
  it('roundTo rounds half away from zero', () => {
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(-1.005, 2)).toBe(-1.01);
    expect(roundTo(465.66128730773926, 2)).toBe(465.66);
  });
});

describe('parseDecimal', () => {
  it('accepts dot and comma decimals', () => {
    expect(parseDecimal('3.64')).toBe(3.64);
    expect(parseDecimal('3,64')).toBe(3.64);
    expect(parseDecimal(' 42 ')).toBe(42);
    expect(parseDecimal('-0,5')).toBe(-0.5);
    expect(parseDecimal('.5')).toBe(0.5);
  });
  it('understands thousands separators', () => {
    expect(parseDecimal('1.000,5')).toBe(1000.5);
    expect(parseDecimal('1,000.5')).toBe(1000.5);
    expect(parseDecimal('1,000,000')).toBe(1000000);
    expect(parseDecimal('12 345,6')).toBe(12345.6);
  });
  it('rejects text that is not a number', () => {
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('abc')).toBeNull();
    expect(parseDecimal('1.2.3')).toBeNull();
    expect(parseDecimal('4 TB')).toBeNull();
  });
});

describe('durations and lists', () => {
  it('splits seconds', () => {
    expect(splitDuration(31536)).toEqual({ days: 0, hours: 8, minutes: 45, seconds: 36 });
    expect(splitDuration(315360)).toEqual({ days: 3, hours: 15, minutes: 36, seconds: 0 });
  });
  it('formats durations', () => {
    expect(formatDuration(31536)).toBe('8 h 45 min 36 s');
    expect(formatDuration(315360)).toBe('3 d 15 h 36 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(8.64)).toBe('8.64 s');
    expect(formatDuration(0.864)).toBe('864 ms');
    expect(formatDuration(0)).toBe('0 s');
    expect(formatDuration(90061, 2)).toBe('1 d 1 h');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('∞');
  });
  it('joins lists the Spanish way', () => {
    expect(joinList([])).toBe('');
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b'])).toBe('a y b');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b y c');
    expect(joinList(['a', 'b'], 'o')).toBe('a o b');
  });
  it('pluralises', () => {
    expect(plural(1, 'disk', 'disks')).toBe('1 disk');
    expect(plural(3, 'disk', 'disks')).toBe('3 disks');
  });
});

describe('prng', () => {
  it('is deterministic for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 5 }, () => a.next());
    const seqB = Array.from({ length: 5 }, () => b.next());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it('differs between seeds and accepts text seeds', () => {
    expect(createRng(1).next()).not.toBe(createRng(2).next());
    expect(createRng('leccion-3').seed).toBe(hashSeed('leccion-3'));
    expect(createRng('a').next()).toBe(createRng('a').next());
  });
  it('int stays inside the inclusive range and reaches both ends', () => {
    const rng = createRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) seen.add(rng.int(1, 6));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('shuffle keeps the same elements and does not mutate', () => {
    const rng = createRng(3);
    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = rng.shuffle(source);
    expect(source).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shuffled.slice().sort((x, y) => x - y)).toEqual(source);
    expect(shuffled).not.toEqual(source);
  });
  it('pick returns members of the list', () => {
    const rng = createRng(9);
    for (let i = 0; i < 50; i++) expect(['a', 'b', 'c']).toContain(rng.pick(['a', 'b', 'c']));
  });
});

describe('result helpers', () => {
  it('builds ok and error results', () => {
    expect(ok(5)).toEqual({ ok: true, value: 5 });
    expect(fail('x', 'mensaje')).toEqual({ ok: false, error: { code: 'x', message: 'mensaje' } });
    expect(fail('x', 'mensaje', 'campo')).toEqual({ ok: false, error: { code: 'x', message: 'mensaje', field: 'campo' } });
  });
});
