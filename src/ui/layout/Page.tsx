import { useEffect, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { Link } from '@/app/router';
import { cx } from '../internal/cx';
import { Icon } from '../domain/Icon';
import styles from './Page.module.css';

/** Suffix of every document title. */
export const APP_NAME = 'RedLab';

export interface PageProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Main heading (h1). When it is a string it also becomes the browser tab title. */
  title: ReactNode;
  subtitle?: ReactNode;
  /** Link back to the parent screen, shown above the title ("labs" → #/labs). */
  back?: { to: string; label?: string; query?: Record<string, string | number | undefined> };
  /** Slot above the title, e.g. <Breadcrumbs>. */
  eyebrow?: ReactNode;
  /** Buttons at the right of the header (wrap under the title on phones). */
  actions?: ReactNode;
  /** Content width: 'normal' (reading, 880px), 'wide' (dashboards, 1200px) or 'full'. */
  width?: 'normal' | 'wide' | 'full';
  /** Overrides the tab title; `false` leaves the route title set by the shell. */
  documentTitle?: string | false;
  /** Ref to the scroll container. */
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

/**
 * Scrolling page for content screens (lists, lessons, calculators). It fills the shell's main area,
 * owns the vertical scroll and applies the safe-area insets. For tool-like screens use <Workspace>.
 */
export function Page({
  title,
  subtitle,
  back,
  eyebrow,
  actions,
  width = 'normal',
  documentTitle,
  className,
  children,
  ref,
  ...rest
}: PageProps) {
  const tabTitle = documentTitle === false ? null : (documentTitle ?? (typeof title === 'string' ? title : null));
  useEffect(() => {
    if (tabTitle) document.title = `${tabTitle} · ${APP_NAME}`;
  }, [tabTitle]);

  return (
    <div ref={ref} className={cx(styles.page, className)} data-scroll-root="" {...rest}>
      <div className={cx(styles.inner, styles[width])}>
        <header className={styles.header}>
          {eyebrow !== undefined && <div className={styles.eyebrow}>{eyebrow}</div>}
          {back && (
            <Link to={back.to} query={back.query} className={styles.back}>
              <Icon name="ArrowLeft" size="sm" />
              <span>{back.label ?? 'Volver'}</span>
            </Link>
          )}
          <div className={styles.titleRow}>
            <div className={styles.titles}>
              <h1 className={styles.title}>{title}</h1>
              {subtitle !== undefined && <p className={styles.subtitle}>{subtitle}</p>}
            </div>
            {actions !== undefined && <div className={styles.actions}>{actions}</div>}
          </div>
        </header>
        <div className={styles.content}>{children}</div>
      </div>
    </div>
  );
}

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode;
  description?: ReactNode;
  /** Slot at the right of the section heading ("Ver todo"). */
  actions?: ReactNode;
  children?: ReactNode;
}

/** Titled block inside a Page (h2 + optional description + content). */
export function Section({ title, description, actions, className, children, ...rest }: SectionProps) {
  return (
    <section className={cx(styles.section, className)} {...rest}>
      <div className={styles.sectionHeader}>
        <div className={styles.titles}>
          <h2 className={styles.sectionTitle}>{title}</h2>
          {description !== undefined && <p className={styles.sectionDescription}>{description}</p>}
        </div>
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </div>
      {children}
    </section>
  );
}
