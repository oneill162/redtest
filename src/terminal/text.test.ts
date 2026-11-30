import { describe, expect, it } from 'vitest';
import { applyCandidate, computeKeyboardInset, formatColumns, splitPaste } from './text';

describe('formatColumns', () => {
  it('fills column by column like ls', () => {
    expect(formatColumns(['a', 'b', 'c', 'd', 'e'], 9)).toEqual(['a  c  e', 'b  d']);
  });

  it('uses the longest item as column width', () => {
    const lines = formatColumns(['show', 'shutdown', 'speed'], 80);
    expect(lines).toEqual(['show      shutdown  speed']);
  });

  it('falls back to one item per line when the width is too small', () => {
    expect(formatColumns(['interface', 'ip', 'ipv6'], 5)).toEqual(['interface', 'ip', 'ipv6']);
  });

  it('never produces lines wider than the terminal when items fit', () => {
    const items = Array.from({ length: 37 }, (_, i) => `GigabitEthernet0/${i}`);
    for (const width of [40, 61, 80, 132]) {
      const lines = formatColumns(items, width);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(width);
      expect(lines.join(' ').split(/\s+/).sort()).toEqual([...items].sort());
    }
  });

  it('returns nothing for no items', () => {
    expect(formatColumns([], 80)).toEqual([]);
  });
});

describe('applyCandidate', () => {
  it('completes the word being typed and adds a space', () => {
    expect(applyCandidate('sh', 'show')).toBe('show ');
    expect(applyCandidate('show ip int', 'interface')).toBe('show ip interface ');
    expect(applyCandidate('show ', 'version')).toBe('show version ');
  });

  it('matches case-insensitively and keeps the candidate spelling', () => {
    expect(applyCandidate('interface gi', 'GigabitEthernet0/1')).toBe('interface GigabitEthernet0/1 ');
  });

  it('completes only the last path segment and does not add a space after a directory', () => {
    expect(applyCandidate('cat /etc/ne', 'netplan/')).toBe('cat /etc/netplan/');
    expect(applyCandidate('cat /etc/host', 'hostname')).toBe('cat /etc/hostname ');
    expect(applyCandidate('cd /e', '/etc/')).toBe('cd /etc/');
  });

  it('refuses a candidate that does not extend the word', () => {
    expect(applyCandidate('show ip', 'version')).toBeNull();
    expect(applyCandidate('x', '')).toBeNull();
  });
});

describe('splitPaste', () => {
  it('separates complete lines from the unterminated rest', () => {
    expect(splitPaste('a\nb\nc')).toEqual({ lines: ['a', 'b'], rest: 'c' });
    expect(splitPaste('a\r\nb\r\n')).toEqual({ lines: ['a', 'b'], rest: '' });
    expect(splitPaste('solo')).toEqual({ lines: [], rest: 'solo' });
    expect(splitPaste('a\n\nb\n')).toEqual({ lines: ['a', '', 'b'], rest: '' });
  });
});

describe('computeKeyboardInset', () => {
  const base = {
    rootTop: 56,
    rootBottom: 640,
    viewportOffsetTop: 0,
    viewportHeight: 640,
    viewportScale: 1,
    layoutHeight: 640,
    minVisible: 132,
  };

  it('is zero without an on-screen keyboard', () => {
    expect(computeKeyboardInset(base)).toBe(0);
    // Browser toolbar collapsing is not a keyboard.
    expect(computeKeyboardInset({ ...base, viewportHeight: 600 })).toBe(0);
  });

  it('lifts the terminal by the part hidden behind the keyboard', () => {
    expect(computeKeyboardInset({ ...base, viewportHeight: 340 })).toBe(300);
  });

  it('accounts for the browser having panned the visual viewport', () => {
    expect(computeKeyboardInset({ ...base, viewportHeight: 340, viewportOffsetTop: 120 })).toBe(180);
    expect(computeKeyboardInset({ ...base, viewportHeight: 340, viewportOffsetTop: 300 })).toBe(0);
  });

  it('is zero when the terminal ends above the keyboard', () => {
    expect(computeKeyboardInset({ ...base, rootTop: 0, rootBottom: 300, viewportHeight: 340 })).toBe(0);
  });

  it('never shrinks the terminal below the minimum height', () => {
    expect(computeKeyboardInset({ ...base, rootTop: 400, rootBottom: 640, viewportHeight: 340 })).toBe(108);
  });

  it('does nothing while the page is pinch-zoomed', () => {
    expect(computeKeyboardInset({ ...base, viewportHeight: 340, viewportScale: 1.6 })).toBe(0);
  });
});
