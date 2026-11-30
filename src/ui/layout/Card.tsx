import type { CSSProperties, HTMLAttributes, KeyboardEvent, MouseEvent, ReactNode, Ref } from 'react';
import { href as buildHref } from '@/app/router';
import { cx } from '../internal/cx';
import { renderIcon, type IconLike } from '../domain/Icon';
import styles from './Card.module.css';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'onClick'> {
  /** Optional header: icon + title + description, with `aside` on the right (badge, status, menu). */
  title?: ReactNode;
  description?: ReactNode;
  icon?: IconLike;
  aside?: ReactNode;
  /** Bottom area separated from the body (progress, meta, actions). */
  footer?: ReactNode;
  /** Makes the whole card a link to an app route ("labs/vlan-basico"). */
  to?: string;
  query?: Record<string, string | number | undefined>;
  /** Makes the whole card a button. Do not nest other buttons/links inside an interactive card. */
  onClick?: () => void;
  disabled?: boolean;
  /** Highlights the card as the current choice (also sets aria-pressed/aria-current). */
  selected?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  /** 'surface' (default), 'outline' (transparent with border) or 'sunken' (inset area inside another card). */
  variant?: 'surface' | 'outline' | 'sunken';
  /** Heading level of the title (default h3). */
  titleAs?: 'h2' | 'h3' | 'h4' | 'div';
  ref?: Ref<HTMLElement>;
  children?: ReactNode;
}

/** Surface that groups related content. Static by default; pass `to` or `onClick` to make it interactive. */
export function Card({
  title,
  description,
  icon,
  aside,
  footer,
  to,
  query,
  onClick,
  disabled = false,
  selected,
  padding = 'md',
  variant = 'surface',
  titleAs: TitleTag = 'h3',
  className,
  style,
  ref,
  children,
  ...rest
}: CardProps) {
  const interactive = !disabled && (to !== undefined || onClick !== undefined);
  const classes = cx(
    styles.card,
    styles[`pad-${padding}`],
    styles[variant],
    interactive && styles.interactive,
    selected && styles.selected,
    disabled && styles.disabled,
    className,
  );

  const hasHeader = title !== undefined || description !== undefined || icon !== undefined || aside !== undefined;
  const content = (
    <>
      {hasHeader && (
        <div className={styles.header}>
          {icon !== undefined && <span className={styles.icon}>{renderIcon(icon, { size: 'lg' })}</span>}
          <div className={styles.heading}>
            {title !== undefined && <TitleTag className={styles.title}>{title}</TitleTag>}
            {description !== undefined && <p className={styles.description}>{description}</p>}
          </div>
          {aside !== undefined && <div className={styles.aside}>{aside}</div>}
        </div>
      )}
      {children !== undefined && children !== null && <div className={styles.body}>{children}</div>}
      {footer !== undefined && <div className={styles.footer}>{footer}</div>}
    </>
  );

  if (to !== undefined) {
    return (
      <a
        ref={ref as Ref<HTMLAnchorElement>}
        href={disabled ? undefined : buildHref(to, query)}
        aria-disabled={disabled || undefined}
        aria-current={selected ? 'true' : undefined}
        className={classes}
        style={style as CSSProperties}
        onClick={onClick ? () => !disabled && onClick() : undefined}
        {...rest}
      >
        {content}
      </a>
    );
  }

  if (onClick !== undefined) {
    const activate = (event: MouseEvent | KeyboardEvent) => {
      if (disabled) return;
      event.preventDefault();
      onClick();
    };
    return (
      <div
        ref={ref as Ref<HTMLDivElement>}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        aria-pressed={selected}
        className={classes}
        style={style}
        onClick={activate}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') activate(event);
        }}
        {...rest}
      >
        {content}
      </div>
    );
  }

  return (
    <div ref={ref as Ref<HTMLDivElement>} className={classes} style={style} {...rest}>
      {content}
    </div>
  );
}
