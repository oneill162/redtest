/** Pure snap-point math for bottom sheets. Heights are measured from the bottom edge. */

/**
 * A snap point: a fraction of the available height when ≤ 1 (0.5 = half), otherwise pixels (64 = a 64px peek).
 * Lists are given in ascending order.
 */
export type SnapPoint = number;

/** Converts snap points to ascending, de-duplicated pixel heights that fit the available space. */
export function resolveSnapHeights(points: SnapPoint[], available: number): number[] {
  const max = Math.max(0, available);
  const heights = points
    .map((point) => (point <= 1 ? point * max : point))
    .map((height) => Math.round(Math.min(max, Math.max(0, height))))
    .filter((height) => height > 0)
    .sort((a, b) => a - b);
  const unique = heights.filter((height, index) => index === 0 || height !== heights[index - 1]);
  return unique.length > 0 ? unique : [max];
}

export interface PickSnapOptions {
  /** Dragging/flicking below the lowest snap closes the sheet. */
  dismissible?: boolean;
  /** Speed (px/ms) above which the gesture counts as a flick (default 0.5). */
  flickVelocity?: number;
}

/**
 * Chooses where a released sheet should settle.
 * @param heights ascending snap heights in px
 * @param height current sheet height in px
 * @param velocityY pointer velocity in px/ms (positive = moving down = shrinking the sheet)
 * @returns index into `heights`, or -1 to dismiss
 */
export function pickSnap(heights: number[], height: number, velocityY: number, options: PickSnapOptions = {}): number {
  const { dismissible = false, flickVelocity = 0.5 } = options;
  if (heights.length === 0) return -1;
  const lowest = heights[0];

  if (Math.abs(velocityY) >= flickVelocity) {
    if (velocityY > 0) {
      // Flick down: the first snap below the current height, or dismiss.
      for (let i = heights.length - 1; i >= 0; i--) if (heights[i] < height - 1) return i;
      return dismissible ? -1 : 0;
    }
    // Flick up: the first snap above the current height.
    for (let i = 0; i < heights.length; i++) if (heights[i] > height + 1) return i;
    return heights.length - 1;
  }

  if (dismissible && height < lowest * 0.6) return -1;
  let best = 0;
  for (let i = 1; i < heights.length; i++) {
    if (Math.abs(heights[i] - height) < Math.abs(heights[best] - height)) best = i;
  }
  return best;
}

/** Height while dragging: free between the snaps, with resistance past the highest one. */
export function dragHeight(startHeight: number, dy: number, heights: number[], dismissible: boolean): number {
  const max = heights[heights.length - 1] ?? startHeight;
  const min = dismissible ? 0 : (heights[0] ?? 0);
  const raw = startHeight - dy;
  if (raw > max) return max + (raw - max) * 0.2;
  if (raw < min) return min - (min - raw) * 0.2;
  return raw;
}
