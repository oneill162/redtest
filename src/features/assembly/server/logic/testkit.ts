import { assemble } from './blueprint';
import type { Blueprint } from './blueprint';
import { cloneBuild, unsafePlace } from './build';
import { REFERENCE_BLUEPRINTS } from './procedures';
import { validateBuild } from './validate';
import type { BuildState, FindingCode, InstalledItem, PartId, SlotId } from './types';

/** Helpers shared by the tests: reference builds and unsafe mutations that reproduce states the actions would refuse. */

export const tower = (over: Partial<Blueprint> = {}): BuildState => assemble({ ...REFERENCE_BLUEPRINTS['tower-entry'], ...over });
export const u1 = (over: Partial<Blueprint> = {}): BuildState => assemble({ ...REFERENCE_BLUEPRINTS['rack-1u'], ...over });
export const u2 = (over: Partial<Blueprint> = {}): BuildState => assemble({ ...REFERENCE_BLUEPRINTS['rack-2u'], ...over });

/** Places `partId` in `slot` bypassing every physical check. */
export const put = (b: BuildState, slot: SlotId, partId: PartId, flags: Partial<Pick<InstalledItem, 'seated' | 'damaged' | 'damageCause'>> = {}): BuildState => unsafePlace(b, slot, partId, flags);

/** Removes whatever is in `slot` without any check or event. */
export const drop = (b: BuildState, ...slots: SlotId[]): BuildState => {
  const next = cloneBuild(b);
  for (const s of slots) delete next.slots[s];
  return next;
};

export const edit = (b: BuildState, fn: (draft: BuildState) => void): BuildState => {
  const next = cloneBuild(b);
  fn(next);
  return next;
};

export const codes = (b: BuildState): FindingCode[] => validateBuild(b).map((f) => f.code);
export const has = (b: BuildState, code: FindingCode): boolean => codes(b).includes(code);
