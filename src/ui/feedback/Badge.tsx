import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import type { Tone } from '../internal/types';
import { Icon, renderIcon, type IconLike } from '../domain/Icon';
import tones from './tone.module.css';
import styles from './Badge.module.css';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  /** soft (tinted, default) · solid (strong) · outline. */
  variant?: 'soft' | 'solid' | 'outline';
  size?: 'sm' | 'md';
  icon?: IconLike;
  /** Monospace content (VLAN ids, interface names, IPs). */
  mono?: boolean;
  ref?: Ref<HTMLSpanElement>;
  children?: ReactNode;
}

/** Short status or category label ("Completado", "Básico", "VLAN 10"). Not interactive. */
export function Badge({ tone = 'neutral', variant = 'soft', size = 'md', icon, mono = false, className, children, ref, ...rest }: BadgeProps) {
  return (
    <span ref={ref} className={cx(styles.badge, tones[tone], styles[variant], styles[size], mono && styles.mono, className)} {...rest}>
      {icon !== undefined && renderIcon(icon, { size: 'xs' })}
      {children}
    </span>
  );
}

export interface TagProps extends Omit<BadgeProps, 'variant'> {
  /** Shows a × button (removable filter chips). */
  onRemove?: () => void;
  /** Accessible name of the × button (default "Quitar"). */
  removeLabel?: string;
}

/** Outlined label for attributes and filters; optionally removable. */
export function Tag({ onRemove, removeLabel = 'Quitar', children, className, ...rest }: TagProps) {
  return (
    <Badge variant="outline" className={cx(styles.tag, className)} {...rest}>
      {children}
      {onRemove && (
        <button type="button" className={styles.remove} onClick={onRemove} aria-label={removeLabel}>
          <Icon name="X" size="xs" />
        </button>
      )}
    </Badge>
  );
}
