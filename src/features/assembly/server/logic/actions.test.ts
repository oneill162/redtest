import { describe, expect, it } from 'vitest';
import { ESD_THRESHOLD, STANDBY_THRESHOLD, applyAction, applyActions, canInstall, partsForSlot, play } from './actions';
import { analyze } from './analysis';
import { createBuild, unsafePlace } from './build';
import { listParts } from './catalog/parts';
import { REFERENCE_BLUEPRINTS } from './procedures';
import { drop, edit, tower, u1, u2 } from './testkit';
import type { Action } from './types';

const prep = (platform: Parameters<typeof createBuild>[0] = 'tower-entry') => play(createBuild(platform), [{ type: 'set-esd-strap', on: true }, { type: 'open-cover' }]);

describe('refusals (physically impossible)', () => {
  it('refuses internal slots with the cover closed, with a Spanish reason', () => {
    const r = applyAction(createBuild('tower-entry'), { type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' });
    expect(r.ok).toBe(false);
    expect(r.refusal?.code).toBe('COVER_CLOSED');
    expect(r.refusal?.reason).toMatch(/tapa/);
    expect(r.build.slots['cpu:1']).toBeUndefined();
  });
  it('refuses an occupied slot', () => {
    const b = play(prep(), [{ type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' }]);
    expect(applyAction(b, { type: 'install', slot: 'cpu:1', part: 'cpu-1200-6c' }).refusal?.code).toBe('SLOT_OCCUPIED');
  });
  it('refuses a CPU of another socket and a DDR4 module in DDR5 slots (keying)', () => {
    expect(applyAction(prep(), { type: 'install', slot: 'cpu:1', part: 'cpu-3647-10c' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'dimm:A1', part: 'dimm-ddr4-rdimm-16' }).refusal?.code).toBe('KEYING');
  });
  it('refuses wrong kind, unknown slot and unknown part', () => {
    expect(applyAction(prep(), { type: 'install', slot: 'dimm:A1', part: 'cpu-1200-4c' }).refusal?.code).toBe('WRONG_KIND');
    expect(applyAction(prep(), { type: 'install', slot: 'dimm:Z9', part: 'dimm-ddr4-udimm-ecc-8' }).refusal?.code).toBe('UNKNOWN_SLOT');
    expect(applyAction(prep(), { type: 'install', slot: 'dimm:A1', part: 'nope' }).refusal?.code).toBe('UNKNOWN_PART');
  });
  it('requires a CPU under paste and heatsink', () => {
    expect(applyAction(prep(), { type: 'install', slot: 'paste:1', part: 'thermal-paste' }).refusal?.code).toBe('REQUIRES');
    expect(applyAction(prep(), { type: 'install', slot: 'heatsink:1', part: 'hs-1200-std' }).refusal?.code).toBe('REQUIRES');
  });
  it('refuses a heatsink for another socket, cards wider than the slot and OCP in PCIe', () => {
    const b = play(prep('rack-1u'), [{ type: 'install', slot: 'cpu:1', part: 'cpu-4677-12c' }]);
    expect(applyAction(b, { type: 'install', slot: 'heatsink:1', part: 'hs-3647-1u' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep(), { type: 'install', slot: 'pcie:2', part: 'raid-pro-16i' }).ok).toBe(true); // x8 card in x8-mechanical slot
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'pcie:2', part: 'ocp-10g-2p-sfp' }).refusal?.code).toBe('WRONG_KIND');
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'ocp:1', part: 'nic-10g-2p-sfp' }).refusal?.code).toBe('WRONG_KIND');
  });
  it('refuses drive form factors that do not fit', () => {
    expect(applyAction(prep(), { type: 'install', slot: 'bay:1', part: 'ssd-sff-sata-480gb' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'bay:1', part: 'hdd-lff-sata-2tb' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep(), { type: 'install', slot: 'm2:1', part: 'hdd-lff-sata-2tb' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'caddy:1', part: 'caddy-lff' }).refusal?.code).toBe('KEYING');
  });
  it('refuses PSU and fan of another form', () => {
    expect(applyAction(createBuild('rack-1u'), { type: 'install', slot: 'psu:1', part: 'psu-fixed-500-gold' }).refusal?.code).toBe('KEYING');
    expect(applyAction(prep('rack-1u'), { type: 'install', slot: 'fan:1', part: 'fan-60' }).refusal?.code).toBe('KEYING');
  });
  it('hot-swap items need no cover: caddy, drive and PSU on a rack server', () => {
    const b = createBuild('rack-1u');
    expect(applyAction(b, { type: 'install', slot: 'psu:1', part: 'psu-hp-550-plat' }).ok).toBe(true);
    expect(applyAction(b, { type: 'install', slot: 'caddy:1', part: 'caddy-sff' }).ok).toBe(true);
  });
  it('close-cover is blocked by a too-tall heatsink and a full-height card in a low-profile slot', () => {
    const b = play(prep('rack-1u'), [{ type: 'install', slot: 'cpu:1', part: 'cpu-4677-12c' }, { type: 'install', slot: 'heatsink:1', part: 'hs-4677-2u' }]);
    expect(applyAction(b, { type: 'close-cover' }).refusal?.code).toBe('BLOCKED');
    const c = play(prep('rack-1u'), [{ type: 'install', slot: 'pcie:1', part: 'raid-pro-16i' }]);
    const r = applyAction(c, { type: 'close-cover' });
    expect(r.refusal?.code).toBe('BLOCKED');
    expect(r.refusal?.slots).toContain('pcie:1');
  });
  it('removal order: heatsink before CPU, drive before caddy', () => {
    const b = play(prep('rack-1u'), [{ type: 'install', slot: 'cpu:1', part: 'cpu-4677-12c' }, { type: 'install', slot: 'paste:1', part: 'thermal-paste' }, { type: 'install', slot: 'heatsink:1', part: 'hs-4677-1u' }, { type: 'install', slot: 'caddy:1', part: 'caddy-sff' }, { type: 'install', slot: 'bay:1', part: 'ssd-sff-sata-480gb' }]);
    expect(applyAction(b, { type: 'remove', slot: 'cpu:1' }).refusal?.code).toBe('BLOCKED');
    expect(applyAction(b, { type: 'remove', slot: 'caddy:1' }).refusal?.code).toBe('BLOCKED');
    expect(applyAction(b, { type: 'remove', slot: 'dimm:A1' }).refusal?.code).toBe('SLOT_EMPTY');
    const r = applyAction(b, { type: 'remove', slot: 'heatsink:1' });
    expect(r.ok).toBe(true);
    expect(r.build.slots['paste:1']).toBeUndefined();
    expect(r.events.some((e) => e.type === 'paste-spent')).toBe(true);
  });
  it('reseat of a heatsink is refused (the paste is spent)', () => {
    const b = play(prep(), [{ type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' }, { type: 'install', slot: 'heatsink:1', part: 'hs-1200-std' }]);
    expect(applyAction(b, { type: 'reseat', slot: 'heatsink:1' }).refusal?.code).toBe('BLOCKED');
  });
  it('a refusal leaves the build as it was and is logged', () => {
    const b = createBuild('tower-entry');
    const r = applyAction(b, { type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' });
    expect({ ...r.build, log: [], counters: b.counters }).toEqual({ ...b, log: [] });
    expect(r.build.log.at(-1)).toMatchObject({ ok: false, refusal: 'COVER_CLOSED' });
  });
});

describe('possible but wrong: allowed, with consequences', () => {
  it('a UDIMM fits a slot of an RDIMM-only board and is allowed', () => {
    const r = applyAction(prep('rack-1u'), { type: 'install', slot: 'dimm:A1', part: 'dimm-ddr5-udimm-ecc-32' });
    expect(r.ok).toBe(true);
  });
  it('a drive without caddy in a hot-swap bay is allowed but warns', () => {
    const r = applyAction(createBuild('rack-1u'), { type: 'install', slot: 'bay:1', part: 'ssd-sff-sata-480gb' });
    expect(r.ok).toBe(true);
    expect(r.events.some((e) => e.tone === 'warning')).toBe(true);
  });
  it('a NIC in a slot of an absent CPU is allowed (and then not detected)', () => {
    const b = play(prep('rack-1u'), [{ type: 'install', slot: 'pcie:3', part: 'nic-10g-2p-sfp' }]);
    expect(analyze(b).cards[0]?.detected).toBe(false);
  });
});

describe('workplace safety and deterministic damage', () => {
  const dimm = (slot: string): Action => ({ type: 'install', slot, part: 'dimm-ddr4-udimm-ecc-8' });
  it('without the strap, risk accumulates and the 3rd handling damages the handled part', () => {
    let b = play(createBuild('tower-entry'), [{ type: 'open-cover' }]);
    const results = ['dimm:A1', 'dimm:A2', 'dimm:A3'].map((s) => {
      const r = applyAction(b, dimm(s));
      b = r.build;
      return r;
    });
    expect(ESD_THRESHOLD).toBe(3);
    expect(results[0]?.events.some((e) => e.type === 'esd-risk')).toBe(true);
    expect(b.slots['dimm:A1']?.damaged).toBe(false);
    expect(b.slots['dimm:A2']?.damaged).toBe(false);
    expect(b.slots['dimm:A3']?.damaged).toBe(true);
    expect(b.slots['dimm:A3']?.damageCause).toBe('esd');
    expect(b.stats).toMatchObject({ esdViolations: 3, damagedParts: 1 });
    const dmg = results[2]?.events.find((e) => e.type === 'part-damaged');
    expect(dmg?.latent).toBe(true);
  });
  it('with the strap on nothing accumulates', () => {
    const b = play(prep(), [dimm('dimm:A1'), dimm('dimm:A2'), dimm('dimm:A3'), dimm('dimm:A4')]);
    expect(b.stats).toMatchObject({ esdViolations: 0, damagedParts: 0 });
  });
  it('is deterministic: same actions, same state', () => {
    const acts: Action[] = [{ type: 'open-cover' }, dimm('dimm:A1'), dimm('dimm:A2'), dimm('dimm:A3')];
    expect(play(createBuild('tower-entry'), acts)).toEqual(play(createBuild('tower-entry'), acts));
  });
  it('standby power: the 2nd handling with the cord plugged damages the part', () => {
    const b0 = play(u1(), [{ type: 'press-power' }, { type: 'set-esd-strap', on: true }, { type: 'open-cover' }]);
    expect(STANDBY_THRESHOLD).toBe(2);
    const b1 = play(b0, [{ type: 'install', slot: 'dimm:A5', part: 'dimm-ddr5-rdimm-16' }]);
    expect(b1.slots['dimm:A5']?.damaged).toBe(false);
    expect(b1.stats.liveWorkViolations).toBe(1);
    const b2 = play(b1, [{ type: 'install', slot: 'dimm:A6', part: 'dimm-ddr5-rdimm-16' }]);
    expect(b2.slots['dimm:A6']?.damaged).toBe(true);
    expect(b2.slots['dimm:A6']?.damageCause).toBe('live-power');
  });
  it('unplugging first makes the same work safe', () => {
    const b = play(u1(), [{ type: 'press-power' }, { type: 'disconnect-power', slot: 'psu:1' }, { type: 'disconnect-power', slot: 'psu:2' }, { type: 'set-esd-strap', on: true }, { type: 'open-cover' }, { type: 'install', slot: 'dimm:A5', part: 'dimm-ddr5-rdimm-16' }, { type: 'install', slot: 'dimm:A6', part: 'dimm-ddr5-rdimm-16' }]);
    expect(b.stats).toMatchObject({ liveWorkViolations: 0, damagedParts: 0 });
  });
  it('touching a non-hot-plug part while running crashes the server and damages it at once', () => {
    const b0 = play(u1(), [{ type: 'set-esd-strap', on: true }, { type: 'open-cover' }]);
    expect(b0.workplace.powerOn).toBe(true);
    const r = applyAction(b0, { type: 'install', slot: 'dimm:A5', part: 'dimm-ddr5-rdimm-16' });
    expect(r.build.workplace.powerOn).toBe(false);
    expect(r.build.slots['dimm:A5']?.damaged).toBe(true);
    expect(r.events.some((e) => e.type === 'system-crash')).toBe(true);
  });
  it('hot-plug parts (drives in hot-swap bays, PSUs) can be handled live', () => {
    const b = play(u1(), [{ type: 'set-esd-strap', on: true }, { type: 'install', slot: 'caddy:2', part: 'caddy-sff' }]);
    // bay:2 holds a blank in the reference build: remove and put a drive in.
    const r = play(b, [{ type: 'remove', slot: 'bay:2' }, { type: 'install', slot: 'bay:2', part: 'ssd-sff-sata-480gb' }]);
    expect(r.workplace.powerOn).toBe(true);
    expect(r.stats.liveWorkViolations).toBe(0);
  });
  it('removing the only working PSU of a running server powers it off', () => {
    const b = play(u1(), [{ type: 'disconnect-power', slot: 'psu:2' }]);
    expect(b.workplace.powerOn).toBe(true);
    const r = applyAction(b, { type: 'disconnect-power', slot: 'psu:1' });
    expect(r.build.workplace.powerOn).toBe(false);
    expect(r.events.some((e) => e.type === 'power-lost')).toBe(true);
  });
  it('a removed part keeps its damage on the bench and can be reinstalled or discarded', () => {
    const b0 = unsafePlace(prep(), 'dimm:A1', 'dimm-ddr4-udimm-ecc-8', { damaged: true, damageCause: 'esd' });
    const b1 = play(b0, [{ type: 'remove', slot: 'dimm:A1' }]);
    expect(b1.bench).toHaveLength(1);
    const uid = b1.bench[0]?.uid ?? '';
    expect(play(b1, [{ type: 'install-from-bench', slot: 'dimm:A2', uid }]).slots['dimm:A2']?.damaged).toBe(true);
    expect(play(b1, [{ type: 'discard', uid }]).bench).toHaveLength(0);
    expect(applyAction(b1, { type: 'discard', uid: 'x' }).refusal?.code).toBe('NOT_AVAILABLE');
  });
  it('reseat fixes an unseated part', () => {
    const b = unsafePlace(prep(), 'dimm:A1', 'dimm-ddr4-udimm-ecc-8', { seated: false });
    expect(play(b, [{ type: 'reseat', slot: 'dimm:A1' }]).slots['dimm:A1']?.seated).toBe(true);
  });
});

describe('power, cable and OS actions', () => {
  it('press-power does nothing without a cord and a PSU', () => {
    const r = applyAction(createBuild('tower-entry'), { type: 'press-power' });
    expect(r.build.workplace.powerOn).toBe(false);
    expect(r.events[0]?.type).toBe('no-power');
  });
  it('connect-power needs a PSU in the slot', () => {
    expect(applyAction(createBuild('tower-entry'), { type: 'connect-power', slot: 'psu:1' }).refusal?.code).toBe('REQUIRES');
    expect(applyAction(createBuild('tower-entry'), { type: 'connect-power', slot: 'cpu:1' }).refusal?.code).toBe('UNKNOWN_SLOT');
  });
  it('the storage cable needs the cover open and the server off, and a controller as target', () => {
    expect(applyAction(createBuild('tower-entry'), { type: 'connect-storage-cable', to: null }).refusal?.code).toBe('COVER_CLOSED');
    expect(applyAction(prep(), { type: 'connect-storage-cable', to: 'pcie:1' }).refusal?.code).toBe('REQUIRES');
    expect(applyAction(edit(prep(), (d) => void (d.workplace.powerOn = true)), { type: 'connect-storage-cable', to: null }).refusal?.code).toBe('BLOCKED');
  });
  it('install-os only accepts bootable targets', () => {
    expect(applyAction(tower(), { type: 'install-os', target: { kind: 'vd', id: 'vd9' } }).refusal?.code).toBe('NOT_AVAILABLE');
    expect(applyAction(tower(), { type: 'install-os', target: { kind: 'drive', uid: 'nope' } }).ok).toBe(false);
  });
  it('applyActions stops at the first refusal', () => {
    const r = applyActions(createBuild('tower-entry'), [{ type: 'set-esd-strap', on: true }, { type: 'install', slot: 'cpu:1', part: 'cpu-1200-4c' }, { type: 'open-cover' }]);
    expect(r.failedAt).toBe(1);
  });
  it('never mutates its input and every state is JSON-serializable', () => {
    const b = createBuild('tower-entry');
    const snap = JSON.stringify(b);
    const r = applyAction(b, { type: 'open-cover' });
    expect(JSON.stringify(b)).toBe(snap);
    for (const s of [r.build, tower(), u1(), u2()]) expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe('RAID actions', () => {
  const raid = (level: 0 | 1 | 5 | 6 | 10, bays: number[]): Action[] => [{ type: 'raid-create', controller: 'pcie:2', level, drives: bays.map((b) => `bay:${b}`) }];
  const base = () => u2({ cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2, 3, 4, 5].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', os: null });
  it('requires the server to be on', () => {
    const off = edit(base(), (d) => void (d.workplace.powerOn = false));
    expect(applyAction(off, raid(1, [1, 2])[0] as Action).refusal?.code).toBe('REQUIRES');
  });
  it('validates level, drive count and parity of the drive count', () => {
    expect(applyAction(base(), raid(5, [1, 2])[0] as Action).refusal?.reason).toMatch(/al menos 3/);
    expect(applyAction(base(), raid(10, [1, 2, 3, 4, 5])[0] as Action).refusal?.reason).toMatch(/par/);
    expect(applyAction(base(), raid(1, [1, 2, 3])[0] as Action).refusal?.code).toBe('RAID_INVALID');
    const lite = u1({ cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }], drives: [1, 2, 3].map((bay) => ({ bay, part: 'ssd-sff-sata-480gb' })), cable: 'pcie:1', os: null });
    expect(applyAction(lite, { type: 'raid-create', controller: 'pcie:1', level: 5, drives: ['bay:1', 'bay:2', 'bay:3'] }).refusal?.reason).toMatch(/no soporta RAID 5/);
  });
  it('a HBA does not create arrays', () => {
    const b = u2({ cards: [{ slot: 'pcie:2', part: 'hba-8i' }], drives: [1, 2].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', os: null });
    expect(applyAction(b, raid(1, [1, 2])[0] as Action).refusal?.reason).toMatch(/HBA/);
  });
  it('a drive belongs to one array or spare only', () => {
    const b = play(base(), raid(1, [1, 2]));
    expect(applyAction(b, raid(1, [2, 3])[0] as Action).refusal?.code).toBe('RAID_INVALID');
  });
  it('create, hot spare, failure, automatic rebuild, finish and delete', () => {
    let b = play(base(), [...raid(5, [1, 2, 3, 4]), { type: 'raid-hot-spare', controller: 'pcie:2', drive: 'bay:5', on: true }]);
    expect(analyze(b).vds[0]?.state).toBe('optimal');
    expect(analyze(b).drives.find((d) => d.slot === 'bay:5')?.role).toBe('hot-spare');
    // a member dies
    b = edit(b, (d) => void (d.slots['bay:2'] && (d.slots['bay:2'].damaged = true)));
    expect(analyze(b).vds[0]?.state).toBe('degraded');
    // any later action lets the controller notice and start the rebuild on the spare
    const r = applyAction(b, { type: 'set-esd-strap', on: true });
    expect(r.events.some((e) => e.type === 'rebuild-started')).toBe(true);
    expect(analyze(r.build).vds[0]?.state).toBe('rebuilding');
    const done = play(r.build, [{ type: 'raid-finish-rebuild', vd: 'vd0' }]);
    expect(analyze(done).vds[0]?.state).toBe('optimal');
    expect(play(done, [{ type: 'raid-delete', vd: 'vd0' }]).raid.vds).toHaveLength(0);
  });
  it('manual rebuild needs a degraded array and a big enough drive', () => {
    let b = play(base(), raid(1, [1, 2]));
    expect(applyAction(b, { type: 'raid-rebuild', vd: 'vd0', drive: 'bay:3' }).refusal?.reason).toMatch(/optimal/);
    b = edit(b, (d) => void (d.slots['bay:2'] && (d.slots['bay:2'].damaged = true)));
    const small = u2({ cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [{ bay: 1, part: 'hdd-lff-sata-4tb' }, { bay: 2, part: 'hdd-lff-sata-4tb' }, { bay: 3, part: 'hdd-lff-sata-2tb' }], cable: 'pcie:2', os: null });
    let s = play(small, raid(1, [1, 2]));
    s = edit(s, (d) => void (d.slots['bay:2'] && (d.slots['bay:2'].damaged = true)));
    expect(applyAction(s, { type: 'raid-rebuild', vd: 'vd0', drive: 'bay:3' }).refusal?.reason).toMatch(/más pequeño/);
    const ok = play(b, [{ type: 'raid-rebuild', vd: 'vd0', drive: 'bay:3' }]);
    expect(analyze(ok).vds[0]?.state).toBe('rebuilding');
  });
  it('deleting the array that holds the OS clears the OS', () => {
    const b = u2({ cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', raid: [{ controller: 'pcie:2', level: 1, bays: [1, 2] }], os: { vd: 0 } });
    expect(b.os).not.toBeNull();
    const r = applyAction(b, { type: 'raid-delete', vd: 'vd0' });
    expect(r.build.os).toBeNull();
    expect(r.events.some((e) => e.type === 'os-lost')).toBe(true);
  });
});

describe('UI helpers', () => {
  it('canInstall is a dry run of install', () => {
    expect(canInstall(createBuild('tower-entry'), 'cpu:1', 'cpu-1200-4c')?.code).toBe('COVER_CLOSED');
    expect(canInstall(prep(), 'cpu:1', 'cpu-1200-4c')).toBeNull();
  });
  it('partsForSlot lists only parts that fit', () => {
    const ids = partsForSlot(createBuild('rack-1u'), 'dimm:A1').map((p) => p.id);
    expect(ids).toContain('dimm-ddr5-rdimm-16');
    expect(ids).toContain('dimm-ddr5-udimm-ecc-32');
    expect(ids).not.toContain('dimm-ddr4-rdimm-16');
    expect(partsForSlot(createBuild('tower-entry'), 'fan:1').map((p) => p.id)).toEqual(['fan-92']);
    expect(listParts('cpu').length).toBeGreaterThan(5);
  });
  it('drop keeps the reference intact', () => {
    expect(REFERENCE_BLUEPRINTS['rack-1u'].psus).toHaveLength(2);
    expect(drop(tower(), 'cpu:1').slots['cpu:1']).toBeUndefined();
  });
});
