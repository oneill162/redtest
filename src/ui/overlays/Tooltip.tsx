import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { mergeRefs } from '../internal/dom';
import { Floating } from './Floating';
import type { Placement } from './position';
import styles from './Tooltip.module.css';

type TriggerProps = {
  ref?: Ref<HTMLElement>;
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel?: (event: PointerEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  'aria-describedby'?: string;
};

export interface TooltipProps {
  /** Short text (one line or two). */
  content: ReactNode;
  /** One element (gets the handlers) or plain text (wrapped in a focusable span with a dotted underline). */
  children: ReactElement<TriggerProps> | string;
  placement?: Placement;
  /**
   * Behaviour on touch screens: 'tap' toggles it (default, for informative triggers),
   * 'hold' shows it on long press (for buttons whose tap already does something), 'off' disables it.
   */
  touch?: 'tap' | 'hold' | 'off';
  /** The trigger already has this text as its accessible name (skips aria-describedby). */
  labelled?: boolean;
  /** Hover delay in ms (default 400). */
  delay?: number;
  disabled?: boolean;
}

const TOUCH_VISIBLE_MS = 3500;
const HOLD_MS = 450;

/**
 * Hint attached to an element: hover or keyboard focus on desktop, tap (or long press) on touch.
 * A tooltip repeats or clarifies; essential information must also be visible somewhere else.
 */
export function Tooltip({ content, children, placement = 'top', touch = 'tap', labelled = false, delay = 400, disabled = false }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const id = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef<string>('mouse');

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const later = useCallback(
    (fn: () => void, ms: number) => {
      clearTimer();
      timer.current = setTimeout(fn, ms);
    },
    [clearTimer],
  );
  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);
  useEffect(() => {
    if (disabled) hide();
  }, [disabled, hide]);

  const element: ReactElement<TriggerProps> = isValidElement(children) ? (
    children
  ) : (
    <span tabIndex={0} className={styles.textTrigger}>
      {children}
    </span>
  );
  const own = element.props;

  const trigger = cloneElement(element, {
    ref: mergeRefs(own.ref, setAnchor),
    'aria-describedby': open && !labelled ? id : own['aria-describedby'],
    onPointerEnter: (event) => {
      own.onPointerEnter?.(event);
      if (disabled || event.pointerType !== 'mouse') return;
      later(() => setOpen(true), delay);
    },
    onPointerLeave: (event) => {
      own.onPointerLeave?.(event);
      if (event.pointerType === 'mouse') hide();
      else if (touch === 'hold' && !open) clearTimer();
    },
    onPointerDown: (event) => {
      own.onPointerDown?.(event);
      lastPointer.current = event.pointerType;
      if (disabled) return;
      if (event.pointerType === 'mouse') {
        // Clicking means the user already found the control: get out of the way.
        hide();
      } else if (touch === 'hold') {
        later(() => {
          setOpen(true);
          later(() => setOpen(false), TOUCH_VISIBLE_MS);
        }, HOLD_MS);
      }
    },
    onPointerUp: (event) => {
      own.onPointerUp?.(event);
      if (event.pointerType !== 'mouse' && touch === 'hold' && !open) clearTimer();
    },
    onPointerCancel: (event) => {
      own.onPointerCancel?.(event);
      if (touch === 'hold' && !open) clearTimer();
    },
    onClick: (event) => {
      own.onClick?.(event);
      if (disabled || lastPointer.current === 'mouse' || touch !== 'tap') return;
      if (open) {
        hide();
      } else {
        setOpen(true);
        later(() => setOpen(false), TOUCH_VISIBLE_MS);
      }
    },
    onFocus: (event) => {
      own.onFocus?.(event);
      if (disabled) return;
      let keyboard = true;
      try {
        keyboard = event.currentTarget.matches(':focus-visible');
      } catch {
        /* :focus-visible unsupported: treat as keyboard focus */
      }
      if (keyboard) setOpen(true);
    },
    onBlur: (event) => {
      own.onBlur?.(event);
      hide();
    },
  });

  return (
    <>
      {trigger}
      <Floating
        id={id}
        role="tooltip"
        kind="tooltip"
        open={open && !disabled && content !== null && content !== undefined && content !== ''}
        anchor={anchor}
        placement={placement}
        interactive={false}
        closeOnOutside
        onClose={hide}
      >
        {content}
      </Floating>
    </>
  );
}
