import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { assemble } from './blueprint';
import { validateBuild } from './validate';
import { simulatePost } from './post';
import { estimatePower } from './power';

it('smoke', () => {
  const tower = assemble({
    platform: 'tower-entry',
    cpus: ['cpu-1200-4c'],
    heatsink: 'hs-1200-std',
    dimms: [{ part: 'dimm-ddr4-udimm-ecc-16', cpu: 1, count: 2 }],
    drives: [{ bay: 1, part: 'hdd-lff-sata-4tb' }],
    psus: ['psu-fixed-300-bronze'],
    os: { drive: 'bay:1' },
  });
  const rack = assemble({
    platform: 'rack-1u',
    cpus: ['cpu-4677-12c', 'cpu-4677-12c'],
    heatsink: 'hs-4677-1u',
    dimms: [
      { part: 'dimm-ddr5-rdimm-32', cpu: 1, count: 4 },
      { part: 'dimm-ddr5-rdimm-32', cpu: 2, count: 4 },
    ],
    cards: [{ slot: 'pcie:1', part: 'boot-m2-mirror' }, { slot: 'ocp:1', part: 'ocp-10g-2p-sfp' }],
    psus: ['psu-hp-800-plat', 'psu-hp-800-plat'],
    os: 'boot-card',
  });
  const out: string[] = [];
  for (const [n, b] of [['tower', tower], ['rack', rack]] as const) {
    out.push(`== ${n}`);
    out.push(JSON.stringify(validateBuild(b).map((f) => `${f.severity}:${f.code}:${f.detail}`), null, 1));
    const p = simulatePost(b);
    out.push(p.outcome + ' ' + p.lines.map((l) => `${l.atMs} [${l.source}] ${l.text}`).join('\n'));
    out.push(JSON.stringify(estimatePower(b).psu) + ' peak ' + estimatePower(b).peakW);
  }
  writeFileSync('/tmp/claude-0/smoke.txt', out.join('\n'));
});
