import { useCallback, useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

export interface UseLongPressOptions {
  /** Hold time in ms (default 500). */
  delay?: number;
  /** Movement in px that cancels the press (default 10), so scrolling never triggers it. */
  tolerance?: number;
  disabled?: boolean;
  /** Also fire on right-click with a mouse (desktop shortcut for the same action). Default true. */
  rightClick?: boolean;
  /** The timer started (use it for a "charging" visual). */
  onPressStart?: () => void;
  /** The press ended or was cancelled before firing. */
  onPressCancel?: () => void;
}

export interface LongPressInfo {
  x: number;
  y: number;
  pointerType: string;
  target: EventTarget | null;
}

export interface LongPressProps {
  onPointerDown: (event: ReactPointerEvent) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: (event: ReactPointerEvent) => void;
  onPointerCancel: (event: ReactPointerEvent) => void;
  onPointerLeave: (event: ReactPointerEvent) => void;
  onContextMenu: (event: ReactMouseEvent) => void;
  onClickCapture: (event: ReactMouseEvent) => void;
}

/**
 * Long press ("mantén pulsado") that works with finger, pen and mouse. The click that would follow
 * a fired long press is swallowed, and the native context menu is suppressed on touch.
 * Long press must be a shortcut, never the only way to reach an action.
 *
 *   const press = useLongPress((info) => openMenuAt(info.x, info.y));
 *   <div {...press} />
 */
export function useLongPress(onLongPress: (info: LongPressInfo) => void, options: UseLongPressOptions = {}): LongPressProps {
  const { delay = 500, tolerance = 10, disabled = false, rightClick = true } = options;
  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number; type: string } | null>(null);
  const fired = useRef(false);

  const clear = useCallback((notify: boolean) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      if (notify) optionsRef.current.onPressCancel?.();
    }
    origin.current = null;
  }, []);

  useEffect(() => () => clear(false), [clear]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      if (disabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      fired.current = false;
      clear(false);
      const info: LongPressInfo = { x: event.clientX, y: event.clientY, pointerType: event.pointerType, target: event.target };
      origin.current = { x: event.clientX, y: event.clientY, type: event.pointerType };
      optionsRef.current.onPressStart?.();
      timer.current = setTimeout(() => {
        timer.current = null;
        origin.current = null;
        fired.current = true;
        callbackRef.current(info);
      }, delay);
    },
    [clear, delay, disabled],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      const start = origin.current;
      if (!start) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > tolerance) clear(true);
    },
    [clear, tolerance],
  );

  const end = useCallback(() => {
    clear(true);
    // The click (if any) follows the pointerup; after that a fired press must not swallow later clicks.
    if (fired.current) setTimeout(() => (fired.current = false), 80);
  }, [clear]);

  const onContextMenu = useCallback(
    (event: ReactMouseEvent) => {
      if (disabled) return;
      const native = event.nativeEvent as MouseEvent & { pointerType?: string };
      const fromTouch = origin.current?.type === 'touch' || origin.current?.type === 'pen' || fired.current || native.pointerType === 'touch';
      if (fromTouch) {
        // Android fires contextmenu during a long press: our own timer handles it.
        event.preventDefault();
        return;
      }
      if (rightClick) {
        event.preventDefault();
        clear(false);
        callbackRef.current({ x: event.clientX, y: event.clientY, pointerType: 'mouse', target: event.target });
      }
    },
    [clear, disabled, rightClick],
  );

  const onClickCapture = useCallback((event: ReactMouseEvent) => {
    if (!fired.current) return;
    fired.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    onContextMenu,
    onClickCapture,
  };
}
