import { describe, expect, it } from 'vitest';
import { calculateRaid } from './raid';
import { raidSurvival } from './survival';

function run(level: Parameters<typeof calculateRaid>[0]['level'], n: number, failed: number[], hotSpares = 0) {
  const r = calculateRaid({ level, diskSizes: Array.from({ length: n }, () => 4), unit: 'TB', hotSpares });
  if (!r.ok) throw new Error(r.error.message);
  return raidSurvival(level, r.value.layout, new Set(failed));
}

describe('raidSurvival', () => {
  it('RAID 5 survives one failure and loses data with two', () => {
    expect(run('5', 4, [0]).status).toBe('degraded');
    expect(run('5', 4, [0]).remainingWorstCase).toBe(0);
    expect(run('5', 4, [0, 1]).status).toBe('lost');
  });
  it('RAID 6 survives two failures', () => {
    const s = run('6', 5, [1, 3]);
    expect(s.status).toBe('degraded');
    expect(s.remainingWorstCase).toBe(0);
    expect(run('6', 5, [1, 3, 4]).status).toBe('lost');
  });
  it('RAID 10 depends on which disks fail', () => {
    expect(run('10', 6, [0, 2, 4]).status).toBe('degraded'); // one per pair
    expect(run('10', 6, [0, 1]).status).toBe('lost'); // both of pair 1
  });
  it('RAID 0 loses everything, JBOD only part', () => {
    expect(run('0', 2, [1]).status).toBe('lost');
    expect(run('JBOD', 3, [1]).status).toBe('partial');
  });
  it('RAID 1 with three disks survives two failures', () => {
    expect(run('1', 3, [0, 1]).status).toBe('degraded');
    expect(run('1', 3, [0, 1, 2]).status).toBe('lost');
  });
  it('RAID 50 tolerates one failure per span', () => {
    expect(run('50', 6, [0, 3]).status).toBe('degraded');
    expect(run('50', 6, [0, 1]).status).toBe('lost');
  });
  it('spares do not count as array disks and take over', () => {
    expect(run('5', 4, [3], 1).status).toBe('optimal'); // disk index 3 is the spare
    const s = run('5', 4, [0], 1);
    expect(s.status).toBe('degraded');
    expect(s.spareTakesOver).toBe(true);
  });
});
