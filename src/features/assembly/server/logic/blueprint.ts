import { analyze } from './analysis';
import { play } from './actions';
import { cloneBuild, createBuild } from './build';
import { findPart } from './catalog/parts';
import { getPlatform } from './catalog/platforms';
import { dimmLabels, listSlots } from './slots';
import type { Action, BootRef, BuildState, CpuIndex, PartId, PlatformId, RaidLevel, SlotId, StorageCableTarget } from './types';

/**
 * Blueprint: a declarative description of a finished server that expands into the SAFE, ordered list of actions
 * a good technician would perform (strap on, unplugged, cover open, cpu → paste → heatsink, memory, …, cover
 * closed, cords, power, RAID, OS). Used for the guided procedures, the reference solutions of work orders and
 * the pre-built machines of the diagnostics. Replaying the list from `createBuild` is deterministic.
 */
export interface Blueprint {
  platform: PlatformId;
  /** `[cpu1, cpu2?]`. */
  cpus?: PartId[];
  /** Heatsink used on every installed CPU. */
  heatsink?: PartId;
  /** Apply thermal paste (default true). */
  paste?: boolean;
  dimms?: { part: PartId; cpu: CpuIndex; count: number; skip?: number }[];
  /** Install every fan position (default true). */
  fans?: boolean;
  /** Install the air shroud when the chassis has one (default true). */
  shroud?: boolean;
  cards?: { slot: SlotId; part: PartId }[];
  m2?: { slot: SlotId; part: PartId }[];
  /** `bay` is 1-based. The right caddy is chosen automatically for hot-swap bays. */
  drives?: { bay: number; part: PartId }[];
  /** Fill every empty hot-swap bay with a blank (default true). */
  blanks?: boolean;
  /** Where the bay data cable goes (default onboard SATA). */
  cable?: StorageCableTarget;
  /** One PSU part per bay, in order; a missing entry leaves the bay empty. */
  psus?: PartId[];
  /** Cover the empty PSU bay with a blank (default false). */
  psuBlank?: boolean;
  raid?: { controller: SlotId; level: RaidLevel; bays: number[]; name?: string; spares?: number[] }[];
  /** Where to install the OS: the n-th virtual disk, the boot card, or a drive slot. */
  os?: { vd: number } | 'boot-card' | { drive: SlotId } | null;
  /** Close the cover, plug the cords and press the button (default true). */
  powerOn?: boolean;
}

function caddyFor(bayForm: 'LFF' | 'SFF', driveForm: string): PartId {
  if (bayForm === 'SFF') return 'caddy-sff';
  return driveForm === 'LFF' ? 'caddy-lff' : 'caddy-lff-hybrid';
}

/** Actions that build the blueprint from a bare chassis. */
export function blueprintActions(bp: Blueprint): Action[] {
  const platform = getPlatform(bp.platform);
  const slots = listSlots(bp.platform);
  const out: Action[] = [];
  const install = (slot: SlotId, part: PartId): void => void out.push({ type: 'install', slot, part });

  out.push({ type: 'set-esd-strap', on: true }, { type: 'open-cover' });

  (bp.cpus ?? []).forEach((cpu, i) => {
    const n = (i + 1) as CpuIndex;
    install(`cpu:${n}`, cpu);
    if (bp.paste !== false && bp.heatsink) install(`paste:${n}`, 'thermal-paste');
    if (bp.heatsink) install(`heatsink:${n}`, bp.heatsink);
  });
  for (const d of bp.dimms ?? []) {
    for (const label of dimmLabels(platform, d.cpu).slice(d.skip ?? 0, (d.skip ?? 0) + d.count)) install(`dimm:${label}`, d.part);
  }
  if (bp.fans !== false) for (const s of slots) if (s.kind === 'fan') install(s.id, platform.fans.type);
  if (bp.shroud !== false && platform.shroudPartId) install('shroud:1', platform.shroudPartId);
  for (const c of bp.cards ?? []) install(c.slot, c.part);
  for (const m of bp.m2 ?? []) install(m.slot, m.part);

  const used = new Set((bp.drives ?? []).map((d) => d.bay));
  for (const slot of slots) {
    if (slot.kind !== 'bay' || !slot.bay) continue;
    const drive = (bp.drives ?? []).find((d) => d.bay === slot.index);
    if (drive) {
      const part = findPart(drive.part);
      if (slot.bay.hotSwap && part?.category === 'drive') install(`caddy:${slot.index}`, caddyFor(slot.bay.form, part.form));
      install(slot.id, drive.part);
    } else if (slot.bay.hotSwap && bp.blanks !== false && !used.has(slot.index)) {
      install(slot.id, slot.bay.form === 'LFF' ? 'blank-lff' : 'blank-sff');
    }
  }
  if (bp.cable !== undefined) out.push({ type: 'connect-storage-cable', to: bp.cable });

  const psuSlots = slots.filter((s) => s.kind === 'psu');
  psuSlots.forEach((s, i) => {
    const part = bp.psus?.[i];
    if (part) install(s.id, part);
    else if (bp.psuBlank) install(s.id, 'blank-psu');
  });

  if (bp.powerOn !== false) {
    out.push({ type: 'close-cover' });
    psuSlots.forEach((s, i) => {
      if (bp.psus?.[i]) out.push({ type: 'connect-power', slot: s.id });
    });
    out.push({ type: 'press-power' });
    for (const r of bp.raid ?? []) {
      out.push({ type: 'raid-create', controller: r.controller, level: r.level, drives: r.bays.map((b) => `bay:${b}`), name: r.name });
      for (const sp of r.spares ?? []) out.push({ type: 'raid-hot-spare', controller: r.controller, drive: `bay:${sp}`, on: true });
    }
    const target = resolveOs(bp, out);
    if (target) out.push({ type: 'install-os', target });
  }
  return out;
}

function resolveOs(bp: Blueprint, actions: Action[]): BootRef | null {
  if (!bp.os) return null;
  if (typeof bp.os === 'object' && 'vd' in bp.os) return { kind: 'vd', id: `vd${bp.os.vd}` };
  const scratch = play(createBuild(bp.platform), actions);
  const a = analyze(scratch);
  if (bp.os === 'boot-card') {
    const c = a.bootCandidates.find((x) => x.ref.kind === 'card');
    return c ? c.ref : null;
  }
  const slot = bp.os.drive;
  const d = a.drives.find((x) => x.slot === slot);
  return d ? { kind: 'drive', uid: d.item.uid } : null;
}

/** Builds the blueprint and returns the resulting state. Throws if any action is refused (a bug in the blueprint). */
export function assemble(bp: Blueprint): BuildState {
  return play(createBuild(bp.platform), blueprintActions(bp));
}

/** Convenience for scenarios: a state with the cover closed, strap off and all cords unplugged, server off. */
export function powerDown(build: BuildState): BuildState {
  const next = cloneBuild(build);
  next.workplace.powerOn = false;
  next.workplace.cords = [];
  return next;
}
