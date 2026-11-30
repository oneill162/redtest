import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../internal/cx';
import styles from './KeyValue.module.css';

export interface KeyValueItem {
  label: ReactNode;
  value: ReactNode;
  /** Monospace value (addresses, ids, versions). */
  mono?: boolean;
  /** Stable key when labels repeat. */
  id?: string;
}

export interface KeyValueProps extends HTMLAttributes<HTMLDListElement> {
  items: ReadonlyArray<KeyValueItem>;
  /** rows: label and value on one line when they fit, wrapping when not (default) · stacked: label above value. */
  layout?: 'rows' | 'stacked';
  /** Hairline between entries. */
  divided?: boolean;
  dense?: boolean;
}

/** Definition list for properties of one thing (interface details, server specs). */
export function KeyValue({ items, layout = 'rows', divided = false, dense = false, className, ...rest }: KeyValueProps) {
  return (
    <dl className={cx(styles.list, styles[layout], divided && styles.divided, dense && styles.dense, className)} {...rest}>
      {items.map((item, index) => (
        <div key={item.id ?? index} className={styles.item}>
          <dt className={styles.label}>{item.label}</dt>
          <dd className={cx(styles.value, item.mono && styles.mono)}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
