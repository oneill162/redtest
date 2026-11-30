/**
 * Pure pan/zoom math. A transform maps world coordinates to viewport (screen) coordinates:
 *   screen = world * k + (x, y)
 */

export interface Transform {
  x: number;
  y: number;
  /** Scale factor (1 = 100%). */
  k: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export const IDENTITY: Transform = { x: 0, y: 0, k: 1 };

export function clampScale(k: number, min: number, max: number): number {
  if (!Number.isFinite(k)) return min;
  return Math.min(max, Math.max(min, k));
}

export function panBy(t: Transform, dx: number, dy: number): Transform {
  return { x: t.x + dx, y: t.y + dy, k: t.k };
}

export function screenToWorld(t: Transform, p: Point): Point {
  return { x: (p.x - t.x) / t.k, y: (p.y - t.y) / t.k };
}

export function worldToScreen(t: Transform, p: Point): Point {
  return { x: p.x * t.k + t.x, y: p.y * t.k + t.y };
}

/** Sets the scale to `nextK` (clamped) keeping the world point under `focal` (viewport coords) fixed. */
export function zoomTo(t: Transform, focal: Point, nextK: number, min: number, max: number): Transform {
  const k = clampScale(nextK, min, max);
  if (k === t.k) return t;
  const world = screenToWorld(t, focal);
  return { x: focal.x - world.x * k, y: focal.y - world.y * k, k };
}

/** Multiplies the scale by `factor` around `focal`. */
export function zoomBy(t: Transform, focal: Point, factor: number, min: number, max: number): Transform {
  return zoomTo(t, focal, t.k * factor, min, max);
}

/**
 * Two-finger gesture: given the transform and finger positions when the pinch started and the
 * current finger positions, returns the transform that keeps the content "glued" to the fingers
 * (zoom by the distance ratio around the moving midpoint, which also pans).
 */
export function pinchTransform(
  start: Transform,
  startA: Point,
  startB: Point,
  a: Point,
  b: Point,
  min: number,
  max: number,
): Transform {
  const startDist = Math.hypot(startB.x - startA.x, startB.y - startA.y);
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const ratio = startDist > 0 ? dist / startDist : 1;
  const k = clampScale(start.k * ratio, min, max);
  const startMid = { x: (startA.x + startB.x) / 2, y: (startA.y + startB.y) / 2 };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const world = screenToWorld(start, startMid);
  return { x: mid.x - world.x * k, y: mid.y - world.y * k, k };
}

/** Transform that shows `bounds` (world coords) centred in the viewport with `padding` px around it. */
export function fitBounds(
  bounds: Bounds,
  viewport: ViewportSize,
  options: { padding?: number; min?: number; max?: number } = {},
): Transform {
  const { padding = 24, min = 0.1, max = 8 } = options;
  const availW = Math.max(1, viewport.width - padding * 2);
  const availH = Math.max(1, viewport.height - padding * 2);
  const w = Math.max(bounds.width, 1e-6);
  const h = Math.max(bounds.height, 1e-6);
  const k = clampScale(Math.min(availW / w, availH / h), min, max);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return { x: viewport.width / 2 - cx * k, y: viewport.height / 2 - cy * k, k };
}

/** Bounding box of a list of points/rects (handy for fitTo). Returns null when the list is empty. */
export function boundsOf(items: Array<Point & Partial<Pick<Bounds, 'width' | 'height'>>>): Bounds | null {
  if (items.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + (item.width ?? 0));
    maxY = Math.max(maxY, item.y + (item.height ?? 0));
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Zoom factor for a wheel event. Normalises line/page delta modes and makes trackpad pinch
 * (ctrlKey + small deltas) feel as fast as a mouse wheel.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0, ctrlKey = false): number {
  let pixels = deltaY;
  if (deltaMode === 1) pixels *= 16;
  else if (deltaMode === 2) pixels *= 400;
  // Clamp so one aggressive wheel notch cannot jump several zoom levels.
  pixels = Math.max(-240, Math.min(240, pixels));
  const sensitivity = ctrlKey ? 0.01 : 0.002;
  return Math.exp(-pixels * sensitivity);
}

export function lerpTransform(from: Transform, to: Transform, t: number): Transform {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    k: from.k + (to.k - from.k) * t,
  };
}

export function transformsEqual(a: Transform, b: Transform, epsilon = 1e-4): boolean {
  return Math.abs(a.x - b.x) < epsilon && Math.abs(a.y - b.y) < epsilon && Math.abs(a.k - b.k) < epsilon;
}

export function toSvgTransform(t: Transform): string {
  return `translate(${t.x} ${t.y}) scale(${t.k})`;
}

export function toCssTransform(t: Transform): string {
  return `translate(${t.x}px, ${t.y}px) scale(${t.k})`;
}
