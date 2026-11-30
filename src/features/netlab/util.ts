/** Small helpers private to the netlab feature. */

/** Joins class names, skipping falsy parts. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Reads a duration design token (`120ms` / `0.2s`) in milliseconds. */
export function tokenMs(name: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith('ms') ? value : value * 1000;
}

/** Trailing debounce with a maximum wait, so a steady stream of changes still gets through. */
export function debounceWithMaxWait(fn: () => void, waitMs: number, maxWaitMs: number): { call: () => void; flush: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstAt: number | null = null;
  const run = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    firstAt = null;
    fn();
  };
  return {
    call() {
      const now = Date.now();
      if (firstAt === null) firstAt = now;
      if (timer !== null) clearTimeout(timer);
      const remaining = Math.max(0, Math.min(waitMs, firstAt + maxWaitMs - now));
      timer = setTimeout(run, remaining);
    },
    flush() {
      if (timer !== null) run();
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      firstAt = null;
    },
  };
}
