import type { HTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import styles from './Spinner.module.css';

export interface SpinnerProps extends HTMLAttributes<HTMLSpanElement> {
  size?: 'sm' | 'md' | 'lg';
  /** Text announced to screen readers (default "Cargando…"). Pass "" when a visible label sits next to it. */
  label?: string;
}

/** Indeterminate activity indicator. Colour follows `currentColor`. */
export function Spinner({ size = 'md', label = 'Cargando…', className, ...rest }: SpinnerProps) {
  return (
    <span role={label ? 'status' : undefined} className={cx(styles.spinner, styles[size], className)} {...rest}>
      <svg className={styles.svg} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle className={styles.track} cx="12" cy="12" r="9" />
        <circle className={styles.arc} cx="12" cy="12" r="9" pathLength="100" />
      </svg>
      {label && <VisuallyHidden>{label}</VisuallyHidden>}
    </span>
  );
}
