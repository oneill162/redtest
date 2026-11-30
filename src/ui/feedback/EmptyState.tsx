import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../internal/cx';
import { renderIcon, type IconLike } from '../domain/Icon';
import styles from './EmptyState.module.css';

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: IconLike;
  title: ReactNode;
  /** What this area is for and how to fill it. */
  description?: ReactNode;
  /** Primary way out (a Button). */
  action?: ReactNode;
  /** Less padding, for panels and cards. */
  compact?: boolean;
}

/** Placeholder for an area with nothing to show yet: says why and offers the next step. */
export function EmptyState({ icon = 'Inbox', title, description, action, compact = false, className, ...rest }: EmptyStateProps) {
  return (
    <div className={cx(styles.empty, compact && styles.compact, className)} {...rest}>
      <span className={styles.icon}>{renderIcon(icon, { size: compact ? 'lg' : 'xl' })}</span>
      <div className={styles.title}>{title}</div>
      {description !== undefined && <p className={styles.description}>{description}</p>}
      {action !== undefined && <div className={styles.action}>{action}</div>}
    </div>
  );
}
