import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';

export interface DragInfo {
  pointerId: number;
  pointerType: 'mouse' | 'touch' | 'pen';
  /** Current pointer position (client coordinates). */
  x: number;
  y: number;
  /** Position where the pointer went down. */
  startX: number;
  startY: number;
  /** Movement since the pointer went down. */
  dx: number;
  dy: number;
  /** Movement since the previous event. */
  stepX: number;
  stepY: number;
  /** Velocity in px/ms, smoothed over the last moves (useful for flicks). */
  vx: number;
  vy: number;
  /** Element the hook is bound to. */
  target: HTMLElement | SVGElement;
  /** Native event that produced this report. */
  event: PointerEvent;
}

export interface UsePointerDragOptions {
  /** Fired once the pointer moved more than `threshold`. */
  onStart?: (info: DragInfo) => void;
  onMove?: (info: DragInfo) => void;
  /** Pointer released after a drag. */
  onEnd?: (info: DragInfo) => void;
  /** Drag aborted (browser took over the gesture, capture lost, Escape, unmount). */
  onCancel?: (info: DragInfo | null) => void;
  /** Pixels the pointer must travel before it counts as a drag (default 4). A shorter press stays a tap/click. */
  threshold?: number;
  /** Limits the threshold test to one axis and sets the matching `touch-action`. */
  axis?: 'x' | 'y' | 'both';
  disabled?: boolean;
  /** Return false to ignore a pointerdown (e.g. it started on a button inside the draggable). */
  shouldStart?: (event: ReactPointerEvent) => boolean;
}

export interface PointerDrag {
  /**
   * Spread on the draggable element. Includes `style.touchAction` so the browser does not steal the
   * gesture on touch screens; merge it if you pass your own style.
   */
  dragProps: {
    onPointerDown: (event: ReactPointerEvent) => void;
    style: CSSProperties;
  };
  isDragging: boolean;
  /** Aborts the current drag (calls onCancel). */
  cancel: () => void;
}

interface Session {
  pointerId: number;
  pointerType: DragInfo['pointerType'];
  target: HTMLElement | SVGElement;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastT: number;
  vx: number;
  vy: number;
  started: boolean;
  cleanup: () => void;
}

/** Touch-action that leaves the other axis to the browser (page scroll keeps working). */
export function touchActionForAxis(axis: 'x' | 'y' | 'both'): CSSProperties['touchAction'] {
  if (axis === 'x') return 'pan-y';
  if (axis === 'y') return 'pan-x';
  return 'none';
}

/** True when the movement passes the drag threshold on the given axis. */
export function passedThreshold(dx: number, dy: number, threshold: number, axis: 'x' | 'y' | 'both'): boolean {
  if (axis === 'x') return Math.abs(dx) > threshold;
  if (axis === 'y') return Math.abs(dy) > threshold;
  return Math.hypot(dx, dy) > threshold;
}

function swallowNextClick(): void {
  const stop = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  // A drag does not always end in a click: drop the guard on the next task.
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
}

/**
 * Drag with Pointer Events (mouse, touch and pen) — never the HTML5 drag-and-drop API.
 * Reports start/move/end/cancel with deltas, captures the pointer once the drag starts and
 * swallows the click that would follow a drag. Presses shorter than `threshold` stay normal taps.
 *
 *   const { dragProps, isDragging } = usePointerDrag({ onMove: (d) => setPos({ x: origin.x + d.dx, y: origin.y + d.dy }) });
 *   <div {...dragProps} />
 */
export function usePointerDrag(options: UsePointerDragOptions = {}): PointerDrag {
  const { threshold = 4, axis = 'both', disabled = false } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const session = useRef<Session | null>(null);
  const [isDragging, setDragging] = useState(false);

  const finish = useCallback((reason: 'end' | 'cancel', info: DragInfo | null) => {
    const current = session.current;
    if (!current) return;
    session.current = null;
    current.cleanup();
    if (current.started) {
      setDragging(false);
      document.documentElement.style.removeProperty('user-select');
      document.documentElement.style.removeProperty('-webkit-user-select');
      if (reason === 'end' && info) {
        swallowNextClick();
        optionsRef.current.onEnd?.(info);
      } else {
        optionsRef.current.onCancel?.(info);
      }
    }
  }, []);

  const cancel = useCallback(() => finish('cancel', null), [finish]);

  useEffect(() => () => finish('cancel', null), [finish]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      if (disabled || session.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (optionsRef.current.shouldStart && !optionsRef.current.shouldStart(event)) return;

      const target = event.currentTarget as HTMLElement | SVGElement;
      const pointerId = event.pointerId;

      const describe = (native: PointerEvent, current: Session): DragInfo => {
        const now = native.timeStamp || performance.now();
        const stepX = native.clientX - current.lastX;
        const stepY = native.clientY - current.lastY;
        const dt = Math.max(1, now - current.lastT);
        if (stepX !== 0 || stepY !== 0) {
          // Exponential smoothing keeps flick velocity stable across uneven event timing.
          current.vx = current.vx * 0.4 + (stepX / dt) * 0.6;
          current.vy = current.vy * 0.4 + (stepY / dt) * 0.6;
          current.lastT = now;
        }
        current.lastX = native.clientX;
        current.lastY = native.clientY;
        return {
          pointerId,
          pointerType: current.pointerType,
          x: native.clientX,
          y: native.clientY,
          startX: current.startX,
          startY: current.startY,
          dx: native.clientX - current.startX,
          dy: native.clientY - current.startY,
          stepX,
          stepY,
          vx: current.vx,
          vy: current.vy,
          target,
          event: native,
        };
      };

      const onMove = (native: PointerEvent) => {
        const current = session.current;
        if (!current || native.pointerId !== pointerId) return;
        if (!current.started) {
          const dx = native.clientX - current.startX;
          const dy = native.clientY - current.startY;
          if (!passedThreshold(dx, dy, threshold, axis)) return;
          current.started = true;
          try {
            target.setPointerCapture(pointerId);
          } catch {
            /* pointer already gone */
          }
          document.documentElement.style.setProperty('user-select', 'none');
          document.documentElement.style.setProperty('-webkit-user-select', 'none');
          setDragging(true);
          const info = describe(native, current);
          optionsRef.current.onStart?.(info);
          optionsRef.current.onMove?.(info);
          return;
        }
        optionsRef.current.onMove?.(describe(native, current));
      };

      const onUp = (native: PointerEvent) => {
        const current = session.current;
        if (!current || native.pointerId !== pointerId) return;
        finish('end', current.started ? describe(native, current) : null);
      };

      const onCancel = (native: PointerEvent) => {
        const current = session.current;
        if (!current || native.pointerId !== pointerId) return;
        finish('cancel', current.started ? describe(native, current) : null);
      };

      const onKey = (native: KeyboardEvent) => {
        if (native.key === 'Escape' && session.current?.started) finish('cancel', null);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);

      session.current = {
        pointerId,
        pointerType: (event.pointerType as DragInfo['pointerType']) || 'mouse',
        target,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        lastT: event.timeStamp || performance.now(),
        vx: 0,
        vy: 0,
        started: false,
        cleanup: () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('keydown', onKey);
          try {
            if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
          } catch {
            /* ignore */
          }
        },
      };
    },
    [axis, disabled, finish, threshold],
  );

  return {
    dragProps: { onPointerDown, style: { touchAction: touchActionForAxis(axis) } },
    isDragging,
    cancel,
  };
}
