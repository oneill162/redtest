/**
 * Pure canvas geometry (world units): where a link leaves a device box, where its LEDs and interface
 * labels sit, how parallel links fan out, and the bounds used by "fit view".
 */

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Size of the icon box of a device node; `position` of the device is its centre. */
export const NODE = { width: 64, height: 52 } as const;
/** Vertical room under the box for the hostname label. */
export const NODE_LABEL_HEIGHT = 20;
/** Distance between the box and the link end (where the LED sits). */
export const LINK_GAP = 6;
export const LED_RADIUS = 4;
/** Distance from a link end to the centre of its interface label, along the link. */
export const LABEL_ALONG = 26;
/** Distance of the label from the line, across it. */
export const LABEL_ACROSS = 11;
/** Separation between parallel links of the same pair of devices. */
export const PARALLEL_SPACING = 14;
/** Below this length there is no room for two interface labels. */
export const MIN_LABELLED_LENGTH = 2 * LABEL_ALONG + 24;

export interface LinkGeometry {
  /** Link ends (LED positions), already outside the device boxes. */
  a: Point;
  b: Point;
  mid: Point;
  /** Unit vector from a to b. */
  dir: Point;
  /** Unit normal used for labels (always pointing up, or left for vertical links). */
  normal: Point;
  length: number;
  /** Interface label anchors (centre of the text). */
  labelA: Point;
  labelB: Point;
  /** Anchor of the state / cable badge. */
  badge: Point;
  /** False when the link is too short for interface labels. */
  roomForLabels: boolean;
  /**
   * Control point of the quadratic curve when the link bends around a device that sits on its straight path
   * (see `detourBend`); null for a straight link. `mid`, `badge` and the labels already follow the curve.
   */
  control: Point | null;
}

export interface LinkGeometryOptions {
  /** Position of this link among the links between the same two devices. */
  index?: number;
  count?: number;
  /** -1 when the link runs "against" the canonical direction of its pair, so siblings fan out consistently. */
  orientation?: 1 | -1;
  halfWidth?: number;
  halfHeight?: number;
  /** Extent of the node below its centre (icon box + hostname label). */
  halfDown?: number;
  gap?: number;
  /**
   * Sideways displacement of the middle of the link (from `detourBend`), along the normal (-dy, dx) of a → b.
   * 0 or undefined = straight.
   */
  bend?: number;
}

/**
 * Point where the ray from `centre` towards `toward` leaves the box (halfW × halfH) around `centre`,
 * pushed `gap` further out. When both points coincide the ray goes right.
 * `halfDown` is the extent below the centre when it differs from the one above (the hostname label hangs there).
 */
export function exitPoint(centre: Point, toward: Point, halfW: number, halfH: number, gap = 0, halfDown: number = halfH): Point {
  let dx = toward.x - centre.x;
  let dy = toward.y - centre.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }
  const tx = Math.abs(dx) > 1e-9 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(dy) > 1e-9 ? (dy > 0 ? halfDown : halfH) / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty) + gap;
  return { x: centre.x + dx * t, y: centre.y + dy * t };
}

/** Sideways offset of link `index` out of `count` parallel links (centred around 0). */
export function parallelOffset(index: number, count: number, spacing: number = PARALLEL_SPACING): number {
  if (count <= 1) return 0;
  return (index - (count - 1) / 2) * spacing;
}

/** Geometry of the link between two device centres. */
export function linkGeometry(centreA: Point, centreB: Point, options: LinkGeometryOptions = {}): LinkGeometry {
  const { index = 0, count = 1, orientation = 1, halfWidth = NODE.width / 2, halfHeight = NODE.height / 2, gap = LINK_GAP } = options;
  const halfDown = options.halfDown ?? halfHeight + NODE_LABEL_HEIGHT;

  let dx = centreB.x - centreA.x;
  let dy = centreB.y - centreA.y;
  const centreDistance = Math.hypot(dx, dy);
  if (centreDistance < 1e-6) {
    dx = 1;
    dy = 0;
  } else {
    dx /= centreDistance;
    dy /= centreDistance;
  }
  // Perpendicular used to separate parallel links: tied to the canonical direction of the pair.
  const side = { x: -dy * orientation, y: dx * orientation };
  const offset = parallelOffset(index, count);
  const shiftedA = { x: centreA.x + side.x * offset, y: centreA.y + side.y * offset };
  const shiftedB = { x: centreB.x + side.x * offset, y: centreB.y + side.y * offset };

  let a = exitPoint(centreA, { x: centreA.x + dx, y: centreA.y + dy }, halfWidth, halfHeight, gap, halfDown);
  let b = exitPoint(centreB, { x: centreB.x - dx, y: centreB.y - dy }, halfWidth, halfHeight, gap, halfDown);
  a = { x: a.x + side.x * offset, y: a.y + side.y * offset };
  b = { x: b.x + side.x * offset, y: b.y + side.y * offset };

  // Overlapping boxes: the exits would cross each other. Collapse the link onto the midpoint between the centres.
  const along = (b.x - a.x) * dx + (b.y - a.y) * dy;
  if (along < 1) {
    const m = { x: (shiftedA.x + shiftedB.x) / 2, y: (shiftedA.y + shiftedB.y) / 2 };
    a = { x: m.x - dx * 0.5, y: m.y - dy * 0.5 };
    b = { x: m.x + dx * 0.5, y: m.y + dy * 0.5 };
  }

  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const dir = { x: dx, y: dy };
  // Labels prefer the upper side of the line (the left side for vertical links).
  let normal = { x: dy, y: -dx };
  if (normal.y > 1e-9 || (Math.abs(normal.y) <= 1e-9 && normal.x > 0)) normal = { x: -normal.x, y: -normal.y };

  const roomForLabels = length >= MIN_LABELLED_LENGTH;
  const reach = roomForLabels ? LABEL_ALONG : length / 4;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

  const bend = options.bend ?? 0;
  if (Math.abs(bend) > 0.5 && length > 1) {
    // Quadratic curve through a and b whose middle is `bend` away from the chord.
    const left = { x: -dy, y: dx };
    const control = { x: mid.x + left.x * bend * 2, y: mid.y + left.y * bend * 2 };
    const curve = { a, b, control };
    const curveMid = pointAlong(curve, 0.5);
    // Labels and badge sit on the outer side of the curve, away from the device it avoids.
    const out = bend > 0 ? left : { x: -left.x, y: -left.y };
    const nearA = pointAlong(curve, reach / length);
    const nearB = pointAlong(curve, 1 - reach / length);
    return {
      a,
      b,
      mid: curveMid,
      dir,
      normal: out,
      length,
      labelA: { x: nearA.x + out.x * LABEL_ACROSS, y: nearA.y + out.y * LABEL_ACROSS },
      labelB: { x: nearB.x + out.x * LABEL_ACROSS, y: nearB.y + out.y * LABEL_ACROSS },
      badge: { x: curveMid.x + out.x * LABEL_ACROSS, y: curveMid.y + out.y * LABEL_ACROSS },
      roomForLabels,
      control,
    };
  }
  return {
    a,
    b,
    mid,
    dir,
    normal,
    length,
    labelA: { x: a.x + dir.x * reach + normal.x * LABEL_ACROSS, y: a.y + dir.y * reach + normal.y * LABEL_ACROSS },
    labelB: { x: b.x - dir.x * reach + normal.x * LABEL_ACROSS, y: b.y - dir.y * reach + normal.y * LABEL_ACROSS },
    badge: { x: mid.x - normal.x * LABEL_ACROSS, y: mid.y - normal.y * LABEL_ACROSS },
    roomForLabels,
    control: null,
  };
}

/** Point at fraction `t` (0 = end a, 1 = end b) of the link, following its curve when it has one. */
export function pointAlong(geometry: Pick<LinkGeometry, 'a' | 'b'> & { control?: Point | null }, t: number): Point {
  const clamped = Math.min(1, Math.max(0, t));
  const { a, b, control } = geometry;
  if (control) {
    const u = 1 - clamped;
    return {
      x: u * u * a.x + 2 * u * clamped * control.x + clamped * clamped * b.x,
      y: u * u * a.y + 2 * u * clamped * control.y + clamped * clamped * b.y,
    };
  }
  return { x: a.x + (b.x - a.x) * clamped, y: a.y + (b.y - a.y) * clamped };
}

/** SVG path of the link: a straight segment, or the curve around an obstacle. */
export function linkPath(geometry: Pick<LinkGeometry, 'a' | 'b' | 'control'>): string {
  const { a, b, control } = geometry;
  return control ? `M${a.x} ${a.y}Q${control.x} ${control.y} ${b.x} ${b.y}` : `M${a.x} ${a.y}L${b.x} ${b.y}`;
}

export interface DetourOptions {
  halfWidth?: number;
  halfHeight?: number;
  /** Free space kept between the cable and the device it goes around. */
  margin?: number;
}

/**
 * A cable drawn straight between two devices can run right through a third one (PC — switch — router in a column,
 * plus a console cable from the PC to the router): it would be hidden, and impossible to tap. Returns how far the
 * middle of the link must move sideways (along the normal (-dy, dx) of a → b; negative = the other side) so that a
 * quadratic curve clears every device box that sits on the straight path; 0 when the path is free.
 */
export function detourBend(centreA: Point, centreB: Point, obstacles: readonly Point[], options: DetourOptions = {}): number {
  const { halfWidth = NODE.width / 2, halfHeight = NODE.height / 2 + NODE_LABEL_HEIGHT / 2, margin = 10 } = options;
  const dx = centreB.x - centreA.x;
  const dy = centreB.y - centreA.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return 0;
  const ux = dx / length;
  const uy = dy / length;
  // Normal of a → b and the half extent of a device box measured along it.
  const nx = -uy;
  const ny = ux;
  const clearance = halfWidth * Math.abs(nx) + halfHeight * Math.abs(ny) + margin;
  const alongExtent = halfWidth * Math.abs(ux) + halfHeight * Math.abs(uy);

  // Where the drawn link really starts and ends: outside the boxes of its two devices.
  const exit = alongExtent + LINK_GAP;
  const span = Math.max(1, length - 2 * exit);
  const curveParam = (distance: number) => Math.min(0.9, Math.max(0.1, (distance - exit) / span));

  let left = 0;
  let right = 0;
  for (const obstacle of obstacles) {
    const px = obstacle.x - centreA.x;
    const py = obstacle.y - centreA.y;
    const along = px * ux + py * uy;
    // Only devices strictly between the two ends (the ends themselves are not obstacles).
    if (along <= alongExtent || along >= length - alongExtent) continue;
    const across = px * nx + py * ny;
    if (Math.abs(across) >= clearance - margin) continue;
    // The curve (between the two exit points) is `4·bend·t·(1 - t)` away from the chord: it must clear the whole
    // box, so the requirement is taken at the end of the box where the curve is closest to the chord.
    const t1 = curveParam(along - alongExtent);
    const t2 = curveParam(along + alongExtent);
    const reach = 4 * Math.min(t1 * (1 - t1), t2 * (1 - t2));
    left = Math.max(left, (clearance + across) / reach);
    right = Math.max(right, (clearance - across) / reach);
  }
  if (left === 0 && right === 0) return 0;
  const cap = Math.max(clearance, length * 0.6);
  // Go around on the side that needs the smaller curve; ties take the positive side so the choice is stable.
  return left <= right ? Math.min(left, cap) : -Math.min(right, cap);
}

export interface PairLink {
  id: string;
  aDevice: string;
  bDevice: string;
}

export interface PairSlot {
  index: number;
  count: number;
  orientation: 1 | -1;
}

/**
 * Groups links by the (unordered) pair of devices they join and gives each one its slot, so two cables
 * between the same switches are drawn side by side. Order inside a pair follows the input order.
 */
export function pairSlots(links: readonly PairLink[]): Map<string, PairSlot> {
  const groups = new Map<string, PairLink[]>();
  for (const link of links) {
    const key = link.aDevice <= link.bDevice ? `${link.aDevice}\u0000${link.bDevice}` : `${link.bDevice}\u0000${link.aDevice}`;
    const group = groups.get(key);
    if (group) group.push(link);
    else groups.set(key, [link]);
  }
  const slots = new Map<string, PairSlot>();
  for (const group of groups.values()) {
    group.forEach((link, index) => {
      slots.set(link.id, { index, count: group.length, orientation: link.aDevice <= link.bDevice ? 1 : -1 });
    });
  }
  return slots;
}

/** Bounding box of the devices (icon box + hostname label), or null without devices. */
export function contentBounds(positions: readonly Point[]): Box | null {
  if (positions.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of positions) {
    minX = Math.min(minX, p.x - NODE.width / 2);
    maxX = Math.max(maxX, p.x + NODE.width / 2);
    minY = Math.min(minY, p.y - NODE.height / 2);
    maxY = Math.max(maxY, p.y + NODE.height / 2 + NODE_LABEL_HEIGHT);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** True when a device at `p` would touch (icon, label or tap area) a device at `q`. */
export function nodesClash(p: Point, q: Point, margin = 12): boolean {
  return Math.abs(p.x - q.x) < NODE.width + margin && Math.abs(p.y - q.y) < NODE.height + NODE_LABEL_HEIGHT + margin;
}

const RING: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
];

/**
 * A free spot near `wanted` for a new device: the wanted point itself when nothing is there, otherwise the nearest
 * free place on growing rings around it, so repeated "add at the centre" never stacks devices on top of each other.
 */
export function freeSpot(wanted: Point, occupied: readonly Point[], maxRings = 8): Point {
  const origin = { x: Math.round(wanted.x), y: Math.round(wanted.y) };
  const free = (candidate: Point) => !occupied.some((p) => nodesClash(candidate, p));
  if (free(origin)) return origin;
  const stepX = NODE.width + 24;
  const stepY = NODE.height + NODE_LABEL_HEIGHT + 24;
  for (let ring = 1; ring <= maxRings; ring++) {
    for (const direction of RING) {
      const candidate = { x: origin.x + direction.x * stepX * ring, y: origin.y + direction.y * stepY * ring };
      if (free(candidate)) return candidate;
    }
  }
  return { x: origin.x + stepX * (maxRings + 1), y: origin.y };
}

/** Rounds a world position to whole units (positions are saved with the network). */
export function snapPoint(p: Point): Point {
  return { x: Math.round(p.x), y: Math.round(p.y) };
}
