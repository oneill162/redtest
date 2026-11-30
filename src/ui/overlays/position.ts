/** Pure placement math for floating surfaces (popover, tooltip, menu). All values are viewport px. */

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Placement = Side | 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end';

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PositionOptions {
  placement?: Placement;
  /** Gap between anchor and floating surface. */
  offset?: number;
  /** Minimum distance to the viewport edges. */
  margin?: number;
}

export interface Position {
  left: number;
  top: number;
  /** Side actually used after flipping. */
  side: Side;
  /** Space available on that side (use it as max-height/width so long content scrolls instead of overflowing). */
  maxWidth: number;
  maxHeight: number;
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

function clampTo(value: number, min: number, max: number): number {
  return max < min ? min : Math.min(max, Math.max(min, value));
}

/**
 * Places `floating` next to `anchor`: tries the preferred side, flips to the opposite side when it
 * does not fit there and there is more room on the other one, then slides along the edge to stay
 * inside the viewport (so it always fits a 360px phone).
 */
export function computePosition(
  anchor: RectLike,
  floating: { width: number; height: number },
  viewport: { width: number; height: number },
  options: PositionOptions = {},
): Position {
  const { placement = 'bottom', offset = 8, margin = 8 } = options;
  const [preferred, align = 'center'] = placement.split('-') as [Side, ('start' | 'end')?];

  const space: Record<Side, number> = {
    top: anchor.top - offset - margin,
    bottom: viewport.height - (anchor.top + anchor.height) - offset - margin,
    left: anchor.left - offset - margin,
    right: viewport.width - (anchor.left + anchor.width) - offset - margin,
  };
  const vertical = preferred === 'top' || preferred === 'bottom';
  const needed = vertical ? floating.height : floating.width;
  let side = preferred;
  if (space[side] < needed && space[OPPOSITE[side]] > space[side]) side = OPPOSITE[side];

  let left: number;
  let top: number;
  if (side === 'top' || side === 'bottom') {
    top = side === 'top' ? anchor.top - offset - floating.height : anchor.top + anchor.height + offset;
    if (align === 'start') left = anchor.left;
    else if (align === 'end') left = anchor.left + anchor.width - floating.width;
    else left = anchor.left + anchor.width / 2 - floating.width / 2;
  } else {
    left = side === 'left' ? anchor.left - offset - floating.width : anchor.left + anchor.width + offset;
    top = anchor.top + anchor.height / 2 - floating.height / 2;
  }

  left = clampTo(left, margin, viewport.width - floating.width - margin);
  top = clampTo(top, margin, viewport.height - floating.height - margin);

  return {
    left: Math.round(left),
    top: Math.round(top),
    side,
    maxWidth: Math.max(0, side === 'left' || side === 'right' ? space[side] : viewport.width - margin * 2),
    maxHeight: Math.max(0, side === 'top' || side === 'bottom' ? space[side] : viewport.height - margin * 2),
  };
}
