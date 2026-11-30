import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../internal/cx';
import styles from './Divider.module.css';

export interface DividerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  orientation?: 'horizontal' | 'vertical';
  /** Optional text in the middle of a horizontal divider ("o", "Avanzado"…). */
  label?: ReactNode;
}

/** Thin separator line. Vertical dividers stretch to the height of their flex row. */
export function Divider({ orientation = 'horizontal', label, className, ...rest }: DividerProps) {
  if (label && orientation === 'horizontal') {
    return (
      <div role="separator" className={cx(styles.labelled, className)} {...rest}>
        <span className={styles.label}>{label}</span>
      </div>
    );
  }
  return <div role="separator" aria-orientation={orientation} className={cx(styles.divider, styles[orientation], className)} {...rest} />;
}
