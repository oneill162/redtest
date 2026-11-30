/**
 * RAID calculator: usable capacity, overhead, fault tolerance, performance notes, rebuild risk, a per-disk layout the
 * UI can draw and a comparison across levels for the same set of disks.
 *
 * Conventions
 * - `diskSizes` lists EVERY physical disk, hot spares included. Hot spares are taken from the largest disks so that a
 *   spare can replace any member.
 * - With mixed sizes every member only contributes as much as the smallest member (JBOD is the exception: it adds up
 *   every disk in full).
 * - RAID 1 is modelled as an n-way mirror; RAID 10 as a stripe of 2-disk mirrors; RAID 50/60 as a stripe of equal
 *   RAID 5/6 groups ("spans").
 */
import { formatNumber, formatPercent, plural } from './format';
import { fail, isFiniteNumber, ok } from './result';
import type { Result, Step } from './result';
import { sizeView, unitInfo } from './units';
import type { SizeView, StorageUnit } from './units';

export type RaidLevel = '0' | '1' | '5' | '6' | '10' | '50' | '60' | 'JBOD';

/** Display order used by the comparison. */
export const RAID_LEVELS: readonly RaidLevel[] = ['0', '1', '5', '6', '10', '50', '60', 'JBOD'];

export type RaidErrorCode =
  | 'unknown-level'
  | 'no-disks'
  | 'too-many-disks'
  | 'invalid-size'
  | 'invalid-unit'
  | 'invalid-spares'
  | 'too-few-disks'
  | 'odd-disk-count'
  | 'invalid-spans'
  | 'invalid-rate';

/** 1 = poor … 5 = excellent, relative to a single disk. */
export type PerformanceRating = 1 | 2 | 3 | 4 | 5;

export interface RaidLevelInfo {
  level: RaidLevel;
  /** "RAID 5" */
  name: string;
  /** Technique in a few words (Spanish with English terms): "striping con parity distribuida". */
  technique: string;
  /** One-sentence Spanish summary. */
  summary: string;
  minDisks: number;
  /** Spanish description of the disk-count rule. */
  diskRule: string;
  /** Capacity formula with n = member disks, s = size of the smallest disk, g = number of spans. */
  capacityFormula: string;
  /**
   * Back-end I/O operations needed for one small random write (rule of thumb used to estimate IOPS).
   * For RAID 1 this is the value of the usual 2-disk mirror; `RaidResult.performance.writePenalty` uses the real
   * number of copies.
   */
  writePenalty: number;
  readRating: PerformanceRating;
  writeRating: PerformanceRating;
  /** Typical uses, Spanish. */
  useCases: string;
}

export const RAID_LEVEL_INFO: Readonly<Record<RaidLevel, RaidLevelInfo>> = {
  '0': {
    level: '0',
    name: 'RAID 0',
    technique: 'striping sin redundancia',
    summary: 'Reparte los datos entre todos los disks para ganar velocidad y capacidad, pero si falla uno se pierde todo.',
    minDisks: 2,
    diskRule: 'Mínimo 2 disks.',
    capacityFormula: 'n × s',
    writePenalty: 1,
    readRating: 5,
    writeRating: 5,
    useCases: 'Datos temporales o que se pueden regenerar: scratch, caché, render. Nunca para datos importantes.',
  },
  '1': {
    level: '1',
    name: 'RAID 1',
    technique: 'mirroring',
    summary: 'Cada disk guarda una copia completa de los datos; el array sobrevive mientras quede un disk sano.',
    minDisks: 2,
    diskRule: 'Mínimo 2 disks. Muchas controladoras solo aceptan exactamente 2; con más disks se suele usar RAID 10.',
    capacityFormula: 's',
    writePenalty: 2,
    readRating: 4,
    writeRating: 3,
    useCases: 'Disk de boot del sistema operativo, servidores pequeños, datos críticos de poco volumen.',
  },
  '5': {
    level: '5',
    name: 'RAID 5',
    technique: 'striping con parity distribuida',
    summary: 'Reparte datos y un bloque de parity por stripe; tolera la falla de 1 disk con poco costo de capacidad.',
    minDisks: 3,
    diskRule: 'Mínimo 3 disks.',
    capacityFormula: '(n − 1) × s',
    writePenalty: 4,
    readRating: 4,
    writeRating: 2,
    useCases: 'File servers y archivo con muchas lecturas. Evítalo con disks muy grandes: el rebuild es largo y arriesgado.',
  },
  '6': {
    level: '6',
    name: 'RAID 6',
    technique: 'striping con doble parity distribuida',
    summary: 'Como RAID 5 pero con dos bloques de parity por stripe; tolera la falla de 2 disks a la vez.',
    minDisks: 4,
    diskRule: 'Mínimo 4 disks.',
    capacityFormula: '(n − 2) × s',
    writePenalty: 6,
    readRating: 4,
    writeRating: 1,
    useCases: 'Arrays grandes con disks de mucha capacidad, backup y archivo, donde un rebuild puede durar días.',
  },
  '10': {
    level: '10',
    name: 'RAID 10',
    technique: 'stripe de mirrors (1+0)',
    summary: 'Agrupa los disks en parejas en mirror y hace striping entre las parejas: rápido y con rebuild corto.',
    minDisks: 4,
    diskRule: 'Mínimo 4 disks y siempre un número par.',
    capacityFormula: '(n ÷ 2) × s',
    writePenalty: 2,
    readRating: 5,
    writeRating: 4,
    useCases: 'Bases de datos, virtualización y cargas con muchas escrituras aleatorias.',
  },
  '50': {
    level: '50',
    name: 'RAID 50',
    technique: 'stripe de grupos RAID 5 (5+0)',
    summary: 'Divide los disks en varios grupos RAID 5 (spans) y hace striping entre ellos; tolera 1 falla por grupo.',
    minDisks: 6,
    diskRule: 'Mínimo 6 disks: al menos 2 spans iguales de 3 o más disks cada uno.',
    capacityFormula: '(n − g) × s',
    writePenalty: 4,
    readRating: 5,
    writeRating: 3,
    useCases: 'Arrays grandes que necesitan más rendimiento y rebuilds más cortos que un único RAID 5.',
  },
  '60': {
    level: '60',
    name: 'RAID 60',
    technique: 'stripe de grupos RAID 6 (6+0)',
    summary: 'Divide los disks en varios grupos RAID 6 (spans) y hace striping entre ellos; tolera 2 fallas por grupo.',
    minDisks: 8,
    diskRule: 'Mínimo 8 disks: al menos 2 spans iguales de 4 o más disks cada uno.',
    capacityFormula: '(n − 2g) × s',
    writePenalty: 6,
    readRating: 5,
    writeRating: 2,
    useCases: 'Arrays muy grandes de alta capacidad donde la disponibilidad importa más que la velocidad de escritura.',
  },
  JBOD: {
    level: 'JBOD',
    name: 'JBOD',
    technique: 'concatenación (spanning) sin redundancia',
    summary: 'Une los disks uno detrás de otro en un solo volumen: aprovecha toda la capacidad pero no protege nada.',
    minDisks: 1,
    diskRule: 'Mínimo 1 disk; admite tamaños distintos sin desperdiciar espacio.',
    capacityFormula: 'suma de todos los disks',
    writePenalty: 1,
    readRating: 3,
    writeRating: 3,
    useCases: 'Aprovechar disks sueltos de tamaños distintos para datos sin importancia o que ya tienen copia en otro lugar.',
  },
};

export interface RaidInput {
  level: RaidLevel;
  /** Size of every physical disk, hot spares included. */
  diskSizes: readonly number[];
  /** Unit of `diskSizes`. Default 'TB'. */
  unit?: StorageUnit;
  /** How many of those disks are kept as hot spare. Default 0. */
  hotSpares?: number;
  /** RAID 50/60 only: number of RAID 5/6 groups. Default: the smallest valid number (usually 2). */
  spans?: number;
  /** Sustained rebuild speed used for the time estimate, in MB/s. Default 100. */
  rebuildRateMBps?: number;
}

export type RaidSegmentKind = 'data' | 'parity' | 'mirror' | 'spare' | 'unused';

export interface RaidDiskSegment {
  kind: RaidSegmentKind;
  /** Share of the whole physical disk, 0–1. The segments of a disk add up to 1. */
  fraction: number;
  bytes: number;
}

export type RaidDiskRole = 'data' | 'data+parity' | 'mirror' | 'spare';

export interface RaidDiskLayout {
  /** 0-based position in the `diskSizes` input. */
  index: number;
  /** "Disk 1" */
  label: string;
  sizeBytes: number;
  role: RaidDiskRole;
  /** Spanish description of what this disk holds. */
  roleText: string;
  /** Mirror pair (RAID 1/10) or span (RAID 50/60) this disk belongs to, 0-based; null otherwise. */
  group: number | null;
  /** Bytes that take part in the array (the size of the smallest member, or the full disk in JBOD). */
  usedBytes: number;
  /** Bytes ignored because this disk is larger than the smallest member. */
  unusedBytes: number;
  segments: RaidDiskSegment[];
}

export interface RaidStripeCell {
  kind: 'data' | 'parity' | 'mirror' | 'spare';
  /** Block label as in the classic diagrams: "A1", "Ap", "Aq", "HS". */
  label: string;
}

export interface RaidStripeRow {
  /** "A", "B"… */
  stripe: string;
  /** One cell per physical disk, in `diskSizes` order. */
  cells: RaidStripeCell[];
}

export type RaidRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface RaidRebuild {
  /** False for RAID 0 and JBOD: there is nothing to rebuild from. */
  canRebuild: boolean;
  /** Members that must be read completely to rebuild one failed disk. */
  disksRead: number;
  dataToRead: SizeView;
  rebuildRateMBps: number;
  /** Time to rewrite one member at `rebuildRateMBps` with the array idle. Real rebuilds under load take longer. */
  estimatedHours: number;
  /** Additional disk failures the array is GUARANTEED to survive while one disk is being rebuilt. */
  redundancyDuringRebuild: number;
  /**
   * Chance of hitting at least one unrecoverable read error (URE) while reading `dataToRead`, using the worst-case
   * figure of the datasheet: 1 error per 10¹⁴ bits (desktop disks) and per 10¹⁵ bits (enterprise disks).
   * Simplified model — see `caveats`. Null when there is no rebuild.
   */
  ureProbability: { desktop: number; enterprise: number } | null;
  risk: RaidRiskLevel;
  /** Spanish label of `risk`: "bajo", "medio", "alto", "crítico". */
  riskLabel: string;
  note: string;
  caveats: string[];
}

export interface RaidPerformance {
  readRating: PerformanceRating;
  writeRating: PerformanceRating;
  /** Rule of thumb: sequential read throughput relative to one disk (e.g. 3 for a 4-disk RAID 5). */
  readFactor: number;
  /** Rule of thumb: random-write IOPS relative to one disk = members ÷ write penalty. */
  randomWriteFactor: number;
  writePenalty: number;
  readNote: string;
  writeNote: string;
  /** Reminder that the factors are theoretical. */
  disclaimer: string;
}

export interface RaidFaultTolerance {
  /** Disks that can fail in ANY combination without losing data. */
  guaranteed: number;
  /** Disks that can fail if the failures land in the luckiest positions. */
  bestCase: number;
  explanation: string;
}

export interface RaidResult {
  level: RaidLevel;
  info: RaidLevelInfo;
  totalDisks: number;
  /** Disks that are members of the array (total − hot spares). */
  arrayDisks: number;
  hotSpares: number;
  /** RAID 50/60: number of groups and disks per group. Null for the other levels. */
  spans: number | null;
  disksPerSpan: number | null;
  /** RAID 50/60: every span count that would be valid for this number of disks. */
  validSpanCounts: number[];
  mixedSizes: boolean;
  /** Capacity each member contributes (size of the smallest member). For JBOD, the smallest disk (informative). */
  memberSize: SizeView;
  /** Sum of every physical disk, spares included. */
  raw: SizeView;
  usable: SizeView;
  /** raw − usable. */
  overhead: SizeView;
  breakdown: { data: SizeView; parity: SizeView; mirror: SizeView; spare: SizeView; unused: SizeView };
  /** usable ÷ raw × 100. */
  efficiencyPercent: number;
  faultTolerance: RaidFaultTolerance;
  performance: RaidPerformance;
  rebuild: RaidRebuild;
  layout: RaidDiskLayout[];
  /** Four example stripes showing where data, parity and mirror blocks land. */
  stripes: RaidStripeRow[];
  /** What the operating system will report for the usable capacity. */
  osView: { decimal: string; binary: string; explanation: string };
  steps: Step[];
  warnings: string[];
}

const MAX_DISKS = 256;
const DEFAULT_REBUILD_RATE_MBPS = 100;
const URE_DESKTOP = 1e-14;
const URE_ENTERPRISE = 1e-15;

/** Every span count g ≥ 2 that splits `arrayDisks` into equal groups of at least `minPerSpan` disks. */
export function validSpanCounts(level: RaidLevel, arrayDisks: number): number[] {
  if (level !== '50' && level !== '60') return [];
  const minPerSpan = level === '50' ? 3 : 4;
  const counts: number[] = [];
  for (let g = 2; g * minPerSpan <= arrayDisks; g++) {
    if (arrayDisks % g === 0) counts.push(g);
  }
  return counts;
}

interface Structure {
  spans: number | null;
  disksPerSpan: number | null;
  validSpans: number[];
}

/** Checks the disk-count rules of a level for a number of MEMBER disks (hot spares excluded). */
export function validateRaidDiskCount(level: RaidLevel, arrayDisks: number, spans?: number): Result<Structure, RaidErrorCode> {
  const info = (RAID_LEVEL_INFO as Record<string, RaidLevelInfo | undefined>)[level];
  if (!info) return fail('unknown-level', `No conozco el nivel "${String(level)}". Elige RAID 0, 1, 5, 6, 10, 50, 60 o JBOD.`, 'level');
  if (arrayDisks < info.minDisks) {
    return fail(
      'too-few-disks',
      `${info.name} necesita al menos ${plural(info.minDisks, 'disk', 'disks')} en el array y solo hay ${arrayDisks} (sin contar hot spares).`,
      'diskSizes',
    );
  }
  if (level === '10' && arrayDisks % 2 !== 0) {
    return fail('odd-disk-count', `RAID 10 necesita un número par de disks en el array (parejas en mirror) y hay ${arrayDisks}. Añade o quita un disk, o úsalo como hot spare.`, 'diskSizes');
  }
  if (level === '50' || level === '60') {
    const base = level === '50' ? 'RAID 5' : 'RAID 6';
    const minPerSpan = level === '50' ? 3 : 4;
    const valid = validSpanCounts(level, arrayDisks);
    if (spans === undefined) {
      if (valid.length === 0) {
        return fail(
          'invalid-spans',
          `Con ${arrayDisks} disks no se pueden formar 2 o más spans iguales de al menos ${minPerSpan} disks para ${info.name}. Prueba con ${nextValidCount(level, arrayDisks)} disks.`,
          'diskSizes',
        );
      }
      return ok({ spans: valid[0], disksPerSpan: arrayDisks / valid[0], validSpans: valid });
    }
    if (!Number.isInteger(spans) || spans < 2) {
      return fail('invalid-spans', `${info.name} necesita al menos 2 spans (grupos ${base}); recibí ${String(spans)}.`, 'spans');
    }
    if (arrayDisks % spans !== 0) {
      const hint = valid.length ? ` Valores válidos de spans para ${arrayDisks} disks: ${valid.join(', ')}.` : '';
      return fail('invalid-spans', `${arrayDisks} disks no se pueden repartir en ${spans} spans iguales.${hint}`, 'spans');
    }
    if (arrayDisks / spans < minPerSpan) {
      return fail('invalid-spans', `Cada span de ${info.name} es un ${base} y necesita al menos ${minPerSpan} disks; con ${spans} spans solo tocan ${arrayDisks / spans} por span.`, 'spans');
    }
    return ok({ spans, disksPerSpan: arrayDisks / spans, validSpans: valid });
  }
  return ok({ spans: null, disksPerSpan: null, validSpans: [] });
}

function nextValidCount(level: RaidLevel, from: number): number {
  for (let n = Math.max(from + 1, RAID_LEVEL_INFO[level].minDisks); n <= from + 16; n++) {
    if (validSpanCounts(level, n).length > 0) return n;
  }
  return RAID_LEVEL_INFO[level].minDisks;
}

function stripeLetter(row: number): string {
  return String.fromCharCode(65 + (row % 26));
}

function riskLabel(risk: RaidRiskLevel): string {
  return { low: 'bajo', medium: 'medio', high: 'alto', critical: 'crítico' }[risk];
}

/** P(at least one URE) when reading `bytes` with a per-bit error rate. */
export function ureProbability(bytes: number, errorRatePerBit: number): number {
  if (!(bytes > 0) || !(errorRatePerBit > 0)) return 0;
  return -Math.expm1(bytes * 8 * Math.log1p(-errorRatePerBit));
}

/**
 * Computes everything about one RAID configuration.
 * `calculateRaid({ level: '5', diskSizes: [4, 4, 4, 4] })` → usable 12 TB (10.91 TiB), tolerates 1 failure.
 */
export function calculateRaid(input: RaidInput): Result<RaidResult, RaidErrorCode> {
  const level = input.level;
  const info = (RAID_LEVEL_INFO as Record<string, RaidLevelInfo | undefined>)[level];
  if (!info) return fail('unknown-level', `No conozco el nivel "${String(level)}". Elige RAID 0, 1, 5, 6, 10, 50, 60 o JBOD.`, 'level');
  const sizes = input.diskSizes;
  if (!Array.isArray(sizes) || sizes.length === 0) return fail('no-disks', 'Añade al menos un disk.', 'diskSizes');
  if (sizes.length > MAX_DISKS) return fail('too-many-disks', `Esta calculadora admite hasta ${MAX_DISKS} disks.`, 'diskSizes');
  const unit = input.unit ?? 'TB';
  const unitBytes = unitInfo(unit).bytes;
  if (unitInfo(unit).unit !== unit) return fail('invalid-unit', `No conozco la unidad "${String(unit)}".`, 'unit');
  for (let i = 0; i < sizes.length; i++) {
    if (!isFiniteNumber(sizes[i]) || sizes[i] <= 0) {
      return fail('invalid-size', `El tamaño del disk ${i + 1} no es válido: escribe un número mayor que 0.`, 'diskSizes');
    }
  }
  const hotSpares = input.hotSpares ?? 0;
  if (!Number.isInteger(hotSpares) || hotSpares < 0) return fail('invalid-spares', 'La cantidad de hot spares debe ser un número entero igual o mayor que 0.', 'hotSpares');
  if (hotSpares >= sizes.length) return fail('invalid-spares', `No puedes usar ${hotSpares} hot spares con ${plural(sizes.length, 'disk', 'disks')}: no quedaría ninguno para el array.`, 'hotSpares');
  const rebuildRate = input.rebuildRateMBps ?? DEFAULT_REBUILD_RATE_MBPS;
  if (!isFiniteNumber(rebuildRate) || rebuildRate <= 0) return fail('invalid-rate', 'La velocidad de rebuild debe ser un número mayor que 0 (en MB/s).', 'rebuildRateMBps');

  const totalDisks = sizes.length;
  const arrayDisks = totalDisks - hotSpares;
  const structure = validateRaidDiskCount(level, arrayDisks, input.spans);
  if (!structure.ok) return structure;
  const { spans, disksPerSpan, validSpans } = structure.value;

  const bytes = sizes.map((s) => s * unitBytes);
  // Hot spares: the largest disks (ties: the last ones), so a spare can stand in for any member.
  const order = bytes.map((b, i) => ({ b, i })).sort((x, y) => y.b - x.b || y.i - x.i);
  const spareSet = new Set(order.slice(0, hotSpares).map((o) => o.i));
  const memberIndexes = bytes.map((_, i) => i).filter((i) => !spareSet.has(i));
  const memberBytes = memberIndexes.map((i) => bytes[i]);
  const smallest = Math.min(...memberBytes);
  const mixedSizes = new Set(bytes).size > 1;
  const membersDiffer = new Set(memberBytes).size > 1;
  const rawBytes = bytes.reduce((a, b) => a + b, 0);
  const spareBytes = [...spareSet].reduce((a, i) => a + bytes[i], 0);
  const n = arrayDisks;
  const isJbod = level === 'JBOD';

  // --- capacity -----------------------------------------------------------------------------------------------
  let usableBytes: number;
  let parityBytes = 0;
  let mirrorBytes = 0;
  let guaranteed: number;
  let bestCase: number;
  let toleranceText: string;
  const formulaValues = `n = ${n}, s = ${sizeView(smallest).decimal.text}${spans ? `, g = ${spans}` : ''}`;
  switch (level) {
    case '0':
      usableBytes = n * smallest;
      guaranteed = 0;
      bestCase = 0;
      toleranceText = 'No tolera ninguna falla: si un solo disk falla se pierde todo el array.';
      break;
    case '1':
      usableBytes = smallest;
      mirrorBytes = (n - 1) * smallest;
      guaranteed = n - 1;
      bestCase = n - 1;
      toleranceText = `Todos los disks tienen la misma copia: pueden fallar ${n - 1} de ${n} y los datos siguen disponibles.`;
      break;
    case '5':
      usableBytes = (n - 1) * smallest;
      parityBytes = smallest;
      guaranteed = 1;
      bestCase = 1;
      toleranceText = 'Tolera la falla de 1 disk cualquiera. Si falla un segundo disk antes de terminar el rebuild, se pierde el array.';
      break;
    case '6':
      usableBytes = (n - 2) * smallest;
      parityBytes = 2 * smallest;
      guaranteed = 2;
      bestCase = 2;
      toleranceText = 'Tolera la falla de 2 disks cualesquiera a la vez gracias a la doble parity.';
      break;
    case '10':
      usableBytes = (n / 2) * smallest;
      mirrorBytes = (n / 2) * smallest;
      guaranteed = 1;
      bestCase = n / 2;
      toleranceText = `Garantiza sobrevivir a 1 falla. Puede sobrevivir hasta ${n / 2} si cada falla cae en una pareja distinta, pero si fallan los 2 disks de la misma pareja se pierde el array.`;
      break;
    case '50': {
      const g = spans as number;
      usableBytes = (n - g) * smallest;
      parityBytes = g * smallest;
      guaranteed = 1;
      bestCase = g;
      toleranceText = `Garantiza sobrevivir a 1 falla. Puede sobrevivir hasta ${g} (una por span), pero 2 fallas en el mismo span destruyen el array.`;
      break;
    }
    case '60': {
      const g = spans as number;
      usableBytes = (n - 2 * g) * smallest;
      parityBytes = 2 * g * smallest;
      guaranteed = 2;
      bestCase = 2 * g;
      toleranceText = `Garantiza sobrevivir a 2 fallas. Puede sobrevivir hasta ${2 * g} (dos por span), pero 3 fallas en el mismo span destruyen el array.`;
      break;
    }
    default:
      usableBytes = memberBytes.reduce((a, b) => a + b, 0);
      guaranteed = 0;
      bestCase = 0;
      toleranceText = 'No tolera ninguna falla: se pierden los datos del disk que falla y, normalmente, el volumen completo queda inutilizable.';
  }
  const unusedBytes = isJbod ? 0 : memberBytes.reduce((a, b) => a + (b - smallest), 0);
  const overheadBytes = rawBytes - usableBytes;

  // --- layout ---------------------------------------------------------------------------------------------------
  const memberPosition = new Map<number, number>(memberIndexes.map((diskIndex, pos) => [diskIndex, pos]));
  const layout: RaidDiskLayout[] = bytes.map((sizeBytes, index) => {
    const label = `Disk ${index + 1}`;
    if (spareSet.has(index)) {
      return {
        index,
        label,
        sizeBytes,
        role: 'spare' as const,
        roleText: 'Hot spare: está encendido y vacío, listo para reemplazar automáticamente a un disk que falle.',
        group: null,
        usedBytes: 0,
        unusedBytes: 0,
        segments: [{ kind: 'spare' as const, fraction: 1, bytes: sizeBytes }],
      };
    }
    const pos = memberPosition.get(index) as number;
    const used = isJbod ? sizeBytes : smallest;
    const unused = sizeBytes - used;
    const seg = (kind: RaidSegmentKind, b: number): RaidDiskSegment => ({ kind, fraction: b / sizeBytes, bytes: b });
    const segments: RaidDiskSegment[] = [];
    let role: RaidDiskRole = 'data';
    let roleText = '';
    let group: number | null = null;
    if (level === '0' || isJbod) {
      segments.push(seg('data', used));
      roleText = isJbod ? 'Datos: este disk se llena por completo antes de pasar al siguiente.' : 'Datos: guarda una parte de cada stripe.';
    } else if (level === '1') {
      if (pos === 0) {
        segments.push(seg('data', used));
        roleText = 'Datos: copia principal.';
      } else {
        role = 'mirror';
        segments.push(seg('mirror', used));
        roleText = 'Mirror: copia idéntica de los datos.';
      }
      group = 0;
    } else if (level === '10') {
      group = Math.floor(pos / 2);
      if (pos % 2 === 0) {
        segments.push(seg('data', used));
        roleText = `Datos de la pareja ${group + 1}.`;
      } else {
        role = 'mirror';
        segments.push(seg('mirror', used));
        roleText = `Mirror de la pareja ${group + 1}.`;
      }
    } else {
      // Parity levels: parity is distributed, so every member holds the same share of it.
      const perGroup = disksPerSpan ?? n;
      const parityCount = level === '5' || level === '50' ? 1 : 2;
      const parityShare = (used * parityCount) / perGroup;
      segments.push(seg('data', used - parityShare), seg('parity', parityShare));
      role = 'data+parity';
      group = spans ? Math.floor(pos / perGroup) : null;
      roleText = `Datos y parity distribuida: ${parityCount} de cada ${perGroup} bloques de este disk son parity${group === null ? '' : ` (span ${group + 1})`}.`;
    }
    if (unused > 0) segments.push(seg('unused', unused));
    return { index, label, sizeBytes, role, roleText, group, usedBytes: used, unusedBytes: unused, segments };
  });

  const stripes = buildStripes(level, bytes.length, memberIndexes, spareSet, disksPerSpan);

  // --- performance ----------------------------------------------------------------------------------------------
  const performance = buildPerformance(info, n, spans, disksPerSpan);

  // --- rebuild --------------------------------------------------------------------------------------------------
  const rebuild = buildRebuild(level, n, smallest, disksPerSpan, rebuildRate, hotSpares);

  // --- steps ----------------------------------------------------------------------------------------------------
  const view = (b: number) => sizeView(b);
  const steps: Step[] = [];
  steps.push({
    title: 'Cuenta los disks del array',
    detail:
      hotSpares > 0
        ? `De los ${totalDisks} disks, ${plural(hotSpares, 'queda', 'quedan')} como hot spare (no aporta capacidad) y ${arrayDisks} forman el array.`
        : `Los ${totalDisks} disks forman el array; no hay hot spares.`,
    formula: `${totalDisks} − ${hotSpares}`,
    result: `n = ${arrayDisks}`,
  });
  if (!isJbod) {
    steps.push({
      title: 'Tamaño que aporta cada disk',
      detail: membersDiffer
        ? `Los disks son de tamaños distintos, así que todos se usan como si fueran del tamaño del más pequeño. El espacio sobrante de los más grandes (${view(unusedBytes).decimal.text} en total) no se aprovecha.`
        : 'Todos los disks del array son iguales, así que cada uno aporta su tamaño completo.',
      result: `s = ${view(smallest).decimal.text}`,
    });
  }
  if (spans && disksPerSpan) {
    steps.push({
      title: 'Reparte los disks en spans',
      detail: `${info.name} hace striping entre ${spans} grupos ${level === '50' ? 'RAID 5' : 'RAID 6'} iguales. Cada span pierde ${level === '50' ? '1 disk' : '2 disks'} de capacidad por la parity.`,
      formula: `${arrayDisks} ÷ ${spans}`,
      result: `${disksPerSpan} disks por span`,
    });
  }
  steps.push({
    title: 'Capacidad utilizable',
    detail: isJbod ? 'JBOD concatena los disks: la capacidad es la suma de todos, sin redundancia.' : `Aplica la fórmula de ${info.name}: ${info.capacityFormula} (${formulaValues}).`,
    formula: capacityExpression(level, n, spans, view(smallest).decimal.text, memberBytes.map((b) => view(b).decimal.text)),
    result: view(usableBytes).decimal.text,
  });
  steps.push({
    title: 'Overhead',
    detail: 'Es la capacidad bruta que no puedes usar para datos: parity, mirror, hot spares y espacio sobrante de disks más grandes.',
    formula: `${view(rawBytes).decimal.text} − ${view(usableBytes).decimal.text}`,
    result: `${view(overheadBytes).decimal.text} (eficiencia ${formatPercent((usableBytes / rawBytes) * 100, 1)})`,
  });
  steps.push({
    title: 'Lo que mostrará el sistema operativo',
    detail: `Los disks se venden en unidades decimales, pero Windows y Linux muestran la capacidad en unidades binarias (potencias de 1024). Divide los bytes entre ${unitInfo(view(usableBytes).binary.unit).factorText}.`,
    formula: `${formatNumber(usableBytes, 0)} B ÷ ${unitInfo(view(usableBytes).binary.unit).factorText}`,
    result: view(usableBytes).binary.text,
  });

  // --- warnings -------------------------------------------------------------------------------------------------
  const warnings: string[] = [];
  if (guaranteed === 0) warnings.push(`${info.name} no tiene redundancia: la falla de un solo disk implica pérdida de datos. Úsalo solo con datos que puedas regenerar o restaurar.`);
  if (!isJbod && membersDiffer) warnings.push(`Disks de tamaños distintos: se desperdician ${view(unusedBytes).decimal.text} porque cada disk solo aporta ${view(smallest).decimal.text}.`);
  if (level === '1' && n > 2) warnings.push('RAID 1 con más de 2 disks (mirror de n vías) funciona en Linux md y en algunas controladoras, pero muchas controladoras hardware solo permiten 2 disks.');
  if (rebuild.risk === 'high') warnings.push(rebuild.note);
  if (hotSpares > 0 && guaranteed === 0) warnings.push('Un hot spare no sirve en un nivel sin redundancia: no hay información con la que reconstruir el disk que falla.');
  warnings.push('RAID no es un backup: no protege contra borrados accidentales, ransomware, corrupción ni la pérdida del equipo completo.');

  const usable = view(usableBytes);
  return ok({
    level,
    info,
    totalDisks,
    arrayDisks,
    hotSpares,
    spans,
    disksPerSpan,
    validSpanCounts: validSpans,
    mixedSizes,
    memberSize: view(smallest),
    raw: view(rawBytes),
    usable,
    overhead: view(overheadBytes),
    breakdown: { data: usable, parity: view(parityBytes), mirror: view(mirrorBytes), spare: view(spareBytes), unused: view(unusedBytes) },
    efficiencyPercent: (usableBytes / rawBytes) * 100,
    faultTolerance: {
      guaranteed,
      bestCase,
      explanation: hotSpares > 0 && guaranteed > 0 ? `${toleranceText} El hot spare no aumenta las fallas simultáneas que se toleran: acorta el tiempo en riesgo porque el rebuild empieza solo.` : toleranceText,
    },
    performance,
    rebuild,
    layout,
    stripes,
    osView: {
      decimal: usable.decimal.text,
      binary: usable.binary.text,
      explanation: `Tendrás ${usable.decimal.text} utilizables (${formatNumber(usableBytes, 0)} bytes). Windows y Linux (df -h, lsblk) lo mostrarán como ${usable.binary.text}; Windows escribe la unidad sin la "i" (${formatNumber(usable.binary.value, 2)} ${usable.binary.unit.replace('i', '')}). Después de formatear, el filesystem resta un poco más.`,
    },
    steps,
    warnings,
  });
}

function capacityExpression(level: RaidLevel, n: number, spans: number | null, s: string, memberTexts: string[]): string {
  switch (level) {
    case '0':
      return `${n} × ${s}`;
    case '1':
      return `1 × ${s}`;
    case '5':
      return `(${n} − 1) × ${s}`;
    case '6':
      return `(${n} − 2) × ${s}`;
    case '10':
      return `(${n} ÷ 2) × ${s}`;
    case '50':
      return `(${n} − ${spans}) × ${s}`;
    case '60':
      return `(${n} − 2 × ${spans}) × ${s}`;
    default:
      return memberTexts.length <= 8 ? memberTexts.join(' + ') : `suma de ${memberTexts.length} disks`;
  }
}

const STRIPE_ROWS = 4;

function buildStripes(level: RaidLevel, totalDisks: number, memberIndexes: number[], spareSet: Set<number>, disksPerSpan: number | null): RaidStripeRow[] {
  const n = memberIndexes.length;
  const rows: RaidStripeRow[] = [];
  for (let r = 0; r < STRIPE_ROWS; r++) {
    const letter = stripeLetter(r);
    const memberCells: RaidStripeCell[] = [];
    if (level === '0') {
      for (let p = 0; p < n; p++) memberCells.push({ kind: 'data', label: `${letter}${p + 1}` });
    } else if (level === 'JBOD') {
      // Disks fill one after another: numbers show the write order.
      for (let p = 0; p < n; p++) memberCells.push({ kind: 'data', label: String(p * STRIPE_ROWS + r + 1) });
    } else if (level === '1') {
      for (let p = 0; p < n; p++) memberCells.push({ kind: p === 0 ? 'data' : 'mirror', label: `${letter}1` });
    } else if (level === '10') {
      for (let p = 0; p < n; p++) memberCells.push({ kind: p % 2 === 0 ? 'data' : 'mirror', label: `${letter}${Math.floor(p / 2) + 1}` });
    } else {
      const perGroup = disksPerSpan ?? n;
      const groups = n / perGroup;
      const double = level === '6' || level === '60';
      let dataIndex = 1;
      for (let g = 0; g < groups; g++) {
        // Parity rotates one position to the left on every stripe, as in the classic RAID 5/6 diagrams.
        const pPos = (((perGroup - (double ? 2 : 1) - r) % perGroup) + perGroup) % perGroup;
        const qPos = double ? (pPos + 1) % perGroup : -1;
        for (let p = 0; p < perGroup; p++) {
          if (p === pPos) memberCells.push({ kind: 'parity', label: `${letter}p` });
          else if (p === qPos) memberCells.push({ kind: 'parity', label: `${letter}q` });
          else memberCells.push({ kind: 'data', label: `${letter}${dataIndex++}` });
        }
      }
    }
    const cells: RaidStripeCell[] = [];
    let m = 0;
    for (let i = 0; i < totalDisks; i++) {
      if (spareSet.has(i)) cells.push({ kind: 'spare', label: 'HS' });
      else cells.push(memberCells[m++]);
    }
    rows.push({ stripe: letter, cells });
  }
  return rows;
}

function buildPerformance(info: RaidLevelInfo, n: number, spans: number | null, disksPerSpan: number | null): RaidPerformance {
  const level = info.level;
  let readFactor: number;
  let readNote: string;
  let writeNote: string;
  switch (level) {
    case '0':
      readFactor = n;
      readNote = `Lectura excelente: los ${n} disks trabajan en paralelo (hasta ${n}× un disk).`;
      writeNote = `Escritura excelente: no hay parity ni copias que calcular (hasta ${n}× un disk).`;
      break;
    case '1':
      readFactor = n;
      readNote = `Lectura buena: las lecturas simultáneas se reparten entre las ${n} copias (hasta ${n}× en lecturas aleatorias; una lectura secuencial sola va como 1 disk).`;
      writeNote = 'Escritura como la de 1 disk: cada dato se escribe en todas las copias.';
      break;
    case '5':
      readFactor = n - 1;
      readNote = `Lectura buena: hasta ${n - 1}× un disk en lectura secuencial.`;
      writeNote = 'Escritura aleatoria lenta: cada escritura pequeña necesita 4 operaciones (leer dato y parity, escribir dato y parity). Una controladora con caché protegida por batería lo disimula.';
      break;
    case '6':
      readFactor = n - 2;
      readNote = `Lectura buena: hasta ${n - 2}× un disk en lectura secuencial.`;
      writeNote = 'Escritura aleatoria la más lenta: cada escritura pequeña necesita 6 operaciones porque hay que actualizar dos parities.';
      break;
    case '10':
      readFactor = n;
      readNote = `Lectura excelente: striping entre ${n / 2} parejas y lecturas repartidas entre las dos copias (hasta ${n}×).`;
      writeNote = `Escritura muy buena: cada dato se escribe 2 veces, sin cálculo de parity (hasta ${n / 2}× un disk).`;
      break;
    case '50':
      readFactor = n - (spans as number);
      readNote = `Lectura excelente: striping entre ${spans} spans de ${disksPerSpan} disks.`;
      writeNote = 'Escritura mejor que un RAID 5 único porque las escrituras se reparten entre los spans, pero cada una mantiene la penalización de parity (4 operaciones).';
      break;
    case '60':
      readFactor = n - 2 * (spans as number);
      readNote = `Lectura excelente: striping entre ${spans} spans de ${disksPerSpan} disks.`;
      writeNote = 'Escritura mejor que un RAID 6 único, pero cada escritura pequeña sigue necesitando 6 operaciones por la doble parity.';
      break;
    default:
      readFactor = 1;
      readNote = 'Lectura como la de 1 disk: cada archivo vive en un solo disk.';
      writeNote = 'Escritura como la de 1 disk: no hay striping ni parity.';
  }
  // An n-way mirror writes every block n times, so its penalty grows with the number of copies.
  const writePenalty = level === '1' ? n : info.writePenalty;
  return {
    readRating: info.readRating,
    writeRating: info.writeRating,
    readFactor,
    randomWriteFactor: level === 'JBOD' ? 1 : n / writePenalty,
    writePenalty,
    readNote,
    writeNote,
    disclaimer: 'Factores teóricos (regla práctica) respecto a un solo disk; el rendimiento real depende de la controladora, la caché, el tipo de disk y la carga.',
  };
}

function buildRebuild(level: RaidLevel, n: number, memberBytes: number, disksPerSpan: number | null, rateMBps: number, hotSpares: number): RaidRebuild {
  const hours = memberBytes / (rateMBps * 1e6) / 3600;
  const caveats = [
    'El tiempo supone el array sin carga y velocidad constante; en producción un rebuild suele tardar bastante más.',
    'La probabilidad de URE usa la cifra de peor caso de la hoja de datos (1 error cada 10¹⁴ bits en disks desktop, 10¹⁵ en enterprise). Los disks reales suelen comportarse mejor, y muchas controladoras solo pierden el bloque afectado, no todo el array.',
    'Los disks del mismo lote y la misma edad tienden a fallar juntos: el estrés del rebuild aumenta la probabilidad de una segunda falla.',
  ];
  if (level === '0' || level === 'JBOD') {
    return {
      canRebuild: false,
      disksRead: 0,
      dataToRead: sizeView(0),
      rebuildRateMBps: rateMBps,
      estimatedHours: 0,
      redundancyDuringRebuild: 0,
      ureProbability: null,
      risk: 'critical',
      riskLabel: riskLabel('critical'),
      note: 'No hay rebuild posible: sin redundancia, la falla de un disk es pérdida de datos. La única recuperación es restaurar desde un backup.',
      caveats: [],
    };
  }
  let disksRead: number;
  let redundancy: number;
  switch (level) {
    case '1':
      disksRead = 1;
      redundancy = n - 2;
      break;
    case '10':
      disksRead = 1;
      redundancy = 0;
      break;
    case '5':
      disksRead = n - 1;
      redundancy = 0;
      break;
    case '6':
      disksRead = n - 1;
      redundancy = 1;
      break;
    case '50':
      disksRead = (disksPerSpan as number) - 1;
      redundancy = 0;
      break;
    default:
      disksRead = (disksPerSpan as number) - 1;
      redundancy = 1;
  }
  const toRead = disksRead * memberBytes;
  const desktop = ureProbability(toRead, URE_DESKTOP);
  const enterprise = ureProbability(toRead, URE_ENTERPRISE);
  let risk: RaidRiskLevel;
  if (redundancy >= 1) risk = 'low';
  else if (desktop >= 0.5) risk = 'high';
  else if (desktop >= 0.1) risk = 'medium';
  else risk = 'low';
  const readText = sizeView(toRead).decimal.text;
  const timeText = `${formatNumber(hours, 1)} h`;
  const spareText = hotSpares > 0 ? ' Con hot spare el rebuild empieza de inmediato, sin esperar a que alguien cambie el disk.' : ' Sin hot spare, el array sigue degradado hasta que alguien reemplace el disk.';
  let note: string;
  if (redundancy >= 1) {
    note = `Riesgo bajo: mientras se reconstruye 1 disk (≈ ${timeText} a ${formatNumber(rateMBps, 0)} MB/s) el array todavía tolera ${plural(redundancy, 'falla más', 'fallas más')} y puede corregir un error de lectura.${spareText}`;
  } else {
    const where = level === '50' ? ' en el mismo span' : level === '10' ? ' en la misma pareja' : '';
    const intro = risk === 'high' ? 'Riesgo alto' : risk === 'medium' ? 'Riesgo medio' : 'Riesgo bajo';
    note = `${intro}: durante el rebuild (≈ ${timeText} a ${formatNumber(rateMBps, 0)} MB/s) no queda redundancia${where}. Hay que leer ${readText} sin un solo error; con disks desktop la probabilidad teórica de encontrar un URE es ${formatPercent(desktop * 100, 0)}.${spareText}${risk === 'high' ? ' Con disks de este tamaño considera RAID 6 o RAID 10.' : ''}`;
  }
  return {
    canRebuild: true,
    disksRead,
    dataToRead: sizeView(toRead),
    rebuildRateMBps: rateMBps,
    estimatedHours: hours,
    redundancyDuringRebuild: redundancy,
    ureProbability: { desktop, enterprise },
    risk,
    riskLabel: riskLabel(risk),
    note,
    caveats,
  };
}

export interface RaidComparisonInput {
  diskSizes: readonly number[];
  unit?: StorageUnit;
  hotSpares?: number;
  rebuildRateMBps?: number;
}

export type RaidComparisonRow =
  | { level: RaidLevel; name: string; valid: true; result: RaidResult }
  | { level: RaidLevel; name: string; valid: false; reason: string; code: RaidErrorCode };

export interface RaidComparison {
  rows: RaidComparisonRow[];
  /** Levels that are valid for these disks. */
  validLevels: RaidLevel[];
  highlights: {
    /** Valid level with the most usable capacity among those with redundancy (ties: more fault tolerance). */
    mostCapacityWithRedundancy: RaidLevel | null;
    /** Valid level with the highest guaranteed fault tolerance (ties: more capacity). */
    mostFaultTolerant: RaidLevel | null;
    /** Valid level with the best random-write factor among those with redundancy. */
    fastestWritesWithRedundancy: RaidLevel | null;
  };
}

/**
 * Runs `calculateRaid` for every level with the same disks. Invalid levels come back with the reason in Spanish.
 * `compareRaidLevels({ diskSizes: [4, 4, 4, 4] })`.
 */
export function compareRaidLevels(input: RaidComparisonInput): Result<RaidComparison, RaidErrorCode> {
  const rows: RaidComparisonRow[] = [];
  for (const level of RAID_LEVELS) {
    const r = calculateRaid({ ...input, level });
    if (r.ok) {
      rows.push({ level, name: RAID_LEVEL_INFO[level].name, valid: true, result: r.value });
    } else {
      // Errors about the input itself (not about one level) invalidate the whole comparison.
      if (!['too-few-disks', 'odd-disk-count', 'invalid-spans'].includes(r.error.code)) return r;
      rows.push({ level, name: RAID_LEVEL_INFO[level].name, valid: false, reason: r.error.message, code: r.error.code });
    }
  }
  const valid = rows.filter((row): row is Extract<RaidComparisonRow, { valid: true }> => row.valid);
  const redundant = valid.filter((row) => row.result.faultTolerance.guaranteed > 0);
  const best = <T,>(list: T[], better: (a: T, b: T) => boolean): T | null => list.reduce<T | null>((acc, item) => (acc === null || better(item, acc) ? item : acc), null);
  const cap = best(redundant, (a, b) => a.result.usable.bytes > b.result.usable.bytes || (a.result.usable.bytes === b.result.usable.bytes && a.result.faultTolerance.guaranteed > b.result.faultTolerance.guaranteed));
  const tol = best(redundant, (a, b) => a.result.faultTolerance.guaranteed > b.result.faultTolerance.guaranteed || (a.result.faultTolerance.guaranteed === b.result.faultTolerance.guaranteed && a.result.usable.bytes > b.result.usable.bytes));
  const fast = best(redundant, (a, b) => a.result.performance.randomWriteFactor > b.result.performance.randomWriteFactor);
  return ok({
    rows,
    validLevels: valid.map((row) => row.level),
    highlights: {
      mostCapacityWithRedundancy: cap?.level ?? null,
      mostFaultTolerant: tol?.level ?? null,
      fastestWritesWithRedundancy: fast?.level ?? null,
    },
  });
}

/** Convenience: `uniformDisks(6, 4)` → [4, 4, 4, 4, 4, 4]. */
export function uniformDisks(count: number, size: number): number[] {
  return Number.isInteger(count) && count > 0 ? Array.from({ length: count }, () => size) : [];
}
