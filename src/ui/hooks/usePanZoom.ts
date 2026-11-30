import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { tokenMs } from '../internal/dom';
import {
  IDENTITY,
  fitBounds,
  lerpTransform,
  panBy as panTransform,
  pinchTransform,
  screenToWorld,
  toCssTransform,
  toSvgTransform,
  transformsEqual,
  wheelZoomFactor,
  worldToScreen,
  zoomBy as zoomTransformBy,
  zoomTo as zoomTransformTo,
  type Bounds,
  type Point,
  type Transform,
} from './panZoomMath';
import { prefersReducedMotion } from './useReducedMotion';

export interface UsePanZoomOptions {
  /** Minimum / maximum scale (defaults 0.25 and 4). */
  minScale?: number;
  maxScale?: number;
  /** Starting transform (default identity). */
  initial?: Transform;
  /** Wheel / trackpad zoom over the viewport (default true). Never affects scrolling outside it. */
  wheel?: boolean;
  /** One-pointer drag pans (default true). */
  pan?: boolean;
  /** Two-finger pinch zooms (default true). */
  pinch?: boolean;
  /** Pixels a pointer must travel before the pan starts, so taps on the content stay taps (default 4). */
  threshold?: number;
  /**
   * Return false to leave a pointerdown to the content (e.g. it landed on a draggable device).
   * Elements inside `[data-panzoom-ignore]` are always ignored.
   */
  shouldStart?: (event: ReactPointerEvent) => boolean;
  /** Called with every new transform. */
  onChange?: (transform: Transform) => void;
  disabled?: boolean;
}

export interface PanZoom<T extends Element> {
  /** Current transform: screen = world * k + (x, y). */
  transform: Transform;
  /** `translate(x y) scale(k)` for an SVG <g>. */
  svgTransform: string;
  /** `translate(xpx, ypx) scale(k)` for a div (use `transform-origin: 0 0`). */
  cssTransform: string;
  /** True while a pan or pinch is in progress. */
  isGesturing: boolean;
  /** Spread on the viewport element (SVG or div). Includes `style.touchAction: 'none'`; merge it with your own style. */
  viewportProps: {
    ref: (node: T | null) => void;
    onPointerDown: (event: ReactPointerEvent) => void;
    style: CSSProperties;
  };
  setTransform: (next: Transform, opts?: { animate?: boolean }) => void;
  panBy: (dx: number, dy: number) => void;
  /** Multiplies the zoom around a viewport point (default: the centre). For "+" / "−" buttons. */
  zoomBy: (factor: number, focal?: Point, opts?: { animate?: boolean }) => void;
  zoomTo: (scale: number, focal?: Point, opts?: { animate?: boolean }) => void;
  /** Shows the given world-space bounds centred in the viewport. */
  fitTo: (bounds: Bounds, opts?: { padding?: number; animate?: boolean; maxScale?: number }) => void;
  reset: (opts?: { animate?: boolean }) => void;
  /** Client (event) coordinates → world coordinates. */
  toWorld: (clientX: number, clientY: number) => Point;
  /** World coordinates → coordinates relative to the viewport's top-left corner. */
  toViewport: (world: Point) => Point;
}

interface Tracked {
  x: number;
  y: number;
}

type Gesture =
  | { kind: 'idle' }
  | { kind: 'pending'; id: number; startX: number; startY: number }
  | { kind: 'pan'; id: number; lastX: number; lastY: number }
  | { kind: 'pinch'; a: number; b: number; start: Transform; startA: Point; startB: Point };

/**
 * Pan (drag), wheel zoom and two-finger pinch zoom around the focal point for a canvas-like viewport.
 * Works with mouse, touch and pen through Pointer Events. Only the viewport element swallows
 * wheel/touch gestures, so the page keeps scrolling normally everywhere else.
 *
 *   const pz = usePanZoom<SVGSVGElement>({ minScale: 0.3, maxScale: 3 });
 *   <svg {...pz.viewportProps}><g transform={pz.svgTransform}>…</g></svg>
 *   <Button onClick={() => pz.fitTo(boundsOfDevices)}>Ajustar</Button>
 */
export function usePanZoom<T extends Element = HTMLDivElement>(options: UsePanZoomOptions = {}): PanZoom<T> {
  const { minScale = 0.25, maxScale = 4, wheel = true, pan = true, pinch = true, threshold = 4, disabled = false } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [transform, setState] = useState<Transform>(options.initial ?? IDENTITY);
  const transformRef = useRef(transform);
  const [isGesturing, setGesturing] = useState(false);
  const [node, setNode] = useState<T | null>(null);
  const nodeRef = useRef<T | null>(null);

  const pointers = useRef(new Map<number, Tracked>());
  const gesture = useRef<Gesture>({ kind: 'idle' });
  const frame = useRef<number | null>(null);
  const listening = useRef<(() => void) | null>(null);

  const commit = useCallback((next: Transform) => {
    if (transformsEqual(next, transformRef.current, 1e-6)) return;
    transformRef.current = next;
    setState(next);
    optionsRef.current.onChange?.(next);
  }, []);

  const stopAnimation = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  }, []);

  const setTransform = useCallback(
    (next: Transform, opts?: { animate?: boolean }) => {
      stopAnimation();
      if (!opts?.animate || prefersReducedMotion() || typeof requestAnimationFrame === 'undefined') {
        commit(next);
        return;
      }
      const from = transformRef.current;
      const duration = tokenMs('--dur-med', 220);
      const startedAt = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - (1 - t) ** 3;
        commit(t >= 1 ? next : lerpTransform(from, next, eased));
        frame.current = t >= 1 ? null : requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    },
    [commit, stopAnimation],
  );

  const localPoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = nodeRef.current?.getBoundingClientRect();
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: clientX, y: clientY };
  }, []);

  const centre = useCallback((): Point => {
    const rect = nodeRef.current?.getBoundingClientRect();
    return rect ? { x: rect.width / 2, y: rect.height / 2 } : { x: 0, y: 0 };
  }, []);

  const endGesture = useCallback(() => {
    const el = nodeRef.current;
    for (const id of pointers.current.keys()) {
      try {
        if (el?.hasPointerCapture(id)) el.releasePointerCapture(id);
      } catch {
        /* ignore */
      }
    }
    pointers.current.clear();
    gesture.current = { kind: 'idle' };
    listening.current?.();
    listening.current = null;
    setGesturing(false);
  }, []);

  useEffect(() => endGesture, [endGesture]);
  useEffect(() => stopAnimation, [stopAnimation]);
  useEffect(() => {
    if (disabled) endGesture();
  }, [disabled, endGesture]);

  const capture = useCallback((id: number) => {
    try {
      nodeRef.current?.setPointerCapture(id);
    } catch {
      /* pointer already gone */
    }
  }, []);

  const startPinch = useCallback(() => {
    const ids = [...pointers.current.keys()];
    if (ids.length < 2) return;
    const [a, b] = ids;
    const pa = pointers.current.get(a)!;
    const pb = pointers.current.get(b)!;
    capture(a);
    capture(b);
    gesture.current = {
      kind: 'pinch',
      a,
      b,
      start: transformRef.current,
      startA: localPoint(pa.x, pa.y),
      startB: localPoint(pb.x, pb.y),
    };
    setGesturing(true);
  }, [capture, localPoint]);

  const onWindowMove = useCallback(
    (event: PointerEvent) => {
      const tracked = pointers.current.get(event.pointerId);
      if (!tracked) return;
      tracked.x = event.clientX;
      tracked.y = event.clientY;
      const current = gesture.current;

      if (current.kind === 'pending' && current.id === event.pointerId) {
        if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) <= threshold) return;
        capture(event.pointerId);
        gesture.current = { kind: 'pan', id: event.pointerId, lastX: event.clientX, lastY: event.clientY };
        setGesturing(true);
        // Start from the pointer's current position so the content does not jump by the threshold.
        return;
      }
      if (current.kind === 'pan' && current.id === event.pointerId) {
        const next = panTransform(transformRef.current, event.clientX - current.lastX, event.clientY - current.lastY);
        current.lastX = event.clientX;
        current.lastY = event.clientY;
        commit(next);
        return;
      }
      if (current.kind === 'pinch' && (event.pointerId === current.a || event.pointerId === current.b)) {
        const pa = pointers.current.get(current.a);
        const pb = pointers.current.get(current.b);
        if (!pa || !pb) return;
        commit(
          pinchTransform(current.start, current.startA, current.startB, localPoint(pa.x, pa.y), localPoint(pb.x, pb.y), minScale, maxScale),
        );
      }
    },
    [capture, commit, localPoint, maxScale, minScale, threshold],
  );

  const onWindowUp = useCallback(
    (event: PointerEvent) => {
      if (!pointers.current.has(event.pointerId)) return;
      const current = gesture.current;
      const moved = current.kind === 'pan' || current.kind === 'pinch';
      pointers.current.delete(event.pointerId);
      try {
        if (nodeRef.current?.hasPointerCapture(event.pointerId)) nodeRef.current.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }

      if (pointers.current.size === 0) {
        if (moved && event.type === 'pointerup') {
          // The click that follows a pan/pinch must not reach the content ("tap background to deselect").
          const stop = (click: MouseEvent) => {
            click.stopPropagation();
            click.preventDefault();
          };
          window.addEventListener('click', stop, { capture: true, once: true });
          setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
        }
        endGesture();
        return;
      }
      // One finger left after a pinch: keep panning with it, without a jump.
      const [id, point] = [...pointers.current.entries()][0];
      if (pointers.current.size === 1 && optionsRef.current.pan !== false) {
        gesture.current = { kind: 'pan', id, lastX: point.x, lastY: point.y };
      } else if (pointers.current.size >= 2) {
        startPinch();
      }
    },
    [endGesture, startPinch],
  );

  const handlersRef = useRef({ onWindowMove, onWindowUp });
  handlersRef.current = { onWindowMove, onWindowUp };

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      if (disabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target as Element | null;
      if (target?.closest?.('[data-panzoom-ignore]')) return;
      if (optionsRef.current.shouldStart && !optionsRef.current.shouldStart(event)) return;

      stopAnimation();
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (!listening.current) {
        const move = (native: PointerEvent) => handlersRef.current.onWindowMove(native);
        const up = (native: PointerEvent) => handlersRef.current.onWindowUp(native);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
        listening.current = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', up);
        };
      }

      if (pointers.current.size >= 2 && pinch) {
        startPinch();
      } else if (pointers.current.size === 1 && pan) {
        gesture.current = { kind: 'pending', id: event.pointerId, startX: event.clientX, startY: event.clientY };
      }
    },
    [disabled, pan, pinch, startPinch, stopAnimation],
  );

  // Wheel must be a non-passive native listener to call preventDefault (React attaches passive ones).
  useEffect(() => {
    if (!node || !wheel || disabled) return;
    const onWheel = (event: Event) => {
      const e = event as WheelEvent;
      e.preventDefault();
      stopAnimation();
      const factor = wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
      commit(zoomTransformBy(transformRef.current, localPoint(e.clientX, e.clientY), factor, minScale, maxScale));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [node, wheel, disabled, commit, localPoint, minScale, maxScale, stopAnimation]);

  // Safari sends proprietary gesture events for trackpad pinch; without this the whole page zooms.
  useEffect(() => {
    if (!node || disabled) return;
    const prevent = (event: Event) => event.preventDefault();
    node.addEventListener('gesturestart', prevent);
    node.addEventListener('gesturechange', prevent);
    return () => {
      node.removeEventListener('gesturestart', prevent);
      node.removeEventListener('gesturechange', prevent);
    };
  }, [node, disabled]);

  const ref = useCallback((value: T | null) => {
    nodeRef.current = value;
    setNode(value);
  }, []);

  const panBy = useCallback((dx: number, dy: number) => setTransform(panTransform(transformRef.current, dx, dy)), [setTransform]);

  const zoomBy = useCallback(
    (factor: number, focal?: Point, opts?: { animate?: boolean }) =>
      setTransform(zoomTransformBy(transformRef.current, focal ?? centre(), factor, minScale, maxScale), opts),
    [centre, maxScale, minScale, setTransform],
  );

  const zoomTo = useCallback(
    (scale: number, focal?: Point, opts?: { animate?: boolean }) =>
      setTransform(zoomTransformTo(transformRef.current, focal ?? centre(), scale, minScale, maxScale), opts),
    [centre, maxScale, minScale, setTransform],
  );

  const fitTo = useCallback(
    (bounds: Bounds, opts?: { padding?: number; animate?: boolean; maxScale?: number }) => {
      const rect = nodeRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;
      setTransform(
        fitBounds(
          bounds,
          { width: rect.width, height: rect.height },
          { padding: opts?.padding, min: minScale, max: Math.min(maxScale, opts?.maxScale ?? maxScale) },
        ),
        { animate: opts?.animate },
      );
    },
    [maxScale, minScale, setTransform],
  );

  const reset = useCallback(
    (opts?: { animate?: boolean }) => setTransform(optionsRef.current.initial ?? IDENTITY, opts),
    [setTransform],
  );

  const toWorld = useCallback(
    (clientX: number, clientY: number) => screenToWorld(transformRef.current, localPoint(clientX, clientY)),
    [localPoint],
  );

  const toViewport = useCallback((world: Point) => worldToScreen(transformRef.current, world), []);

  const viewportProps = useMemo(
    () => ({ ref, onPointerDown, style: { touchAction: 'none' } as CSSProperties }),
    [ref, onPointerDown],
  );

  return {
    transform,
    svgTransform: toSvgTransform(transform),
    cssTransform: toCssTransform(transform),
    isGesturing,
    viewportProps,
    setTransform,
    panBy,
    zoomBy,
    zoomTo,
    fitTo,
    reset,
    toWorld,
    toViewport,
  };
}
