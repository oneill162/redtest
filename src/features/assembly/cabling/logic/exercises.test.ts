import { describe, expect, it } from 'vitest';
import { DIAGNOSES, EXERCISES, getExercise, listExercises, optionExplanation, validateExercise, expectedOrders } from './exercises';
import type { ValidationResult } from './types';
import { evaluateChoice } from './media';
import { computeFiberBudget } from './fiber';
import { computePoeBudget } from './poe';
import { runBasicTester, runCertifier, analyzeCable } from './wiring';
import { FIBER_EXERCISES } from './exercises/fiber';
import { MEDIA_EXERCISES } from './exercises/media';
import { PATCHING_JOBS } from './exercises/patching';
import { POE_EXERCISES } from './exercises/poe';
import { DIAGNOSE_EXERCISES } from './exercises/diagnose';
import { TERMINATE_EXERCISES } from './exercises/terminate';
import type { ConductorId } from './wiring';

const validate = (id: string, a: unknown): ValidationResult => validateExercise(id, a as never);

describe('registry', () => {
  it('meets the minimum counts', () => {
    expect(listExercises('terminate').length).toBeGreaterThanOrEqual(4);
    expect(listExercises('diagnose').length).toBeGreaterThanOrEqual(8);
    expect(listExercises('media').length).toBeGreaterThanOrEqual(12);
    expect(listExercises('patching').length).toBeGreaterThanOrEqual(4);
    expect(listExercises('fiber').length).toBeGreaterThanOrEqual(5);
    expect(listExercises('poe').length).toBeGreaterThanOrEqual(4);
  });
  it('ids are unique and every exercise is complete', () => {
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
    for (const e of EXERCISES) {
      expect(e.title.length).toBeGreaterThan(3);
      expect(e.brief.length).toBeGreaterThan(20);
      expect(e.explanation.length).toBeGreaterThan(20);
      expect(e.hints).toHaveLength(3);
      e.hints.forEach((h) => expect(h.length).toBeGreaterThan(5));
      expect([1, 2, 3]).toContain(e.difficulty);
    }
    expect(getExercise('nope')).toBeUndefined();
    expect(() => validateExercise('nope', {} as never)).toThrow();
  });
  it('exercise data is JSON-serializable', () => {
    expect(JSON.parse(JSON.stringify(EXERCISES))).toEqual(EXERCISES);
  });
});

describe('terminate', () => {
  for (const ex of TERMINATE_EXERCISES) {
    it(`${ex.id}: solution passes`, () => {
      const { a, b } = expectedOrders(ex.target);
      const r = validate(ex.id, { endA: [...a], endB: [...b] });
      expect(r.passed).toBe(true);
      expect(r.score).toBe(100);
    });
  }
  const sw = (ex: string) => TERMINATE_EXERCISES.find((e) => e.id === ex)!;
  it('mixed standards for a straight cable fails with the right mistake', () => {
    const { a } = expectedOrders('straight-t568b');
    const { a: A } = expectedOrders('straight-t568a');
    const r = validate('terminate-straight-b', { endA: [...a], endB: [...A] });
    expect(r.passed).toBe(false);
    expect(r.mistakes).toEqual(expect.arrayContaining(['wire-map', 'mixed-standards']));
  });
  it('wrong standard, split pair, invalid order, half crossover and prep faults', () => {
    const A = expectedOrders('straight-t568a').a;
    expect(validate('terminate-straight-b', { endA: [...A], endB: [...A] }).mistakes).toContain('wrong-standard');
    const split: ConductorId[] = ['wo', 'o', 'wg', 'g', 'wbl', 'bl', 'wbr', 'br'];
    expect(validate('terminate-straight-b', { endA: split, endB: split }).mistakes).toContain('split-pair');
    expect(validate('terminate-straight-b', { endA: ['wo', 'wo', 'wg', 'bl', 'wbl', 'g', 'wbr', 'br'], endB: [...A] }).mistakes).toContain('valid-orders');
    const fast = expectedOrders('crossover-fast');
    const r = validate('terminate-crossover-gigabit', { endA: [...fast.a], endB: [...fast.b] });
    expect(r.passed).toBe(false);
    expect(r.checklist.find((c) => c.code === 'wire-map')?.detail).toMatch(/10\/100/);
    const B = expectedOrders('straight-t568b').a;
    const prep = validate('terminate-straight-b', { endA: [...B], endB: [...B], prepB: { seated: true, jacketInRelief: false, untwistOk: false } });
    expect(prep.mistakes).toEqual(['strain-relief', 'untwist']);
    expect(prep.checklist.find((c) => c.code === 'strain-relief')?.ids).toEqual(['B']);
    expect(prep.passed).toBe(false);
    expect(prep.score).toBeLessThan(100);
    void sw;
  });
  it('rollover answer is a mirror of the other end; a crossover is not accepted', () => {
    const f = expectedOrders('crossover-fast');
    expect(validate('terminate-rollover', { endA: [...f.a], endB: [...f.b] }).passed).toBe(false);
  });
});

describe('diagnose', () => {
  for (const ex of DIAGNOSE_EXERCISES) {
    it(`${ex.id}: right answer passes, others fail with an explanation`, () => {
      expect(ex.options).toContain(ex.answer);
      expect(new Set(ex.options).size).toBe(ex.options.length);
      expect(validate(ex.id, { diagnosis: ex.answer }).passed).toBe(true);
      for (const o of ex.options.filter((x) => x !== ex.answer)) {
        const r = validate(ex.id, { diagnosis: o });
        expect(r.passed).toBe(false);
        expect(r.checklist[0].detail).toContain(DIAGNOSES[o].label);
        expect(optionExplanation(ex, o)).toMatch(/^No es/);
      }
    });
    it(`${ex.id}: instruments agree with the intended fault`, () => {
      const t = runBasicTester(ex.cable);
      const c = runCertifier(ex.cable);
      const a = analyzeCable(ex.cable);
      switch (ex.answer) {
        case 'open': expect(a.kind).toBe('open'); expect(c.failing).toContain('wiremap'); break;
        case 'not-seated': expect(a.kind).toBe('open'); expect(a.findings.some((f) => f.code === 'not-seated')).toBe(true); break;
        case 'short': expect(a.kind).toBe('short'); break;
        case 'reversed-pair': case 'crossed-pair': case 'miswire': expect(a.kind).toBe(ex.answer); break;
        case 'split-pair': expect(t.verdict).toBe('straight-ok'); expect(c.failing).toEqual(['wiremap', 'next']); break;
        case 'excess-untwist': expect(t.verdict).toBe('straight-ok'); expect(c.failing).toEqual(['next', 'return-loss']); break;
        case 'too-long': expect(t.verdict).toBe('straight-ok'); expect(c.failing).toEqual(['length', 'insertion-loss']); break;
        case 'strain-relief': expect(t.verdict).toBe('straight-ok'); expect(c.pass).toBe(true); break;
        case 'wrong-cable-type': expect(a.kind).toBe('crossover-fast'); break;
        case 'two-pairs': expect(a.speedMbps).toBe(100); break;
      }
    });
  }
  it('every diagnosis has text', () => {
    for (const d of Object.values(DIAGNOSES)) for (const k of ['label', 'signature', 'cause', 'fix'] as const) expect(d[k].length).toBeGreaterThan(5);
  });
});

describe('media', () => {
  for (const ex of MEDIA_EXERCISES) {
    it(`${ex.id}: solution is correct, mistakes are not`, () => {
      expect(evaluateChoice(ex.solution, ex.scenario).verdict).toBe('correct');
      const ok = validate(ex.id, { choice: ex.solution });
      expect(ok.passed).toBe(true);
      expect(ok.score).toBe(100);
      expect(ex.mistakes.length).toBeGreaterThan(0);
      for (const m of ex.mistakes) {
        expect(evaluateChoice(m.choice, ex.scenario).verdict).not.toBe('correct');
        expect(m.why.length).toBeGreaterThan(10);
        const r = validate(ex.id, { choice: m.choice });
        expect(r.score).toBeLessThan(100);
      }
    });
  }
  it('an invalid combination does not pass', () => {
    const ex = MEDIA_EXERCISES[0];
    const r = validate(ex.id, { choice: { medium: 'om3', connector: 'lc', transceiver: '1000base-sx', jacket: 'riser' } });
    expect(r.passed).toBe(false);
    expect(r.score).toBeLessThanOrEqual(40);
  });
});

describe('fiber', () => {
  for (const ex of FIBER_EXERCISES) {
    it(`${ex.id}: solution passes`, () => {
      const r = computeFiberBudget(ex.input);
      const res = validate(ex.id, { totalLossDb: r.totalLossDb, marginDb: r.marginDb, verdict: r.verdict });
      expect(res.passed).toBe(true);
    });
  }
  it('known expected verdicts', () => {
    const v = (id: string) => computeFiberBudget(FIBER_EXERCISES.find((e) => e.id === id)!.input);
    expect(v('fiber-sx-om3').verdict).toBe('pass');
    expect(v('fiber-sr-om4-typical')).toMatchObject({ totalLossDb: 1.5, marginDb: 1.1, verdict: 'pass' });
    expect(v('fiber-sr-four-connectors').verdict).toBe('fail');
    expect(v('fiber-lr-os2-splices').verdict).toBe('marginal');
    expect(v('fiber-er-long').verdict).toBe('fail');
    expect(v('fiber-er-short')).toMatchObject({ totalLossDb: 2.6, verdict: 'overload' });
    expect(v('fiber-om1-reach')).toMatchObject({ totalLossDb: 2.55, marginDb: 4.95, verdict: 'fail' });
  });
  it('typical mistakes are named', () => {
    const id = 'fiber-sx-om3';
    expect(validate(id, { totalLossDb: 0.9, marginDb: 6.6, verdict: 'pass' }).mistakes).toEqual(expect.arrayContaining(['forgot-connectors']));
    expect(validate(id, { totalLossDb: 1.5, marginDb: 6, verdict: 'pass' }).mistakes).toEqual(expect.arrayContaining(['forgot-fiber']));
    expect(validate('fiber-lr-os2-splices', { totalLossDb: 5.5, marginDb: 0.7, verdict: 'marginal' }).mistakes).toContain('forgot-splices');
    const w = validate('fiber-lr-os2-splices', { totalLossDb: 6.1, marginDb: 0.1, verdict: 'pass' });
    expect(w.passed).toBe(false);
    expect(w.mistakes).toEqual(['verdict']);
    const reach = validate('fiber-om1-reach', { totalLossDb: 2.55, marginDb: 4.95, verdict: 'pass' });
    expect(reach.mistakes).toEqual(['ignored-reach']);
  });
});

describe('poe', () => {
  for (const ex of POE_EXERCISES) {
    it(`${ex.id}: solution passes`, () => {
      const r = computePoeBudget(ex.switch);
      expect(validate(ex.id, { allocatedW: r.allocatedW, deniedPortIds: r.deniedPortIds }).passed).toBe(true);
    });
  }
  it('hand-checked results', () => {
    const r = (id: string) => computePoeBudget(POE_EXERCISES.find((e) => e.id === id)!.switch);
    expect(r('poe-phones-24')).toMatchObject({ allocatedW: 369.6, deniedPortIds: [] });
    expect(r('poe-mixed-240')).toMatchObject({ allocatedW: 233.8, deniedPortIds: ['P20'] });
    expect(r('poe-priority-125')).toMatchObject({ allocatedW: 120, deniedPortIds: ['P1', 'P2'] });
    expect(r('poe-port-limit')).toMatchObject({ allocatedW: 101.8, deniedPortIds: ['P3'] });
    expect(r('poe-bt-1000')).toMatchObject({ allocatedW: 990, deniedPortIds: ['P22', 'P23', 'P24'] });
  });
  it('using PD power instead of PSE power is called out', () => {
    const res = validate('poe-phones-24', { allocatedW: 310.8, deniedPortIds: [] });
    expect(res.passed).toBe(false);
    expect(res.mistakes).toEqual(['used-pd-power']);
    const wrongDenied = validate('poe-mixed-240', { allocatedW: 233.8, deniedPortIds: ['P19'] });
    expect(wrongDenied.mistakes).toEqual(['denied-ports']);
  });
});

describe('patching', () => {
  for (const job of PATCHING_JOBS) {
    it(`${job.id}: solution passes`, () => {
      const r = validate(job.id, { state: job.solution });
      expect(r.passed).toBe(true);
      expect(r.score).toBe(100);
    });
  }
  it('empty or initial state fails', () => {
    for (const job of PATCHING_JOBS) {
      const r = validate(job.id, { state: job.initial });
      expect(r.passed).toBe(false);
      expect(r.score).toBeLessThan(100);
    }
  });
  it('relabel job: fixed cords but wrong labels still fails on labels only', () => {
    const job = PATCHING_JOBS[3];
    const r = validate(job.id, { state: { ...job.solution, labels: job.initial.labels } });
    expect(r.mistakes).toEqual(['labels']);
  });
  it('relabel job: right labels but broken cords fails on rows', () => {
    const job = PATCHING_JOBS[3];
    const r = validate(job.id, { state: { ...job.initial, labels: job.solution.labels } });
    expect(r.passed).toBe(false);
    expect(r.mistakes.some((m) => m.startsWith('row-'))).toBe(true);
  });
});
