import { useEffect, useRef, useState } from 'react';
import { Icon, IconButton, Sheet, ThemeToggle, Tooltip } from '@/ui';
import { cx } from '@/ui/internal/cx';
import { Link } from './router';
import { ROUTES, type RouteDef } from './routes';
import styles from './Navigation.module.css';

const MAX_BOTTOM = 4;

function NavLink({ route, active, compact, onClick }: { route: RouteDef; active: boolean; compact?: boolean; onClick?: () => void }) {
  const link = (
    <Link
      to={route.base}
      className={cx(styles.item, compact && styles.compact)}
      aria-current={active ? 'page' : undefined}
      aria-label={compact ? route.label : undefined}
      onClick={onClick}
    >
      <Icon name={route.icon} size="md" />
      <span className={compact ? styles.compactLabel : styles.label}>{route.label}</span>
    </Link>
  );
  return link;
}

export interface SidebarProps {
  activeId: string;
  /** Icons + short label stacked (tablet, or collapsed desktop). */
  rail: boolean;
  collapsible: boolean;
  collapsed: boolean;
  onToggle: () => void;
}

/** Sidebar (desktop) / rail (tablet or collapsed). */
export function Sidebar({ activeId, rail, collapsible, collapsed, onToggle }: SidebarProps) {
  return (
    <nav className={cx(styles.sidebar, rail && styles.rail)} aria-label="Navegación principal">
      <div className={styles.brand}>
        <Icon name="Network" size="lg" />
        {!rail && <span>RedLab</span>}
      </div>
      <ul className={styles.list}>
        {ROUTES.map((route) => (
          <li key={route.id}>
            {rail ? (
              <Tooltip content={route.label} placement="right">
                <span className={styles.tipWrap}>
                  <NavLink route={route} active={route.id === activeId} compact />
                </span>
              </Tooltip>
            ) : (
              <NavLink route={route} active={route.id === activeId} />
            )}
          </li>
        ))}
      </ul>
      <div className={cx(styles.footer, rail && styles.footerRail)}>
        <ThemeToggle />
        {collapsible && (
          <IconButton
            label={collapsed ? 'Expandir menú' : 'Contraer menú'}
            icon={collapsed ? 'PanelLeftOpen' : 'PanelLeftClose'}
            onClick={onToggle}
            aria-expanded={!collapsed}
          />
        )}
      </div>
    </nav>
  );
}

/** Bottom bar for phones: up to 4 destinations plus "Más" (a sheet with the rest + theme). */
export function BottomBar({ activeId }: { activeId: string }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const primary = ROUTES.filter((r) => r.primary).slice(0, MAX_BOTTOM);
  const rest = ROUTES.filter((r) => !primary.includes(r));
  const restActive = rest.some((r) => r.id === activeId);

  // Non-modal sheets stop above the bar: publish its real height in px.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const publish = () => document.documentElement.style.setProperty('--shell-bottom-inset', `${Math.round(el.getBoundingClientRect().height)}px`);
    publish();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(publish) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      document.documentElement.style.removeProperty('--shell-bottom-inset');
    };
  }, []);

  return (
    <>
      <nav ref={ref} className={styles.bottom} aria-label="Navegación principal">
        {primary.map((route) => (
          <NavLink key={route.id} route={route} active={route.id === activeId} compact />
        ))}
        {rest.length > 0 && (
          <button
            type="button"
            className={cx(styles.item, styles.compact)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={restActive ? 'page' : undefined}
            onClick={() => setMoreOpen(true)}
          >
            <Icon name="Ellipsis" size="md" />
            <span className={styles.compactLabel}>Más</span>
          </button>
        )}
      </nav>
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="Más secciones" snapPoints={[0.5]}>
        <ul className={styles.moreList}>
          {rest.map((route) => (
            <li key={route.id}>
              <Link to={route.base} className={styles.moreItem} aria-current={route.id === activeId ? 'page' : undefined} onClick={() => setMoreOpen(false)}>
                <Icon name={route.icon} size="lg" />
                <span className={styles.moreText}>
                  <strong>{route.label}</strong>
                  <small>{route.description}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div className={styles.moreFooter}>
          <span>Tema</span>
          <ThemeToggle />
        </div>
      </Sheet>
    </>
  );
}
