import type { CSSProperties, HTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import styles from './Skeleton.module.css';

export interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  /** text (one or more lines) · rect (block) · circle (avatar/icon). */
  variant?: 'text' | 'rect' | 'circle';
  /** CSS width ("60%", 120). Text lines default to 100% with a shorter last line. */
  width?: number | string;
  /** CSS height (rect/circle). */
  height?: number | string;
  /** Number of text lines. */
  lines?: number;
}

/** Placeholder shown while content loads; keeps the layout from jumping. Hidden from screen readers. */
export function Skeleton({ variant = 'text', width, height, lines = 1, className, style, ...rest }: SkeletonProps) {
  if (variant === 'text' && lines > 1) {
    return (
      <span className={cx(styles.lines, className)} aria-hidden="true" style={style} {...rest}>
        {Array.from({ length: lines }, (_, index) => (
          <span key={index} className={cx(styles.skeleton, styles.text, index === lines - 1 && styles.last)} />
        ))}
      </span>
    );
  }
  const size: CSSProperties = { width, height: variant === 'circle' ? (height ?? width) : height };
  return <span className={cx(styles.skeleton, styles[variant], className)} aria-hidden="true" style={{ ...size, ...style }} {...rest} />;
}
