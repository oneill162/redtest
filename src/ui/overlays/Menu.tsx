import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { cx } from '../internal/cx';
import { mergeRefs } from '../internal/dom';
import { Icon, renderIcon, type IconLike } from '../domain/Icon';
import { Floating } from './Floating';
import type { Placement } from './position';
import styles from './Menu.module.css';

export interface MenuAction {
  type?: 'item';
  id: string;
  label: ReactNode;
  icon?: IconLike;
  /** Secondary text at the right (state, shortcut…). */
  hint?: ReactNode;
  onSelect?: () => void;
  /** Destructive action look. */
  danger?: boolean;
  disabled?: boolean;
  /** Renders a check mark column: the item behaves as a toggle (menuitemcheckbox). */
  checked?: boolean;
}

export type MenuItem = MenuAction | { type: 'separator'; id?: string } | { type: 'label'; id?: string; label: ReactNode };

type TriggerProps = {
  ref?: Ref<HTMLElement>;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'menu';
  'aria-controls'?: string;
};

export interface MenuProps {
  /** Element that opens the menu (Button, IconButton…). */
  trigger: ReactElement<TriggerProps>;
  items: MenuItem[];
  placement?: Placement;
  /** Accessible name of the menu ("Acciones del equipo"). */
  'aria-label'?: string;
  /** Called after an item runs (the menu closes itself). */
  onSelect?: (id: string) => void;
  /** Keep the menu open after choosing an item (multi-toggle menus). */
  keepOpen?: boolean;
  className?: string;
}

/**
 * Dropdown list of actions. Tap/click or Enter/ArrowDown on the trigger opens it; arrows, Home/End and
 * first-letter typing move between items; Escape closes and returns focus to the trigger.
 */
export function Menu({ trigger, items, placement = 'bottom-end', onSelect, keepOpen = false, className, ...aria }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const id = useId();

  const enabledItems = useCallback(
    () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []),
    [],
  );

  const close = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) anchor?.focus();
    },
    [anchor],
  );

  // Move focus into the menu once it is rendered and positioned.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => enabledItems()[0]?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, enabledItems]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = enabledItems();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (next: number) => list[(next + list.length) % list.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(index + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(index <= 0 ? list.length - 1 : index - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(list.length - 1);
        break;
      case 'Tab':
        event.preventDefault();
        close(true);
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const letter = event.key.toLowerCase();
          const start = index + 1;
          const ordered = [...list.slice(start), ...list.slice(0, start)];
          ordered.find((item) => item.textContent?.trim().toLowerCase().startsWith(letter))?.focus();
        }
    }
  };

  const triggerEl = cloneElement(trigger, {
    ref: mergeRefs(trigger.props.ref, setAnchor),
    onClick: (event: MouseEvent<HTMLElement>) => {
      trigger.props.onClick?.(event);
      if (!event.defaultPrevented) setOpen((value) => !value);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      trigger.props.onKeyDown?.(event);
      if (event.key === 'ArrowDown' && !open) {
        event.preventDefault();
        setOpen(true);
      }
    },
    'aria-expanded': open,
    'aria-haspopup': 'menu',
    'aria-controls': open ? id : undefined,
  });

  return (
    <>
      {triggerEl}
      <Floating
        id={id}
        ref={listRef}
        kind="menu"
        role="menu"
        aria-label={aria['aria-label']}
        open={open}
        anchor={anchor}
        placement={placement}
        className={cx(styles.menu, className)}
        onKeyDown={onMenuKeyDown}
        onClose={(reason) => close(reason === 'escape')}
      >
        {items.map((item, index) => {
          if (item.type === 'separator') return <div key={item.id ?? `sep-${index}`} role="separator" className={styles.separator} />;
          if (item.type === 'label') {
            return (
              <div key={item.id ?? `label-${index}`} className={styles.groupLabel}>
                {item.label}
              </div>
            );
          }
          const checkable = item.checked !== undefined;
          return (
            <button
              key={item.id}
              type="button"
              role={checkable ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={checkable ? item.checked : undefined}
              aria-disabled={item.disabled || undefined}
              tabIndex={-1}
              className={cx(styles.item, item.danger && styles.danger)}
              onClick={() => {
                if (item.disabled) return;
                item.onSelect?.();
                onSelect?.(item.id);
                if (!keepOpen) close(true);
              }}
            >
              {checkable && (
                <span className={styles.check}>{item.checked && <Icon name="Check" size="sm" />}</span>
              )}
              {item.icon !== undefined && <span className={styles.icon}>{renderIcon(item.icon, { size: 'sm' })}</span>}
              <span className={styles.label}>{item.label}</span>
              {item.hint !== undefined && <span className={styles.hint}>{item.hint}</span>}
            </button>
          );
        })}
      </Floating>
    </>
  );
}
