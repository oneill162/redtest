import { describe, expect, it } from 'vitest';
import { play } from './actions';
import { createBuild } from './build';
import { getProcedure, listProcedures, procedureProgress, referenceActions } from './procedures';
import { WORK_ORDERS, getWorkOrder, orderCost, solveWorkOrder, validateWorkOrder } from './workOrders';
import type { Action, BuildState } from './types';
import { applyAction } from './actions';
import { simulatePost, symptomsOf } from './post';
import { analyze } from './analysis';
import { DIAGNOSTICS, diagnosticHint, getDiagnostic } from './diagnostics';
import { validateBuild } from './validate';

describe('guided procedures', () => {
  for (const proc of listProcedures()) {
    it(`${proc.id}: nothing done on a bare chassis, everything after the reference actions`, () => {
      const bare = createBuild(proc.platformId);
      const p0 = procedureProgress(proc, bare);
      expect(p0.completed).toBe(false);
      expect(p0.steps.filter((s) => s.done).map((s) => s.id)).toEqual([]);
      const done = play(bare, referenceActions(proc.platformId));
      const p1 = procedureProgress(proc, done);
      expect(p1.steps.filter((s) => !s.done).map((s) => s.id)).toEqual([]);
      expect(p1.completed).toBe(true);
    });
  }
  it('advances step by step', () => {
    const proc = getProcedure('tower-entry');
    let b = createBuild('tower-entry');
    const seen: number[] = [];
    for (const a of referenceActions('tower-entry')) {
      b = play(b, [a]);
      const cur = procedureProgress(proc, b).currentIndex;
      if (cur !== null) seen.push(cur);
    }
    expect(seen.every((v, i) => i === 0 || v >= (seen[i - 1] ?? 0))).toBe(true);
  });
});


// ---------------------------------------------------------------------------------------------
// Work orders
// ---------------------------------------------------------------------------------------------

const orderOf = (id: string) => getWorkOrder(id) as NonNullable<ReturnType<typeof getWorkOrder>>;
const unmet = (id: string, b: BuildState): string[] => validateWorkOrder(orderOf(id), b).items.filter((i) => !i.met).map((i) => i.id);

/**
 * Plays a transformed copy of the reference solution. Part uids shift when actions are removed, so an install-os that
 * targets a drive or a card by uid is re-resolved against the machine that was actually built (same kind of target).
 */
function rebuild(id: string, transform: (actions: Action[]) => Action[]): BuildState {
  const o = orderOf(id);
  const acts = transform(o.solution());
  const osAct = acts.find((a) => a.type === 'install-os' && a.target.kind !== 'vd');
  let b = play(o.start(), acts.filter((a) => a !== osAct));
  if (osAct && osAct.type === 'install-os') {
    const c = analyze(b).bootCandidates.find((x) => x.ref.kind === osAct.target.kind);
    if (c) b = play(b, [{ type: 'install-os', target: c.ref }]);
  }
  return b;
}
/** Replaces the first action matching `match` with `repl` and removes every other match. */
const variant = (id: string, match: (a: Action) => boolean, repl: Action[] = []): BuildState =>
  rebuild(id, (acts) => {
    const first = acts.findIndex(match);
    return acts.flatMap((a, i) => [...(i === first ? repl : []), ...(match(a) ? [] : [a])]);
  });
const isRaid = (a: Action): boolean => a.type.startsWith('raid-');
const isOs = (a: Action): boolean => a.type === 'install-os';
const inst = (re: RegExp) => (a: Action): boolean => a.type === 'install' && re.test(a.slot);
const instPart = (part: string) => (a: Action): boolean => a.type === 'install' && a.part === part;
const power2 = (a: Action): boolean => (a.type === 'install' || a.type === 'connect-power') && a.slot === 'psu:2';

describe('work orders', () => {
  it('there are at least 8, with graded difficulty and Spanish briefs', () => {
    expect(WORK_ORDERS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(WORK_ORDERS.map((o) => o.difficulty)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(WORK_ORDERS.map((o) => o.id)).size).toBe(WORK_ORDERS.length);
    for (const o of WORK_ORDERS) {
      expect(o.brief.length).toBeGreaterThan(40);
      expect(o.constraints.length).toBeGreaterThan(1);
      expect(o.budget).toBeGreaterThan(0);
    }
  });
  for (const o of WORK_ORDERS) {
    it(`${o.id}: the reference solution passes with score 100 and within budget`, () => {
      const b = solveWorkOrder(o);
      const r = validateWorkOrder(o, b);
      expect(r.items.filter((i) => !i.met).map((i) => `${i.id}: ${i.detail}`)).toEqual([]);
      expect(r.passed).toBe(true);
      expect(r.score).toBe(100);
      expect(r.cost).toBe(orderCost(o, b));
      expect(r.cost).toBeLessThanOrEqual(o.budget);
      expect(r.cost / o.budget).toBeGreaterThan(0.6); // the budget is tight, not decorative
    });
    it(`${o.id}: the starting machine does not pass, and every item explains itself`, () => {
      const r = validateWorkOrder(o, o.start());
      expect(r.passed).toBe(false);
      for (const i of r.items) {
        expect(i.why.length).toBeGreaterThan(10);
        expect(i.detail.length).toBeGreaterThan(0);
      }
    });
  }

  it('servidor-red-minimo: HDD instead of SSD, no OS and non-ECC memory fail for those reasons', () => {
    const hdd = variant('servidor-red-minimo', (a) => inst(/^m2:1$/)(a) || isOs(a), [{ type: 'install', slot: 'bay:1', part: 'hdd-lff-sata-2tb' }]);
    expect(unmet('servidor-red-minimo', hdd)).toEqual(expect.arrayContaining(['os']));
    expect(unmet('servidor-red-minimo', variant('servidor-red-minimo', isOs))).toEqual(['os']);
    const nonEcc = variant('servidor-red-minimo', inst(/^dimm:/), [{ type: 'install', slot: 'dimm:A1', part: 'dimm-ddr4-udimm-16' }, { type: 'install', slot: 'dimm:A2', part: 'dimm-ddr4-udimm-16' }]);
    expect(unmet('servidor-red-minimo', nonEcc)).toContain('memory-ecc');
  });
  it('servidor-red-minimo: a pricier build fails only the budget', () => {
    const o = orderOf('servidor-red-minimo');
    const b = rebuild('servidor-red-minimo', (acts) => acts.map((a): Action => (a.type === 'install' && a.part === 'cpu-1200-4c' ? { ...a, part: 'cpu-1200-8c' } : a.type === 'install' && a.part === 'hs-1200-std' ? { ...a, part: 'hs-1200-perf' } : a.type === 'install' && a.part === 'psu-fixed-300-bronze' ? { ...a, part: 'psu-fixed-500-gold' } : a.type === 'install' && a.part === 'ssd-m2-nvme-480gb' ? { ...a, part: 'ssd-m2-nvme-960gb' } : a)));
    expect(unmet('servidor-red-minimo', b)).toEqual(['budget']);
    expect(validateWorkOrder(o, b).passed).toBe(false);
  });
  it('oficina-archivos: RAID 0, no RAID, non-ECC and a missing controller fail for their reasons', () => {
    const raid0 = variant('oficina-archivos', (a) => isRaid(a) || isOs(a), [{ type: 'raid-create', controller: 'pcie:1', level: 0, drives: ['bay:1', 'bay:2'] }, { type: 'install-os', target: { kind: 'vd', id: 'vd0' } }]);
    expect(unmet('oficina-archivos', raid0)).toContain('raid');
    const none = variant('oficina-archivos', (a) => isRaid(a) || isOs(a));
    expect(unmet('oficina-archivos', none)).toEqual(expect.arrayContaining(['raid', 'os-on-vd']));
    const nonEcc = variant('oficina-archivos', inst(/^dimm:/), [{ type: 'install', slot: 'dimm:A1', part: 'dimm-ddr4-udimm-16' }, { type: 'install', slot: 'dimm:A2', part: 'dimm-ddr4-udimm-16' }]);
    expect(unmet('oficina-archivos', nonEcc)).toContain('memory-ecc');
    const noCard = variant('oficina-archivos', (a) => isRaid(a) || isOs(a) || inst(/^pcie:1$/)(a) || a.type === 'connect-storage-cable');
    expect(unmet('oficina-archivos', noCard)).toContain('raid');
  });
  it('sucursal-dc: one PSU fails redundancy; RAID 0 fails the mirror; cover open fails delivery', () => {
    expect(unmet('sucursal-dc', variant('sucursal-dc', power2))).toContain('psu-redundant');
    const raid0 = variant('sucursal-dc', (a) => isRaid(a) || isOs(a), [{ type: 'raid-create', controller: 'pcie:1', level: 0, drives: ['bay:1', 'bay:2'] }, { type: 'install-os', target: { kind: 'vd', id: 'vd0' } }]);
    expect(unmet('sucursal-dc', raid0)).toContain('raid1');
    expect(unmet('sucursal-dc', variant('sucursal-dc', (a) => a.type === 'close-cover'))).toContain('delivered');
  });
  it('memoria-sin-romper-balance: 3 DIMMs fall short; LRDIMM mixes; 16 GB modules miss the goal', () => {
    const half = variant('memoria-sin-romper-balance', inst(/^dimm:A(10|11|12)$/));
    expect(unmet('memoria-sin-romper-balance', half)).toEqual(expect.arrayContaining(['memory-384']));
    const mixed = variant('memoria-sin-romper-balance', inst(/^dimm:A(10|11|12)$/), [10, 11, 12].map((n): Action => ({ type: 'install', slot: `dimm:A${n}`, part: 'dimm-ddr4-lrdimm-64' })));
    expect(unmet('memoria-sin-romper-balance', mixed)).toEqual(expect.arrayContaining(['same-kind']));
    const small = variant('memoria-sin-romper-balance', inst(/^dimm:/), [7, 8, 9, 10, 11, 12].map((n): Action => ({ type: 'install', slot: `dimm:A${n}`, part: 'dimm-ddr4-rdimm-16' })));
    // 32 + 16 GB on every channel is symmetric (balanced) but short of the goal and not uniform.
    expect(unmet('memoria-sin-romper-balance', small)).toEqual(['memory-384', 'uniform']);
  });
  it('memoria-sin-romper-balance: working on the running server damages parts and fails the order', () => {
    const o = orderOf('memoria-sin-romper-balance');
    const opened = play(o.start(), [{ type: 'open-cover' }]);
    const r = applyAction(opened, { type: 'install', slot: 'dimm:A7', part: 'dimm-ddr4-rdimm-32' });
    expect(r.build.workplace.powerOn).toBe(false);
    expect(r.build.stats.damagedParts).toBe(1);
    const rep = validateWorkOrder(o, r.build);
    expect(rep.passed).toBe(false);
    expect(rep.items.find((i) => i.id === 'no-damage')?.met).toBe(false);
    expect(rep.items.find((i) => i.id === 'safety')?.met).toBe(false);
  });
  it('backup-raid6: RAID 5, no hot spare and OS on the array fail for their reasons', () => {
    const raid5 = variant('backup-raid6', isRaid, [{ type: 'raid-create', controller: 'pcie:2', level: 5, drives: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `bay:${n}`) }]);
    expect(unmet('backup-raid6', raid5)).toEqual(expect.arrayContaining(['raid6', 'hot-spare']));
    expect(unmet('backup-raid6', variant('backup-raid6', (a) => a.type === 'raid-hot-spare'))).toContain('hot-spare');
    const osOnArray = variant('backup-raid6', isOs, [{ type: 'install-os', target: { kind: 'vd', id: 'vd0' } }]);
    expect(unmet('backup-raid6', osOnArray)).toContain('os-separate');
  });
  it('backup-raid6: a controller without protected cache is flagged on RAID 5/6', () => {
    const b = rebuild('backup-raid6', (acts) => acts.map((a): Action => (a.type === 'install' && a.part === 'raid-pro-8i' ? { ...a, part: 'raid-mid-8i' } : a)).filter((a) => a.type !== 'raid-hot-spare').map((a): Action => (a.type === 'raid-create' ? { ...a, level: 5 } : a)));
    expect(unmet('backup-raid6', b)).toEqual(expect.arrayContaining(['raid6', 'cache', 'hot-spare']));
  });
  it('host-virtualizacion: one CPU, no 10 GbE, one PSU and no mirror fail for their reasons', () => {
    const oneCpu = variant('host-virtualizacion', (a) => inst(/^(cpu|paste|heatsink):2$|^dimm:B/)(a));
    expect(unmet('host-virtualizacion', oneCpu)).toEqual(expect.arrayContaining(['cores', 'memory-ecc']));
    expect(unmet('host-virtualizacion', variant('host-virtualizacion', instPart('ocp-10g-2p-sfp')))).toContain('nic');
    expect(unmet('host-virtualizacion', variant('host-virtualizacion', power2))).toContain('psu-redundant');
    expect(unmet('host-virtualizacion', variant('host-virtualizacion', (a) => instPart('boot-m2-mirror')(a) || isOs(a)))).toContain('boot-mirrored');
  });
  it('host-virtualizacion: memory missing on one CPU is flagged as unbalanced', () => {
    const b = variant('host-virtualizacion', inst(/^dimm:B[34]$/));
    expect(unmet('host-virtualizacion', b)).toEqual(expect.arrayContaining(['memory-balanced']));
  });
  it('base-datos-nvme: NVMe drives in SAS/SATA bays are not detected', () => {
    const wrong = rebuild('base-datos-nvme', (acts) =>
      acts
        .filter((a) => !(a.type === 'install' && /^bay:[12]$/.test(a.slot) && a.part.startsWith('blank')))
        .map((a): Action => (a.type === 'install' && (a.slot === 'caddy:5' || a.slot === 'bay:5') ? { ...a, slot: a.slot.replace('5', '1') } : a.type === 'install' && (a.slot === 'caddy:6' || a.slot === 'bay:6') ? { ...a, slot: a.slot.replace('6', '2') } : a)),
    );
    expect(unmet('base-datos-nvme', wrong)).toEqual(expect.arrayContaining(['nvme', 'nvme-bays']));
  });
  it('base-datos-nvme: half-populated channels fail the memory requirements', () => {
    const b = variant('base-datos-nvme', inst(/^dimm:A[5-8]$/));
    expect(unmet('base-datos-nvme', b)).toEqual(expect.arrayContaining(['memory-ecc', 'channels']));
  });
  it('app-alta-disponibilidad: NICs on one CPU, asymmetric memory and mixed CPUs fail for their reasons', () => {
    const sameCpu = rebuild('app-alta-disponibilidad', (acts) => acts.map((a): Action => (a.type === 'install' && a.slot === 'pcie:4' ? { ...a, slot: 'pcie:2' } : a)));
    expect(unmet('app-alta-disponibilidad', sameCpu)).toContain('nic-domains');
    expect(unmet('app-alta-disponibilidad', variant('app-alta-disponibilidad', inst(/^dimm:B(5|6)$/)))).toContain('memory-balanced');
    const mixedCpu = rebuild('app-alta-disponibilidad', (acts) => acts.map((a): Action => (a.type === 'install' && a.slot === 'cpu:2' ? { ...a, part: 'cpu-3647-24c' } : a)));
    expect(unmet('app-alta-disponibilidad', mixedCpu)).toContain('no-errors');
  });
  it('generic checks: an underrated heatsink is only a warning, missing fans stop the POST', () => {
    const o = orderOf('servidor-red-minimo');
    const hot = rebuild('servidor-red-minimo', (acts) => acts.map((a): Action => (a.type === 'install' && a.slot === 'cpu:1' ? { ...a, part: 'cpu-1200-8c' } : a)));
    expect(validateWorkOrder(o, hot).items.find((i) => i.id === 'no-errors')?.met).toBe(true);
    expect(validateBuild(hot).some((f) => f.code === 'HEATSINK_UNDERRATED')).toBe(true);
    const noFan = variant('servidor-red-minimo', inst(/^fan:/));
    expect(validateWorkOrder(o, noFan).items.find((i) => i.id === 'post')?.met).toBe(false);
  });
  it('score is weighted and monotonic: fewer met items never raise it', () => {
    const o = orderOf('oficina-archivos');
    const full = validateWorkOrder(o, solveWorkOrder(o)).score;
    const partial = validateWorkOrder(o, variant('oficina-archivos', (a) => isRaid(a) || isOs(a))).score;
    const bare = validateWorkOrder(o, o.start()).score;
    expect(full).toBe(100);
    expect(partial).toBeLessThan(full);
    expect(bare).toBeLessThan(partial);
  });
});

// ---------------------------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------------------------

describe('hardware diagnostics', () => {
  it('there are at least 8, with 3 hints each and reports in Spanish', () => {
    expect(DIAGNOSTICS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(DIAGNOSTICS.map((d) => d.id)).size).toBe(DIAGNOSTICS.length);
    for (const d of DIAGNOSTICS) {
      expect(d.hints).toHaveLength(3);
      expect(d.hints.every((h) => h.length > 15)).toBe(true);
      expect(d.report.length).toBeGreaterThan(40);
      expect(d.faultCodes.length).toBeGreaterThan(0);
      expect(diagnosticHint(d, 2)).toBe(d.hints[2]);
    }
    expect(getDiagnostic('sin-energia')?.report).toMatch(/no enciende tras el mantenimiento/);
  });
  for (const d of DIAGNOSTICS) {
    it(`${d.id}: starts unresolved, has symptoms, and is resolved by the reference actions`, () => {
      const b = d.create();
      expect(d.isResolved(b)).toBe(false);
      expect(d.create()).toEqual(b); // deterministic
      const s = symptomsOf(b);
      expect(s.outcome).not.toBe('booted-clean');
      // at least one of the declared fault codes is actually raised by the simulation
      const found = validateBuild(b).map((f) => f.code);
      expect(d.faultCodes.some((c) => found.includes(c))).toBe(true);
      const fixed = play(b, d.solution());
      expect(d.isResolved(fixed)).toBe(true);
      expect(fixed.stats.damagedParts).toBe(b.stats.damagedParts); // the fix itself does not hurt anything
      expect(['booted-clean', 'booted-warnings']).toContain(simulatePost(fixed).outcome);
    });
    it(`${d.id}: doing nothing, or only closing/reopening things, does not resolve it`, () => {
      const b = d.create();
      expect(d.isResolved(play(b, [{ type: 'set-esd-strap', on: true }]))).toBe(false);
    });
  }
  it('a dead drive is only fixed by the rebuild, not by the swap alone', () => {
    const d = getDiagnostic('raid5-disco-muerto') as NonNullable<ReturnType<typeof getDiagnostic>>;
    const swapped = play(d.create(), [{ type: 'set-esd-strap', on: true }, { type: 'remove', slot: 'bay:3' }, { type: 'install', slot: 'bay:3', part: 'hdd-lff-sata-2tb' }]);
    expect(d.isResolved(swapped)).toBe(false);
    expect(analyze(swapped).vds[0]?.state).toBe('degraded');
    const rebuilding = play(swapped, [{ type: 'raid-rebuild', vd: 'vd0', drive: 'bay:3' }]);
    expect(analyze(rebuilding).vds[0]?.state).toBe('rebuilding');
    expect(d.isResolved(rebuilding)).toBe(false);
  });
  it('the replaced controller is not fixed by deleting the array (data would be gone)', () => {
    const d = getDiagnostic('controller-reemplazado') as NonNullable<ReturnType<typeof getDiagnostic>>;
    const wiped = play(d.create(), [{ type: 'raid-delete', vd: 'vd0' }]);
    expect(d.isResolved(wiped)).toBe(false);
    expect(wiped.os).toBeNull();
  });
  it('the overheating server stays broken if the heatsink is simply reinstalled without new paste', () => {
    const d = getDiagnostic('heatsink-flojo') as NonNullable<ReturnType<typeof getDiagnostic>>;
    const b = play(d.create(), [{ type: 'press-power' }, { type: 'disconnect-power', slot: 'psu:1' }, { type: 'disconnect-power', slot: 'psu:2' }, { type: 'set-esd-strap', on: true }, { type: 'open-cover' }, { type: 'remove', slot: 'heatsink:1' }, { type: 'install', slot: 'heatsink:1', part: 'hs-4677-1u' }]);
    expect(validateBuild(b).some((f) => f.code === 'THERMAL_PASTE_MISSING')).toBe(true);
    expect(d.isResolved(b)).toBe(false);
  });
  it('the ESD diagnostic cannot be fixed by reseating the dead module', () => {
    const d = getDiagnostic('esd-dimm-danado') as NonNullable<ReturnType<typeof getDiagnostic>>;
    const b = play(d.create(), [{ type: 'press-power' }, { type: 'disconnect-power', slot: 'psu:1' }, { type: 'set-esd-strap', on: true }, { type: 'open-cover' }, { type: 'reseat', slot: 'dimm:A2' }, { type: 'close-cover' }, { type: 'connect-power', slot: 'psu:1' }, { type: 'press-power' }]);
    expect(d.isResolved(b)).toBe(false);
  });
  it('working on the machine with power connected is a trap: the fix then damages parts', () => {
    const d = getDiagnostic('dimm-suelto') as NonNullable<ReturnType<typeof getDiagnostic>>;
    const b = play(d.create(), [{ type: 'set-esd-strap', on: true }, { type: 'open-cover' }]);
    const r = applyAction(applyAction(b, { type: 'reseat', slot: 'dimm:A1' }).build, { type: 'reseat', slot: 'dimm:A1' });
    expect(r.build.stats.liveWorkViolations).toBeGreaterThan(0);
  });
});
