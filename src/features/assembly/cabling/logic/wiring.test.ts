import { describe, expect, it } from 'vitest';
import {
  CONDUCTORS, CONDUCTOR_IDS, GIGABIT_CROSSOVER_END, T568A, T568B, analyzeCable, detectStandard, isValidOrder,
  makeCable, runBasicTester, runCertifier, splitPins, type ConductorId, type WireClass,
} from './wiring';

const kind = (a: readonly ConductorId[], b: readonly ConductorId[], extra = {}): WireClass => analyzeCable(makeCable(a, b, extra)).kind;
const swap = (o: readonly ConductorId[], i: number, j: number): ConductorId[] => { const r = [...o]; [r[i], r[j]] = [r[j], r[i]]; return r; };

describe('conductors and standards', () => {
  it('has 8 conductors with unique short codes and pair partners', () => {
    expect(CONDUCTOR_IDS).toHaveLength(8);
    expect(new Set(CONDUCTOR_IDS.map((c) => CONDUCTORS[c].code)).size).toBe(8);
    for (const c of CONDUCTOR_IDS) expect(CONDUCTORS[CONDUCTORS[c].partner].partner).toBe(c);
    expect(CONDUCTORS.wo.code).toBe('B/N');
  });
  it('pair numbering follows TIA (1 blue, 2 orange, 3 green, 4 brown)', () => {
    expect(CONDUCTORS.bl.pair).toBe(1);
    expect(CONDUCTORS.o.pair).toBe(2);
    expect(CONDUCTORS.g.pair).toBe(3);
    expect(CONDUCTORS.br.pair).toBe(4);
  });
  it('T568A and T568B pinouts', () => {
    expect(T568B.join()).toBe('wo,o,wg,bl,wbl,g,wbr,br');
    expect(T568A.join()).toBe('wg,g,wo,bl,wbl,o,wbr,br');
    expect(detectStandard(T568A)).toBe('T568A');
    expect(detectStandard(T568B)).toBe('T568B');
    expect(detectStandard(swap(T568B, 0, 1))).toBeNull();
    expect(splitPins(T568A)).toEqual([]);
    expect(splitPins(T568B)).toEqual([]);
    expect(isValidOrder(['wo', 'wo', 'wg', 'bl', 'wbl', 'g', 'wbr', 'br'])).toBe(false);
  });
});

describe('wire map classification', () => {
  it('straight cables', () => {
    expect(kind(T568B, T568B)).toBe('straight-t568b');
    expect(kind(T568A, T568A)).toBe('straight-t568a');
    const custom: ConductorId[] = ['wbr', 'br', 'wo', 'wbl', 'bl', 'o', 'wg', 'g'];
    expect(kind(custom, custom)).toBe('straight-custom');
  });
  it('crossovers: half (10/100) and full gigabit', () => {
    const fast = analyzeCable(makeCable(T568A, T568B));
    expect(fast.kind).toBe('crossover-fast');
    expect(fast.speedMbps).toBe(100);
    expect(fast.map.to.map((t) => t[0])).toEqual([3, 6, 1, 4, 5, 2, 7, 8]);
    expect(kind(T568B, T568A)).toBe('crossover-fast');
    const gig = analyzeCable(makeCable(T568B, GIGABIT_CROSSOVER_END));
    expect(gig.kind).toBe('crossover-gigabit');
    expect(gig.speedMbps).toBe(1000);
    expect(gig.map.to.map((t) => t[0])).toEqual([3, 6, 1, 7, 8, 2, 4, 5]);
  });
  it('rollover', () => {
    const r = analyzeCable(makeCable(T568B, [...T568B].reverse()));
    expect(r.kind).toBe('rollover');
    expect(r.info.usable).toBe(false);
  });
  it('open from a broken conductor and from a seating fault', () => {
    const a = analyzeCable(makeCable(T568B, T568B, { broken: ['br'] }));
    expect(a.kind).toBe('open');
    expect(a.findings[0].ids).toEqual(['A:8']);
    const b = analyzeCable(makeCable(T568B, T568B, { endB: { notSeated: [6] } }));
    expect(b.kind).toBe('open');
    expect(b.findings.map((f) => f.code)).toContain('not-seated');
    expect(b.findings.find((f) => f.code === 'not-seated')?.ids).toEqual(['B:6']);
  });
  it('speed hint for open pins 4,5,7,8 is 100 Mb/s, for pin 3 it is no link', () => {
    expect(analyzeCable(makeCable(T568B, T568B, { broken: ['bl', 'wbl', 'wbr', 'br'] })).speedMbps).toBe(100);
    expect(analyzeCable(makeCable(T568B, T568B, { broken: ['wg'] })).speedMbps).toBe(0);
  });
  it('short', () => {
    const a = analyzeCable(makeCable(T568B, T568B, { shorts: [['wo', 'o']] }));
    expect(a.kind).toBe('short');
    expect(a.map.to[0]).toEqual([1, 2]);
    expect(a.findings[0].ids).toEqual(['A:1', 'A:2']);
  });
  it('split pair: continuity passes but pairs are wrong', () => {
    const colourOrder: ConductorId[] = ['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'];
    const a = analyzeCable(makeCable(colourOrder, colourOrder));
    expect(a.kind).toBe('split-pair');
    expect(a.findings[0].ids).toEqual(expect.arrayContaining(['A:3', 'A:6', 'B:3', 'B:6']));
    expect(runBasicTester(makeCable(colourOrder, colourOrder)).verdict).toBe('straight-ok');
  });
  it('reversed pair, crossed pair, miswire', () => {
    expect(kind(T568B, swap(T568B, 0, 1))).toBe('reversed-pair');
    expect(kind(T568B, swap(T568B, 3, 4))).toBe('reversed-pair');
    expect(kind(T568B, [T568B[0], T568B[1], T568B[2], T568B[6], T568B[7], T568B[5], T568B[3], T568B[4]])).toBe('crossed-pair');
    expect(kind(T568B, swap(T568B, 1, 2))).toBe('miswire');
  });
  it('invalid order is reported, not thrown', () => {
    const a = analyzeCable(makeCable(['wo', 'wo', 'wg', 'bl', 'wbl', 'g', 'wbr', 'br'], T568B));
    expect(a.kind).toBe('invalid');
    expect(a.findings[0].ids).toEqual(['A']);
  });
  it('crimp quality flags are findings but not wire-map faults', () => {
    const a = analyzeCable(makeCable(T568B, T568B, { endA: { jacketNotInRelief: true }, endB: { excessUntwist: true } }));
    expect(a.kind).toBe('straight-t568b');
    expect(a.findings.map((f) => f.code).sort()).toEqual(['excess-untwist', 'jacket-not-in-relief']);
  });
  it('length over 100 m is a finding', () => {
    expect(analyzeCable(makeCable(T568B, T568B, { lengthM: 101 })).findings.map((f) => f.code)).toContain('too-long');
  });
});

describe('basic tester', () => {
  it('shows 1..8 for a good straight cable', () => {
    const t = runBasicTester(makeCable(T568B, T568B));
    expect(t.verdict).toBe('straight-ok');
    expect(t.steps.map((s) => s.remote[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(t.limitations.join(' ')).toMatch(/split pair/);
  });
  it('crossover shows the 3-6-1-4-5-2-7-8 sequence', () => {
    const t = runBasicTester(makeCable(T568A, T568B));
    expect(t.verdict).toBe('sequence-differs');
    expect(t.steps.map((s) => s.remote[0])).toEqual([3, 6, 1, 4, 5, 2, 7, 8]);
  });
  it('open leaves the remote LED off and short lights two', () => {
    const o = runBasicTester(makeCable(T568B, T568B, { broken: ['br'] }));
    expect(o.verdict).toBe('fault');
    expect(o.steps[7].remote).toEqual([]);
    const s = runBasicTester(makeCable(T568B, T568B, { shorts: [['wo', 'o']] }));
    expect(s.steps[0].remote).toEqual([1, 2]);
    expect(s.steps[1].remote).toEqual([1, 2]);
  });
  it('does not see strain relief problems', () => {
    expect(runBasicTester(makeCable(T568B, T568B, { endA: { jacketNotInRelief: true } })).verdict).toBe('straight-ok');
  });
});

describe('certifier', () => {
  it('passes a good cable', () => {
    const r = runCertifier(makeCable(T568B, T568B, { lengthM: 50 }));
    expect(r.pass).toBe(true);
    expect(r.failing).toEqual([]);
  });
  it('split pair fails wire map and NEXT', () => {
    const o: ConductorId[] = ['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'];
    expect(runCertifier(makeCable(o, o)).failing).toEqual(['wiremap', 'next']);
  });
  it('excess untwist fails NEXT and return loss but not wire map', () => {
    expect(runCertifier(makeCable(T568B, T568B, { endB: { excessUntwist: true } })).failing).toEqual(['next', 'return-loss']);
  });
  it('length: 100 m channel, 90 m permanent link', () => {
    expect(runCertifier(makeCable(T568B, T568B, { lengthM: 100 })).pass).toBe(true);
    expect(runCertifier(makeCable(T568B, T568B, { lengthM: 112 })).failing).toEqual(['length', 'insertion-loss']);
    expect(runCertifier(makeCable(T568B, T568B, { lengthM: 95 }), { mode: 'permanent-link' }).failing).toContain('length');
  });
  it('open: TDR location depends on cause', () => {
    const broken = runCertifier(makeCable(T568B, T568B, { broken: ['br'], breakAtM: 38 }));
    expect(broken.params[0].detail).toMatch(/38 m/);
    const seat = runCertifier(makeCable(T568B, T568B, { endB: { notSeated: [6] } }));
    expect(seat.params[0].detail).toMatch(/plug/);
  });
  it('crossover fails when a straight is expected, passes when expected', () => {
    expect(runCertifier(makeCable(T568A, T568B)).failing).toEqual(['wiremap']);
    expect(runCertifier(makeCable(T568A, T568B), { expected: 'crossover' }).pass).toBe(true);
  });
  it('strain relief is not detectable', () => {
    const r = runCertifier(makeCable(T568B, T568B, { endA: { jacketNotInRelief: true } }));
    expect(r.pass).toBe(true);
    expect(r.notDetectable).toEqual(['jacket-not-in-relief']);
  });
});
