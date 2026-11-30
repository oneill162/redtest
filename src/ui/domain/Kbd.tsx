import type { HTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import styles from './Kbd.module.css';

/** Keyboard key cap: <Kbd>Ctrl</Kbd> + <Kbd>C</Kbd>. */
export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cx(styles.kbd, className)} {...rest} />;
}
