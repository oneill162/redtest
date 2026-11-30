import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import styles from './Toolbar.module.css';

export interface ToolbarProps extends HTMLAttributes<HTMLDivElement> {
  /** Required for assistive technology: what this toolbar controls ("Herramientas del lienzo"). */
  'aria-label': string;
  /** What happens when the items do not fit: scroll sideways (default, keeps one line) or wrap. */
  overflow?: 'scroll' | 'wrap';
  /** Tighter padding for toolbars inside panels. */
  dense?: boolean;
  /** Draws a bottom border and surface background (top bar of a Workspace). */
  bordered?: boolean;
  ref?: Ref<HTMLDivElement>;
}

/**
 * Row of actions. On phones it scrolls horizontally (or wraps) instead of overflowing the page.
 * Group related buttons with <ToolbarGroup> and push items to the end with <Spacer />.
 */
export function Toolbar({ overflow = 'scroll', dense = false, bordered = false, className, ref, ...rest }: ToolbarProps) {
  return (
    <div
      ref={ref}
      role="toolbar"
      className={cx(styles.toolbar, styles[overflow], dense && styles.dense, bordered && styles.bordered, className)}
      {...rest}
    />
  );
}

export interface ToolbarGroupProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible name of the group ("Zoom"). */
  label?: string;
  children: ReactNode;
}

/** Keeps related toolbar items together (they never split when the toolbar wraps). */
export function ToolbarGroup({ label, className, ...rest }: ToolbarGroupProps) {
  return <div role="group" aria-label={label} className={cx(styles.group, className)} {...rest} />;
}

/** Vertical hairline between toolbar groups. */
export function ToolbarSeparator() {
  return <span role="separator" aria-orientation="vertical" className={styles.separator} />;
}
