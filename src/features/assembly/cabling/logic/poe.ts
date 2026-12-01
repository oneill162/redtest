/** PoE budget for a switch. Finding ids are port ids. */
import type { Finding } from './types';
import { round2 } from './types';
import { poeClass } from './reference';

export type PoePriority = 'critical' | 'high' | 'low';

export interface PoePortSpec {
  id: string;
  /** Detected class of the powered device (0..8), or null = nothing connected / no PoE device. */
  pdClass: number | null;
  /** Default 'low'. Equal priority is served in port order (lowest port first). */
  priority?: PoePriority;
}

export interface PoeSwitchSpec {
  totalBudgetW: number;
  /** Highest PoE type the ports can deliver: 1 = af (15.4 W), 2 = at (30 W), 3 = bt 60 W, 4 = bt 90 W. */
  portMaxType: 1 | 2 | 3 | 4;
  ports: PoePortSpec[];
}

export interface PoeAllocation {
  portId: string;
  pdClass: number | null;
  state: 'powered' | 'denied' | 'empty';
  /** Power reserved from the budget (0 if not powered). */
  allocatedW: number;
  /** Power the device is guaranteed after cable loss. */
  pdW: number;
  reason?: 'budget' | 'port-type';
}

export interface PoeBudgetResult {
  allocations: PoeAllocation[];
  allocatedW: number;
  remainingW: number;
  /** What all devices would need if the budget were unlimited. */
  demandW: number;
  deniedPortIds: string[];
  findings: Finding[];
}

const RANK: Record<PoePriority, number> = { critical: 0, high: 1, low: 2 };

export function computePoeBudget(sw: PoeSwitchSpec): PoeBudgetResult {
  const findings: Finding[] = [];
  const alloc = new Map<string, PoeAllocation>();
  const order = sw.ports
    .map((p, i) => ({ p, i }))
    .filter((x) => x.p.pdClass !== null)
    .sort((a, b) => RANK[a.p.priority ?? 'low'] - RANK[b.p.priority ?? 'low'] || a.i - b.i);
  for (const p of sw.ports) if (p.pdClass === null) alloc.set(p.id, { portId: p.id, pdClass: null, state: 'empty', allocatedW: 0, pdW: 0 });
  let used = 0;
  let demand = 0;
  for (const { p } of order) {
    const c = poeClass(p.pdClass as number);
    if (c.type > sw.portMaxType) {
      alloc.set(p.id, { portId: p.id, pdClass: c.cls, state: 'denied', allocatedW: 0, pdW: 0, reason: 'port-type' });
      findings.push({ code: 'port-type', severity: 'error', message: `${p.id}: el equipo es clase ${c.cls} (${c.standard}, ${c.pseW} W) y el puerto solo entrega hasta Type ${sw.portMaxType}.`, ids: [p.id] });
      continue;
    }
    demand = round2(demand + c.pseW);
    if (round2(used + c.pseW) <= sw.totalBudgetW) {
      used = round2(used + c.pseW);
      alloc.set(p.id, { portId: p.id, pdClass: c.cls, state: 'powered', allocatedW: c.pseW, pdW: c.pdW });
    } else {
      alloc.set(p.id, { portId: p.id, pdClass: c.cls, state: 'denied', allocatedW: 0, pdW: 0, reason: 'budget' });
      findings.push({ code: 'over-budget', severity: 'error', message: `${p.id}: faltan ${round2(used + c.pseW - sw.totalBudgetW)} W del presupuesto para reservar ${c.pseW} W (clase ${c.cls}); el puerto queda sin energía.`, ids: [p.id] });
    }
  }
  const allocations = sw.ports.map((p) => alloc.get(p.id) as PoeAllocation);
  return {
    allocations,
    allocatedW: used,
    remainingW: round2(sw.totalBudgetW - used),
    demandW: demand,
    deniedPortIds: allocations.filter((a) => a.state === 'denied').map((a) => a.portId),
    findings,
  };
}
