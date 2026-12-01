import { describe, expect, it } from 'vitest';
import {
  contentBounds,
  detourBend,
  exitPoint,
  freeSpot,
  LABEL_ACROSS,
  LABEL_ALONG,
  LINK_GAP,
  linkGeometry,
  linkPath,
  NODE,
  NODE_LABEL_HEIGHT,
  nodesClash,
  pairSlots,
  PARALLEL_SPACING,
  parallelOffset,
  pointAlong,
} from './geometry';

const HW = NODE.width / 2;
const HH = NODE.height / 2;

describe('exitPoint', () => {
  it('leaves through the side that faces the target', () => {
    expect(exitPoint({ x: 0, y: 0 }, { x: 100, y: 0 }, HW, HH)).toEqual({ x: HW, y: 0 });
    expect(exitPoint({ x: 0, y: 0 }, { x: -100, y: 0 }, HW, HH)).toEqual({ x: -HW, y: 0 });
    expect(exitPoint({ x: 0, y: 0 }, { x: 0, y: 100 }, HW, HH)).toEqual({ x: 0, y: HH });
    expect(exitPoint({ x: 0, y: 0 }, { x: 0, y: -100 }, HW, HH)).toEqual({ x: 0, y: -HH });
  });

  it('stays on the box border for diagonal directions and adds the gap along the ray', () => {
    const p = exitPoint({ x: 10, y: 10 }, { x: 110, y: 110 }, HW, HH);
    // 45°: the top/bottom edge (shorter half) is hit first.
    expect(p.y - 10).toBeCloseTo(HH);
    expect(p.x - 10).toBeCloseTo(HH);
    const far = exitPoint({ x: 10, y: 10 }, { x: 110, y: 110 }, HW, HH, 10);
    expect(Math.hypot(far.x - p.x, far.y - p.y)).toBeCloseTo(10);
  });

  it('uses a longer extent downwards when asked (hostname label)', () => {
    expect(exitPoint({ x: 0, y: 0 }, { x: 0, y: 100 }, HW, HH, 0, HH + 20)).toEqual({ x: 0, y: HH + 20 });
    expect(exitPoint({ x: 0, y: 0 }, { x: 0, y: -100 }, HW, HH, 0, HH + 20)).toEqual({ x: 0, y: -HH });
  });

  it('falls back to the right when both points coincide', () => {
    expect(exitPoint({ x: 5, y: 5 }, { x: 5, y: 5 }, HW, HH)).toEqual({ x: 5 + HW, y: 5 });
  });
});

describe('linkGeometry', () => {
  it('places the ends outside both boxes on a horizontal link', () => {
    const g = linkGeometry({ x: 0, y: 0 }, { x: 300, y: 0 });
    expect(g.a).toEqual({ x: HW + LINK_GAP, y: 0 });
    expect(g.b).toEqual({ x: 300 - HW - LINK_GAP, y: 0 });
    expect(g.length).toBeCloseTo(300 - 2 * (HW + LINK_GAP));
    expect(g.mid).toEqual({ x: 150, y: 0 });
    expect(g.dir).toEqual({ x: 1, y: 0 });
  });

  it('puts each interface label near its own end, above the line', () => {
    const g = linkGeometry({ x: 0, y: 0 }, { x: 300, y: 0 });
    expect(g.roomForLabels).toBe(true);
    expect(g.labelA.x).toBeCloseTo(g.a.x + LABEL_ALONG);
    expect(g.labelB.x).toBeCloseTo(g.b.x - LABEL_ALONG);
    expect(g.labelA.y).toBeCloseTo(-LABEL_ACROSS);
    expect(g.labelB.y).toBeCloseTo(-LABEL_ACROSS);
    // the badge goes on the opposite side so it never covers the labels
    expect(g.badge.y).toBeCloseTo(LABEL_ACROSS);
    expect(g.labelA.x).toBeLessThan(g.mid.x);
    expect(g.labelB.x).toBeGreaterThan(g.mid.x);
  });

  it('keeps labels on the same side whatever the direction of the link', () => {
    const forward = linkGeometry({ x: 0, y: 0 }, { x: 300, y: 80 });
    const backward = linkGeometry({ x: 300, y: 80 }, { x: 0, y: 0 });
    expect(forward.normal.y).toBeLessThan(0);
    expect(backward.normal.y).toBeLessThan(0);
    expect(backward.labelA.x).toBeCloseTo(forward.labelB.x);
    expect(backward.labelA.y).toBeCloseTo(forward.labelB.y);
  });

  it('uses the left side for vertical links', () => {
    const down = linkGeometry({ x: 0, y: 0 }, { x: 0, y: 300 });
    const up = linkGeometry({ x: 0, y: 300 }, { x: 0, y: 0 });
    expect(down.normal).toEqual({ x: -1, y: 0 });
    expect(up.normal.x).toBeCloseTo(-1);
    // Leaving downwards the link starts below the hostname label; arriving from above it stops at the icon box.
    expect(down.a).toEqual({ x: 0, y: HH + NODE_LABEL_HEIGHT + LINK_GAP });
    expect(down.b).toEqual({ x: 0, y: 300 - HH - LINK_GAP });
    expect(up.a).toEqual({ x: 0, y: 300 - HH - LINK_GAP });
    expect(up.b.y).toBeCloseTo(HH + NODE_LABEL_HEIGHT + LINK_GAP);
  });

  it('pulls the labels in when the link is short', () => {
    const g = linkGeometry({ x: 0, y: 0 }, { x: 110, y: 0 });
    expect(g.roomForLabels).toBe(false);
    expect(g.labelA.x).toBeCloseTo(g.a.x + g.length / 4);
    expect(g.labelB.x).toBeCloseTo(g.b.x - g.length / 4);
    expect(g.labelA.x).toBeLessThan(g.labelB.x);
  });

  it('does not produce a reversed segment when the boxes overlap', () => {
    const g = linkGeometry({ x: 0, y: 0 }, { x: 20, y: 0 });
    expect(g.b.x).toBeGreaterThan(g.a.x);
    expect(g.length).toBeLessThanOrEqual(1.0001);
    const same = linkGeometry({ x: 50, y: 50 }, { x: 50, y: 50 });
    expect(Number.isFinite(same.a.x)).toBe(true);
    expect(Number.isFinite(same.labelA.y)).toBe(true);
  });

  it('fans parallel links out symmetrically and consistently for both orientations', () => {
    expect(parallelOffset(0, 1)).toBe(0);
    expect(parallelOffset(0, 2)).toBe(-PARALLEL_SPACING / 2);
    expect(parallelOffset(1, 2)).toBe(PARALLEL_SPACING / 2);
    expect(parallelOffset(1, 3)).toBe(0);

    const first = linkGeometry({ x: 0, y: 0 }, { x: 300, y: 0 }, { index: 0, count: 2 });
    const second = linkGeometry({ x: 0, y: 0 }, { x: 300, y: 0 }, { index: 1, count: 2 });
    expect(first.a.y).toBeCloseTo(-PARALLEL_SPACING / 2);
    expect(second.a.y).toBeCloseTo(PARALLEL_SPACING / 2);
    expect(first.a.x).toBeCloseTo(second.a.x);

    // The same cable described from the other end must land on the same line.
    const reversed = linkGeometry({ x: 300, y: 0 }, { x: 0, y: 0 }, { index: 1, count: 2, orientation: -1 });
    expect(reversed.b.y).toBeCloseTo(second.a.y);
    expect(reversed.a.y).toBeCloseTo(second.b.y);
  });
});

describe('pointAlong', () => {
  it('interpolates and clamps', () => {
    const g = { a: { x: 0, y: 0 }, b: { x: 100, y: 50 } };
    expect(pointAlong(g, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAlong(g, 0.5)).toEqual({ x: 50, y: 25 });
    expect(pointAlong(g, 2)).toEqual({ x: 100, y: 50 });
    expect(pointAlong(g, -1)).toEqual({ x: 0, y: 0 });
  });
});

describe('pairSlots', () => {
  it('numbers links per unordered device pair', () => {
    const slots = pairSlots([
      { id: 'l1', aDevice: 'sw1', bDevice: 'sw2' },
      { id: 'l2', aDevice: 'sw2', bDevice: 'sw1' },
      { id: 'l3', aDevice: 'sw1', bDevice: 'pc1' },
    ]);
    expect(slots.get('l1')).toEqual({ index: 0, count: 2, orientation: 1 });
    expect(slots.get('l2')).toEqual({ index: 1, count: 2, orientation: -1 });
    expect(slots.get('l3')).toEqual({ index: 0, count: 1, orientation: -1 });
  });
});

describe('contentBounds', () => {
  it('covers boxes and hostname labels', () => {
    expect(contentBounds([])).toBeNull();
    const b = contentBounds([
      { x: 0, y: 0 },
      { x: 200, y: 100 },
    ])!;
    expect(b.x).toBe(-HW);
    expect(b.y).toBe(-HH);
    expect(b.width).toBe(200 + NODE.width);
    expect(b.height).toBe(100 + NODE.height + NODE_LABEL_HEIGHT);
  });
});

describe('freeSpot', () => {
  it('returns the wanted point when nothing is there', () => {
    expect(freeSpot({ x: 10.4, y: 20.6 }, [])).toEqual({ x: 10, y: 21 });
  });

  it('moves to the nearest free place around an occupied one', () => {
    const occupied = [
      { x: 0, y: 0 },
      { x: NODE.width + 24, y: 0 },
    ];
    const spot = freeSpot({ x: 10, y: 5 }, occupied);
    expect(occupied.some((p) => nodesClash(spot, p))).toBe(false);
    // right is taken, so it goes below
    expect(spot).toEqual({ x: 10, y: 5 + NODE.height + NODE_LABEL_HEIGHT + 24 });
  });

  it('never returns a place that touches another device', () => {
    const occupied: { x: number; y: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const spot = freeSpot({ x: 100, y: 100 }, occupied);
      expect(occupied.some((p) => nodesClash(spot, p))).toBe(false);
      occupied.push(spot);
    }
  });
});

describe('detourBend', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 0, y: 400 };

  it('is 0 when nothing sits on the straight path', () => {
    expect(detourBend(a, b, [])).toBe(0);
    expect(detourBend(a, b, [{ x: 200, y: 200 }])).toBe(0);
  });

  it('ignores devices beyond the ends of the link', () => {
    expect(detourBend(a, b, [{ x: 0, y: -80 }, { x: 0, y: 470 }])).toBe(0);
    // so close to one end that it overlaps that device anyway
    expect(detourBend(a, b, [{ x: 0, y: 20 }])).toBe(0);
  });

  it('curves around a device in the middle of the path, far enough to clear its box', () => {
    const bend = detourBend(a, b, [{ x: 0, y: 200 }]);
    expect(Math.abs(bend)).toBeGreaterThanOrEqual(HW + 10);
    // the curve is at its widest in the middle, exactly where the obstacle is
    const g = linkGeometry(a, b, { bend });
    expect(Math.abs(g.mid.x)).toBeCloseTo(Math.abs(bend), 5);
  });

  it('goes around on the side away from the obstacle, which needs the smaller curve', () => {
    const midX = (obstacleX: number) => linkGeometry(a, b, { bend: detourBend(a, b, [{ x: obstacleX, y: 200 }]) }).mid.x;
    expect(midX(-10)).toBeGreaterThan(0);
    expect(midX(10)).toBeLessThan(0);
    expect(Math.abs(detourBend(a, b, [{ x: 10, y: 200 }]))).toBeLessThan(Math.abs(detourBend(a, b, [{ x: 0, y: 200 }])));
  });

  it('needs a bigger curve for an obstacle near one end', () => {
    expect(Math.abs(detourBend(a, b, [{ x: 0, y: 110 }]))).toBeGreaterThan(Math.abs(detourBend(a, b, [{ x: 0, y: 200 }])));
  });

  it('clears every obstacle on the path and stays bounded', () => {
    const obstacles = [
      { x: 5, y: 130 },
      { x: -5, y: 270 },
    ];
    const bend = detourBend(a, b, obstacles);
    expect(bend).not.toBe(0);
    expect(Math.abs(bend)).toBeLessThanOrEqual(400 * 0.6);
    const g = linkGeometry(a, b, { bend });
    for (const o of obstacles) {
      // closest approach of the curve to the obstacle centre, sampled
      let nearest = Number.POSITIVE_INFINITY;
      for (let i = 0; i <= 100; i++) {
        const p = pointAlong(g, i / 100);
        if (Math.abs(p.y - o.y) < HH) nearest = Math.min(nearest, Math.abs(p.x - o.x));
      }
      expect(nearest).toBeGreaterThan(HW);
    }
  });

  it('works for any direction', () => {
    const bend = detourBend({ x: 0, y: 0 }, { x: 400, y: 0 }, [{ x: 200, y: 0 }]);
    expect(Math.abs(bend)).toBeGreaterThanOrEqual(HH + 10);
    expect(detourBend({ x: 0, y: 0 }, { x: 300, y: 300 }, [{ x: 150, y: 150 }])).not.toBe(0);
  });
});

describe('curved links', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 0, y: 400 };

  it('a straight link has no control point and a straight path', () => {
    const g = linkGeometry(a, b);
    expect(g.control).toBeNull();
    expect(linkPath(g)).toBe(`M${g.a.x} ${g.a.y}L${g.b.x} ${g.b.y}`);
    expect(linkGeometry(a, b, { bend: 0 })).toEqual(g);
  });

  it('keeps both ends on the devices and moves the middle sideways by the bend', () => {
    const straight = linkGeometry(a, b);
    const g = linkGeometry(a, b, { bend: 50 });
    expect(g.a).toEqual(straight.a);
    expect(g.b).toEqual(straight.b);
    expect(g.control).not.toBeNull();
    // the bend is measured along the normal (-dy, dx) of a → b: for a link that runs down the screen, towards -x
    expect(g.mid.x).toBeCloseTo(-50, 5);
    expect(g.mid.y).toBeCloseTo(straight.mid.y, 5);
    expect(linkPath(g)).toBe(`M${g.a.x} ${g.a.y}Q${g.control!.x} ${g.control!.y} ${g.b.x} ${g.b.y}`);
  });

  it('pointAlong follows the curve from end to end', () => {
    const g = linkGeometry(a, b, { bend: -40 });
    expect(pointAlong(g, 0)).toEqual(g.a);
    expect(pointAlong(g, 1)).toEqual(g.b);
    expect(pointAlong(g, 0.5).x).toBeCloseTo(40, 5);
    // monotonic along the chord
    expect(pointAlong(g, 0.25).y).toBeLessThan(pointAlong(g, 0.75).y);
  });

  it('puts labels and badge on the outer side of the curve', () => {
    const g = linkGeometry(a, b, { bend: 50 }); // bulges towards -x
    expect(g.badge.x).toBeLessThan(g.mid.x);
    expect(g.labelA.x).toBeLessThan(pointAlong(g, 0.1).x);
    const h = linkGeometry(a, b, { bend: -50 });
    expect(h.badge.x).toBeGreaterThan(h.mid.x);
    expect(h.labelB.x).toBeGreaterThan(pointAlong(h, 0.9).x);
  });
});
