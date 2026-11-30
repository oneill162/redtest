import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { mergeRefs, tokenPx } from '../internal/dom';
import { Portal } from '../internal/Portal';
import { usePresence } from '../internal/usePresence';
import { FLOATING_ATTR, getFocusable } from './focusTrap';
import { pushOverlay } from './overlayStack';
import { computePosition, type Placement } from './position';
import styles from './Floating.module.css';

export type FloatingCloseReason = 'escape' | 'outside' | 'blur' | 'anchor-gone';

export interface FloatingProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  open: boolean;
  /** Element the surface is attached to. */
  anchor: Element | null;
  onClose?: (reason: FloatingCloseReason) => void;
  placement?: Placement;
  /** Visual flavour (also picks the layer). */
  kind?: 'popover' | 'tooltip' | 'menu';
  /** false = purely informative (no pointer events, no focus bridge). */
  interactive?: boolean;
  closeOnOutside?: boolean;
  closeOnEscape?: boolean;
  /** Close when keyboard focus moves somewhere else. */
  closeOnBlur?: boolean;
  /** Make the surface at least as wide as its anchor (select-like menus). */
  matchWidth?: boolean;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
}

let sequence = 0;

function layerOf(el: Element | null): number {
  const host = el?.closest?.(`[${FLOATING_ATTR}]`);
  return host ? Number(host.getAttribute(FLOATING_ATTR)) || 0 : -1;
}

/**
 * Internal building block of Popover, Tooltip, Menu and Term: a surface rendered in a portal and
 * kept next to its anchor (flips and slides to stay on screen, follows scroll and resize).
 * Keyboard: Tab from the anchor enters the surface, Tab past its end continues after the anchor.
 */
export function Floating({
  open,
  anchor,
  onClose,
  placement = 'bottom',
  kind = 'popover',
  interactive = true,
  closeOnOutside = true,
  closeOnEscape = true,
  closeOnBlur = false,
  matchWidth = false,
  className,
  style,
  ref,
  children,
  ...rest
}: FloatingProps) {
  const presence = usePresence(open);
  const elRef = useRef<HTMLDivElement | null>(null);
  const layer = useRef(0);
  if (open && layer.current === 0) layer.current = ++sequence;
  if (!open && !presence.mounted) layer.current = 0;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const update = useCallback(() => {
    const el = elRef.current;
    if (!el || !anchor) return;
    if (!anchor.isConnected) {
      onCloseRef.current?.('anchor-gone');
      return;
    }
    const rect = anchor.getBoundingClientRect();
    el.style.maxHeight = '';
    if (matchWidth) el.style.minWidth = `${Math.round(rect.width)}px`;
    const offset = tokenPx(kind === 'tooltip' ? '--space-2' : '--space-2', 8);
    const margin = tokenPx('--space-2', 8);
    const position = computePosition(
      rect,
      { width: el.offsetWidth, height: el.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      { placement, offset, margin },
    );
    el.style.left = `${position.left}px`;
    el.style.top = `${position.top}px`;
    el.style.maxHeight = `${Math.max(position.maxHeight, tokenPx('--control-lg', 52) * 2)}px`;
    el.dataset.side = position.side;
    el.style.visibility = 'visible';
  }, [anchor, kind, matchWidth, placement]);

  useLayoutEffect(() => {
    if (!presence.mounted) return;
    update();
    const onChange = () => update();
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && elRef.current) {
      observer = new ResizeObserver(onChange);
      observer.observe(elRef.current);
      if (anchor) observer.observe(anchor);
    }
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
      observer?.disconnect();
    };
  }, [presence.mounted, update, anchor]);

  // Escape (top-most overlay only).
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    return pushOverlay({ onEscape: () => onCloseRef.current?.('escape') });
  }, [open, closeOnEscape]);

  // Outside press / focus moving elsewhere / keyboard bridge between anchor and surface.
  useEffect(() => {
    if (!open) return;
    const isInside = (target: EventTarget | null) => {
      const node = target as Element | null;
      if (!node || !(node instanceof Node)) return false;
      if (elRef.current?.contains(node) || anchor?.contains(node)) return true;
      // Overlays opened from inside this one (a Term in a popover) count as inside.
      return layerOf(node) > layer.current;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (closeOnOutside && !isInside(event.target)) onCloseRef.current?.('outside');
    };
    const onFocusIn = (event: FocusEvent) => {
      if (closeOnBlur && !isInside(event.target)) onCloseRef.current?.('blur');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !interactive || event.defaultPrevented) return;
      const el = elRef.current;
      if (!el || !anchor) return;
      const active = document.activeElement;
      const items = getFocusable(el);
      if (!event.shiftKey && active && anchor.contains(active) && items.length > 0) {
        event.preventDefault();
        items[0].focus();
        return;
      }
      if (!active || !el.contains(active)) return;
      if (event.shiftKey && active === items[0]) {
        event.preventDefault();
        (anchor as HTMLElement).focus?.();
      } else if (!event.shiftKey && active === items[items.length - 1]) {
        // Continue with whatever follows the anchor in the page.
        const all = getFocusable(document.body).filter((item) => !item.closest(`[${FLOATING_ATTR}]`));
        const index = all.findIndex((item) => anchor.contains(item));
        const next = index >= 0 ? all[index + 1] : undefined;
        event.preventDefault();
        if (next) next.focus();
        else (anchor as HTMLElement).focus?.();
        if (!next || closeOnBlur) onCloseRef.current?.('blur');
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, anchor, closeOnOutside, closeOnBlur, interactive]);

  if (!presence.mounted) return null;

  const attrs = { [FLOATING_ATTR]: String(layer.current) };
  return (
    <Portal>
      <div
        {...rest}
        {...attrs}
        ref={mergeRefs(ref, elRef, presence.ref as Ref<HTMLDivElement>)}
        className={cx(styles.floating, styles[kind], !interactive && styles.passive, className)}
        style={{ visibility: 'hidden', ...style } as CSSProperties}
        data-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        {children}
      </div>
    </Portal>
  );
}
