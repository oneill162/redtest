/**
 * Availability: percent ↔ allowed downtime, serial / parallel composition and MTBF/MTTR.
 * Convention: day = 24 h, week = 7 d, year = 365 d, month = year / 12 (30.42 d), so 99.9 % ≈ 43.8 min/month, 8.76 h/year.
 */
import { formatDuration, formatNumber } from './format';
import { fail, ok } from './result';
import type { Result, Step } from './result';

export type AvailabilityErrorCode = 'invalid-percent' | 'invalid-downtime' | 'invalid-period' | 'empty-list' | 'invalid-mtbf' | 'invalid-mttr' | 'invalid-tree';

export type Period = 'day' | 'week' | 'month' | 'year';

export const PERIOD_SECONDS: Readonly<Record<Period, number>> = {
  day: 86400,
  week: 7 * 86400,
  month: (365 * 86400) / 12,
  year: 365 * 86400,
};
export const PERIOD_LABELS: Readonly<Record<Period, string>> = { day: 'por día', week: 'por semana', month: 'por mes', year: 'por año' };
const PERIODS: readonly Period[] = ['day', 'week', 'month', 'year'];

export interface DowntimeRow {
  period: Period;
  label: string;
  seconds: number;
  /** "8 h 45 min 36 s". */
  text: string;
}

export interface DowntimeResult {
  percent: number;
  /** Number of "nines": 99.9 → 3. */
  nines: number;
  ninesText: string;
  rows: DowntimeRow[];
  steps: Step[];
}

function validPercent(p: number): boolean {
  return typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 100;
}

export function countNines(percent: number): number {
  if (percent >= 100) return Infinity;
  if (percent <= 0) return 0;
  return Math.round(-Math.log10(1 - percent / 100) * 1000) / 1000;
}

const NINES_WORDS = ['cero nueves', 'un nueve', 'dos nueves', 'tres nueves', 'cuatro nueves', 'cinco nueves', 'seis nueves'];

/** 99.9 % → allowed downtime per day/week/month/year. */
export function downtimeForAvailability(percent: number): Result<DowntimeResult, AvailabilityErrorCode> {
  if (!validPercent(percent)) return fail('invalid-percent', 'La disponibilidad debe ser un porcentaje entre 0 y 100, por ejemplo 99.9.', 'percent');
  const unavailable = (100 - percent) / 100;
  const rows = PERIODS.map((period) => {
    const seconds = PERIOD_SECONDS[period] * unavailable;
    return { period, label: PERIOD_LABELS[period], seconds, text: formatDuration(seconds) };
  });
  const nines = countNines(percent);
  const rounded = Math.round(nines);
  const ninesText = Number.isFinite(nines) && Math.abs(nines - rounded) < 0.01 && rounded < NINES_WORDS.length ? NINES_WORDS[rounded] : Number.isFinite(nines) ? `${formatNumber(nines, 2)} nueves` : 'sin caídas permitidas';
  const year = rows[3];
  const steps: Step[] = [
    { title: 'Calcula la fracción de tiempo que puede estar caído', detail: 'La indisponibilidad es 100 % menos la disponibilidad.', formula: `100 − ${formatNumber(percent, 6)} = ${formatNumber(100 - percent, 6)} %`, result: `${formatNumber(unavailable, 8)}` },
    { title: 'Multiplica por la duración del periodo', detail: 'Downtime = periodo × (1 − disponibilidad). Un año se toma como 365 días = 31 536 000 s.', formula: `31 536 000 s × ${formatNumber(unavailable, 8)}`, result: `${formatNumber(year.seconds, 2)} s = ${year.text}` },
  ];
  return ok({ percent, nines, ninesText, rows, steps });
}

export interface AvailabilityFromDowntime {
  percent: number;
  downtimeSeconds: number;
  periodSeconds: number;
  steps: Step[];
}

/** availability = 1 − downtime / period. `downtimeSeconds` inside a period of `period` (or custom seconds). */
export function availabilityFromDowntime(downtimeSeconds: number, period: Period | number): Result<AvailabilityFromDowntime, AvailabilityErrorCode> {
  const periodSeconds = typeof period === 'number' ? period : PERIOD_SECONDS[period];
  if (!Number.isFinite(periodSeconds) || periodSeconds <= 0) return fail('invalid-period', 'El periodo debe ser mayor que 0.', 'period');
  if (!Number.isFinite(downtimeSeconds) || downtimeSeconds < 0 || downtimeSeconds > periodSeconds) return fail('invalid-downtime', 'El tiempo caído debe estar entre 0 y la duración del periodo.', 'downtimeSeconds');
  const percent = (1 - downtimeSeconds / periodSeconds) * 100;
  return ok({
    percent,
    downtimeSeconds,
    periodSeconds,
    steps: [{ title: 'Disponibilidad = 1 − caído / periodo', detail: 'Divide el tiempo caído entre el periodo y réstalo de 1.', formula: `1 − ${formatNumber(downtimeSeconds, 2)} s / ${formatNumber(periodSeconds, 0)} s`, result: `${formatNumber(percent, 5)} %` }],
  });
}

export interface Composition {
  percent: number;
  steps: Step[];
}

function checkList(list: readonly number[]): Result<number[], AvailabilityErrorCode> {
  if (!Array.isArray(list) || list.length === 0) return fail('empty-list', 'Agrega al menos un componente.', 'availabilities');
  if (list.some((p) => !validPercent(p))) return fail('invalid-percent', 'Cada disponibilidad debe estar entre 0 y 100 %.', 'availabilities');
  return ok([...list]);
}

/** Components in series: ALL must work. A = A1 × A2 × … */
export function serialAvailability(percents: readonly number[]): Result<Composition, AvailabilityErrorCode> {
  const l = checkList(percents);
  if (!l.ok) return l;
  const a = l.value.reduce((acc, p) => acc * (p / 100), 1);
  return ok({
    percent: a * 100,
    steps: [
      { title: 'Serie: todos tienen que funcionar', detail: 'Si uno cae, cae todo el sistema, así que se multiplican las disponibilidades. Siempre es peor que el peor componente.', formula: l.value.map((p) => formatNumber(p / 100, 6)).join(' × '), result: `${formatNumber(a * 100, 5)} %` },
    ],
  });
}

/** Redundant components in parallel: at least ONE must work. A = 1 − (1−A1)(1−A2)… */
export function parallelAvailability(percents: readonly number[]): Result<Composition, AvailabilityErrorCode> {
  const l = checkList(percents);
  if (!l.ok) return l;
  const failProb = l.value.reduce((acc, p) => acc * (1 - p / 100), 1);
  return ok({
    percent: (1 - failProb) * 100,
    steps: [
      { title: 'Probabilidad de que todos fallen a la vez', detail: 'Se multiplican las indisponibilidades (1 − A) de cada componente.', formula: l.value.map((p) => `(1 − ${formatNumber(p / 100, 6)})`).join(' × '), result: formatNumber(failProb, 10) },
      { title: 'Disponibilidad = 1 − esa probabilidad', detail: 'El sistema está arriba si al menos un componente funciona. Asume fallos independientes y failover perfecto (en la práctica es algo peor).', formula: `1 − ${formatNumber(failProb, 10)}`, result: `${formatNumber((1 - failProb) * 100, 6)} %` },
    ],
  });
}

export type AvailabilityNode = { type: 'component'; name: string; percent: number } | { type: 'serial' | 'parallel'; name?: string; items: AvailabilityNode[] };

export interface NodeResult {
  name: string;
  type: 'component' | 'serial' | 'parallel';
  percent: number;
  children: NodeResult[];
}

/** Evaluates a nested diagram, e.g. two load balancers in parallel in series with a database. */
export function evaluateAvailabilityTree(node: AvailabilityNode): Result<NodeResult, AvailabilityErrorCode> {
  if (node.type === 'component') {
    if (!validPercent(node.percent)) return fail('invalid-percent', `La disponibilidad de "${node.name}" debe estar entre 0 y 100 %.`, 'percent');
    return ok({ name: node.name, type: 'component', percent: node.percent, children: [] });
  }
  if (!node.items || node.items.length === 0) return fail('invalid-tree', 'Un grupo en serie o en paralelo necesita al menos un componente.', 'items');
  const children: NodeResult[] = [];
  for (const item of node.items) {
    const r = evaluateAvailabilityTree(item);
    if (!r.ok) return r;
    children.push(r.value);
  }
  const percents = children.map((c) => c.percent);
  const c = node.type === 'serial' ? serialAvailability(percents) : parallelAvailability(percents);
  if (!c.ok) return c;
  return ok({ name: node.name ?? (node.type === 'serial' ? 'Serie' : 'Paralelo'), type: node.type, percent: c.value.percent, children });
}

export interface MtbfResult {
  percent: number;
  mtbfHours: number;
  mttrHours: number;
  downtime: DowntimeResult;
  steps: Step[];
}

/** A = MTBF / (MTBF + MTTR). Both in hours. */
export function availabilityFromMtbf(mtbfHours: number, mttrHours: number): Result<MtbfResult, AvailabilityErrorCode> {
  if (!Number.isFinite(mtbfHours) || mtbfHours <= 0) return fail('invalid-mtbf', 'MTBF (horas entre fallas) debe ser un número mayor que 0.', 'mtbfHours');
  if (!Number.isFinite(mttrHours) || mttrHours < 0) return fail('invalid-mttr', 'MTTR (horas para reparar) debe ser 0 o mayor.', 'mttrHours');
  const percent = (mtbfHours / (mtbfHours + mttrHours)) * 100;
  const downtime = downtimeForAvailability(percent);
  if (!downtime.ok) return downtime;
  return ok({
    percent,
    mtbfHours,
    mttrHours,
    downtime: downtime.value,
    steps: [
      { title: 'Suma el ciclo completo', detail: 'Un ciclo es el tiempo funcionando (MTBF) más el tiempo que tarda la reparación (MTTR).', formula: `${formatNumber(mtbfHours, 2)} h + ${formatNumber(mttrHours, 2)} h`, result: `${formatNumber(mtbfHours + mttrHours, 2)} h` },
      { title: 'Disponibilidad = MTBF / (MTBF + MTTR)', detail: 'Mejorar la disponibilidad se logra alargando el MTBF (mejor hardware, redundancia) o acortando el MTTR (repuestos a mano, automatización).', formula: `${formatNumber(mtbfHours, 2)} / ${formatNumber(mtbfHours + mttrHours, 2)}`, result: `${formatNumber(percent, 5)} %` },
    ],
  });
}

/** Reference table of common targets. */
export const AVAILABILITY_TARGETS: ReadonlyArray<{ percent: number; name: string; typicalUse: string }> = [
  { percent: 99, name: 'Dos nueves', typicalUse: 'Laboratorio, sistemas internos no críticos' },
  { percent: 99.9, name: 'Tres nueves', typicalUse: 'Aplicaciones de negocio estándar' },
  { percent: 99.95, name: 'Tres nueves y medio', typicalUse: 'SLA típico de servicios cloud de un solo componente' },
  { percent: 99.99, name: 'Cuatro nueves', typicalUse: 'Servicios críticos con redundancia' },
  { percent: 99.999, name: 'Cinco nueves', typicalUse: 'Telecomunicaciones, salud; exige redundancia en todo' },
];
