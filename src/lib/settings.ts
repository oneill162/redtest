/**
 * App settings (shared by every feature). Persisted on the device.
 *
 *   const theme = useSettings((s) => s.theme);
 *   useSettings.getState().setTheme('light');
 *
 * The shell calls `initSettings()` once: it mirrors the store onto the root element
 * (`data-theme="dark|light"`, `data-reduced-motion="true|false"`) and follows the system theme.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { zustandStorage } from './storage';

export type ThemeSetting = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_SETTINGS: readonly ThemeSetting[] = ['system', 'light', 'dark'];

/** Limits for the terminal font size (px). */
export const TERMINAL_FONT_SIZE = { min: 11, max: 22, step: 1, default: 14 } as const;

export interface SettingsValues {
  theme: ThemeSetting;
  /** Forces reduced motion even when the system does not ask for it. */
  reducedMotion: boolean;
  /** Terminal font size in px (clamped to TERMINAL_FONT_SIZE). */
  terminalFontSize: number;
  /** Default for new labs: a link only comes up with the right cable type (no auto-MDIX). */
  strictCabling: boolean;
}

export interface SettingsState extends SettingsValues {
  setTheme: (theme: ThemeSetting) => void;
  /** system → light → dark → system. */
  cycleTheme: () => void;
  setReducedMotion: (value: boolean) => void;
  setTerminalFontSize: (px: number) => void;
  setStrictCabling: (value: boolean) => void;
  reset: () => void;
}

export const DEFAULT_SETTINGS: SettingsValues = {
  theme: 'system',
  reducedMotion: false,
  terminalFontSize: TERMINAL_FONT_SIZE.default,
  strictCabling: false,
};

export function clampTerminalFontSize(px: number): number {
  if (!Number.isFinite(px)) return TERMINAL_FONT_SIZE.default;
  return Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, Math.round(px)));
}

function isTheme(value: unknown): value is ThemeSetting {
  return value === 'dark' || value === 'light' || value === 'system';
}

/** Makes persisted data safe to use (older versions, hand-edited storage). */
export function sanitizeSettings(raw: unknown): SettingsValues {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof SettingsValues, unknown>>;
  return {
    theme: isTheme(data.theme) ? data.theme : DEFAULT_SETTINGS.theme,
    reducedMotion: typeof data.reducedMotion === 'boolean' ? data.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
    terminalFontSize:
      typeof data.terminalFontSize === 'number' ? clampTerminalFontSize(data.terminalFontSize) : DEFAULT_SETTINGS.terminalFontSize,
    strictCabling: typeof data.strictCabling === 'boolean' ? data.strictCabling : DEFAULT_SETTINGS.strictCabling,
  };
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      ...DEFAULT_SETTINGS,
      setTheme: (theme) => set({ theme: isTheme(theme) ? theme : DEFAULT_SETTINGS.theme }),
      cycleTheme: () => {
        const index = THEME_SETTINGS.indexOf(get().theme);
        set({ theme: THEME_SETTINGS[(index + 1) % THEME_SETTINGS.length] });
      },
      setReducedMotion: (value) => set({ reducedMotion: !!value }),
      setTerminalFontSize: (px) => set({ terminalFontSize: clampTerminalFontSize(px) }),
      setStrictCabling: (value) => set({ strictCabling: !!value }),
      reset: () => set({ ...DEFAULT_SETTINGS }),
    }),
    {
      name: 'settings:v1',
      storage: zustandStorage,
      partialize: (state) =>
        ({
          theme: state.theme,
          reducedMotion: state.reducedMotion,
          terminalFontSize: state.terminalFontSize,
          strictCabling: state.strictCabling,
        }) as SettingsState,
      merge: (persisted, current) => ({ ...current, ...sanitizeSettings(persisted) }),
    },
  ),
);

/** 'system' follows the OS; the tokens default to dark. */
export function resolveTheme(theme: ThemeSetting, systemPrefersLight: boolean): ResolvedTheme {
  if (theme === 'system') return systemPrefersLight ? 'light' : 'dark';
  return theme;
}

const LIGHT_QUERY = '(prefers-color-scheme: light)';

function systemPrefersLight(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(LIGHT_QUERY).matches;
}

/** Writes the settings that CSS needs onto the root element. */
export function applySettings(values: Pick<SettingsValues, 'theme' | 'reducedMotion'>, root?: HTMLElement): ResolvedTheme {
  const resolved = resolveTheme(values.theme, systemPrefersLight());
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  if (!el) return resolved;
  el.dataset.theme = resolved;
  el.dataset.reducedMotion = values.reducedMotion ? 'true' : 'false';
  // Keep the browser chrome (address bar on phones) in the page colour.
  const meta = el.ownerDocument.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(el).getPropertyValue('--color-bg').trim();
    if (bg) meta.setAttribute('content', bg);
  }
  return resolved;
}

let stop: (() => void) | null = null;

/**
 * Applies the settings now and keeps the root element in sync with the store and the system theme.
 * Safe to call more than once. Returns a function that stops the sync (tests).
 */
export function initSettings(): () => void {
  if (stop) return stop;
  if (typeof document === 'undefined') return () => {};
  applySettings(useSettings.getState());
  const unsubscribe = useSettings.subscribe((state) => applySettings(state));
  const mql = typeof window !== 'undefined' ? window.matchMedia?.(LIGHT_QUERY) : undefined;
  const onSystemChange = () => applySettings(useSettings.getState());
  mql?.addEventListener('change', onSystemChange);
  stop = () => {
    unsubscribe();
    mql?.removeEventListener('change', onSystemChange);
    stop = null;
  };
  return stop;
}

/** The theme currently shown, given the store value and the system preference. */
export function currentResolvedTheme(): ResolvedTheme {
  return resolveTheme(useSettings.getState().theme, systemPrefersLight());
}
