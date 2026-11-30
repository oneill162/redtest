import { listInstalled, platformOf } from './build';
import { listParts } from './catalog/parts';
import { slotLabel } from './slots';
import type { BuildState, EightyPlus, Part, PowerEstimate, PowerLine, PsuForm, PsuPart } from './types';

/**
 * 80 PLUS minimum efficiency at 50 % load.
 *  - fixed PSUs are certified under the "115 V internal non-redundant" program;
 *  - hot-plug server PSUs under "230 V internal redundant".
 */
export const EIGHTY_PLUS_EFFICIENCY: Record<PsuForm, Record<EightyPlus, number>> = {
  fixed: { Bronze: 0.85, Silver: 0.88, Gold: 0.9, Platinum: 0.92, Titanium: 0.94 },
  'hot-plug': { Bronze: 0.85, Silver: 0.89, Gold: 0.92, Platinum: 0.94, Titanium: 0.96 },
};

/** Efficiency assumed for wall-power figures while no PSU is installed. */
export const DEFAULT_EFFICIENCY = 0.9;
/** 1 W of electrical power ends up as 3.412 BTU/h of heat. */
export const BTU_PER_WATT_HOUR = 3.412;
/** Rule of thumb: keep the peak at or below 80 % of the PSU rating (20 % headroom). */
export const PSU_MIN_MARGIN = 0.2;
/** Where "typical" sits between idle and peak (rule of thumb for a moderately loaded server). */
export const TYPICAL_LOAD_FACTOR = 0.55;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Idle and peak draw of one part (rules of thumb, documented in the README). */
export function partPower(part: Part): { idleW: number; peakW: number } | null {
  switch (part.category) {
    case 'cpu':
      // Peak = TDP (sustained); short turbo bursts can exceed it. Idle ≈ 20 % of TDP.
      return { idleW: round1(part.tdpW * 0.2), peakW: part.tdpW };
    case 'dimm':
      return { idleW: round1(part.powerW * 0.4), peakW: part.powerW };
    case 'drive':
      return { idleW: part.idleW, peakW: part.activeW };
    case 'storage-controller':
    case 'nic':
    case 'boot-card':
      return { idleW: round1(part.powerW * 0.7), peakW: part.powerW };
    case 'fan':
      return { idleW: round1(part.powerW * 0.3), peakW: part.powerW };
    default:
      return null;
  }
}

function typical(idleW: number, peakW: number): number {
  return round1(idleW + (peakW - idleW) * TYPICAL_LOAD_FACTOR);
}

/** Smallest catalog PSU of the platform's form that keeps the 20 % headroom, else the raw requirement rounded up to 50 W. */
function recommendPsu(build: BuildState, peakW: number): number {
  const platform = platformOf(build);
  const needed = peakW / (1 - PSU_MIN_MARGIN);
  const sizes = listParts('psu')
    .filter((p) => p.form === platform.psu.form && p.watts <= platform.psu.maxWatts)
    .map((p) => p.watts)
    .sort((a, b) => a - b);
  return sizes.find((w) => w >= needed) ?? Math.ceil(needed / 50) * 50;
}

/**
 * Power budget of the build as configured: every installed part counts, whether or not it is
 * currently detected, because a PSU is sized for the configuration.
 */
export function estimatePower(build: BuildState): PowerEstimate {
  const platform = platformOf(build);
  const lines: PowerLine[] = [
    {
      source: 'platform',
      partId: null,
      label: `${platform.name} (placa, BMC y backplane)`,
      idleW: platform.basePower.idleW,
      typicalW: typical(platform.basePower.idleW, platform.basePower.peakW),
      peakW: platform.basePower.peakW,
    },
  ];

  const healthyPsus: PsuPart[] = [];
  const installedPsus: PsuPart[] = [];
  for (const { slot, item, part } of listInstalled(build)) {
    if (part.category === 'psu') {
      installedPsus.push(part);
      if (item.seated && !item.damaged) healthyPsus.push(part);
      continue;
    }
    const draw = partPower(part);
    if (!draw) continue;
    lines.push({
      source: slot,
      partId: part.id,
      label: `${slotLabel(build.platformId, slot)}: ${part.name}`,
      idleW: draw.idleW,
      typicalW: typical(draw.idleW, draw.peakW),
      peakW: draw.peakW,
    });
  }

  const sum = (pick: (l: PowerLine) => number): number => round1(lines.reduce((acc, l) => acc + pick(l), 0));
  const idleW = sum((l) => l.idleW);
  const typicalW = sum((l) => l.typicalW);
  const peakW = sum((l) => l.peakW);

  let efficiency = DEFAULT_EFFICIENCY;
  let efficiencySource = 'Sin PSU instalada: se asume 90 %.';
  if (installedPsus.length > 0) {
    const worst = installedPsus.reduce((a, b) => (EIGHTY_PLUS_EFFICIENCY[a.form][a.efficiency] <= EIGHTY_PLUS_EFFICIENCY[b.form][b.efficiency] ? a : b));
    efficiency = EIGHTY_PLUS_EFFICIENCY[worst.form][worst.efficiency];
    efficiencySource = `80 PLUS ${worst.efficiency}: ${Math.round(efficiency * 100)} % al 50 % de carga.`;
  }

  const wall = (dc: number): number => round1(dc / efficiency);
  const wallIdleW = wall(idleW);
  const wallTypicalW = wall(typicalW);
  const wallPeakW = wall(peakW);

  const totalW = healthyPsus.reduce((acc, p) => acc + p.watts, 0);
  const redundantW = healthyPsus.length >= 2 ? totalW - Math.max(...healthyPsus.map((p) => p.watts)) : 0;
  const sizingW = healthyPsus.length >= 2 ? redundantW : totalW;

  return {
    lines,
    idleW,
    typicalW,
    peakW,
    efficiency,
    efficiencySource,
    wallIdleW,
    wallTypicalW,
    wallPeakW,
    btuPerHourTypical: Math.round(wallTypicalW * BTU_PER_WATT_HOUR),
    btuPerHourPeak: Math.round(wallPeakW * BTU_PER_WATT_HOUR),
    recommendedPsuW: recommendPsu(build, peakW),
    psu: {
      installed: installedPsus.length,
      totalW,
      redundantW,
      sizingW,
      margin: sizingW > 0 ? (sizingW - peakW) / sizingW : null,
      redundancy: healthyPsus.length < 2 ? 'none' : peakW <= redundantW ? 'redundant' : 'insufficient',
    },
  };
}
