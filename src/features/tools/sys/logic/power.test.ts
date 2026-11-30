import { describe, expect, it } from 'vitest';
import { COMMON_CIRCUITS, DEFAULT_POWER_FACTOR, STANDARD_UPS_VA, calculatePower, checkCircuit, estimateUpsRuntime, sizeUps } from './power';

function value<T>(r: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.message}`);
  return r.value;
}
function code(r: { ok: boolean; error?: { code: string } }): string {
  return r.ok ? 'ok' : (r.error?.code ?? '?');
}

describe('calculatePower', () => {
  const items = [
    { name: 'Server', watts: 500, quantity: 2, powerFactor: 1 },
    { name: 'Switch', watts: 180, powerFactor: 0.9 },
  ];

  it('adds watts and VA (2 × 500 W PF 1 + 180 W PF 0.9 = 1180 W, 1200 VA)', () => {
    const p = value(calculatePower({ items }));
    expect(p.totalWatts).toBe(1180);
    expect(p.totalVa).toBeCloseTo(1200, 9);
    expect(p.powerFactor).toBeCloseTo(1180 / 1200, 12);
    expect(p.items.map((i) => [i.name, i.quantity, i.totalWatts, Math.round(i.totalVa)])).toEqual([
      ['Server', 2, 1000, 1000],
      ['Switch', 1, 180, 200],
    ]);
    expect(p.items[0].sharePercent).toBeCloseTo(84.7458, 3);
    expect(p.items.every((i) => !i.assumedPowerFactor)).toBe(true);
  });

  it('computes amps at 120/208/230 V (A = VA ÷ V)', () => {
    const p = value(calculatePower({ items }));
    expect(p.amps.map((a) => a.voltage)).toEqual([120, 208, 230]);
    expect(p.amps[0].amps).toBeCloseTo(10, 9);
    expect(p.amps[1].amps).toBeCloseTo(5.7692, 4);
    expect(p.amps[2].amps).toBeCloseTo(5.2174, 4);
    expect(p.amps[0].text).toBe('10 A a 120 V');
    expect(value(calculatePower({ items, voltages: [240] })).amps[0].amps).toBeCloseTo(5, 9);
  });

  it('computes heat: 1180 W × 3.412 = 4026 BTU/h = 0.336 tons', () => {
    const p = value(calculatePower({ items }));
    expect(p.btuPerHour).toBeCloseTo(4026.327, 2);
    expect(p.coolingTons).toBeCloseTo(0.33553, 4);
    expect(p.coolingKw).toBe(1.18);
  });

  it('computes energy and cost (1180 W × 730 h = 861.4 kWh; × 0.15 = 129.21)', () => {
    const p = value(calculatePower({ items, tariffPerKwh: 0.15, currency: 'USD' }));
    expect(p.energy.kwhPerMonth).toBeCloseTo(861.4, 9);
    expect(p.energy.kwhPerYear).toBeCloseTo(10336.8, 9);
    expect(p.energy.kwhPerDay).toBeCloseTo(28.32, 9);
    expect(p.energy.costPerMonth).toBeCloseTo(129.21, 9);
    expect(p.energy.costPerYear).toBeCloseTo(1550.52, 9);
    expect(p.steps[p.steps.length - 1].result).toBe('129.21 USD');
  });

  it('leaves costs null without a tariff and honours hours and average load', () => {
    const p = value(calculatePower({ items, hoursPerMonth: 720, averageLoadPercent: 60 }));
    expect(p.energy.costPerMonth).toBeNull();
    expect(p.energy.costPerYear).toBeNull();
    expect(p.energy.averageWatts).toBeCloseTo(708, 9);
    // 708 W × 720 h ÷ 1000
    expect(p.energy.kwhPerMonth).toBeCloseTo(509.76, 9);
    // the average load only affects energy, not the electrical sizing
    expect(p.totalWatts).toBe(1180);
  });

  it('assumes a default power factor and says so', () => {
    const p = value(calculatePower({ items: [{ name: 'NAS', watts: 95 }] }));
    expect(p.items[0].powerFactor).toBe(DEFAULT_POWER_FACTOR);
    expect(p.items[0].assumedPowerFactor).toBe(true);
    expect(p.totalVa).toBeCloseTo(100, 9);
    expect(p.notes.some((n) => n.includes('0.95'))).toBe(true);
  });

  it('explains every step', () => {
    const p = value(calculatePower({ items }));
    expect(p.steps.map((s) => s.title)).toEqual([
      'Suma la potencia real (W)',
      'Calcula la potencia aparente (VA)',
      'Corriente en el circuito (A)',
      'Calor que hay que retirar (BTU/h)',
      'Toneladas de refrigeración',
      'Energía por mes (kWh)',
    ]);
    expect(p.steps[0].formula).toBe('2 × 500 + 180');
    expect(p.steps[0].result).toBe('1180 W');
  });

  it('validates the list', () => {
    expect(code(calculatePower({ items: [] }))).toBe('no-items');
    expect(code(calculatePower({ items: [{ name: 'x', watts: 0 }] }))).toBe('invalid-watts');
    expect(code(calculatePower({ items: [{ name: 'x', watts: Number.NaN }] }))).toBe('invalid-watts');
    expect(code(calculatePower({ items: [{ name: 'x', watts: 100, quantity: 0 }] }))).toBe('invalid-quantity');
    expect(code(calculatePower({ items: [{ name: 'x', watts: 100, quantity: 1.5 }] }))).toBe('invalid-quantity');
    expect(code(calculatePower({ items: [{ name: 'x', watts: 100, powerFactor: 1.2 }] }))).toBe('invalid-power-factor');
    expect(code(calculatePower({ items: [{ name: 'x', watts: 100, powerFactor: 0 }] }))).toBe('invalid-power-factor');
    expect(code(calculatePower({ items, tariffPerKwh: -1 }))).toBe('invalid-tariff');
    expect(code(calculatePower({ items, hoursPerMonth: 800 }))).toBe('invalid-hours');
    expect(code(calculatePower({ items, averageLoadPercent: 0 }))).toBe('invalid-load-percent');
    expect(code(calculatePower({ items, voltages: [0] }))).toBe('invalid-voltage');
    const r = calculatePower({ items: [{ name: 'UPS viejo', watts: -5 }] });
    expect(r.ok === false && r.error.message).toContain('"UPS viejo"');
    expect(r.ok === false && r.error.field).toBe('items[0].watts');
  });
});

describe('checkCircuit — 80 % rule', () => {
  it('accepts 1800 VA on 120 V / 20 A (15 A of a 16 A limit)', () => {
    const c = value(checkCircuit({ loadVa: 1800, voltage: 120, breakerAmps: 20 }));
    expect(c.loadAmps).toBeCloseTo(15, 9);
    expect(c.continuousLimitAmps).toBeCloseTo(16, 9);
    expect(c.continuousLimitVa).toBeCloseTo(1920, 9);
    expect(c.breakerVa).toBe(2400);
    expect(c.utilizationPercent).toBeCloseTo(75, 9);
    expect(c.headroomAmps).toBeCloseTo(1, 9);
    expect(c.headroomVa).toBeCloseTo(120, 9);
    expect(c.status).toBe('ok');
    expect(c.statusText).toMatch(/^Correcto/);
    expect(c.redundant).toBeNull();
  });
  it('accepts a load exactly at the limit', () => {
    expect(value(checkCircuit({ loadVa: 1920, voltage: 120, breakerAmps: 20 })).status).toBe('ok');
    expect(value(checkCircuit({ loadVa: 0, voltage: 120, breakerAmps: 20 })).status).toBe('ok');
  });
  it('flags loads between 80 % and 100 %', () => {
    const c = value(checkCircuit({ loadVa: 2000, voltage: 120, breakerAmps: 20 }));
    expect(c.loadAmps).toBeCloseTo(16.6667, 4);
    expect(c.status).toBe('over-continuous-limit');
    expect(c.headroomAmps).toBeLessThan(0);
    expect(c.statusText).toMatch(/^Atención/);
  });
  it('flags overloads', () => {
    const c = value(checkCircuit({ loadVa: 2500, voltage: 120, breakerAmps: 20 }));
    expect(c.status).toBe('overload');
    expect(c.utilizationPercent).toBeCloseTo(104.1667, 3);
    expect(c.statusText).toMatch(/^Sobrecarga/);
  });
  it('models redundant A + B feeds', () => {
    const c = value(checkCircuit({ loadVa: 1800, voltage: 120, breakerAmps: 20, redundantFeeds: true }));
    expect(c.redundant?.normalAmpsPerFeed).toBeCloseTo(7.5, 9);
    expect(c.redundant?.normalUtilizationPercent).toBeCloseTo(37.5, 9);
    expect(c.redundant?.failoverAmps).toBeCloseTo(15, 9);
    expect(c.redundant?.note).toContain('40 %');
    expect(c.steps).toHaveLength(4);
  });
  it('accepts another continuous factor and validates input', () => {
    expect(value(checkCircuit({ loadVa: 3600, voltage: 230, breakerAmps: 16, continuousFactor: 1 })).status).toBe('ok');
    expect(code(checkCircuit({ loadVa: -1, voltage: 120, breakerAmps: 20 }))).toBe('invalid-load');
    expect(code(checkCircuit({ loadVa: 100, voltage: 0, breakerAmps: 20 }))).toBe('invalid-voltage');
    expect(code(checkCircuit({ loadVa: 100, voltage: 120, breakerAmps: 0 }))).toBe('invalid-breaker');
    expect(code(checkCircuit({ loadVa: 100, voltage: 120, breakerAmps: 20, continuousFactor: 1.2 }))).toBe('invalid-factor');
  });
  it('lists common circuits with VA at 80 %', () => {
    for (const c of COMMON_CIRCUITS) expect(c.continuousVa).toBeCloseTo(c.voltage * c.breakerAmps * 0.8, 9);
    expect(COMMON_CIRCUITS.find((c) => c.label === '120 V / 20 A')?.continuousVa).toBe(1920);
    expect(COMMON_CIRCUITS.find((c) => c.label === '208 V / 30 A')?.continuousVa).toBe(4992);
  });
});

describe('sizeUps', () => {
  it('sizes with growth and headroom; the W limit decides (950 W / 1000 VA → 2000 VA)', () => {
    const u = value(sizeUps({ loadWatts: 950 }));
    expect(u.loadVa).toBeCloseTo(1000, 9);
    expect(u.designWatts).toBeCloseTo(1140, 9);
    expect(u.designVa).toBeCloseTo(1200, 9);
    expect(u.requiredWatts).toBeCloseTo(1425, 9);
    expect(u.requiredVa).toBeCloseTo(1500, 9);
    // 1425 W ÷ 0.9 = 1583.33 VA > 1500 VA
    expect(u.minimumUpsVa).toBeCloseTo(1583.333, 3);
    expect(u.limitingFactor).toBe('watts');
    expect(u.recommended?.va).toBe(2000);
    expect(u.recommended?.watts).toBeCloseTo(1800, 9);
    expect(u.recommended?.loadPercentToday).toBeCloseTo(52.7778, 3);
    expect(u.recommended?.loadPercentWithGrowth).toBeCloseTo(63.3333, 3);
    expect(u.steps).toHaveLength(4);
  });
  it('lets the VA limit decide when the UPS has unity power factor', () => {
    const u = value(sizeUps({ loadWatts: 950, loadVa: 1000, upsPowerFactor: 1 }));
    expect(u.minimumUpsVa).toBeCloseTo(1500, 9);
    expect(u.limitingFactor).toBe('va');
    expect(u.recommended?.va).toBe(1500);
  });
  it('matches the documented example (1350 W / 1421 VA → 2250 VA → 3000 VA)', () => {
    const u = value(sizeUps({ loadWatts: 1350, loadVa: 1421 }));
    expect(u.minimumUpsVa).toBeCloseTo(2250, 9);
    expect(u.recommended?.va).toBe(3000);
    expect(u.recommended?.loadPercentToday).toBeCloseTo(50, 9);
  });
  it('honours custom growth and headroom', () => {
    const u = value(sizeUps({ loadWatts: 900, loadVa: 900, growthPercent: 0, maxLoadPercent: 100, upsPowerFactor: 0.9 }));
    expect(u.minimumUpsVa).toBeCloseTo(1000, 9);
    expect(u.recommended?.va).toBe(1000);
    expect(u.recommended?.loadPercentToday).toBeCloseTo(100, 9);
  });
  it('returns no recommendation beyond the standard sizes', () => {
    const u = value(sizeUps({ loadWatts: 200000 }));
    expect(u.recommended).toBeNull();
    expect(u.steps[3].title).toMatch(/Fuera/);
    expect(STANDARD_UPS_VA[STANDARD_UPS_VA.length - 1]).toBe(100000);
  });
  it('validates input', () => {
    expect(code(sizeUps({ loadWatts: 0 }))).toBe('invalid-load');
    expect(code(sizeUps({ loadWatts: 1000, loadVa: 900 }))).toBe('va-less-than-watts');
    expect(code(sizeUps({ loadWatts: 1000, growthPercent: -5 }))).toBe('invalid-growth');
    expect(code(sizeUps({ loadWatts: 1000, maxLoadPercent: 0 }))).toBe('invalid-load-percent');
    expect(code(sizeUps({ loadWatts: 1000, upsPowerFactor: 1.5 }))).toBe('invalid-power-factor');
  });
});

describe('estimateUpsRuntime', () => {
  const battery = { batteryVoltage: 12, batteryAh: 18, batteryCount: 2 };

  it('estimates a 1000 W load on 2 × 12 V 18 Ah', () => {
    const r = value(estimateUpsRuntime({ loadWatts: 1000, ...battery }));
    expect(r.nominalWh).toBe(432);
    expect(r.deliverableWh).toBeCloseTo(388.8, 9);
    // ideal: 388.8 Wh ÷ 1000 W = 0.3888 h = 23.33 min
    expect(r.idealMinutes).toBeCloseTo(23.328, 6);
    // Peukert: 20 h × (388.8 ÷ 20000)^1.25 = 20 × 0.0072589 = 0.14518 h = 8.71 min
    expect(r.estimatedMinutes).toBeCloseTo(8.71, 2);
    expect(r.estimatedMinutes).toBeLessThan(r.idealMinutes);
    expect(r.estimatedText).toBe('8 min 43 s');
    expect(r.isEstimate).toBe(true);
    expect(r.caveats.length).toBeGreaterThanOrEqual(3);
    expect(r.steps).toHaveLength(4);
  });
  it('lasts more than twice as long at half the load (Peukert)', () => {
    const full = value(estimateUpsRuntime({ loadWatts: 1000, ...battery }));
    const half = value(estimateUpsRuntime({ loadWatts: 500, ...battery }));
    // 20 h × (388.8 ÷ 10000)^1.25 = 0.34529 h = 20.72 min
    expect(half.estimatedMinutes).toBeCloseTo(20.72, 2);
    expect(half.estimatedMinutes / full.estimatedMinutes).toBeCloseTo(2 ** 1.25, 6);
  });
  it('equals the ideal time with exponent 1 or very slow discharges', () => {
    const linear = value(estimateUpsRuntime({ loadWatts: 1000, ...battery, peukertExponent: 1 }));
    expect(linear.estimatedMinutes).toBeCloseTo(linear.idealMinutes, 9);
    const slow = value(estimateUpsRuntime({ loadWatts: 10, ...battery }));
    // 388.8 Wh ÷ 10 W = 38.88 h: slower than the 20 h rating → no correction
    expect(slow.estimatedMinutes).toBeCloseTo(2332.8, 6);
    expect(slow.steps[3].title).toMatch(/Descarga lenta/);
  });
  it('accounts for battery health and efficiency', () => {
    const r = value(estimateUpsRuntime({ loadWatts: 1000, ...battery, batteryHealthPercent: 80, inverterEfficiency: 1, peukertExponent: 1 }));
    // 432 × 0.8 = 345.6 Wh → 20.736 min
    expect(r.deliverableWh).toBeCloseTo(345.6, 9);
    expect(r.idealMinutes).toBeCloseTo(20.736, 6);
  });
  it('validates input', () => {
    expect(code(estimateUpsRuntime({ loadWatts: 0, ...battery }))).toBe('invalid-load');
    expect(code(estimateUpsRuntime({ loadWatts: 100, batteryVoltage: 0, batteryAh: 9 }))).toBe('invalid-battery');
    expect(code(estimateUpsRuntime({ loadWatts: 100, batteryVoltage: 12, batteryAh: -9 }))).toBe('invalid-battery');
    expect(code(estimateUpsRuntime({ loadWatts: 100, ...battery, batteryCount: 0 }))).toBe('invalid-battery');
    expect(code(estimateUpsRuntime({ loadWatts: 100, ...battery, inverterEfficiency: 1.1 }))).toBe('invalid-efficiency');
    expect(code(estimateUpsRuntime({ loadWatts: 100, ...battery, peukertExponent: 0.9 }))).toBe('invalid-exponent');
    expect(code(estimateUpsRuntime({ loadWatts: 100, ...battery, batteryHealthPercent: 120 }))).toBe('invalid-battery');
  });
});
