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
}

export interface LinkGeometryOptions {
  /** Position of this link among the links between the same two devices. */
  index?: number;
  count?: number;
  /** -1 when the link runs "against" the canonical direction of its pair, so siblings fan out consistently. */
  orientation?: 1 | -1;
  halfWidth?: number;
  halfHeight?: number;
  gap?: number;
}

/**
 * Point where the ray from `centre` towards `toward` leaves the box (halfW × halfH) around `centre`,
 * pushed `gap` further out. When both points coincide the ray goes right.
 */
export function exitPoint(centre: Point, toward: Point, halfW: number, halfH: number, gap = 0): Point {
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
  const ty = Math.abs(dy) > 1e-9 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY;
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

  let a = exitPoint(centreA, { x: centreA.x + dx, y: centreA.y + dy }, halfWidth, halfHeight, gap);
  let b = exitPoint(centreB, { x: centreB.x - dx, y: centreB.y - dy }, halfWidth, halfHeight, gap);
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
  };
}

/** Point at fraction `t` (0 = end a, 1 = end b) of the link. */
export function pointAlong(geometry: Pick<LinkGeometry, 'a' | 'b'>, t: number): Point {
  const clamped = Math.min(1, Math.max(0, t));
  return { x: geometry.a.x + (geometry.b.x - geometry.a.x) * clamped, y: geometry.a.y + (geometry.b.y - geometry.a.y) * clamped };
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

/**
 * A free spot near `wanted` for a new device: steps diagonally while another device sits (almost) on the same place,
 * so repeated "add at the centre" does not stack devices on top of each other.
 */
export function freeSpot(wanted: Point, occupied: readonly Point[], step = 36, maxTries = 24): Point {
  let candidate = { x: Math.round(wanted.x), y: Math.round(wanted.y) };
  for (let i = 0; i < maxTries; i++) {
    const clash = occupied.some((p) => Math.abs(p.x - candidate.x) < NODE.width * 0.6 && Math.abs(p.y - candidate.y) < NODE.height * 0.6);
    if (!clash) return candidate;
    candidate = { x: candidate.x + step, y: candidate.y + step };
  }
  return candidate;
}

/** Rounds a world position to whole units (positions are saved with the network). */
export function snapPoint(p: Point): Point {
  return { x: Math.round(p.x), y: Math.round(p.y) };
}
