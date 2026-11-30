/** Shared vocabulary of the kit so every component names things the same way. */

/** Semantic colour of a component. */
export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

/** Control size. `md` is the touch-friendly default (44px high). */
export type Size = 'sm' | 'md' | 'lg';

/** Index into the spacing scale (`--space-0` … `--space-8`). */
export type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export function spaceVar(space: Space): string {
  return `var(--space-${space})`;
}
