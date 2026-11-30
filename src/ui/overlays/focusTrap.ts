/** Focus management for modal surfaces. Framework-free so it can be unit tested. */

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(',');

/** Elements floating above everything (popovers, menus, toasts) carry this attribute; traps let focus go there. */
export const FLOATING_ATTR = 'data-floating-layer';

function isVisible(el: HTMLElement): boolean {
  if (el.hidden || el.closest('[hidden], [inert]')) return false;
  if (typeof el.getClientRects === 'function' && typeof getComputedStyle === 'function') {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/** Tabbable elements inside `container`, in DOM order. */
export function getFocusable(container: Element): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name && !el.checked) {
      // Only the checked radio (or the first one when none is checked) is in the tab order.
      const group = container.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]`);
      const checked = Array.from(group).find((radio) => radio.checked);
      if (checked ? checked !== el : group[0] !== el) return false;
    }
    return isVisible(el);
  });
}

export interface FocusTrapOptions {
  /** Element to focus first; default: `[data-autofocus]`, else the first tabbable, else the container. */
  initialFocus?: HTMLElement | null | (() => HTMLElement | null);
  /** Give focus back to the element that had it when the trap was activated (default true). */
  restoreFocus?: boolean;
}

export interface FocusTrap {
  activate: () => void;
  deactivate: () => void;
  /** Pauses the trap while another one is opened on top. */
  readonly active: boolean;
}

const stack: Array<{ container: HTMLElement }> = [];

/**
 * Keeps keyboard focus inside `container`: Tab / Shift+Tab wrap around, focus that lands outside is
 * pulled back, and on deactivate focus returns to where it was. Nested traps: only the newest is active.
 */
export function createFocusTrap(container: HTMLElement, options: FocusTrapOptions = {}): FocusTrap {
  const { restoreFocus = true } = options;
  const entry = { container };
  let previous: HTMLElement | null = null;
  let active = false;

  const isTop = () => stack[stack.length - 1] === entry;

  const focusFirst = () => {
    const explicit = typeof options.initialFocus === 'function' ? options.initialFocus() : options.initialFocus;
    const target =
      explicit ?? container.querySelector<HTMLElement>('[data-autofocus]') ?? getFocusable(container)[0] ?? container;
    if (target === container && !container.hasAttribute('tabindex')) container.tabIndex = -1;
    target.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || !isTop()) return;
    const target = event.target as Node | null;
    if (!target || !container.contains(target)) return;
    const items = getFocusable(container);
    if (items.length === 0) {
      event.preventDefault();
      container.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement;
    if (event.shiftKey && (current === first || current === container)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const onFocusIn = (event: FocusEvent) => {
    if (!isTop()) return;
    const target = event.target as Element | null;
    if (!target || container.contains(target)) return;
    if (target.closest?.(`[${FLOATING_ATTR}]`)) return;
    focusFirst();
  };

  return {
    get active() {
      return active;
    },
    activate() {
      if (active) return;
      active = true;
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      stack.push(entry);
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('focusin', onFocusIn, true);
      focusFirst();
    },
    deactivate() {
      if (!active) return;
      active = false;
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      const index = stack.indexOf(entry);
      if (index >= 0) stack.splice(index, 1);
      if (restoreFocus && previous && previous.isConnected) previous.focus({ preventScroll: true });
      previous = null;
    },
  };
}
