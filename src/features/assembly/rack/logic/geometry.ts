/**
 * Rack geometry: where things are, what collides with what, and the elevation the UI draws.
 * Pure functions over `RackState`; nothing here mutates its input.
 */
import { U_MM, getItem, getRack } from './catalog';
import type {
  Check,
  Elevation,
  ElevationCell,
  ElevationRow,
  EquipmentModel,
  Face,
  FreeBlock,
  Mount,
  Placement,
  RackModel,
  RackState,
  Refusal,
  RefusalCode,
} from './types';

/** A placement joined with its catalog item and, for U-mounted equipment, the rack units it spans. */
export interface Resolved {
  placement: Placement;
  item: EquipmentModel;
  /** `null` for vertical 0U PDUs. */
  bottomU: number | null;
  topU: number | null;
  face: Face | null;
}

export interface ResolvedU extends Resolved {
  bottomU: number;
  topU: number;
  face: Face;
}

export function refuse(code: RefusalCode, reason: string, placementIds: string[] = [], units: number[] = []): Refusal {
  return { ok: false, code, reason, placementIds, units };
}

/** Placements whose catalog item still exists, with their span. */
export function resolvePlacements(state: RackState): Resolved[] {
  const out: Resolved[] = [];
  for (const placement of state.placements) {
    const item = getItem(placement.itemId);
    if (!item) continue;
    if (placement.mount.kind === 'u') {
      const bottomU = placement.mount.bottomU;
      out.push({ placement, item, bottomU, topU: bottomU + Math.max(item.rackUnits, 1) - 1, face: placement.mount.face });
    } else {
      out.push({ placement, item, bottomU: null, topU: null, face: null });
    }
  }
  return out;
}

export function isUMounted(r: Resolved): r is ResolvedU {
  return r.bottomU !== null;
}

export function resolveOne(state: RackState, placementId: string): Resolved | undefined {
  return resolvePlacements(state).find((r) => r.placement.id === placementId);
}

/** Four-post equipment fills its rack units from front to rear. */
export function isFullDepth(item: EquipmentModel): boolean {
  return item.mounting === 'rails';
}

/** "U7" or "U7–U8". */
export function formatUnits(bottomU: number, topU: number): string {
  return bottomU === topU ? `U${bottomU}` : `U${bottomU}–U${topU}`;
}

/** Short Spanish label of a placement for messages: "Servidor 2U (U3–U4)". */
export function labelOf(r: Resolved): string {
  if (isUMounted(r)) return `${r.item.shortName} (${formatUnits(r.bottomU, r.topU)})`;
  const slot = r.placement.mount.kind === 'zero-u' ? r.placement.mount.slot + 1 : 0;
  return `${r.item.shortName} (0U, posición ${slot})`;
}

/** Number of rack units strictly between two spans (0 = touching, negative = overlapping). */
export function gapBetween(a: { bottomU: number; topU: number }, b: { bottomU: number; topU: number }): number {
  return a.bottomU > b.topU ? a.bottomU - b.topU - 1 : b.bottomU - a.topU - 1;
}

function spansOverlap(aBottom: number, aTop: number, bBottom: number, bTop: number): boolean {
  return aBottom <= bTop && bBottom <= aTop;
}

export interface Collision {
  other: ResolvedU;
  /** `overlap`: same space. `depth`: opposite faces of the same U, and both do not fit in the rack's depth. */
  kind: 'overlap' | 'depth';
}

/** Collisions of a (possibly hypothetical) U-mounted item with the rest of the rack. */
export function collisionsOf(
  item: EquipmentModel,
  bottomU: number,
  face: Face,
  others: Resolved[],
  rack: RackModel,
): Collision[] {
  const topU = bottomU + Math.max(item.rackUnits, 1) - 1;
  const out: Collision[] = [];
  for (const other of others) {
    if (!isUMounted(other)) continue;
    if (!spansOverlap(bottomU, topU, other.bottomU, other.topU)) continue;
    if (other.face === face || isFullDepth(item) || isFullDepth(other.item)) {
      out.push({ other, kind: 'overlap' });
    } else if (item.depthMm + other.item.depthMm > rack.usableDepthMm) {
      out.push({ other, kind: 'depth' });
    }
  }
  return out;
}

/** The shelf a `shelf`-mounted item at `bottomU` rests on: a shelf on the same face whose U is right below. */
export function shelfUnder(bottomU: number, face: Face, others: Resolved[]): ResolvedU | undefined {
  return others.filter(isUMounted).find((o) => o.item.shelf !== undefined && o.face === face && o.topU === bottomU - 1);
}

/** Equipment resting on the shelf `shelf`. */
export function itemsOnShelf(shelf: ResolvedU, all: Resolved[]): ResolvedU[] {
  return all
    .filter(isUMounted)
    .filter((o) => o.item.mounting === 'shelf' && o.face === shelf.face && o.bottomU === shelf.topU + 1);
}

function unitsOf(bottomU: number, topU: number): number[] {
  const out: number[] = [];
  for (let u = bottomU; u <= topU; u++) out.push(u);
  return out;
}

/**
 * Can `itemId` be mounted at `mount`? Refuses only what is physically impossible, with the reason in Spanish.
 * `ignorePlacementId` leaves one placement out of the picture (used when moving it).
 */
export function canPlace(state: RackState, itemId: string, mount: Mount, ignorePlacementId?: string): Check {
  const rack = getRack(state.rackId);
  if (!rack) return refuse('unknown-rack', 'Este rack no existe en el catálogo.');
  const item = getItem(itemId);
  if (!item) return refuse('unknown-item', 'Este equipo no existe en el catálogo.');
  const others = resolvePlacements(state).filter((r) => r.placement.id !== ignorePlacementId);

  if (item.mounting === 'zero-u') {
    if (mount.kind !== 'zero-u') {
      return refuse(
        'wrong-mount-kind',
        `${item.shortName} es un PDU vertical 0U: no ocupa rack units, va en el canal trasero del rack.`,
      );
    }
    if (rack.zeroUSlots === 0) {
      return refuse('no-zero-u-space', `${rack.name} no tiene espacio para un PDU vertical 0U: usa un PDU horizontal de 1U.`);
    }
    if (!Number.isInteger(mount.slot) || mount.slot < 0 || mount.slot >= rack.zeroUSlots) {
      return refuse('out-of-bounds', `Este rack solo tiene ${rack.zeroUSlots} posiciones para PDU vertical.`);
    }
    const lengthMm = item.pdu?.lengthMm ?? 0;
    const availableMm = rack.heightU * U_MM;
    if (lengthMm > availableMm) {
      return refuse(
        'zero-u-too-long',
        `${item.shortName} mide ${lengthMm} mm de largo y este rack de ${rack.heightU}U solo tiene ${Math.round(availableMm)} mm de alto útil.`,
      );
    }
    const taken = others.find((o) => o.placement.mount.kind === 'zero-u' && o.placement.mount.slot === mount.slot);
    if (taken) {
      return refuse('zero-u-slot-taken', `Esa posición vertical ya la ocupa ${labelOf(taken)}.`, [taken.placement.id]);
    }
    return { ok: true };
  }

  if (mount.kind !== 'u') {
    return refuse('wrong-mount-kind', `${item.shortName} ocupa ${item.rackUnits}U en los postes: elige una posición U, no el canal vertical.`);
  }
  const { bottomU, face } = mount;
  const topU = bottomU + item.rackUnits - 1;
  if (!Number.isInteger(bottomU) || bottomU < 1 || topU > rack.heightU) {
    return refuse(
      'out-of-bounds',
      `No cabe ahí: ${item.shortName} ocuparía ${formatUnits(bottomU, topU)} y el rack va de U1 a U${rack.heightU}.`,
      [],
      unitsOf(Math.max(bottomU, 1), Math.min(topU, rack.heightU)),
    );
  }
  if (item.depthMm > rack.usableDepthMm) {
    return refuse(
      'too-deep',
      `${item.shortName} mide ${item.depthMm} mm de fondo y este rack solo admite ${rack.usableDepthMm} mm: no cierra la puerta ni alcanzan los rails.`,
      [],
      unitsOf(bottomU, topU),
    );
  }
  const collisions = collisionsOf(item, bottomU, face, others, rack);
  const overlap = collisions.filter((c) => c.kind === 'overlap');
  if (overlap.length > 0) {
    const first = overlap[0].other;
    const through = first.face !== face;
    const reason = through
      ? isFullDepth(first.item)
        ? `${labelOf(first)} va sobre rails y ocupa toda la profundidad de esas U: no queda sitio por la cara ${faceName(face)}.`
        : `${item.shortName} va sobre rails y necesita toda la profundidad, pero ${labelOf(first)} ya está en esas U por la otra cara.`
      : `Esa posición ya está ocupada por ${labelOf(first)}.`;
    return refuse(
      'overlap',
      reason,
      overlap.map((c) => c.other.placement.id),
      unitsOf(bottomU, topU),
    );
  }
  const depth = collisions.filter((c) => c.kind === 'depth');
  if (depth.length > 0) {
    const first = depth[0].other;
    return refuse(
      'depth-conflict',
      `No caben espalda con espalda: ${item.shortName} (${item.depthMm} mm) más ${labelOf(first)} (${first.item.depthMm} mm) superan los ${rack.usableDepthMm} mm de fondo del rack.`,
      depth.map((c) => c.other.placement.id),
      unitsOf(bottomU, topU),
    );
  }
  if (item.mounting === 'shelf') {
    const shelf = shelfUnder(bottomU, face, others);
    if (!shelf) {
      return refuse(
        'needs-shelf',
        `${item.shortName} no tiene orejas de rack: monta primero un shelf y colócalo justo encima.`,
        [],
        unitsOf(bottomU, topU),
      );
    }
    if (item.depthMm > shelf.item.depthMm) {
      return refuse(
        'shelf-too-small',
        `${item.shortName} (${item.depthMm} mm) sobresale del ${shelf.item.shortName} (${shelf.item.depthMm} mm).`,
        [shelf.placement.id],
        unitsOf(bottomU, topU),
      );
    }
  }
  return { ok: true };
}

function faceName(face: Face): string {
  return face === 'front' ? 'frontal' : 'trasera';
}

/** Every bottom U where `itemId` could be mounted on `face` (drop targets for the UI). */
export function validBottomUs(state: RackState, itemId: string, face: Face, ignorePlacementId?: string): number[] {
  const rack = getRack(state.rackId);
  const item = getItem(itemId);
  if (!rack || !item || item.mounting === 'zero-u') return [];
  const out: number[] = [];
  for (let u = 1; u <= rack.heightU - item.rackUnits + 1; u++) {
    if (canPlace(state, itemId, { kind: 'u', bottomU: u, face }, ignorePlacementId).ok) out.push(u);
  }
  return out;
}

/** Free vertical PDU positions for `itemId`. */
export function validZeroUSlots(state: RackState, itemId: string, ignorePlacementId?: string): number[] {
  const rack = getRack(state.rackId);
  if (!rack) return [];
  const out: number[] = [];
  for (let slot = 0; slot < rack.zeroUSlots; slot++) {
    if (canPlace(state, itemId, { kind: 'zero-u', slot }, ignorePlacementId).ok) out.push(slot);
  }
  return out;
}

/**
 * What occupies each rack unit, front and rear, plus the vertical PDU positions.
 * Rows go from the top of the rack down to U1. Positions outside the rack are ignored (see `validateRack`).
 */
export function getElevation(state: RackState): Elevation {
  const rack = getRack(state.rackId);
  if (!rack) return { rackId: state.rackId, heightU: 0, rows: [], zeroU: [] };
  const resolved = resolvePlacements(state);
  const front: (ElevationCell | null)[] = new Array<ElevationCell | null>(rack.heightU + 1).fill(null);
  const rear: (ElevationCell | null)[] = new Array<ElevationCell | null>(rack.heightU + 1).fill(null);
  const frontDepth: number[] = new Array<number>(rack.heightU + 1).fill(0);
  const rearDepth: number[] = new Array<number>(rack.heightU + 1).fill(0);

  for (const r of resolved) {
    if (!isUMounted(r)) continue;
    for (let u = Math.max(r.bottomU, 1); u <= Math.min(r.topU, rack.heightU); u++) {
      const cell = (role: ElevationCell['role']): ElevationCell => ({
        placementId: r.placement.id,
        itemId: r.item.id,
        role,
        bottomU: r.bottomU,
        topU: r.topU,
        isBottom: u === r.bottomU,
        isTop: u === r.topU,
      });
      const mine = r.face === 'front' ? front : rear;
      const opposite = r.face === 'front' ? rear : front;
      const mineDepth = r.face === 'front' ? frontDepth : rearDepth;
      // First come, first drawn: an overlapping (invalid) state keeps the earlier placement visible.
      if (mine[u] === null) {
        mine[u] = cell('mounted');
        mineDepth[u] = r.item.depthMm;
      }
      if (isFullDepth(r.item) && opposite[u] === null) opposite[u] = cell('through');
    }
  }

  const rows: ElevationRow[] = [];
  for (let u = rack.heightU; u >= 1; u--) {
    rows.push({
      u,
      front: front[u],
      rear: rear[u],
      frontFreeDepthMm: front[u] === null ? Math.max(rack.usableDepthMm - rearDepth[u], 0) : 0,
      rearFreeDepthMm: rear[u] === null ? Math.max(rack.usableDepthMm - frontDepth[u], 0) : 0,
    });
  }

  const zeroU = [];
  for (let slot = 0; slot < rack.zeroUSlots; slot++) {
    const found = resolved.find((r) => r.placement.mount.kind === 'zero-u' && r.placement.mount.slot === slot);
    zeroU.push({ slot, placementId: found?.placement.id ?? null, itemId: found?.item.id ?? null });
  }
  return { rackId: rack.id, heightU: rack.heightU, rows, zeroU };
}

/** Contiguous runs of rack units for which `isFree(row)` holds, from the bottom up. */
function blocksWhere(elevation: Elevation, isFree: (row: ElevationRow) => boolean): FreeBlock[] {
  const blocks: FreeBlock[] = [];
  let start: number | null = null;
  const byU = [...elevation.rows].sort((a, b) => a.u - b.u);
  for (const row of byU) {
    if (isFree(row)) {
      if (start === null) start = row.u;
    } else if (start !== null) {
      blocks.push({ bottomU: start, sizeU: row.u - start });
      start = null;
    }
  }
  if (start !== null) blocks.push({ bottomU: start, sizeU: elevation.heightU - start + 1 });
  return blocks;
}

/** Runs of rack units that are completely empty (front and rear), from the bottom up. */
export function freeBlocks(state: RackState): FreeBlock[] {
  return blocksWhere(getElevation(state), (row) => row.front === null && row.rear === null);
}

/** The biggest completely empty run (the lowest one on a tie), or `null` when the rack is full. */
export function largestFreeBlock(state: RackState): FreeBlock | null {
  let best: FreeBlock | null = null;
  for (const block of freeBlocks(state)) if (!best || block.sizeU > best.sizeU) best = block;
  return best;
}

/** Rack units whose front is open (nothing mounted there and no four-post equipment behind), from the bottom up. */
export function openFrontUnits(state: RackState): number[] {
  return getElevation(state)
    .rows.filter((row) => row.front === null)
    .map((row) => row.u)
    .sort((a, b) => a - b);
}

/** Height above the floor (mm) of the bottom of rack unit `u`, or `null` for wall racks. */
export function heightOfUnitMm(rack: RackModel, u: number): number | null {
  return rack.baseHeightMm === null ? null : rack.baseHeightMm + (u - 1) * U_MM;
}
