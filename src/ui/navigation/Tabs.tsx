import { useEffect, useId, useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { renderIcon, type IconLike } from '../domain/Icon';
import styles from './Tabs.module.css';

export interface TabItem<T extends string = string> {
  id: T;
  label: ReactNode;
  icon?: IconLike;
  /** Small counter or mark after the label (number of errors, "nuevo"). */
  badge?: ReactNode;
  disabled?: boolean;
}

export interface TabsProps<T extends string = string> extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  tabs: ReadonlyArray<TabItem<T>>;
  /** Selected tab id (controlled). */
  value: T;
  onValueChange: (id: T) => void;
  /** Accessible name of the tab list ("Vistas del equipo"). */
  'aria-label': string;
  /**
   * Shared id prefix that links tabs and panels; pass the same value to <TabPanel idBase>.
   * Generated when omitted (then use `tabId`/`panelId` helpers only if you set it yourself).
   */
  idBase?: string;
  /** Equal-width tabs that fill the row (2–4 tabs). Otherwise tabs size to content and scroll sideways. */
  fullWidth?: boolean;
  /** 'auto' selects while moving with the arrows (default); 'manual' needs Enter/Space (heavy panels). */
  activation?: 'auto' | 'manual';
  size?: 'sm' | 'md';
  ref?: Ref<HTMLDivElement>;
}

export const tabId = (idBase: string, tab: string) => `${idBase}-tab-${tab}`;
export const panelId = (idBase: string, tab: string) => `${idBase}-panel-${tab}`;

/**
 * Controlled tab list. Scrolls horizontally on phones (the active tab is kept in view) and follows
 * the WAI-ARIA pattern: arrows / Home / End move between tabs. Render the content with <TabPanel>.
 */
export function Tabs<T extends string = string>({
  tabs,
  value,
  onValueChange,
  idBase,
  fullWidth = false,
  activation = 'auto',
  size = 'md',
  className,
  ref,
  ...rest
}: TabsProps<T>) {
  const auto = useId();
  const base = idBase ?? auto;
  const nodes = useRef(new Map<string, HTMLButtonElement>());

  // Keep the selected tab visible inside the scroller without scrolling the page.
  useEffect(() => {
    const node = nodes.current.get(value);
    const scroller = node?.parentElement;
    if (!node || !scroller) return;
    const left = node.offsetLeft;
    const right = left + node.offsetWidth;
    if (left < scroller.scrollLeft) scroller.scrollTo({ left: left - 16, behavior: 'smooth' });
    else if (right > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollTo({ left: right - scroller.clientWidth + 16, behavior: 'smooth' });
    }
  }, [value]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = tabs.filter((tab) => !tab.disabled);
    const focused = enabled.findIndex((tab) => nodes.current.get(tab.id) === document.activeElement);
    const current = focused >= 0 ? focused : enabled.findIndex((tab) => tab.id === value);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % enabled.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next];
    if (!target) return;
    nodes.current.get(target.id)?.focus();
    if (activation === 'auto') onValueChange(target.id);
  };

  return (
    <div
      {...rest}
      ref={ref}
      role="tablist"
      aria-orientation="horizontal"
      className={cx(styles.tabs, styles[size], fullWidth && styles.fullWidth, className)}
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(node) => {
              if (node) nodes.current.set(tab.id, node);
              else nodes.current.delete(tab.id);
            }}
            type="button"
            role="tab"
            id={tabId(base, tab.id)}
            aria-selected={selected}
            aria-controls={idBase ? panelId(base, tab.id) : undefined}
            tabIndex={selected ? 0 : -1}
            disabled={tab.disabled}
            className={cx(styles.tab, selected && styles.selected)}
            onClick={() => onValueChange(tab.id)}
          >
            {tab.icon !== undefined && renderIcon(tab.icon, { size: 'sm' })}
            <span className={styles.label}>{tab.label}</span>
            {tab.badge !== undefined && tab.badge !== null && <span className={styles.badge}>{tab.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  /** Same value given to <Tabs idBase>. */
  idBase: string;
  /** Tab this panel belongs to. */
  tab: string;
  /** Whether this is the selected tab. */
  active: boolean;
  /** Keep the content mounted (hidden) while inactive, e.g. a terminal that must keep its session. */
  keepMounted?: boolean;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

/** Content region of one tab, linked to its tab for assistive technology. */
export function TabPanel({ idBase, tab, active, keepMounted = false, className, children, ref, ...rest }: TabPanelProps) {
  if (!active && !keepMounted) return null;
  return (
    <div
      {...rest}
      ref={ref}
      role="tabpanel"
      id={panelId(idBase, tab)}
      aria-labelledby={tabId(idBase, tab)}
      hidden={!active}
      tabIndex={0}
      className={cx(styles.panel, className)}
    >
      {children}
    </div>
  );
}
