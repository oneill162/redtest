import type { HTMLAttributes, Ref } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import styles from './StatusDot.module.css';

export type Status = 'up' | 'down' | 'warn' | 'off';

/** Default words: link/interface state stays in English ("up"/"down"), the rest in Spanish. */
export const STATUS_LABEL: Record<Status, string> = {
  up: 'up',
  down: 'down',
  warn: 'alerta',
  off: 'apagado',
};

export interface StatusDotProps extends HTMLAttributes<HTMLSpanElement> {
  status: Status;
  /** Text next to the dot (default: the status word). */
  label?: string;
  /** Hide the text visually (dense tables, canvas); it is still read by screen readers. */
  hideLabel?: boolean;
  /** Soft pulse for something that is live right now. */
  pulse?: boolean;
  ref?: Ref<HTMLSpanElement>;
}

/**
 * State indicator (interface, service, device). Always carries a word, and each state also has its
 * own shape (filled, crossed, triangle, hollow), so it never depends on colour alone.
 */
export function StatusDot({ status, label, hideLabel = false, pulse = false, className, ref, ...rest }: StatusDotProps) {
  const text = label ?? STATUS_LABEL[status];
  return (
    <span ref={ref} className={cx(styles.status, styles[status], className)} {...rest}>
      <span className={cx(styles.dot, pulse && styles.pulse)} aria-hidden="true">
        <svg viewBox="0 0 12 12" className={styles.shape} focusable="false">
          {status === 'up' && <circle cx="6" cy="6" r="5" fill="currentColor" />}
          {status === 'down' && (
            <>
              <circle cx="6" cy="6" r="5" fill="currentColor" />
              <path d="M3.8 3.8l4.4 4.4M8.2 3.8L3.8 8.2" className={styles.cut} />
            </>
          )}
          {status === 'warn' && <path d="M6 1l5.2 9.5H0.8z" fill="currentColor" />}
          {status === 'off' && <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="2" />}
        </svg>
      </span>
      {hideLabel ? <VisuallyHidden>{text}</VisuallyHidden> : <span className={styles.label}>{text}</span>}
    </span>
  );
}
