import { analyze } from './analysis';
import { cloneBuild } from './build';
import { estimateRebuildHours, raidLayout, raidLevelInfo } from './raidMath';
import type { Analysis } from './analysis';
import type { BuildState, DamageCause, RaidLayout, RaidLevel, SlotId, VdStatus } from './types';

export { RAID_LEVELS, raidLayout, raidLevelInfo, raidSurvives, estimateRebuildHours, formatCapacity, gbToGib } from './raidMath';
export type { RaidLevelInfo } from './raidMath';

/**
 * RAID utility (read side). Creating / deleting / rebuilding goes through `applyAction` with the `raid-*` actions,
 * which need the server powered on (the utility lives in the controller option ROM, shown during POST).
 */

export interface VdOverview extends VdStatus {
  /** Members that are lost (missing, dead) right now: indexes into `vd.members`. */
  lostMembers: number[];
  /** Rule-of-thumb hours to rebuild the biggest lost member, or null when nothing needs a rebuild. */
  rebuildHours: number | null;
  /** Drive failures the array can still absorb right now. */
  remainingTolerance: number;
}

/** State of every virtual disk with the details a RAID utility screen shows. */
export function raidOverview(build: BuildState, analysis: Analysis = analyze(build)): VdOverview[] {
  return analysis.vds.map((s) => {
    const lostMembers = s.vd.members
      .map((m, i) => ({ m, i }))
      .filter(({ m, i }) => m.state !== 'online' || s.memberSlots[i] === null || !analysis.drives.find((d) => d.item.uid === m.uid)?.detected)
      .map(({ i }) => i);
    const biggest = Math.max(0, ...lostMembers.map((i) => s.vd.members[i]?.capacityGb ?? 0));
    const media = analysis.drives.find((d) => s.vd.members.some((m) => m.uid === d.item.uid))?.part.media ?? 'HDD';
    return {
      ...s,
      lostMembers,
      rebuildHours: lostMembers.length > 0 ? estimateRebuildHours(biggest, media) : null,
      remainingTolerance: s.state === 'failed' ? 0 : Math.max(0, s.layout.faultTolerance - lostMembers.length),
    };
  });
}

/** Slots of drives behind `controller` that are free to be used in a new array or as hot spare. */
export function eligibleDrives(build: BuildState, controller: SlotId, analysis: Analysis = analyze(build)): SlotId[] {
  return analysis.drives.filter((d) => d.detected && d.controller === controller && d.role === 'unconfigured').map((d) => d.slot);
}

export interface RaidPreview {
  layout: RaidLayout;
  /** Blocking problems (the create action would be refused). */
  errors: string[];
  /** Things that work but are bad practice. */
  notes: string[];
}

/** What creating an array would give, before committing: the "wizard" summary screen. */
export function previewRaid(build: BuildState, controller: SlotId, level: RaidLevel, driveSlots: SlotId[], analysis: Analysis = analyze(build)): RaidPreview {
  const errors: string[] = [];
  const notes: string[] = [];
  const ctrl = analysis.controllers.find((c) => c.id === controller && c.kind === 'card');
  const facts = driveSlots.map((s) => analysis.drives.find((d) => d.slot === s));
  const sizes = facts.map((f) => f?.part.capacityGb ?? 0);
  const layout = raidLayout(level, sizes);
  if (!ctrl?.part) errors.push('No hay un RAID controller detectado en ese slot.');
  else if (ctrl.mode !== 'RAID') errors.push(`${ctrl.part.name} es un HBA: no crea arrays.`);
  else if (!ctrl.part.raidLevels.includes(level)) errors.push(`${ctrl.part.name} no soporta RAID ${level}.`);
  if (!layout.ok && layout.error) errors.push(layout.error);
  facts.forEach((f, i) => {
    if (!f || !f.detected || f.controller !== controller) errors.push(`${driveSlots[i]} no es visible para ese controller.`);
    else if (f.role !== 'unconfigured') errors.push(`${driveSlots[i]} ya está en uso.`);
  });
  if (layout.ok && layout.wastedGb > 0) notes.push(`Se desperdician ${layout.wastedGb} GB por mezclar tamaños.`);
  const present = facts.filter((f) => !!f);
  if (new Set(present.map((f) => f?.part.media)).size > 1) notes.push('Mezclas HDD y SSD: el array rinde como el más lento.');
  if ((level === 5 || level === 6) && ctrl?.part?.cacheProtection === 'none') notes.push('El controller no protege su cache: las escrituras con paridad serán lentas o riesgosas.');
  if (level === 5 && present.some((f) => f?.part.media === 'HDD' && f.part.capacityGb >= 4000)) notes.push('RAID 5 con HDDs de 4 TB o más: rebuild largo y riesgo alto; considera RAID 6.');
  if (level === 0) notes.push('RAID 0 no tolera ninguna falla.');
  void raidLevelInfo;
  return { layout, errors, notes };
}

/**
 * Scenario authoring: a drive dies (wear-out). The drive stays in its bay but the controller loses it.
 * Not available to the learner as an action; diagnostics use it to prepare faulty machines.
 */
export function injectDriveFailure(build: BuildState, slot: SlotId, cause: DamageCause = 'wear'): BuildState {
  const next = cloneBuild(build);
  const item = next.slots[slot];
  if (!item || item.damaged) return next;
  item.damaged = true;
  item.damageCause = cause;
  next.stats.damagedParts += 1;
  return next;
}
