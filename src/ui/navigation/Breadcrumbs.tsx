import { Fragment, type HTMLAttributes, type ReactNode } from 'react';
import { Link } from '@/app/router';
import { cx } from '../internal/cx';
import { Icon } from '../domain/Icon';
import styles from './Breadcrumbs.module.css';

export interface BreadcrumbItem {
  label: ReactNode;
  /** App route; the last item (current page) does not need one. */
  to?: string;
}

export interface BreadcrumbsProps extends HTMLAttributes<HTMLElement> {
  items: ReadonlyArray<BreadcrumbItem>;
}

/** Trail of parent screens ("Aprender › Glosario › VLAN"). The last item is the current page. */
export function Breadcrumbs({ items, className, ...rest }: BreadcrumbsProps) {
  return (
    <nav aria-label="Ruta de navegación" className={cx(styles.nav, className)} {...rest}>
      <ol className={styles.list}>
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <Fragment key={index}>
              <li className={styles.item}>
                {item.to !== undefined && !last ? (
                  <Link to={item.to} className={styles.link}>
                    {item.label}
                  </Link>
                ) : (
                  <span className={styles.current} aria-current={last ? 'page' : undefined}>
                    {item.label}
                  </span>
                )}
              </li>
              {!last && (
                <li className={styles.separator} aria-hidden="true">
                  <Icon name="ChevronRight" size="xs" />
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
