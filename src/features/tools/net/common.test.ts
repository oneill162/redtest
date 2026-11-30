import { describe, expect, it } from 'vitest';
import { joinNet, toNum } from './common';
import { fold } from '../shared/store';

describe('tool helpers', () => {
  it('joins address and prefix or mask', () => {
    expect(joinNet('10.0.0.5', '20')).toBe('10.0.0.5/20');
    expect(joinNet('10.0.0.5', '/20')).toBe('10.0.0.5/20');
    expect(joinNet('10.0.0.5', '255.255.240.0')).toBe('10.0.0.5 255.255.240.0');
    expect(joinNet(' 10.0.0.5/20 ', '')).toBe('10.0.0.5/20');
  });
  it('parses numbers strictly', () => {
    expect(toNum('12.5')).toBe(12.5);
    expect(toNum('')).toBeNull();
    expect(toNum('1e3')).toBeNull();
  });
  it('folds accents for search', () => {
    expect(fold('Conversión')).toBe('conversion');
  });
});
