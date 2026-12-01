import { describe, expect, it } from 'vitest';
import { CATEGORY_ORDER, PARTS, findPart, getPart, listParts } from './catalog/parts';
import { PLATFORMS, getPlatform } from './catalog/platforms';
import { createBuild, billOfMaterials, buildCost, unsafePlace } from './build';
import { dimmLabels, findSlot, listSlots, slotsOfKind } from './slots';
import { play } from './actions';

describe('catalog consistency', () => {
  it('part ids are unique and prices positive', () => {
    expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length);
    for (const p of PARTS) {
      expect(p.price).toBeGreaterThan(0);
      expect(p.name.length).toBeGreaterThan(3);
      expect(p.description.length).toBeGreaterThan(10);
    }
    expect(CATEGORY_ORDER.every((c) => listParts(c).length > 0)).toBe(true);
  });
  it('has the required variety: DDR4 and DDR5, RDIMM/LRDIMM/UDIMM, ECC and not; every drive form and interface', () => {
    const d = listParts('dimm');
    for (const gen of ['DDR4', 'DDR5']) expect(d.some((x) => x.generation === gen)).toBe(true);
    for (const kind of ['RDIMM', 'LRDIMM', 'UDIMM']) expect(d.some((x) => x.kind === kind)).toBe(true);
    expect(d.some((x) => x.ecc)).toBe(true);
    expect(d.some((x) => !x.ecc)).toBe(true);
    const drives = listParts('drive');
    for (const f of ['LFF', 'SFF', 'U.2', 'M.2']) expect(drives.some((x) => x.form === f)).toBe(true);
    for (const i of ['SATA', 'SAS', 'NVMe']) expect(drives.some((x) => x.interface === i)).toBe(true);
    for (const m of ['HDD', 'SSD']) expect(drives.some((x) => x.media === m)).toBe(true);
    const nics = listParts('nic');
    for (const s of [1, 10, 25]) expect(nics.some((n) => n.speedGbe === s)).toBe(true);
    expect(listParts('psu').some((p) => p.form === 'fixed')).toBe(true);
    expect(listParts('storage-controller').some((c) => c.mode === 'hba')).toBe(true);
  });
  it('every platform has CPUs, heatsinks, DIMMs, a PSU and fans that can be installed', () => {
    for (const pl of PLATFORMS) {
      expect(listParts('cpu').some((c) => c.socket === pl.cpu.socket && pl.cpu.families.includes(c.family))).toBe(true);
      expect(listParts('heatsink').some((h) => h.socket === pl.cpu.socket)).toBe(true);
      expect(listParts('dimm').some((x) => x.generation === pl.memory.generation && pl.memory.kinds.includes(x.kind))).toBe(true);
      expect(listParts('psu').some((p) => p.form === pl.psu.form && p.watts <= pl.psu.maxWatts)).toBe(true);
      expect(listParts('fan').some((f) => f.fanType === pl.fans.type)).toBe(true);
      if (pl.shroudPartId) expect(getPart(pl.shroudPartId).category).toBe('shroud');
      expect(pl.fans.minDualCpu).toBeLessThanOrEqual(pl.fans.positions);
    }
  });
  it('platform specs follow the brief (sockets, DIMM slots, bays, PSU bays)', () => {
    const t = getPlatform('tower-entry');
    expect([t.cpu.sockets, t.memory.channelsPerCpu * t.memory.slotsPerChannel, t.storage.bays.count, t.storage.bays.form, t.storage.bays.hotSwap, t.psu.bays]).toEqual([1, 4, 4, 'LFF', false, 1]);
    const a = getPlatform('rack-1u');
    expect([a.cpu.sockets, a.memory.channelsPerCpu * a.memory.slotsPerChannel * 2, a.storage.bays.count, a.storage.bays.form, a.storage.bays.hotSwap, a.psu.bays, a.pcie.every((s) => s.height === 'low-profile'), !!a.ocp]).toEqual([2, 16, 8, 'SFF', true, 2, true, true]);
    const b = getPlatform('rack-2u');
    expect([b.cpu.sockets, b.memory.channelsPerCpu * b.memory.slotsPerChannel * 2, b.storage.bays.count, b.storage.bays.form, b.psu.bays, b.pcie.some((s) => s.cpu === 2)]).toEqual([2, 24, 12, 'LFF', 2, true]);
  });
  it('slots are derived consistently: DIMM labels, CPU ownership, caddies only on hot-swap', () => {
    expect(slotsOfKind('rack-2u', 'dimm')).toHaveLength(24);
    expect(dimmLabels(getPlatform('rack-1u'), 2)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8']);
    expect(findSlot('rack-2u', 'pcie:5')?.cpu).toBe(2);
    expect(slotsOfKind('tower-entry', 'caddy')).toHaveLength(0);
    expect(slotsOfKind('rack-1u', 'caddy')).toHaveLength(8);
    expect(findSlot('rack-1u', 'bay:5')?.bay?.nvme).toBe(true);
    expect(findSlot('rack-1u', 'bay:1')?.bay?.nvme).toBe(false);
    expect(new Set(listSlots('rack-2u').map((s) => s.id)).size).toBe(listSlots('rack-2u').length);
  });
  it('build helpers: cost, bill of materials, lookup', () => {
    let b = createBuild('tower-entry');
    expect(buildCost(b)).toBe(450);
    b = unsafePlace(b, 'cpu:1', 'cpu-1200-4c');
    expect(buildCost(b)).toBe(700);
    expect(billOfMaterials(b).map((r) => r.partId)).toEqual(['tower-entry', 'cpu-1200-4c']);
    expect(findPart('nope')).toBeNull();
    expect(() => getPart('nope')).toThrow();
    expect(() => createBuild('nope' as never)).toThrow();
    expect(play(b, []).platformId).toBe('tower-entry');
  });
});
