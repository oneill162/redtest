import type { CSSProperties, ElementType, HTMLAttributes, Ref } from 'react';
import { cx } from '../internal/cx';
import { spaceVar, type Space } from '../internal/types';
import styles from './Stack.module.css';

type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type Justify = 'start' | 'center' | 'end' | 'between';

interface FlexProps extends HTMLAttributes<HTMLElement> {
  /** Gap from the spacing scale (0–8). */
  gap?: Space;
  align?: Align;
  justify?: Justify;
  /** Element to render (default div). */
  as?: ElementType;
  ref?: Ref<HTMLElement>;
}

export interface StackProps extends FlexProps {}

export interface RowProps extends FlexProps {
  /** Let items wrap to the next line (default true: rows must never overflow a phone). */
  wrap?: boolean;
}

function flexStyle(gap: Space, style: CSSProperties | undefined): CSSProperties {
  return { ['--gap' as string]: spaceVar(gap), ...style };
}

/** Vertical flow with a consistent gap (default `--space-4`). */
export function Stack({ gap = 4, align = 'stretch', justify = 'start', as: Tag = 'div', className, style, ref, ...rest }: StackProps) {
  return (
    <Tag
      ref={ref}
      className={cx(styles.stack, styles[`align-${align}`], styles[`justify-${justify}`], className)}
      style={flexStyle(gap, style)}
      {...rest}
    />
  );
}

/** Horizontal flow with a consistent gap (default `--space-2`); wraps by default. */
export function Row({
  gap = 2,
  align = 'center',
  justify = 'start',
  wrap = true,
  as: Tag = 'div',
  className,
  style,
  ref,
  ...rest
}: RowProps) {
  return (
    <Tag
      ref={ref}
      className={cx(styles.row, wrap && styles.wrap, styles[`align-${align}`], styles[`justify-${justify}`], className)}
      style={flexStyle(gap, style)}
      {...rest}
    />
  );
}

/** Flexible empty space: pushes the following items to the far end of a Row/Toolbar. */
export function Spacer() {
  return <span className={styles.spacer} aria-hidden="true" />;
}
