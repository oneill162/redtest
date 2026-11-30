import type { AnchorHTMLAttributes, ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { href as buildHref } from '@/app/router';
import { cx } from '../internal/cx';
import type { Size } from '../internal/types';
import { renderIcon, type IconLike } from '../domain/Icon';
import { Spinner } from '../feedback/Spinner';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonOwnProps {
  /** primary (main action of the view), secondary (default), ghost (low emphasis), danger (destructive). */
  variant?: ButtonVariant;
  /** sm 36px · md 44px (default) · lg 52px. Small buttons keep a 44px touch area. */
  size?: Size;
  /** Leading icon (registry name, lucide component or element). */
  icon?: IconLike;
  /** Trailing icon ("ChevronRight" for "next" actions). */
  iconRight?: IconLike;
  /** Shows a spinner, sets aria-busy and blocks clicks. */
  loading?: boolean;
  fullWidth?: boolean;
  /** Internal route ("labs/vlan-basico"): renders an anchor to #/labs/vlan-basico. */
  to?: string;
  query?: Record<string, string | number | undefined>;
  /** External URL: renders an anchor that opens in a new tab. */
  href?: string;
  disabled?: boolean;
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement | HTMLAnchorElement>;
}

export type ButtonProps = ButtonOwnProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof ButtonOwnProps> &
  Pick<AnchorHTMLAttributes<HTMLAnchorElement>, 'target' | 'rel' | 'download'>;

/** Standard action button. Renders `<a>` when given `to` (app route) or `href` (external). */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  loading = false,
  fullWidth = false,
  to,
  query,
  href,
  disabled = false,
  className,
  children,
  type = 'button',
  onClick,
  target,
  rel,
  download,
  ref,
  ...rest
}: ButtonProps) {
  const inactive = disabled || loading;
  const classes = cx(
    styles.button,
    styles[variant],
    styles[size],
    fullWidth && styles.fullWidth,
    loading && styles.loading,
    className,
  );
  const iconSize = size === 'sm' ? 'sm' : 'md';
  const content = (
    <>
      {loading ? (
        <Spinner size="sm" label="" className={styles.icon} />
      ) : (
        icon !== undefined && <span className={styles.icon}>{renderIcon(icon, { size: iconSize })}</span>
      )}
      {children !== undefined && children !== null && <span className={styles.label}>{children}</span>}
      {iconRight !== undefined && <span className={styles.icon}>{renderIcon(iconRight, { size: iconSize })}</span>}
    </>
  );

  if (to !== undefined || href !== undefined) {
    const external = href !== undefined;
    const anchorProps = rest as unknown as AnchorHTMLAttributes<HTMLAnchorElement>;
    return (
      <a
        {...anchorProps}
        ref={ref as Ref<HTMLAnchorElement>}
        className={classes}
        href={inactive ? undefined : external ? href : buildHref(to!, query)}
        target={external ? (target ?? '_blank') : target}
        rel={external ? (rel ?? 'noopener noreferrer') : rel}
        download={download}
        role={inactive ? 'link' : undefined}
        aria-disabled={inactive || undefined}
        aria-busy={loading || undefined}
        onClick={(event) => {
          if (inactive) {
            event.preventDefault();
            return;
          }
          (onClick as unknown as ((e: MouseEvent<HTMLAnchorElement>) => void) | undefined)?.(event);
        }}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      {...rest}
      ref={ref as Ref<HTMLButtonElement>}
      type={type}
      className={classes}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (loading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {content}
    </button>
  );
}
