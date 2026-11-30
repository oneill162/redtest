import { useMediaQuery } from './useMediaQuery';

/** Documented breakpoints (px). Keep in sync with the media queries in the CSS Modules. */
export const BREAKPOINTS = { sm: 640, md: 900, lg: 1200 } as const;

export type Breakpoint = 'phone' | 'tablet' | 'desktop';

/** Pure mapping from a viewport width to the layout class. */
export function breakpointForWidth(width: number): Breakpoint {
  if (width < BREAKPOINTS.sm) return 'phone';
  if (width < BREAKPOINTS.md) return 'tablet';
  return 'desktop';
}

/**
 * Current layout class: 'phone' (< 640px), 'tablet' (640–899px) or 'desktop' (≥ 900px).
 * Prefer CSS media queries for pure styling; use this when the structure changes (sheet vs side panel).
 */
export function useBreakpoint(): Breakpoint {
  const sm = useMediaQuery(`(min-width: ${BREAKPOINTS.sm}px)`, true);
  const md = useMediaQuery(`(min-width: ${BREAKPOINTS.md}px)`, true);
  if (md) return 'desktop';
  if (sm) return 'tablet';
  return 'phone';
}

/** True when the primary pointer is coarse (finger): useful to enlarge handles or skip hover-only hints. */
export function useCoarsePointer(): boolean {
  return useMediaQuery('(pointer: coarse)');
}
