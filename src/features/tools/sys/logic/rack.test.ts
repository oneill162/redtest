import { describe, expect, it } from 'vitest';
import { devicesThatFit, fitDevices, lengthToUnits, unitsToLength } from './rack';

describe('rack units', () => {
  it('42 U = 1866.9 mm = 73.5 in', () => {
    const r = unitsToLength(42);
    expect(r.ok && r.value.mm).toBeCloseTo(1866.9, 6);
    expect(r.ok && r.value.inches).toBeCloseTo(73.5, 6);
    const one = unitsToLength(1);
    expect(one.ok && one.value.deviceMm).toBeCloseTo(43.66, 6);
  });
  it('rejects invalid units', () => {
    expect(unitsToLength(0).ok).toBe(false);
    expect(unitsToLength(1.3).ok).toBe(false);
    expect(unitsToLength(NaN).ok).toBe(false);
  });
  it('length to units', () => {
    const r = lengthToUnits(1000, 'mm');
    expect(r.ok && r.value.wholeUnits).toBe(22);
    expect(r.ok && r.value.leftoverMm).toBeCloseTo(1000 - 22 * 44.45, 6);
    const i = lengthToUnits(73.5, 'in');
    expect(i.ok && i.value.wholeUnits).toBe(42);
    expect(lengthToUnits(-1).ok).toBe(false);
  });
});

describe('fitDevices', () => {
  it('stacks devices and counts free space', () => {
    const r = fitDevices(42, [{ name: 'UPS', units: 3 }, { name: 'Server', units: 2, quantity: 4 }, { name: 'Switch', units: 1, quantity: 2 }], 2);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.usedUnits).toBe(13);
    expect(r.value.freeUnits).toBe(27);
    expect(r.value.placements[1].startU).toBe(4);
    expect(r.value.placements[1].endU).toBe(11);
    expect(r.value.allFit).toBe(true);
  });
  it('reports overflow', () => {
    const r = fitDevices(12, [{ name: 'Server', units: 2, quantity: 7 }]);
    expect(r.ok && r.value.allFit).toBe(false);
    expect(r.ok && r.value.missingUnits).toBe(2);
  });
  it('validates', () => {
    expect(fitDevices(0, []).ok).toBe(false);
    expect(fitDevices(42, [{ name: 'x', units: 0 }]).ok).toBe(false);
    expect(fitDevices(42, [], 50).ok).toBe(false);
  });
  it('devicesThatFit', () => {
    const r = devicesThatFit(42, 2, 4);
    expect(r.ok && r.value.count).toBe(19);
    expect(r.ok && r.value.leftoverUnits).toBe(0);
    expect(devicesThatFit(42, 0).ok).toBe(false);
  });
});
