import { describe, expect, it } from 'vitest';
import { clampNumber, parseNumber, stepNumber } from './numberMath';

describe('numberMath', () => {
  it('clamps', () => {
    expect(clampNumber(5, 1, 3)).toBe(3);
    expect(clampNumber(-5, 1, 3)).toBe(1);
  });
  it('steps without float drift', () => {
    expect(stepNumber(0.1, 1, { step: 0.1 })).toBeCloseTo(0.2, 10);
    expect(stepNumber(4094, 1, { min: 1, max: 4094 })).toBe(4094);
    expect(stepNumber(null, 1, { min: 1, max: 10 })).toBe(1);
  });
  it('parses', () => {
    expect(parseNumber('12')).toBe(12);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
  });
});
