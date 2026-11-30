import type { HTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './VisuallyHidden.module.css';

/** Text that only assistive technology reads (labels for icon-only UI, status words…). */
export function VisuallyHidden({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cx(styles.hidden, className)} {...rest} />;
}
