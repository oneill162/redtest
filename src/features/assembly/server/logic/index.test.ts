import { describe, expect, it } from 'vitest';
import * as api from './index';

describe('public API', () => {
  it('exports the documented entry points', () => {
    for (const name of ['createBuild', 'applyAction', 'play', 'validateBuild', 'estimatePower', 'simulatePost', 'raidLayout', 'raidOverview', 'getProcedure', 'procedureProgress', 'WORK_ORDERS', 'validateWorkOrder', 'DIAGNOSTICS', 'diagnosticSymptoms', 'assemble']) {
      expect(api, name).toHaveProperty(name);
    }
  });
  it('every result object is JSON-serializable and survives a save/load round trip', () => {
    const b = api.assemble(api.REFERENCE_BLUEPRINTS['rack-1u']);
    const saved = JSON.parse(JSON.stringify(b)) as typeof b;
    expect(saved).toEqual(b);
    // the restored build behaves exactly like the original
    expect(api.simulatePost(saved)).toEqual(api.simulatePost(b));
    const next = api.applyAction(saved, { type: 'press-power' });
    expect(JSON.parse(JSON.stringify(next))).toEqual(next);
    for (const value of [api.validateBuild(b), api.estimatePower(b), api.simulatePost(b), api.raidOverview(b), api.validateWorkOrder(api.WORK_ORDERS[0] as api.WorkOrder, b)]) {
      expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    }
  });
  it('rule code does not use randomness or the clock', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('.', import.meta.url).pathname;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts') && x !== 'testkit.ts')) {
      const src = readFileSync(dir + f, 'utf8');
      expect(src, f).not.toMatch(/Math\.random|Date\.now|new Date\(|performance\.now/);
      expect(src, f).not.toMatch(/from 'react'|document\.|window\./);
    }
  });
});
