import { describe, expect, it } from 'vitest';
import { createAccumulator, formatSimTime, frameAdvance, MAX_FRAME_MS, nextSpeed, resetAccumulator, SPEEDS } from './clock';

describe('frameAdvance', () => {
  it('uses the first frame only as the origin', () => {
    const acc = createAccumulator();
    expect(frameAdvance(acc, 5000, 1)).toBe(0);
    expect(frameAdvance(acc, 5016, 1)).toBe(16);
  });

  it('multiplies elapsed real time by the speed', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 0, 5);
    expect(frameAdvance(acc, 16, 5)).toBe(80);
    expect(frameAdvance(acc, 32, 10)).toBe(160);
  });

  it('carries fractions so slow speeds add up exactly', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 0, 0.25);
    let total = 0;
    for (let ts = 10; ts <= 1000; ts += 10) total += frameAdvance(acc, ts, 0.25);
    expect(total).toBe(250);
  });

  it('handles fractional timestamps (rAF gives sub-millisecond values)', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 0, 1);
    let total = 0;
    for (let i = 1; i <= 60; i++) total += frameAdvance(acc, (i * 1000) / 60, 1);
    expect(total).toBeGreaterThanOrEqual(999);
    expect(total).toBeLessThanOrEqual(1000);
  });

  it('clamps a long gap (background tab) to the frame budget', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 0, 1);
    expect(frameAdvance(acc, 60_000, 1)).toBe(MAX_FRAME_MS);
    expect(frameAdvance(acc, 60_000 + 30_000, 2)).toBe(MAX_FRAME_MS * 2);
    expect(frameAdvance(acc, 100_000, 1, 40)).toBe(40);
  });

  it('never goes backwards and ignores a broken speed', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 100, 1);
    expect(frameAdvance(acc, 50, 1)).toBe(0);
    expect(frameAdvance(acc, 70, Number.NaN)).toBe(0);
    expect(frameAdvance(acc, 90, -3)).toBe(0);
  });

  it('does not count the pause after a reset', () => {
    const acc = createAccumulator();
    frameAdvance(acc, 0, 1);
    frameAdvance(acc, 16, 1);
    resetAccumulator(acc);
    expect(frameAdvance(acc, 9000, 1)).toBe(0);
    expect(frameAdvance(acc, 9020, 1)).toBe(20);
  });
});

describe('speeds', () => {
  it('cycles through the list and wraps', () => {
    expect(nextSpeed(1)).toBe(2);
    expect(nextSpeed(SPEEDS[SPEEDS.length - 1]!)).toBe(SPEEDS[0]);
    expect(nextSpeed(3.3)).toBe(SPEEDS[0]);
  });
});

describe('formatSimTime', () => {
  it('formats as a stopwatch', () => {
    expect(formatSimTime(0)).toBe('00:00.000');
    expect(formatSimTime(12_345)).toBe('00:12.345');
    expect(formatSimTime(61_005)).toBe('01:01.005');
    expect(formatSimTime(3_723_400)).toBe('1:02:03.400');
  });

  it('supports shorter precisions', () => {
    expect(formatSimTime(12_345, 1)).toBe('00:12.3');
    expect(formatSimTime(12_999, 0)).toBe('00:12');
  });

  it('is safe with odd input', () => {
    expect(formatSimTime(-5)).toBe('00:00.000');
    expect(formatSimTime(Number.NaN)).toBe('00:00.000');
  });
});
