import { describe, expect, it } from 'vitest';
import { assemble } from './blueprint';
import { REFERENCE_BLUEPRINTS } from './procedures';
import { simulatePost } from './post';
import { codes, drop, edit, has, put, tower, u1, u2 } from './testkit';
import { validateBuild } from './validate';
import type { FindingCode } from './types';

/** Each case: a build that must raise the code, and (implicitly) the clean reference builds that must not. */
const clean = [['tower', tower()], ['1u', u1()], ['2u', u2()]] as const;

describe('reference builds are clean', () => {
  for (const [name, b] of clean) {
    it(name, () => {
      expect(validateBuild(b).filter((f) => f.severity !== 'info' && f.code !== 'MEM_SPEED_DOWNCLOCK' && f.code !== 'CARD_BRACKET')).toEqual([]);
    });
  }
});

const raidTower = (level: 1 | 5, part = 'hdd-lff-sata-2tb', n = 3, card = 'raid-mid-8i') =>
  tower({
    cards: [{ slot: 'pcie:1', part: card }],
    drives: Array.from({ length: n }, (_, i) => ({ bay: i + 1, part })),
    cable: 'pcie:1',
    raid: [{ controller: 'pcie:1', level, bays: Array.from({ length: n }, (_, i) => i + 1) }],
    os: { vd: 0 },
  });

const u1x2 = (over = {}) =>
  u1({
    cpus: ['cpu-4677-12c', 'cpu-4677-12c'],
    dimms: [{ part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 }, { part: 'dimm-ddr5-rdimm-32', cpu: 2, count: 4 }],
    cards: [{ slot: 'ocp:1', part: 'ocp-10g-2p-sfp' }],
    ...over,
  });

const cases: [FindingCode, () => ReturnType<typeof tower>][] = [
  ['CPU1_MISSING', () => drop(tower(), 'cpu:1')],
  ['CPU2_WITHOUT_CPU1', () => put(drop(u1(), 'cpu:1'), 'cpu:2', 'cpu-4677-12c')],
  ['CPU_SOCKET_MISMATCH', () => put(tower(), 'cpu:1', 'cpu-3647-10c')],
  ['CPU_UNSUPPORTED_FAMILY', () => put(tower(), 'cpu:1', 'cpu-1200-w6c')],
  ['CPU_MIXED_MODELS', () => u1x2({ cpus: ['cpu-4677-12c', 'cpu-4677-24c'] })],
  ['HEATSINK_MISSING', () => drop(tower(), 'heatsink:1')],
  ['HEATSINK_UNDERRATED', () => tower({ cpus: ['cpu-1200-8c'] })],
  ['HEATSINK_TOO_TALL', () => put(u1(), 'heatsink:1', 'hs-4677-2u')],
  ['THERMAL_PASTE_MISSING', () => drop(tower(), 'paste:1')],
  ['FANS_BELOW_MINIMUM', () => drop(tower(), 'fan:1', 'fan:2')],
  ['SHROUD_MISSING', () => drop(u1(), 'shroud:1')],
  ['MEM_NONE', () => drop(tower(), 'dimm:A1', 'dimm:A2')],
  ['MEM_NO_CPU', () => put(u1(), 'dimm:B1', 'dimm-ddr5-rdimm-16')],
  ['MEM_CPU_NO_DIMMS', () => u1x2({ dimms: [{ part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 }] })],
  ['MEM_TYPE_UNSUPPORTED', () => put(tower(), 'dimm:A1', 'dimm-ddr4-rdimm-16')],
  ['MEM_MIXED_TYPES', () => put(u2(), 'dimm:A7', 'dimm-ddr4-lrdimm-64')],
  ['MEM_NON_ECC', () => put(tower(), 'dimm:A1', 'dimm-ddr4-udimm-16')],
  ['MEM_DIMM_TOO_LARGE', () => put(u1(), 'dimm:A1', 'dimm-ddr5-rdimm-128')],
  ['MEM_ORDER', () => drop(u1(), 'dimm:A1')],
  ['MEM_UNBALANCED', () => drop(u1(), 'dimm:A4')],
  ['MEM_CPU_ASYMMETRIC', () => u1x2({ dimms: [{ part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 }, { part: 'dimm-ddr5-rdimm-32', cpu: 2, count: 2 }] })],
  ['MEM_SPEED_DOWNCLOCK', () => u1()],
  ['CARD_NO_CPU', () => put(u1(), 'pcie:3', 'nic-10g-2p-sfp')],
  ['CARD_TOO_TALL', () => put(u1(), 'pcie:1', 'raid-pro-16i')],
  ['CARD_BRACKET', () => put(tower(), 'pcie:1', 'nic-1g-4p-rj45')],
  ['CARD_LINK_REDUCED', () => put(tower(), 'pcie:2', 'raid-mid-8i')],
  ['CONTROLLER_UNUSED', () => put(tower(), 'pcie:1', 'raid-entry-4i')],
  ['STORAGE_CABLE_MISSING', () => edit(tower(), (d) => void (d.storageCable = null))],
  ['DRIVE_SAS_ON_SATA', () => put(tower(), 'bay:2', 'hdd-lff-sas-8tb')],
  ['DRIVE_NVME_NO_BAY', () => put(put(u1(), 'caddy:2', 'caddy-sff'), 'bay:2', 'ssd-u2-nvme-1600gb')],
  ['M2_INTERFACE_UNSUPPORTED', () => put(u1(), 'm2:1', 'ssd-m2-sata-240gb')],
  ['DRIVE_NO_CADDY', () => drop(u1(), 'caddy:1')],
  ['DRIVE_NO_PORT', () => u1({ cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }], drives: [{ bay: 5, part: 'ssd-sff-sata-480gb' }], cable: 'pcie:1', os: null })],
  ['BAY_NO_BLANK', () => drop(u1(), 'bay:2')],
  ['DRIVES_UNCONFIGURED', () => tower({ cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }], cable: 'pcie:1', os: null })],
  ['NO_BOOT_DEVICE', () => edit(drop(tower(), 'bay:1'), (d) => void (d.os = null))],
  ['OS_VOLUME_MISSING', () => drop(tower(), 'bay:1')],
  ['RAID_INVALID_LAYOUT', () => edit(raidTower(5), (d) => void d.raid.vds[0]?.members.splice(2))],
  ['RAID_VD_DEGRADED', () => put(raidTower(5), 'bay:3', 'hdd-lff-sata-2tb', { damaged: true, damageCause: 'wear' })],
  ['RAID_VD_REBUILDING', () => edit(raidTower(5), (d) => void ((d.raid.vds[0]?.members[2] as { state: string }).state = 'rebuilding'))],
  ['RAID_VD_FAILED', () => drop(raidTower(5), 'bay:2', 'bay:3')],
  ['RAID_VD_FOREIGN', () => put(raidTower(5), 'pcie:1', 'raid-mid-8i')],
  ['RAID_VD_OFFLINE', () => put(raidTower(5), 'pcie:1', 'hba-8i')],
  ['RAID_MIXED_SIZES', () => tower({ cards: [{ slot: 'pcie:1', part: 'raid-entry-4i' }], drives: [{ bay: 1, part: 'hdd-lff-sata-2tb' }, { bay: 2, part: 'hdd-lff-sata-4tb' }], cable: 'pcie:1', raid: [{ controller: 'pcie:1', level: 1, bays: [1, 2] }], os: { vd: 0 } })],
  ['RAID_MIXED_MEDIA', () => u2({ cards: [{ slot: 'pcie:2', part: 'raid-entry-4i' }], drives: [{ bay: 1, part: 'hdd-lff-sata-2tb' }, { bay: 2, part: 'ssd-sff-sata-480gb' }], cable: 'pcie:2', raid: [{ controller: 'pcie:2', level: 1, bays: [1, 2] }], os: { vd: 0 } })],
  ['RAID_NO_CACHE_PROTECTION', () => raidTower(5)],
  ['RAID5_LARGE_DRIVES', () => raidTower(5, 'hdd-lff-sata-4tb')],
  ['RAID_HOT_SPARE_TOO_SMALL', () => edit(put(raidTower(1, 'hdd-lff-sata-4tb', 2, 'raid-entry-4i'), 'bay:3', 'hdd-lff-sata-2tb'), (d) => {
    const uid = d.slots['bay:3']?.uid ?? '';
    d.raid.hotSpares.push({ controllerUid: d.raid.vds[0]?.controllerUid ?? '', uid });
  })],
  ['PSU_MISSING', () => drop(tower(), 'psu:1')],
  ['POWER_CORD_DISCONNECTED', () => edit(tower(), (d) => void (d.workplace.cords = []))],
  ['PSU_UNDERSIZED', () => drop(u1x2({ cpus: ['cpu-4677-24c', 'cpu-4677-24c'] }), 'psu:2')],
  ['PSU_LOW_MARGIN', () => u1x2()],
  ['PSU_NO_REDUNDANCY', () => drop(u1(), 'psu:2')],
  ['PSU_REDUNDANCY_INSUFFICIENT', () => u1x2({ cpus: ['cpu-4677-24c', 'cpu-4677-24c'] })],
  ['PSU_MISMATCH', () => put(u1(), 'psu:2', 'psu-hp-800-plat')],
  ['PSU_EXCEEDS_PLATFORM', () => put(u1(), 'psu:1', 'psu-hp-1600-tit')],
  ['PSU_BAY_NO_BLANK', () => drop(u1(), 'psu:2')],
  ['COVER_OPEN_RUNNING', () => edit(tower(), (d) => void (d.workplace.coverOpen = true))],
  ['STANDBY_POWER_COVER_OPEN', () => edit(tower(), (d) => { d.workplace.coverOpen = true; d.workplace.powerOn = false; })],
  ['COVER_OPEN', () => edit(tower(), (d) => { d.workplace.coverOpen = true; d.workplace.powerOn = false; d.workplace.cords = []; })],
  ['ESD_STRAP_OFF', () => edit(tower(), (d) => { d.workplace.coverOpen = true; d.workplace.esdStrap = false; })],
  ['PART_UNSEATED', () => put(tower(), 'dimm:A2', 'dimm-ddr4-udimm-ecc-16', { seated: false })],
  ['PART_DAMAGED', () => put(tower(), 'dimm:A2', 'dimm-ddr4-udimm-ecc-16', { damaged: true, damageCause: 'esd' })],
];

describe('validateBuild: every rule fires on its scenario', () => {
  for (const [code, make] of cases) {
    it(code, () => {
      const f = validateBuild(make());
      const hit = f.find((x) => x.code === code);
      expect(hit, `${code} not raised; got ${f.map((x) => x.code).join(', ')}`).toBeDefined();
      expect(hit?.title.length).toBeGreaterThan(3);
      expect(hit?.why.length).toBeGreaterThan(10);
      expect(hit?.fix.length).toBeGreaterThan(3);
    });
  }
  it('covers every FindingCode (except those needing no scenario)', () => {
    const covered = new Set(cases.map(([c]) => c));
    // Compile-time list lives in types.ts; this guards against adding a code without a test.
    const all: FindingCode[] = ['CPU1_MISSING','CPU2_WITHOUT_CPU1','CPU_SOCKET_MISMATCH','CPU_UNSUPPORTED_FAMILY','CPU_MIXED_MODELS','HEATSINK_MISSING','HEATSINK_UNDERRATED','HEATSINK_TOO_TALL','THERMAL_PASTE_MISSING','FANS_BELOW_MINIMUM','SHROUD_MISSING','MEM_NONE','MEM_NO_CPU','MEM_CPU_NO_DIMMS','MEM_TYPE_UNSUPPORTED','MEM_MIXED_TYPES','MEM_NON_ECC','MEM_DIMM_TOO_LARGE','MEM_ORDER','MEM_UNBALANCED','MEM_CPU_ASYMMETRIC','MEM_SPEED_DOWNCLOCK','CARD_NO_CPU','CARD_TOO_TALL','CARD_BRACKET','CARD_LINK_REDUCED','CONTROLLER_UNUSED','STORAGE_CABLE_MISSING','DRIVE_SAS_ON_SATA','DRIVE_NVME_NO_BAY','M2_INTERFACE_UNSUPPORTED','DRIVE_NO_CADDY','DRIVE_NO_PORT','BAY_NO_BLANK','DRIVES_UNCONFIGURED','NO_BOOT_DEVICE','OS_VOLUME_MISSING','RAID_INVALID_LAYOUT','RAID_VD_DEGRADED','RAID_VD_REBUILDING','RAID_VD_FAILED','RAID_VD_FOREIGN','RAID_VD_OFFLINE','RAID_MIXED_SIZES','RAID_MIXED_MEDIA','RAID_NO_CACHE_PROTECTION','RAID5_LARGE_DRIVES','RAID_HOT_SPARE_TOO_SMALL','PSU_MISSING','POWER_CORD_DISCONNECTED','PSU_UNDERSIZED','PSU_LOW_MARGIN','PSU_NO_REDUNDANCY','PSU_REDUNDANCY_INSUFFICIENT','PSU_MISMATCH','PSU_EXCEEDS_PLATFORM','PSU_BAY_NO_BLANK','COVER_OPEN','COVER_OPEN_RUNNING','STANDBY_POWER_COVER_OPEN','ESD_STRAP_OFF','PART_UNSEATED','PART_DAMAGED'];
    expect(all.filter((c) => !covered.has(c))).toEqual([]);
  });
});

describe('negatives (rules do not fire on a correct build)', () => {
  it('correct builds do not raise the physical-fault codes', () => {
    const bad: FindingCode[] = ['CPU1_MISSING', 'HEATSINK_MISSING', 'THERMAL_PASTE_MISSING', 'FANS_BELOW_MINIMUM', 'MEM_NONE', 'MEM_ORDER', 'MEM_UNBALANCED', 'PSU_UNDERSIZED', 'PSU_LOW_MARGIN', 'PART_UNSEATED', 'PART_DAMAGED', 'NO_BOOT_DEVICE', 'BAY_NO_BLANK', 'COVER_OPEN_RUNNING'];
    for (const [, b] of clean) for (const c of bad) expect(has(b, c), c).toBe(false);
  });
  it('one fan fewer than the maximum but above the minimum is fine', () => {
    expect(has(drop(tower(), 'fan:2'), 'FANS_BELOW_MINIMUM')).toBe(false);
    expect(has(drop(u1(), 'fan:7'), 'FANS_BELOW_MINIMUM')).toBe(false); // 6 of 7, minimum 5 for one CPU
    expect(has(drop(u1(), 'fan:5', 'fan:6', 'fan:7'), 'FANS_BELOW_MINIMUM')).toBe(true);
  });
  it('a heatsink rated exactly at the TDP is accepted', () => {
    expect(has(u1({ cpus: ['cpu-4677-24c'] }), 'HEATSINK_UNDERRATED')).toBe(false); // 185 W on a 185 W heatsink
  });
  it('a recommended population on both CPUs raises neither balance nor asymmetry', () => {
    const b = u1x2();
    for (const c of ['MEM_UNBALANCED', 'MEM_ORDER', 'MEM_CPU_ASYMMETRIC', 'MEM_CPU_NO_DIMMS'] as FindingCode[]) expect(has(b, c), c).toBe(false);
  });
  it('two identical PSUs are not a mismatch', () => expect(has(u1(), 'PSU_MISMATCH')).toBe(false));
  it('SAS drives are fine behind a SAS-capable controller', () => {
    const b = u2({ cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [{ bay: 1, part: 'hdd-lff-sas-8tb' }], cable: 'pcie:2', os: null });
    expect(has(b, 'DRIVE_SAS_ON_SATA')).toBe(false);
    expect(has(b, 'DRIVE_NO_PORT')).toBe(false);
  });
  it('the SAS expander of the 2U lets a 4-port controller reach bay 9', () => {
    const b = u2({ cards: [{ slot: 'pcie:2', part: 'raid-entry-4i' }], drives: [{ bay: 9, part: 'hdd-lff-sata-2tb' }], cable: 'pcie:2', os: null });
    expect(has(b, 'DRIVE_NO_PORT')).toBe(false);
  });
  it('NVMe in an NVMe bay with a caddy is fine', () => {
    const b = u1({ drives: [{ bay: 5, part: 'ssd-u2-nvme-1600gb' }] });
    expect(has(b, 'DRIVE_NVME_NO_BAY')).toBe(false);
    expect(has(b, 'DRIVE_NO_CADDY')).toBe(false);
  });
  it('RAID 6 on a flash-backed controller has no cache warning', () => {
    const b = assemble({ ...REFERENCE_BLUEPRINTS['rack-2u'], cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2, 3, 4].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', raid: [{ controller: 'pcie:2', level: 6, bays: [1, 2, 3, 4] }], os: { vd: 0 } });
    expect(has(b, 'RAID_NO_CACHE_PROTECTION')).toBe(false);
    expect(has(b, 'RAID_VD_DEGRADED')).toBe(false);
  });
});

describe('findings are consistent with POST', () => {
  it('the diagnosis of POST is always one of the findings and matches its effect', () => {
    for (const [code, make] of cases) {
      const b = make();
      const f = validateBuild(b);
      const p = simulatePost(b);
      if (p.diagnosis) {
        const found = f.find((x) => x.code === p.diagnosis?.code);
        expect(found, code).toBeDefined();
        expect(found?.effect).not.toBe('none');
      }
      const worst = f.filter((x) => x.severity !== 'info').reduce((m, x) => Math.max(m, ['none', 'degraded', 'halt', 'no-post', 'no-power'].indexOf(x.effect)), 0);
      if (worst >= 4) expect(p.outcome).toBe('no-power');
      else if (worst === 3) expect(p.outcome).toBe('no-post');
      else if (worst === 2) expect(p.outcome).toBe('halted');
    }
  });
});
