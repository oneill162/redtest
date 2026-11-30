/** Small DOM helpers shared by overlays and hooks. */

export const canUseDOM = typeof window !== 'undefined' && typeof document !== 'undefined';

/** Assigns a value to a callback ref or a ref object. */
export function setRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as React.RefObject<T | null>).current = value;
}

/** Merges several refs into one callback ref. */
export function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>): React.RefCallback<T> {
  return (value) => {
    for (const ref of refs) setRef(ref, value);
  };
}

/** Reads a numeric (px) design token from the root element, e.g. tokenPx('--sheet-peek', 64). */
export function tokenPx(name: string, fallback: number): number {
  if (!canUseDOM) return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

/** Reads a duration token (`120ms` / `0.2s`) in milliseconds. */
export function tokenMs(name: string, fallback: number): number {
  if (!canUseDOM) return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith('ms') ? value : value * 1000;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
