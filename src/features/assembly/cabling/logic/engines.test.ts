import { describe, expect, it } from 'vitest';
import { candidateChoices, evaluateChoice, type MediaChoice, type MediaScenario } from './media';
import { computeFiberBudget } from './fiber';
import { computePoeBudget } from './poe';

const scn = (o: Partial<MediaScenario> = {}): MediaScenario => ({
  distanceM: 50, requiredSpeed: '1G', environment: { emi: false, outdoor: false, betweenBuildings: false, plenum: false },
  ports: 'rj45-1g', budgetUnits: 1000, ...o,
});
const ch = (medium: MediaChoice['medium'], connector: MediaChoice['connector'], transceiver: string, jacket: MediaChoice['jacket'] = 'riser'): MediaChoice => ({ medium, connector, transceiver, jacket });
const codes = (c: MediaChoice, s: MediaScenario) => evaluateChoice(c, s).findings.filter((f) => f.severity === 'error').map((f) => f.code);

describe('chooseMedia', () => {
  it('good copper choice', () => {
    const e = evaluateChoice(ch('cat6-utp', 'rj45', '1000base-t'), scn());
    expect(e.verdict).toBe('correct');
    expect(e.better).toBeNull();
    expect(e.costUnits).toBe(0.5 * 50 + 12);
  });
  it('flags every hard rule', () => {
    expect(codes(ch('cat6-utp', 'lc', '1000base-t'), scn())).toContain('medium-connector');
    expect(codes(ch('cat6-utp', 'rj45', '10gbase-sr'), scn())).toContain('transceiver-medium');
    expect(codes(ch('om3', 'sc', '1000base-sx'), scn({ ports: 'sfp' }))).toContain('transceiver-connector');
    expect(codes(ch('om3', 'lc', '1000base-sx'), scn())).toContain('port-mismatch');
    expect(codes(ch('cat5e-utp', 'rj45', '1000base-t'), scn({ distanceM: 120 }))).toContain('reach');
    expect(codes(ch('cat6-utp', 'rj45', '1000base-t'), scn({ requiredSpeed: '10G' }))).toContain('speed-short');
    expect(codes(ch('cat6a-utp', 'rj45', '1000base-t'), scn({ environment: { emi: false, outdoor: false, betweenBuildings: true, plenum: false } }))).toContain('copper-between-buildings');
    expect(codes(ch('cat6-utp', 'rj45', '1000base-t'), scn({ environment: { emi: true, outdoor: false, betweenBuildings: false, plenum: false } }))).toContain('emi-unshielded');
    expect(codes(ch('cat6-utp', 'rj45', '1000base-t', 'riser'), scn({ environment: { emi: false, outdoor: false, betweenBuildings: false, plenum: true } }))).toContain('jacket-plenum');
    expect(codes(ch('cat6-utp', 'rj45', '1000base-t', 'riser'), scn({ environment: { emi: false, outdoor: true, betweenBuildings: false, plenum: false } }))).toContain('jacket-outdoor');
    expect(codes(ch('om3', 'lc', '1000base-sx'), scn({ ports: 'sfp', poe: true }))).toContain('poe-needs-copper');
    expect(codes(ch('dac', 'integral', '10g-dac'), scn({ ports: 'sfp-plus', requiredSpeed: '10G', distanceM: 3, structured: true }))).toContain('structured-preterminated');
    expect(codes(ch('cat8-sftp', 'rj45', '1000base-t'), scn({ budgetUnits: 20 }))).toContain('over-budget');
  });
  it('10GBASE-T reach: Cat 6 55 m, Cat 6A 100 m', () => {
    const s = scn({ distanceM: 70, requiredSpeed: '10G', ports: 'rj45-10g' });
    expect(codes(ch('cat6-utp', 'rj45', '10gbase-t'), s)).toContain('reach');
    expect(codes(ch('cat6a-utp', 'rj45', '10gbase-t'), s)).toEqual([]);
  });
  it('OS1 has no outdoor jacket; legacy OM1 is acceptable at best', () => {
    expect(codes(ch('os1', 'lc', '1000base-lx', 'outdoor'), scn({ ports: 'sfp' }))).toContain('jacket-unavailable');
    const e = evaluateChoice(ch('om1', 'lc', '1000base-sx'), scn({ ports: 'sfp', distanceM: 100 }));
    expect(e.verdict).toBe('acceptable');
  });
  it('suggests the cheapest valid option as better', () => {
    const e = evaluateChoice(ch('cat8-sftp', 'rj45', '1000base-t'), scn());
    expect(e.verdict).toBe('acceptable');
    expect(e.better?.medium).toBe('cat5e-utp');
    expect(candidateChoices(scn())[0].choice.medium).toBe('cat5e-utp');
  });
  it('is deterministic and JSON-serializable', () => {
    const e = evaluateChoice(ch('cat6-utp', 'rj45', '1000base-t'), scn());
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  });
});

describe('fiber budget', () => {
  it('OM3 SX 300 m, 2 connector pairs (standard): 0.9 + 1.5 = 2.4 dB, margin 5.1', () => {
    const r = computeFiberBudget({ fiber: 'om3', wavelengthNm: 850, lengthM: 300, connectorPairs: 2, transceiver: '1000base-sx' });
    expect(r).toMatchObject({ fiberLossDb: 0.9, connectorLossDb: 1.5, spliceLossDb: 0, totalLossDb: 2.4, marginDb: 5.1, verdict: 'pass' });
  });
  it('OS2 10 km LR with 2 pairs and 2 splices: 4.0 + 1.5 + 0.6 = 6.1 dB, margin 0.1 marginal', () => {
    const r = computeFiberBudget({ fiber: 'os2', wavelengthNm: 1310, lengthM: 10000, connectorPairs: 2, fusionSplices: 2, transceiver: '10gbase-lr' });
    expect(r.totalLossDb).toBe(6.1);
    expect(r.marginDb).toBe(0.1);
    expect(r.verdict).toBe('marginal');
  });
  it('typical allowances give a smaller loss', () => {
    const r = computeFiberBudget({ fiber: 'os2', wavelengthNm: 1310, lengthM: 10000, connectorPairs: 2, fusionSplices: 2, transceiver: '10gbase-lr', allowance: 'typical' });
    expect(r.totalLossDb).toBe(4.8);
    expect(r.marginDb).toBe(1.4);
  });
  it('SR with 4 connector pairs fails the 2.6 dB budget', () => {
    const r = computeFiberBudget({ fiber: 'om3', wavelengthNm: 850, lengthM: 300, connectorPairs: 4, transceiver: '10gbase-sr' });
    expect(r.totalLossDb).toBe(3.9);
    expect(r.marginDb).toBe(-1.3);
    expect(r.verdict).toBe('fail');
  });
  it('ER too short overloads the receiver; long fails', () => {
    expect(computeFiberBudget({ fiber: 'os2', wavelengthNm: 1550, lengthM: 5000, connectorPairs: 2, allowance: 'typical', transceiver: '10gbase-er' }).verdict).toBe('overload');
    const far = computeFiberBudget({ fiber: 'os2', wavelengthNm: 1550, lengthM: 30000, connectorPairs: 2, fusionSplices: 2, transceiver: '10gbase-er' });
    expect(far.totalLossDb).toBe(14.1);
    expect(far.verdict).toBe('fail');
  });
  it('reach beyond modal bandwidth fails even with plenty of power budget', () => {
    const r = computeFiberBudget({ fiber: 'om1', wavelengthNm: 850, lengthM: 300, connectorPairs: 2, transceiver: '1000base-sx' });
    expect(r.marginDb).toBeGreaterThan(3);
    expect(r.verdict).toBe('fail');
    expect(r.findings.map((f) => f.code)).toContain('reach');
  });
  it('wrong wavelength for the fiber is an error', () => {
    const r = computeFiberBudget({ fiber: 'om3', wavelengthNm: 1550, lengthM: 100, connectorPairs: 2 });
    expect(r.findings[0].code).toBe('wavelength');
    expect(r.verdict).toBe('fail');
  });
});

describe('PoE budget', () => {
  it('24 class 3 phones: 24 x 15.4 = 369.6 W fits 370 W', () => {
    const r = computePoeBudget({ totalBudgetW: 370, portMaxType: 2, ports: Array.from({ length: 24 }, (_, i) => ({ id: `P${i + 1}`, pdClass: 3 })) });
    expect(r.allocatedW).toBe(369.6);
    expect(r.deniedPortIds).toEqual([]);
    expect(r.remainingW).toBe(0.4);
  });
  it('12 class 3 + 8 class 2 in 240 W: 233.8 W, P20 denied', () => {
    const ports = [...Array.from({ length: 12 }, (_, i) => ({ id: `P${i + 1}`, pdClass: 3 as number | null })), ...Array.from({ length: 8 }, (_, i) => ({ id: `P${i + 13}`, pdClass: 2 as number | null })), { id: 'P21', pdClass: null }];
    const r = computePoeBudget({ totalBudgetW: 240, portMaxType: 2, ports });
    expect(r.allocatedW).toBe(233.8);
    expect(r.demandW).toBe(240.8);
    expect(r.deniedPortIds).toEqual(['P20']);
    expect(r.allocations[20].state).toBe('empty');
  });
  it('priority beats port order; port type limit denies without using budget', () => {
    const r = computePoeBudget({ totalBudgetW: 125, portMaxType: 3, ports: [
      { id: 'P1', pdClass: 3, priority: 'low' }, { id: 'P2', pdClass: 3, priority: 'low' }, { id: 'P3', pdClass: 4, priority: 'high' }, { id: 'P4', pdClass: 4, priority: 'high' }, { id: 'P5', pdClass: 6, priority: 'critical' } ] });
    expect(r.allocatedW).toBe(120);
    expect(r.deniedPortIds).toEqual(['P1', 'P2']);
    const t = computePoeBudget({ totalBudgetW: 200, portMaxType: 2, ports: [{ id: 'P1', pdClass: 5 }, { id: 'P2', pdClass: 4 }] });
    expect(t.allocations[0]).toMatchObject({ state: 'denied', reason: 'port-type' });
    expect(t.allocatedW).toBe(30);
  });
  it('a smaller device later can still fit after a bigger one was denied', () => {
    const r = computePoeBudget({ totalBudgetW: 40, portMaxType: 3, ports: [{ id: 'A', pdClass: 4 }, { id: 'B', pdClass: 6 }, { id: 'C', pdClass: 1 }] });
    expect(r.deniedPortIds).toEqual(['B']);
    expect(r.allocatedW).toBe(34);
  });
});
