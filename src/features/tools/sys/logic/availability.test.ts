import { describe, expect, it } from 'vitest';
import { availabilityFromDowntime, availabilityFromMtbf, downtimeForAvailability, evaluateAvailabilityTree, parallelAvailability, serialAvailability } from './availability';

describe('downtime', () => {
  it('99.9 % → 8.76 h per year, 43.8 min per month, 1.44 min per day', () => {
    const r = downtimeForAvailability(99.9);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const by = Object.fromEntries(r.value.rows.map((x) => [x.period, x.seconds]));
    expect(by.year).toBeCloseTo(31536, 3);
    expect(by.month).toBeCloseTo(2628, 3);
    expect(by.week).toBeCloseTo(604.8, 3);
    expect(by.day).toBeCloseTo(86.4, 3);
    expect(r.value.rows[3].text).toBe('8 h 45 min 36 s');
    expect(r.value.ninesText).toBe('tres nueves');
  });
  it('99.999 % → 5 min 15 s per year; 100 % → 0', () => {
    const r = downtimeForAvailability(99.999);
    expect(r.ok && r.value.rows[3].text).toBe('5 min 15 s');
    const z = downtimeForAvailability(100);
    expect(z.ok && z.value.rows[3].seconds).toBe(0);
  });
  it('rejects bad input', () => {
    expect(downtimeForAvailability(101).ok).toBe(false);
    expect(downtimeForAvailability(NaN).ok).toBe(false);
  });
  it('inverts: 31536 s in a year → 99.9 %', () => {
    const r = availabilityFromDowntime(31536, 'year');
    expect(r.ok && r.value.percent).toBeCloseTo(99.9, 8);
    expect(availabilityFromDowntime(-1, 'day').ok).toBe(false);
    expect(availabilityFromDowntime(100000, 'day').ok).toBe(false);
  });
});

describe('composition', () => {
  it('serial 99.9 × 99.9 = 99.8001', () => {
    const r = serialAvailability([99.9, 99.9]);
    expect(r.ok && r.value.percent).toBeCloseTo(99.8001, 6);
  });
  it('parallel two 99 % → 99.99 %', () => {
    const r = parallelAvailability([99, 99]);
    expect(r.ok && r.value.percent).toBeCloseTo(99.99, 8);
  });
  it('rejects empty and invalid', () => {
    expect(serialAvailability([]).ok).toBe(false);
    expect(parallelAvailability([50, 120]).ok).toBe(false);
  });
  it('evaluates a tree: (99 ∥ 99) → 99.99, in series with 99.9 → 99.89001', () => {
    const r = evaluateAvailabilityTree({
      type: 'serial',
      items: [
        { type: 'parallel', items: [{ type: 'component', name: 'A', percent: 99 }, { type: 'component', name: 'B', percent: 99 }] },
        { type: 'component', name: 'DB', percent: 99.9 },
      ],
    });
    expect(r.ok && r.value.percent).toBeCloseTo(99.89001, 5);
    expect(evaluateAvailabilityTree({ type: 'parallel', items: [] }).ok).toBe(false);
  });
});

describe('MTBF / MTTR', () => {
  it('1000 h / 1 h → 99.9001 %', () => {
    const r = availabilityFromMtbf(1000, 1);
    expect(r.ok && r.value.percent).toBeCloseTo(99.900099, 5);
  });
  it('validates', () => {
    expect(availabilityFromMtbf(0, 1).ok).toBe(false);
    expect(availabilityFromMtbf(10, -1).ok).toBe(false);
    const z = availabilityFromMtbf(10, 0);
    expect(z.ok && z.value.percent).toBe(100);
  });
});
