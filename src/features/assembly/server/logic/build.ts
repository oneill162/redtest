import { findPart, getPart } from './catalog/parts';
import { getPlatform } from './catalog/platforms';
import { listSlots } from './slots';
import type { BuildState, InstalledItem, Part, PartCategory, PartId, PlatformId, PlatformSpec, SlotId, SlotKind } from './types';

/** A bare chassis on the bench: cover closed, nothing installed, no power cord, ESD strap off. */
export function createBuild(platformId: PlatformId): BuildState {
  getPlatform(platformId); // throws on unknown ids
  return {
    version: 1,
    platformId,
    slots: {},
    bench: [],
    workplace: { esdStrap: false, coverOpen: false, powerOn: false, cords: [] },
    storageCable: 'onboard-sata',
    raid: { vds: [], hotSpares: [] },
    os: null,
    counters: { nextUid: 1, nextVd: 0, seq: 0, esdExposure: 0, standbyExposure: 0 },
    stats: { esdViolations: 0, liveWorkViolations: 0, damagedParts: 0 },
    log: [],
  };
}

/** Structural copy; build states are plain JSON so this is always safe. */
export function cloneBuild(build: BuildState): BuildState {
  return structuredClone(build);
}

export function platformOf(build: BuildState): PlatformSpec {
  return getPlatform(build.platformId);
}

export function itemAt(build: BuildState, slot: SlotId): InstalledItem | null {
  return build.slots[slot] ?? null;
}

export function partAt(build: BuildState, slot: SlotId): Part | null {
  const item = build.slots[slot];
  return item ? findPart(item.partId) : null;
}

/** Part in a slot narrowed to a category, or null when empty / of another category. */
export function partOfCategory<C extends PartCategory>(build: BuildState, slot: SlotId, category: C): Extract<Part, { category: C }> | null {
  const part = partAt(build, slot);
  return part && part.category === category ? (part as Extract<Part, { category: C }>) : null;
}

export interface InstalledEntry {
  slot: SlotId;
  kind: SlotKind;
  item: InstalledItem;
  part: Part;
}

/** Everything installed, in slot order. Items whose part id is unknown are skipped. */
export function listInstalled(build: BuildState): InstalledEntry[] {
  const out: InstalledEntry[] = [];
  for (const slot of listSlots(build.platformId)) {
    const item = build.slots[slot.id];
    if (!item) continue;
    const part = findPart(item.partId);
    if (part) out.push({ slot: slot.id, kind: slot.kind, item, part });
  }
  return out;
}

/** Slot currently holding the part instance `uid`, or null. */
export function slotOfUid(build: BuildState, uid: string): SlotId | null {
  for (const [slot, item] of Object.entries(build.slots)) {
    if (item.uid === uid) return slot;
  }
  return null;
}

export function countInstalled(build: BuildState, partId: PartId): number {
  return Object.values(build.slots).filter((i) => i.partId === partId).length;
}

/** Platform price plus every installed part (parts on the bench went back to stock). */
export function buildCost(build: BuildState): number {
  let total = platformOf(build).price;
  for (const item of Object.values(build.slots)) total += findPart(item.partId)?.price ?? 0;
  return total;
}

/** Cost of the installed parts that were not part of `baseline` (upgrade work orders). */
export function newPartsCost(build: BuildState, baseline: BuildState): number {
  const known = new Set(Object.values(baseline.slots).map((i) => i.uid));
  let total = 0;
  for (const item of Object.values(build.slots)) {
    if (!known.has(item.uid)) total += findPart(item.partId)?.price ?? 0;
  }
  return total;
}

/** Itemised bill of materials of what is installed. */
export function billOfMaterials(build: BuildState): { partId: PartId; name: string; quantity: number; unitPrice: number; total: number }[] {
  const platform = platformOf(build);
  const rows = new Map<PartId, { partId: PartId; name: string; quantity: number; unitPrice: number; total: number }>();
  rows.set(platform.id, { partId: platform.id, name: platform.name, quantity: 1, unitPrice: platform.price, total: platform.price });
  for (const { part } of listInstalled(build)) {
    const row = rows.get(part.id) ?? { partId: part.id, name: part.name, quantity: 0, unitPrice: part.price, total: 0 };
    row.quantity += 1;
    row.total += part.price;
    rows.set(part.id, row);
  }
  return [...rows.values()];
}

/**
 * Low-level placement that skips every physical check. For authoring scenarios and tests only
 * (e.g. to reproduce a state the actions would refuse); the UI must go through `applyAction`.
 */
export function unsafePlace(build: BuildState, slot: SlotId, partId: PartId, flags: Partial<Pick<InstalledItem, 'seated' | 'damaged' | 'damageCause'>> = {}): BuildState {
  getPart(partId);
  const next = cloneBuild(build);
  next.slots[slot] = {
    uid: `i${next.counters.nextUid++}`,
    partId,
    seated: flags.seated ?? true,
    damaged: flags.damaged ?? false,
    damageCause: flags.damageCause ?? null,
  };
  return next;
}
