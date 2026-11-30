import type { ButtonHTMLAttributes, Ref } from 'react';
import { href as buildHref } from '@/app/router';
import { cx } from '../internal/cx';
import type { Size } from '../internal/types';
import { renderIcon, type IconLike } from '../domain/Icon';
import { Spinner } from '../feedback/Spinner';
import { Tooltip } from '../overlays/Tooltip';
import type { Placement } from '../overlays/position';
import styles from './IconButton.module.css';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Required accessible name, in Spanish ("Eliminar equipo"). Also shown as tooltip on hover/focus and on long press. */
  label: string;
  icon: IconLike;
  variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
  /** sm 36px (44px touch area) · md 44px · lg 52px. */
  size?: Size;
  /** Toggle state: sets aria-pressed and the pressed look. */
  pressed?: boolean;
  loading?: boolean;
  /** Tooltip placement, or false to disable the tooltip (the aria-label stays). */
  tooltip?: Placement | false;
  /** Internal route: renders an anchor. */
  to?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Square button with only an icon. The label is mandatory so it is never anonymous. */
export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  pressed,
  loading = false,
  tooltip = 'top',
  to,
  className,
  type = 'button',
  disabled,
  onClick,
  ref,
  ...rest
}: IconButtonProps) {
  const classes = cx(styles.button, styles[variant], styles[size], pressed && styles.pressed, className);
  const glyph = loading ? <Spinner size="sm" label="" /> : renderIcon(icon, { size: size === 'lg' ? 'lg' : 'md' });

  const element =
    to !== undefined ? (
      <a
        ref={ref as unknown as Ref<HTMLAnchorElement>}
        href={disabled ? undefined : buildHref(to)}
        aria-label={label}
        aria-disabled={disabled || undefined}
        className={classes}
      >
        {glyph}
      </a>
    ) : (
      <button
        {...rest}
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={pressed}
        aria-busy={loading || undefined}
        disabled={disabled}
        className={classes}
        onClick={(event) => {
          if (loading) return;
          onClick?.(event);
        }}
      >
        {glyph}
      </button>
    );

  if (tooltip === false || disabled) return element;
  return (
    <Tooltip content={label} placement={tooltip} touch="hold" labelled>
      {element}
    </Tooltip>
  );
}
