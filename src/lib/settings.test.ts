// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, TERMINAL_FONT_SIZE, applySettings, clampTerminalFontSize, resolveTheme, sanitizeSettings, useSettings } from './settings';

beforeEach(() => useSettings.getState().reset());

describe('settings', () => {
  it('clamps the terminal font size', () => {
    expect(clampTerminalFontSize(3)).toBe(TERMINAL_FONT_SIZE.min);
    expect(clampTerminalFontSize(99)).toBe(TERMINAL_FONT_SIZE.max);
    expect(clampTerminalFontSize(Number.NaN)).toBe(TERMINAL_FONT_SIZE.default);
    useSettings.getState().setTerminalFontSize(17.4);
    expect(useSettings.getState().terminalFontSize).toBe(17);
  });
  it('cycles system → light → dark → system', () => {
    const seen = [useSettings.getState().theme];
    for (let i = 0; i < 3; i++) {
      useSettings.getState().cycleTheme();
      seen.push(useSettings.getState().theme);
    }
    expect(seen).toEqual(['system', 'light', 'dark', 'system']);
  });
  it('sanitizes corrupted persisted data', () => {
    expect(sanitizeSettings({ theme: 'neon', reducedMotion: 'yes', terminalFontSize: 'big', strictCabling: 1 })).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ theme: 'light', terminalFontSize: 40 })).toMatchObject({ theme: 'light', terminalFontSize: TERMINAL_FONT_SIZE.max });
  });
  it('resolves system theme from the preference', () => {
    expect(resolveTheme('system', true)).toBe('light');
    expect(resolveTheme('system', false)).toBe('dark');
    expect(resolveTheme('dark', true)).toBe('dark');
  });
  it('writes data attributes on the root element', () => {
    const root = document.createElement('div');
    expect(applySettings({ theme: 'light', reducedMotion: true }, root)).toBe('light');
    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.reducedMotion).toBe('true');
    applySettings({ theme: 'dark', reducedMotion: false }, root);
    expect(root.dataset.theme).toBe('dark');
    expect(root.dataset.reducedMotion).toBe('false');
  });
});
