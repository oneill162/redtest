/**
 * Backup planning: storage for full / incremental / differential schemes, grandfather-father-son retention,
 * backup and restore time against a window, the 3-2-1 rule checklist and RPO / RTO explanation data.
 *
 * Simplifying assumptions (also returned as `assumptions`): the daily change rate is a fraction of the ORIGINAL data,
 * changes are different blocks every day (differentials grow linearly until they equal a full), no deduplication,
 * compression applies uniformly.
 */
import { formatBytes, toBytes } from './units';
import type { StorageUnit } from './units';
import { formatDuration, formatNumber } from './format';
import { fail, ok } from './result';
import type { Result, Step } from './result';

export type BackupErrorCode = 'invalid-size' | 'invalid-change-rate' | 'invalid-compression' | 'invalid-cycle' | 'invalid-retention' | 'invalid-throughput' | 'invalid-window' | 'invalid-input';

export type BackupScheme = 'full' | 'incremental' | 'differential';

export const BACKUP_SCHEME_INFO: Readonly<Record<BackupScheme, { name: string; summary: string; restore: string; pros: string; cons: string }>> = {
  full: { name: 'Full (completo)', summary: 'Copia todos los datos en cada backup.', restore: 'Solo necesitas el último full.', pros: 'Restauración más simple y rápida.', cons: 'Mucho espacio y ventana de backup larga.' },
  incremental: { name: 'Incremental', summary: 'Un full y luego solo lo que cambió desde el backup ANTERIOR (sea full o incremental).', restore: 'Necesitas el full y TODOS los incrementales hasta el día deseado, en orden.', pros: 'El menor espacio y el backup más rápido.', cons: 'Restauración lenta; si se pierde un eslabón de la cadena se pierde lo posterior.' },
  differential: { name: 'Differential (diferencial)', summary: 'Un full y luego todo lo que cambió desde el ÚLTIMO FULL.', restore: 'Necesitas solo el full y el último diferencial.', pros: 'Restauración con 2 piezas.', cons: 'Cada diferencial crece día a día; más espacio que incremental.' },
};

export interface SizeInput {
  /** Size of the data to protect. */
  dataSize: number;
  unit?: StorageUnit;
}

export interface BackupStorageInput extends SizeInput {
  scheme: BackupScheme;
  /** Percent of the data that changes per day (0-100). Default 5. */
  dailyChangePercent?: number;
  /** Compression ratio: 2 means 2:1 (stored size is half). Default 1 (none). */
  compressionRatio?: number;
  /** Backups are daily; a new full is taken every `cycleDays` days. Default 7. */
  cycleDays?: number;
  /** How many complete cycles are kept. Default 4. */
  retainCycles?: number;
}

export interface BackupStorageResult {
  scheme: BackupScheme;
  /** Bytes of one full backup (after compression). */
  fullBytes: number;
  /** Bytes of the changes of a day (after compression). */
  dailyChangeBytes: number;
  /** Per-day sizes of one cycle: day 1 is the full. */
  cycleBackups: { day: number; kind: 'full' | 'incremental' | 'differential'; bytes: number }[];
  cycleBytes: number;
  retainedBytes: number;
  /** Retained plus the cycle being written while the oldest is not yet deleted. */
  peakBytes: number;
  /** Number of backup sets needed to restore the worst day. */
  restoreSetsWorstCase: number;
  retained: { text: string; decimal: string; binary: string };
  peak: { text: string; decimal: string; binary: string };
  steps: Step[];
  assumptions: string[];
}

function checkCommon(i: SizeInput & { dailyChangePercent?: number; compressionRatio?: number }): Result<{ bytes: number; change: number; ratio: number }, BackupErrorCode> {
  const b = toBytes(i.dataSize, i.unit ?? 'TB');
  if (!b.ok || i.dataSize <= 0) return fail('invalid-size', 'El tamaño de los datos debe ser un número mayor que 0 con una unidad válida (GB, TB, GiB…).', 'dataSize');
  const change = i.dailyChangePercent ?? 5;
  if (!Number.isFinite(change) || change < 0 || change > 100) return fail('invalid-change-rate', 'El porcentaje de cambio diario debe estar entre 0 y 100.', 'dailyChangePercent');
  const ratio = i.compressionRatio ?? 1;
  if (!Number.isFinite(ratio) || ratio < 1) return fail('invalid-compression', 'La razón de compresión debe ser 1 (sin compresión) o mayor; 2 significa 2:1.', 'compressionRatio');
  return ok({ bytes: b.value, change: change / 100, ratio });
}

function fmt(bytes: number): { text: string; decimal: string; binary: string } {
  const d = formatBytes(bytes, 'decimal').text;
  const b = formatBytes(bytes, 'binary').text;
  return { text: d, decimal: d, binary: b };
}

export function planBackupStorage(input: BackupStorageInput): Result<BackupStorageResult, BackupErrorCode> {
  const c = checkCommon(input);
  if (!c.ok) return c;
  const cycleDays = input.cycleDays ?? 7;
  const retain = input.retainCycles ?? 4;
  if (!Number.isInteger(cycleDays) || cycleDays < 1 || cycleDays > 366) return fail('invalid-cycle', 'El ciclo debe ser un entero de 1 a 366 días (cada cuántos días se hace un full).', 'cycleDays');
  if (!Number.isInteger(retain) || retain < 1 || retain > 1000) return fail('invalid-retention', 'Los ciclos a retener deben ser un entero de 1 a 1000.', 'retainCycles');
  const { bytes, change, ratio } = c.value;
  const full = bytes / ratio;
  const daily = (bytes * change) / ratio;
  const cycleBackups: BackupStorageResult['cycleBackups'] = [];
  for (let day = 1; day <= cycleDays; day++) {
    if (input.scheme === 'full' || day === 1) cycleBackups.push({ day, kind: 'full', bytes: full });
    else if (input.scheme === 'incremental') cycleBackups.push({ day, kind: 'incremental', bytes: daily });
    else cycleBackups.push({ day, kind: 'differential', bytes: Math.min(full, daily * (day - 1)) });
  }
  const cycleBytes = cycleBackups.reduce((a, x) => a + x.bytes, 0);
  const retainedBytes = cycleBytes * retain;
  const peakBytes = cycleBytes * (retain + 1);
  const restoreSets = input.scheme === 'full' ? 1 : input.scheme === 'incremental' ? cycleDays : Math.min(2, cycleDays);
  const info = BACKUP_SCHEME_INFO[input.scheme];
  const steps: Step[] = [
    { title: 'Tamaño de un full comprimido', detail: ratio > 1 ? `Los datos se reducen por la razón de compresión ${formatNumber(ratio, 2)}:1.` : 'Sin compresión, el full ocupa lo mismo que los datos.', formula: `${formatBytes(bytes).text} ÷ ${formatNumber(ratio, 2)}`, result: formatBytes(full).text },
    { title: 'Cambio diario', detail: `Cada día cambia el ${formatNumber(change * 100, 2)} % de los datos; eso pesa un incremental.`, formula: `${formatBytes(bytes).text} × ${formatNumber(change * 100, 2)} % ÷ ${formatNumber(ratio, 2)}`, result: formatBytes(daily).text },
    {
      title: `Un ciclo de ${cycleDays} día${cycleDays === 1 ? '' : 's'} con ${info.name}`,
      detail: input.scheme === 'full' ? 'Se guarda un full cada día.' : input.scheme === 'incremental' ? 'Día 1 full; los demás días solo el cambio diario.' : 'Día 1 full; cada día el diferencial acumula todos los cambios desde el full (tope: un full).',
      formula: input.scheme === 'full' ? `${cycleDays} × full` : input.scheme === 'incremental' ? `full + ${cycleDays - 1} × incremental` : `full + suma de diferenciales (1..${cycleDays - 1}) × cambio diario`,
      result: formatBytes(cycleBytes).text,
    },
    { title: `Retención de ${retain} ciclo${retain === 1 ? '' : 's'}`, detail: 'Multiplica el ciclo por los ciclos que quieres conservar. Durante la rotación necesitas un ciclo extra antes de borrar el más antiguo.', formula: `${formatBytes(cycleBytes).text} × ${retain}`, result: `${formatBytes(retainedBytes).text} (pico: ${formatBytes(peakBytes).text})` },
  ];
  return ok({
    scheme: input.scheme,
    fullBytes: full,
    dailyChangeBytes: daily,
    cycleBackups,
    cycleBytes,
    retainedBytes,
    peakBytes,
    restoreSetsWorstCase: restoreSets,
    retained: fmt(retainedBytes),
    peak: fmt(peakBytes),
    steps,
    assumptions: ['El cambio diario se calcula sobre el tamaño original y se asume que cambian bloques distintos cada día.', 'Sin deduplicación ni espacio para metadatos o catálogos.', 'Añade un margen de 10-20 % para crecimiento de datos.'],
  });
}

/** Same data compared across the three schemes. */
export function compareBackupSchemes(input: Omit<BackupStorageInput, 'scheme'>): Result<BackupStorageResult[], BackupErrorCode> {
  const out: BackupStorageResult[] = [];
  for (const scheme of ['full', 'incremental', 'differential'] as const) {
    const r = planBackupStorage({ ...input, scheme });
    if (!r.ok) return r;
    out.push(r.value);
  }
  return ok(out);
}

// ------------------------------------------------------------------ GFS

export interface GfsInput extends SizeInput {
  dailyChangePercent?: number;
  compressionRatio?: number;
  /** Sons: daily incrementals kept. Default 6. */
  dailyKept?: number;
  /** Fathers: weekly fulls kept. Default 4. */
  weeklyKept?: number;
  /** Grandfathers: monthly fulls kept. Default 12. */
  monthlyKept?: number;
  /** Optional yearly fulls kept. Default 0. */
  yearlyKept?: number;
}

export interface GfsTier {
  id: 'son' | 'father' | 'grandfather' | 'yearly';
  name: string;
  description: string;
  kind: 'incremental' | 'full';
  count: number;
  bytesEach: number;
  bytesTotal: number;
  /** How far back this tier lets you restore, in days. */
  coversDays: number;
}

export interface GfsResult {
  tiers: GfsTier[];
  totalBytes: number;
  total: { text: string; decimal: string; binary: string };
  restorePoints: number;
  oldestRestoreDays: number;
  steps: Step[];
  notes: string[];
}

export function planGfs(input: GfsInput): Result<GfsResult, BackupErrorCode> {
  const c = checkCommon(input);
  if (!c.ok) return c;
  const daily = input.dailyKept ?? 6;
  const weekly = input.weeklyKept ?? 4;
  const monthly = input.monthlyKept ?? 12;
  const yearly = input.yearlyKept ?? 0;
  for (const [n, f] of [[daily, 'dailyKept'], [weekly, 'weeklyKept'], [monthly, 'monthlyKept'], [yearly, 'yearlyKept']] as const) {
    if (!Number.isInteger(n) || n < 0 || n > 1000) return fail('invalid-retention', 'Las cantidades a retener deben ser enteros de 0 a 1000.', f);
  }
  if (daily + weekly + monthly + yearly === 0) return fail('invalid-retention', 'Retén al menos un backup.', 'dailyKept');
  const { bytes, change, ratio } = c.value;
  const full = bytes / ratio;
  const inc = (bytes * change) / ratio;
  const tiers: GfsTier[] = [
    { id: 'son', name: 'Son (hijo): diario', description: 'Backup incremental diario; se reutiliza (rota) cada pocos días.', kind: 'incremental', count: daily, bytesEach: inc, bytesTotal: daily * inc, coversDays: daily },
    { id: 'father', name: 'Father (padre): semanal', description: 'Un full por semana (p. ej. viernes); se conservan unas semanas.', kind: 'full', count: weekly, bytesEach: full, bytesTotal: weekly * full, coversDays: weekly * 7 },
    { id: 'grandfather', name: 'Grandfather (abuelo): mensual', description: 'Un full por mes, guardado más tiempo, idealmente offsite.', kind: 'full', count: monthly, bytesEach: full, bytesTotal: monthly * full, coversDays: monthly * 30 },
    { id: 'yearly', name: 'Anual', description: 'Un full por año para archivo y cumplimiento.', kind: 'full', count: yearly, bytesEach: full, bytesTotal: yearly * full, coversDays: yearly * 365 },
  ].filter((t) => t.count > 0) as GfsTier[];
  const totalBytes = tiers.reduce((a, t) => a + t.bytesTotal, 0);
  const steps: Step[] = [
    { title: 'Tamaño de un full y de un incremental', detail: 'Un full es el dato completo comprimido; un incremental es solo el cambio de un día.', formula: `full = ${formatBytes(bytes).text} ÷ ${formatNumber(ratio, 2)}; incremental = full × ${formatNumber(change * 100, 2)} %`, result: `${formatBytes(full).text} / ${formatBytes(inc).text}` },
    ...tiers.map((t) => ({ title: t.name, detail: t.description, formula: `${t.count} × ${formatBytes(t.bytesEach).text}`, result: formatBytes(t.bytesTotal).text })),
    { title: 'Total', detail: 'Suma de todos los niveles de retención.', result: formatBytes(totalBytes).text },
  ];
  return ok({
    tiers,
    totalBytes,
    total: fmt(totalBytes),
    restorePoints: tiers.reduce((a, t) => a + t.count, 0),
    oldestRestoreDays: Math.max(...tiers.map((t) => t.coversDays)),
    steps,
    notes: ['Cada full semanal y mensual suele ser el mismo backup "promovido"; contarlos por separado es la estimación prudente.', 'Rotación: el más viejo de cada nivel se sobrescribe o borra al crear uno nuevo.', 'Prueba restauraciones periódicas: un backup sin probar no es un backup.'],
  });
}

// ------------------------------------------------------------------ time

export type ThroughputUnit = 'MB/s' | 'MiB/s' | 'GB/s' | 'Mbps' | 'Gbps';

const BYTES_PER_SECOND: Readonly<Record<ThroughputUnit, number>> = {
  'MB/s': 1e6,
  'MiB/s': 1024 ** 2,
  'GB/s': 1e9,
  Mbps: 1e6 / 8,
  Gbps: 1e9 / 8,
};
export const THROUGHPUT_UNITS: readonly ThroughputUnit[] = ['MB/s', 'MiB/s', 'GB/s', 'Mbps', 'Gbps'];

export interface TransferTimeInput extends SizeInput {
  throughput: number;
  throughputUnit?: ThroughputUnit;
  /** Share of the nominal speed really achieved (protocol overhead, contention). Default 100. */
  efficiencyPercent?: number;
  /** Window available, in hours. Optional. */
  windowHours?: number;
  purpose?: 'backup' | 'restore';
}

export interface TransferTimeResult {
  seconds: number;
  text: string;
  effectiveBytesPerSecond: number;
  fitsWindow: boolean | null;
  windowUsedPercent: number | null;
  /** Throughput (in the input unit) needed to fit the window at the same efficiency. */
  requiredThroughput: number | null;
  steps: Step[];
  advice: string[];
}

export function transferTime(input: TransferTimeInput): Result<TransferTimeResult, BackupErrorCode> {
  const b = toBytes(input.dataSize, input.unit ?? 'TB');
  if (!b.ok || input.dataSize <= 0) return fail('invalid-size', 'El tamaño debe ser un número mayor que 0 con una unidad válida.', 'dataSize');
  const tu = input.throughputUnit ?? 'MB/s';
  if (!(tu in BYTES_PER_SECOND)) return fail('invalid-throughput', `Unidad de velocidad desconocida: usa ${THROUGHPUT_UNITS.join(', ')}.`, 'throughputUnit');
  if (!Number.isFinite(input.throughput) || input.throughput <= 0) return fail('invalid-throughput', 'La velocidad debe ser un número mayor que 0.', 'throughput');
  const eff = input.efficiencyPercent ?? 100;
  if (!Number.isFinite(eff) || eff <= 0 || eff > 100) return fail('invalid-throughput', 'La eficiencia debe estar entre 1 y 100 %.', 'efficiencyPercent');
  if (input.windowHours !== undefined && (!Number.isFinite(input.windowHours) || input.windowHours <= 0)) return fail('invalid-window', 'La ventana debe ser un número de horas mayor que 0.', 'windowHours');
  const bps = input.throughput * BYTES_PER_SECOND[tu] * (eff / 100);
  const seconds = b.value / bps;
  const verb = input.purpose === 'restore' ? 'restaurar' : 'respaldar';
  const steps: Step[] = [
    { title: 'Velocidad efectiva en bytes por segundo', detail: tu.endsWith('bps') ? 'Los enlaces de red se miden en bits por segundo: divide entre 8 para obtener bytes.' : 'Ya viene en bytes por segundo.', formula: `${formatNumber(input.throughput, 2)} ${tu} × ${formatNumber(eff, 0)} %`, result: `${formatNumber(bps / 1e6, 2)} MB/s` },
    { title: `Tiempo para ${verb}`, detail: 'Tiempo = tamaño ÷ velocidad.', formula: `${formatBytes(b.value).text} ÷ ${formatNumber(bps / 1e6, 2)} MB/s`, result: formatDuration(seconds) },
  ];
  const advice: string[] = [];
  let fits: boolean | null = null;
  let used: number | null = null;
  let required: number | null = null;
  if (input.windowHours !== undefined) {
    const windowSec = input.windowHours * 3600;
    fits = seconds <= windowSec;
    used = (seconds / windowSec) * 100;
    required = b.value / windowSec / (BYTES_PER_SECOND[tu] * (eff / 100));
    steps.push({ title: 'Compara con la ventana', detail: `La ventana es de ${formatNumber(input.windowHours, 2)} h.`, formula: `${formatDuration(seconds)} / ${formatDuration(windowSec)}`, result: `${formatNumber(used, 1)} % de la ventana` });
    if (!fits) advice.push(`No cabe en la ventana: necesitas al menos ${formatNumber(required, 1)} ${tu}, o usar incrementales, compresión o más streams en paralelo.`);
    else if (used > 80) advice.push('Cabe, pero casi sin margen: cualquier lentitud o crecimiento de datos la desbordará.');
  }
  if (input.purpose === 'restore') advice.push('Con RTO estricto, la restauración suele ser el cuello de botella: mide la velocidad real de restore, no la de backup.');
  return ok({ seconds, text: formatDuration(seconds), effectiveBytesPerSecond: bps, fitsWindow: fits, windowUsedPercent: used, requiredThroughput: required, steps, advice });
}

// ------------------------------------------------------------------ 3-2-1

export interface Rule321Input {
  /** Total copies of the data, production included. */
  totalCopies: number;
  /** Different storage media / technologies used (disk, tape, cloud object storage…). */
  mediaTypes: number;
  /** Copies kept offsite (another building or cloud). */
  offsiteCopies: number;
  /** Extra checks of the 3-2-1-1-0 variant. */
  hasImmutableOrOffline?: boolean;
  restoreTestedWithoutErrors?: boolean;
}

export interface ChecklistItem {
  id: '3-copies' | '2-media' | '1-offsite' | 'immutable' | 'tested';
  label: string;
  passed: boolean;
  detail: string;
  /** Part of the classic 3-2-1 (true) or only of 3-2-1-1-0 (false). */
  core: boolean;
}

export interface Rule321Result {
  items: ChecklistItem[];
  /** The classic three conditions are met. */
  passes321: boolean;
  /** All five conditions of 3-2-1-1-0 are met. */
  passes32110: boolean;
  advice: string[];
}

export function evaluate321(input: Rule321Input): Result<Rule321Result, BackupErrorCode> {
  for (const [v, f] of [[input.totalCopies, 'totalCopies'], [input.mediaTypes, 'mediaTypes'], [input.offsiteCopies, 'offsiteCopies']] as const) {
    if (!Number.isInteger(v) || v < 0) return fail('invalid-input', 'Las cantidades deben ser enteros de 0 o más.', f);
  }
  if (input.offsiteCopies > input.totalCopies) return fail('invalid-input', 'Las copias offsite no pueden ser más que las copias totales.', 'offsiteCopies');
  if (input.mediaTypes > input.totalCopies) return fail('invalid-input', 'No puedes tener más tipos de medio que copias.', 'mediaTypes');
  const items: ChecklistItem[] = [
    { id: '3-copies', label: '3 copias de los datos', passed: input.totalCopies >= 3, detail: `Tienes ${input.totalCopies}: los datos en producción más al menos 2 backups.`, core: true },
    { id: '2-media', label: '2 tipos de medio distintos', passed: input.mediaTypes >= 2, detail: `Tienes ${input.mediaTypes}: p. ej. disco local y cinta o almacenamiento en la nube; evita que una misma falla afecte a todas las copias.`, core: true },
    { id: '1-offsite', label: '1 copia fuera del sitio (offsite)', passed: input.offsiteCopies >= 1, detail: `Tienes ${input.offsiteCopies}: protege contra incendio, robo o inundación del local.`, core: true },
    { id: 'immutable', label: '1 copia inmutable u offline (air-gapped)', passed: input.hasImmutableOrOffline === true, detail: 'Protege contra ransomware: una copia que no se pueda borrar ni cifrar desde la red.', core: false },
    { id: 'tested', label: '0 errores al probar la restauración', passed: input.restoreTestedWithoutErrors === true, detail: 'Restaura de verdad cada cierto tiempo; un backup sin probar es solo una esperanza.', core: false },
  ];
  const advice = items.filter((i) => !i.passed).map((i) => `Falta: ${i.label}. ${i.detail}`);
  return ok({ items, passes321: items.filter((i) => i.core).every((i) => i.passed), passes32110: items.every((i) => i.passed), advice });
}

// ------------------------------------------------------------------ RPO / RTO

export interface RpoRtoInput {
  /** Time between backups (or replication lag), in hours. */
  backupIntervalHours: number;
  /** Time to restore service from backup, in hours. */
  restoreHours: number;
  /** Maximum data loss the business accepts, in hours. */
  rpoHours: number;
  /** Maximum downtime the business accepts, in hours. */
  rtoHours: number;
}

export interface RpoRtoResult {
  worstCaseDataLossHours: number;
  worstCaseDowntimeHours: number;
  meetsRpo: boolean;
  meetsRto: boolean;
  explanation: { rpo: string; rto: string };
  recommendations: string[];
}

export const RPO_RTO_DEFINITIONS = {
  rpo: { term: 'RPO (Recovery Point Objective)', meaning: 'Cuántos datos puedes perder, medido en tiempo: el punto al que vuelves tras un desastre. Define cada cuánto necesitas un backup o réplica.' },
  rto: { term: 'RTO (Recovery Time Objective)', meaning: 'Cuánto tiempo puede estar caído el servicio hasta que vuelve a funcionar. Define la tecnología de recuperación (restore, failover, cluster).' },
} as const;

export const RPO_RTO_TIERS: ReadonlyArray<{ rpoUpToHours: number; rtoUpToHours: number; strategy: string; examples: string }> = [
  { rpoUpToHours: 0, rtoUpToHours: 0.1, strategy: 'Réplica síncrona + cluster con failover automático (alta disponibilidad)', examples: 'Base de datos financiera, pagos' },
  { rpoUpToHours: 1, rtoUpToHours: 4, strategy: 'Réplica asíncrona, snapshots frecuentes y servidor en standby', examples: 'ERP, correo, servidores de aplicación' },
  { rpoUpToHours: 24, rtoUpToHours: 24, strategy: 'Backup diario con restauración probada', examples: 'File server, sistemas internos' },
  { rpoUpToHours: 168, rtoUpToHours: 72, strategy: 'Backup semanal y reinstalación desde plantilla', examples: 'Laboratorio, archivo, datos reproducibles' },
];

export function evaluateRpoRto(input: RpoRtoInput): Result<RpoRtoResult, BackupErrorCode> {
  for (const [v, f] of [[input.backupIntervalHours, 'backupIntervalHours'], [input.restoreHours, 'restoreHours'], [input.rpoHours, 'rpoHours'], [input.rtoHours, 'rtoHours']] as const) {
    if (!Number.isFinite(v) || v < 0) return fail('invalid-input', 'Todos los valores deben ser horas, 0 o mayores.', f);
  }
  const loss = input.backupIntervalHours;
  const down = input.restoreHours;
  const meetsRpo = loss <= input.rpoHours;
  const meetsRto = down <= input.rtoHours;
  const recommendations: string[] = [];
  if (!meetsRpo) recommendations.push(`Para cumplir un RPO de ${formatDuration(input.rpoHours * 3600)} el backup (o la réplica) debe correr al menos cada ${formatDuration(input.rpoHours * 3600)}; ahora corre cada ${formatDuration(loss * 3600)}.`);
  if (!meetsRto) recommendations.push(`La restauración tarda ${formatDuration(down * 3600)} y el RTO es ${formatDuration(input.rtoHours * 3600)}: acelera el restore (más throughput, restauración parcial, instancia en standby) o replantea el RTO.`);
  if (meetsRpo && meetsRto) recommendations.push('Cumples ambos objetivos en el peor caso; verifica con una prueba de restauración real.');
  return ok({
    worstCaseDataLossHours: loss,
    worstCaseDowntimeHours: down,
    meetsRpo,
    meetsRto,
    explanation: {
      rpo: `Si el desastre ocurre justo antes del siguiente backup, pierdes hasta ${formatDuration(loss * 3600)} de datos. ${meetsRpo ? 'Está dentro del RPO.' : 'Supera el RPO.'}`,
      rto: `Restaurar toma ${formatDuration(down * 3600)} (sin contar el tiempo de detectar el problema). ${meetsRto ? 'Está dentro del RTO.' : 'Supera el RTO.'}`,
    },
    recommendations,
  });
}
