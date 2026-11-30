import type { DriveMedia, RaidLayout, RaidLevel } from './types';

/** Reference data for every RAID level the simulator knows. All learner-facing text is Spanish. */
export interface RaidLevelInfo {
  level: RaidLevel;
  name: string;
  minDrives: number;
  /** Null = limited only by the controller ports. */
  maxDrives: number | null;
  evenOnly: boolean;
  /** Drive failures survived in the worst case. */
  faultTolerance: number;
  capacityFormula: string;
  summary: string;
  useWhen: string;
}

export const RAID_LEVELS: readonly RaidLevelInfo[] = [
  {
    level: 0,
    name: 'RAID 0 (striping)',
    minDrives: 2,
    maxDrives: null,
    evenOnly: false,
    faultTolerance: 0,
    capacityFormula: 'n × el drive más pequeño',
    summary: 'Reparte los datos entre todos los drives. Máxima capacidad y velocidad, cero tolerancia a fallos: si falla un drive se pierde todo.',
    useWhen: 'Solo para datos temporales o reproducibles (scratch, cache).',
  },
  {
    level: 1,
    name: 'RAID 1 (mirroring)',
    minDrives: 2,
    maxDrives: 2,
    evenOnly: true,
    faultTolerance: 1,
    capacityFormula: '1 × el drive más pequeño',
    summary: 'Dos drives con la misma información. Tolera la falla de uno; aprovecha el 50 % de la capacidad.',
    useWhen: 'Boot volume del sistema operativo y servidores pequeños.',
  },
  {
    level: 5,
    name: 'RAID 5 (striping con paridad)',
    minDrives: 3,
    maxDrives: null,
    evenOnly: false,
    faultTolerance: 1,
    capacityFormula: '(n − 1) × el drive más pequeño',
    summary: 'Paridad distribuida: usa la capacidad de un drive para tolerar la falla de uno. Escrituras más lentas por el cálculo de paridad.',
    useWhen: 'File servers con drives de capacidad moderada y un controller con cache protegida.',
  },
  {
    level: 6,
    name: 'RAID 6 (doble paridad)',
    minDrives: 4,
    maxDrives: null,
    evenOnly: false,
    faultTolerance: 2,
    capacityFormula: '(n − 2) × el drive más pequeño',
    summary: 'Doble paridad: tolera la falla simultánea de dos drives. Es la opción segura con HDDs grandes, cuyo rebuild dura muchas horas.',
    useWhen: 'Repositorios de backup y arrays de muchos drives de alta capacidad.',
  },
  {
    level: 10,
    name: 'RAID 10 (mirrors en stripe)',
    minDrives: 4,
    maxDrives: null,
    evenOnly: true,
    faultTolerance: 1,
    capacityFormula: '(n ÷ 2) × el drive más pequeño',
    summary: 'Stripe de mirrors: rápido en lectura y escritura, rebuild corto. Garantiza 1 falla; tolera más si caen en mirrors distintos.',
    useWhen: 'Bases de datos y cargas con muchas escrituras aleatorias.',
  },
];

export function raidLevelInfo(level: RaidLevel): RaidLevelInfo {
  const info = RAID_LEVELS.find((l) => l.level === level);
  if (!info) throw new Error(`Unknown RAID level: ${String(level)}`);
  return info;
}

/**
 * Capacity and fault tolerance of a RAID set built from drives of the given sizes (GB).
 * Every member contributes only as much as the smallest one; the rest is wasted.
 */
export function raidLayout(level: RaidLevel, sizesGb: readonly number[]): RaidLayout {
  const info = raidLevelInfo(level);
  const n = sizesGb.length;
  const rawGb = sizesGb.reduce((a, b) => a + b, 0);
  const empty: RaidLayout = {
    ok: false,
    error: null,
    level,
    drives: n,
    rawGb,
    usableGb: 0,
    wastedGb: 0,
    redundancyGb: 0,
    faultTolerance: 0,
    bestCaseFaultTolerance: 0,
    efficiency: 0,
  };

  if (n < info.minDrives) {
    return { ...empty, error: `RAID ${level} necesita al menos ${info.minDrives} drives y seleccionaste ${n}.` };
  }
  if (info.maxDrives !== null && n > info.maxDrives) {
    return { ...empty, error: `RAID ${level} usa exactamente ${info.maxDrives} drives; para más drives con mirroring usa RAID 10.` };
  }
  if (info.evenOnly && n % 2 !== 0) {
    return { ...empty, error: `RAID ${level} trabaja con pares de drives (mirrors): necesitas un número par y seleccionaste ${n}.` };
  }
  if (sizesGb.some((s) => !(s > 0))) {
    return { ...empty, error: 'Hay un drive sin capacidad válida.' };
  }

  const smallest = Math.min(...sizesGb);
  const wastedGb = rawGb - smallest * n;
  let dataDrives: number;
  let bestCase: number;
  switch (level) {
    case 0:
      dataDrives = n;
      bestCase = 0;
      break;
    case 1:
      dataDrives = 1;
      bestCase = 1;
      break;
    case 5:
      dataDrives = n - 1;
      bestCase = 1;
      break;
    case 6:
      dataDrives = n - 2;
      bestCase = 2;
      break;
    case 10:
      dataDrives = n / 2;
      bestCase = n / 2;
      break;
  }
  const usableGb = dataDrives * smallest;
  return {
    ok: true,
    error: null,
    level,
    drives: n,
    rawGb,
    usableGb,
    wastedGb,
    redundancyGb: smallest * n - usableGb,
    faultTolerance: info.faultTolerance,
    bestCaseFaultTolerance: bestCase,
    efficiency: rawGb > 0 ? usableGb / rawGb : 0,
  };
}

/**
 * Whether a RAID set still holds its data given which members are lost (true = lost / not yet rebuilt).
 * RAID 10 members are mirrored in consecutive pairs.
 */
export function raidSurvives(level: RaidLevel, lost: readonly boolean[]): boolean {
  const lostCount = lost.filter(Boolean).length;
  switch (level) {
    case 0:
      return lostCount === 0;
    case 1:
      return lostCount < lost.length;
    case 5:
      return lostCount <= 1;
    case 6:
      return lostCount <= 2;
    case 10:
      for (let i = 0; i < lost.length; i += 2) {
        if (lost[i] && lost[i + 1]) return false;
      }
      return true;
  }
}

/** Sequential rebuild rate used for estimates (rule of thumb; real rates depend on load and controller priority). */
export const REBUILD_RATE_MB_S: Record<DriveMedia, number> = { HDD: 100, SSD: 300 };

/** Rule-of-thumb hours to rebuild one member of the given capacity: capacity / sustained rate. */
export function estimateRebuildHours(capacityGb: number, media: DriveMedia): number {
  const seconds = (capacityGb * 1000) / REBUILD_RATE_MB_S[media];
  return Math.round((seconds / 3600) * 10) / 10;
}

/** Marketed decimal GB → binary GiB, as most operating systems report it. */
export function gbToGib(gb: number): number {
  return (gb * 1e9) / 2 ** 30;
}

/** "480 GB", "1.92 TB", "12 TB" (decimal units, as printed on the drive label). */
export function formatCapacity(gb: number): string {
  if (gb >= 1000) {
    const tb = gb / 1000;
    return `${Number.isInteger(tb) ? tb : Number(tb.toFixed(2))} TB`;
  }
  return `${Number.isInteger(gb) ? gb : Number(gb.toFixed(1))} GB`;
}
