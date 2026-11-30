import type { CSSProperties, ElementType, HTMLAttributes, Ref } from 'react';
import { cx } from '../internal/cx';
import { spaceVar, type Space } from '../internal/types';
import styles from './Grid.module.css';

export interface GridProps extends HTMLAttributes<HTMLElement> {
  /** Minimum column width; columns auto-fill the row and collapse to one on phones. */
  min?: 'xs' | 'sm' | 'md' | 'lg';
  /** Gap from the spacing scale (default 4). */
  gap?: Space;
  /** Element to render (default div; use "ul" for lists of cards). */
  as?: ElementType;
  ref?: Ref<HTMLElement>;
}

/** Responsive auto-fill grid: as many equal columns as fit, never narrower than `min`. */
export function Grid({ min = 'md', gap = 4, as: Tag = 'div', className, style, ref, ...rest }: GridProps) {
  const vars: CSSProperties = {
    ['--grid-min' as string]: `var(--grid-min-${min})`,
    ['--gap' as string]: spaceVar(gap),
  };
  return <Tag ref={ref} className={cx(styles.grid, className)} style={{ ...vars, ...style }} {...rest} />;
}
