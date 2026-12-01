import { describe, expect, it } from 'vitest';
import { simulatePost, symptomsOf } from './post';
import { drop, edit, put, tower, u1, u2 } from './testkit';
import { assemble } from './blueprint';
import { REFERENCE_BLUEPRINTS } from './procedures';
import type { BuildState, FindingCode, PostOutcome } from './types';

const outcome = (b: BuildState): PostOutcome => simulatePost(b).outcome;

describe('simulatePost outcomes', () => {
  it('reference builds boot clean with a timed, ordered sequence and a full inventory', () => {
    const p = simulatePost(tower());
    expect(p.outcome).toBe('booted-clean');
    expect(p.diagnosis).toBeNull();
    expect(p.lines.every((l, i) => i === 0 || l.atMs >= (p.lines[i - 1]?.atMs ?? 0))).toBe(true);
    expect(p.lines.some((l) => /Memory: 32 GB usable at 3200 MT\/s, ECC enabled/.test(l.text))).toBe(true);
    expect(p.inventory.cpus).toHaveLength(1);
    expect(p.inventory.memory).toMatchObject({ installedGb: 32, usableGb: 32, speedMhz: 3200, ecc: true });
    expect(p.inventory.nics[0]?.slot).toBe('onboard');
    expect(p.inventory.controllers.find((c) => c.id === 'onboard-sata')?.drives).toHaveLength(1);
    expect(p.inventory.bootDevice?.capacityGb).toBe(4000);
    expect(p.leds.find((l) => l.target === 'system-health')).toMatchObject({ color: 'green', blink: false });
    expect(p.durationMs).toBeGreaterThan(p.lines.at(-1)?.atMs ?? 0);
    expect(p.beep).toBeNull();
  });
  it('firmware lines are English, the meaning of LEDs is Spanish', () => {
    const p = simulatePost(u1());
    expect(p.lines.some((l) => l.text.startsWith('CPU1:'))).toBe(true);
    expect(p.leds[0]?.meaning).toMatch(/[Ee]ncendido|energía/);
  });
  it('lists the downclock: 4800 MT/s DIMMs behind a CPU limited to 4000', () => {
    expect(simulatePost(u1()).inventory.memory.speedMhz).toBe(4000);
  });

  const noPower: [string, BuildState][] = [
    ['no cord', edit(tower(), (d) => void (d.workplace.cords = []))],
    ['no PSU', drop(tower(), 'psu:1')],
    ['only PSU dead', put(tower(), 'psu:1', 'psu-fixed-300-bronze', { damaged: true })],
    ['only PSU with cord is unseated', edit(put(u1(), 'psu:1', 'psu-hp-550-plat', { seated: false }), (d) => void (d.workplace.cords = ['psu:1'])), ],
  ];
  for (const [name, b] of noPower) {
    it(`no-power: ${name}`, () => {
      const p = simulatePost(b);
      expect(p.outcome).toBe('no-power');
      expect(p.leds.find((l) => l.target === 'system-power')?.color).toBe('off');
      expect(p.inventory.cpus).toEqual([]);
      expect(p.lines.every((l) => l.source === 'bmc')).toBe(true);
    });
  }

  const noPost: [string, BuildState, FindingCode][] = [
    ['no CPU 1', drop(tower(), 'cpu:1', 'heatsink:1', 'paste:1'), 'CPU1_MISSING'],
    ['CPU of another socket', put(tower(), 'cpu:1', 'cpu-3647-10c'), 'CPU_SOCKET_MISMATCH'],
    ['no memory', drop(tower(), 'dimm:A1', 'dimm:A2'), 'MEM_NONE'],
    ['unseated only DIMM', put(drop(tower(), 'dimm:A2'), 'dimm:A1', 'dimm-ddr4-udimm-ecc-16', { seated: false }), 'PART_UNSEATED'],
    ['wrong DIMM type', put(u1(), 'dimm:A5', 'dimm-ddr5-udimm-ecc-32'), 'MEM_TYPE_UNSUPPORTED'],
    ['mixed RDIMM and LRDIMM', put(u2(), 'dimm:A7', 'dimm-ddr4-lrdimm-64'), 'MEM_MIXED_TYPES'],
  ];
  for (const [name, b, code] of noPost) {
    it(`no-post: ${name}`, () => {
      const p = simulatePost(b);
      expect(p.outcome).toBe('no-post');
      expect(p.causes).toContain(code);
      expect(p.diagnosis).not.toBeNull();
      expect(p.lines.every((l) => l.source === 'bmc')).toBe(true); // no video
      expect(p.leds.find((l) => l.target === 'system-health')).toMatchObject({ color: 'amber', blink: false });
    });
  }
  it('tower: beep codes follow the failed stage; racks stay silent', () => {
    expect(simulatePost(drop(tower(), 'dimm:A1', 'dimm:A2')).beep?.pattern).toBe('1 largo + 3 cortos');
    expect(simulatePost(drop(tower(), 'cpu:1', 'heatsink:1', 'paste:1')).beep?.pattern).toBe('5 cortos');
    expect(simulatePost(drop(u1(), 'dimm:A1', 'dimm:A2', 'dimm:A3', 'dimm:A4')).beep).toBeNull();
  });

  const halted: [string, BuildState, FindingCode][] = [
    ['missing heatsink', drop(u1(), 'heatsink:1', 'paste:1'), 'HEATSINK_MISSING'],
    ['heatsink without contact', put(u1(), 'heatsink:1', 'hs-4677-1u', { seated: false }), 'PART_UNSEATED'],
    ['too few fans', drop(u1(), 'fan:1', 'fan:2', 'fan:3'), 'FANS_BELOW_MINIMUM'],
    ['mixed CPU models', assemble({ ...REFERENCE_BLUEPRINTS['rack-1u'], cpus: ['cpu-4677-12c', 'cpu-4677-24c'], dimms: [{ part: 'dimm-ddr5-rdimm-16', cpu: 1, count: 4 }, { part: 'dimm-ddr5-rdimm-16', cpu: 2, count: 4 }] }), 'CPU_MIXED_MODELS'],
    ['no boot device', edit(drop(tower(), 'bay:1'), (d) => void (d.os = null)), 'NO_BOOT_DEVICE'],
    ['OS volume gone', drop(tower(), 'bay:1'), 'OS_VOLUME_MISSING'],
  ];
  for (const [name, b, code] of halted) {
    it(`halted: ${name}`, () => {
      const p = simulatePost(b);
      expect(p.outcome).toBe('halted');
      expect(p.causes).toContain(code);
      expect(p.lines.at(-1)?.text).toBe('System halted.');
      expect(p.lines.some((l) => l.source === 'screen')).toBe(true); // video works up to the halt
      expect(p.inventory.bootDevice).toBeNull();
    });
  }
  it('the halt stops the sequence at its stage', () => {
    const p = simulatePost(drop(u1(), 'heatsink:1', 'paste:1'));
    expect(p.lines.some((l) => l.stage === 'storage')).toBe(false);
    expect(p.lines.some((l) => l.stage === 'memory')).toBe(true);
    expect(p.inventory.controllers).toEqual([]);
  });

  const warnings: [string, BuildState, FindingCode][] = [
    ['one of two PSUs dead', put(u1(), 'psu:2', 'psu-hp-550-plat', { damaged: true }), 'PSU_NO_REDUNDANCY'],
    ['one DIMM dead of four', put(u1(), 'dimm:A4', 'dimm-ddr5-rdimm-16', { damaged: true }), 'PART_DAMAGED'],
    ['NIC in the slot of an absent CPU', put(u1(), 'pcie:3', 'nic-10g-2p-sfp'), 'CARD_NO_CPU'],
    ['data drive without caddy', drop(u1({ drives: [{ bay: 1, part: 'ssd-sff-sata-480gb' }, { bay: 2, part: 'ssd-sff-sata-480gb' }] }), 'caddy:2'), 'DRIVE_NO_CADDY'],
    ['SAS drive on SATA ports', put(tower(), 'bay:2', 'hdd-lff-sas-8tb'), 'DRIVE_SAS_ON_SATA'],
    ['missing thermal paste', drop(tower(), 'paste:1'), 'THERMAL_PASTE_MISSING'],
    ['cover open while running', edit(tower(), (d) => void (d.workplace.coverOpen = true)), 'COVER_OPEN_RUNNING'],
  ];
  for (const [name, b, code] of warnings) {
    it(`booted-warnings: ${name}`, () => {
      const p = simulatePost(b);
      expect(p.outcome).toBe('booted-warnings');
      expect(p.leds.find((l) => l.target === 'system-health')).toMatchObject({ color: 'amber', blink: true });
      expect(p.lines.some((l) => l.code === code)).toBe(true);
    });
  }
  it('best-practice warnings that firmware cannot see leave the POST clean', () => {
    const b = drop(u1(), 'dimm:A4'); // unbalanced memory: wasteful but silent
    expect(outcome(b)).toBe('booted-clean');
  });
  it('undetected parts are listed with a reason; memory installed vs usable shows the difference', () => {
    const p = simulatePost(put(u1(), 'dimm:A4', 'dimm-ddr5-rdimm-16', { damaged: true }));
    expect(p.undetected).toEqual([{ slot: 'dimm:A4', partId: 'dimm-ddr5-rdimm-16', reason: 'Dañado.' }]);
    expect(p.inventory.memory.installedGb).toBe(64);
    expect(p.inventory.memory.usableGb).toBe(48);
  });
  it('LEDs: per-slot amber on the faulty PSU, green on the good one', () => {
    const p = simulatePost(put(u1(), 'psu:2', 'psu-hp-550-plat', { damaged: true }));
    expect(p.leds.find((l) => l.target === 'psu:2')?.color).toBe('amber');
    expect(p.leds.find((l) => l.target === 'psu:1')?.color).toBe('green');
  });
  it('RAID states appear in the inventory', () => {
    const b = assemble({ ...REFERENCE_BLUEPRINTS['rack-2u'], cards: [{ slot: 'pcie:2', part: 'raid-pro-8i' }], drives: [1, 2, 3].map((bay) => ({ bay, part: 'hdd-lff-sata-2tb' })), cable: 'pcie:2', raid: [{ controller: 'pcie:2', level: 5, bays: [1, 2, 3] }], os: { vd: 0 } });
    const inv = simulatePost(b).inventory;
    const ctrl = inv.controllers.find((c) => c.id === 'pcie:2');
    expect(ctrl?.mode).toBe('RAID');
    expect(ctrl?.virtualDisks[0]).toMatchObject({ level: 5, usableGb: 4000, state: 'optimal' });
    const sick = simulatePost(put(b, 'bay:2', 'hdd-lff-sata-2tb', { damaged: true }));
    expect(sick.outcome).toBe('booted-warnings');
    expect(sick.inventory.controllers.find((c) => c.id === 'pcie:2')?.virtualDisks[0]?.state).toBe('degraded');
  });
  it('symptoms hide finding codes', () => {
    const s = symptomsOf(drop(u1(), 'dimm:A1', 'dimm:A2', 'dimm:A3', 'dimm:A4'));
    expect(JSON.stringify(s)).not.toMatch(/MEM_NONE/);
    expect(s.outcome).toBe('no-post');
    expect(s.screen).toEqual([]);
    expect(s.bmcLog.length).toBeGreaterThan(0);
  });
});
