/**
 * Cron: parse five-field expressions (lists, ranges, steps, names, @shortcuts), describe them in Spanish,
 * compute next run times and build an expression from simple choices.
 *
 * Semantics follow Vixie cron: when BOTH day-of-month and day-of-week are restricted (neither starts with `*`),
 * a day matches if EITHER matches. Day-of-week accepts 0-7 (0 and 7 are Sunday).
 * Times are evaluated in the local time zone of the Date given (or UTC with `timezone: 'utc'`); DST jumps are ignored.
 */
import { joinList } from './format';
import { fail, ok } from './result';
import type { Result } from './result';

export type CronFieldName = 'minute' | 'hour' | 'dayOfMonth' | 'month' | 'dayOfWeek';
export type CronErrorCode = 'empty' | 'field-count' | 'invalid-token' | 'out-of-range' | 'invalid-step' | 'invalid-range' | 'unknown-name' | 'invalid-input';

export const CRON_FIELD_ORDER: readonly CronFieldName[] = ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'];

export const CRON_FIELD_INFO: Readonly<Record<CronFieldName, { label: string; min: number; max: number; hint: string }>> = {
  minute: { label: 'minuto', min: 0, max: 59, hint: '0-59' },
  hour: { label: 'hora', min: 0, max: 23, hint: '0-23' },
  dayOfMonth: { label: 'día del mes', min: 1, max: 31, hint: '1-31' },
  month: { label: 'mes', min: 1, max: 12, hint: '1-12 o jan-dec' },
  dayOfWeek: { label: 'día de la semana', min: 0, max: 7, hint: '0-7 (0 y 7 = domingo) o sun-sat' },
};

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DOW_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export const CRON_SHORTCUTS: Readonly<Record<string, string>> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

export interface CronField {
  name: CronFieldName;
  /** Text as written. */
  raw: string;
  /** Sorted matching values (day of week normalised to 0-6, Sunday = 0). */
  values: number[];
  /** True when the field starts with `*` (matters for the day-of-month / day-of-week rule). */
  isStar: boolean;
  /** True when it matches every possible value. */
  isAll: boolean;
}

export interface CronSchedule {
  /** Input as typed. */
  expression: string;
  /** Five fields separated by one space ("@reboot" for reboot). */
  normalized: string;
  shortcut: string | null;
  reboot: boolean;
  fields: Record<CronFieldName, CronField>;
  /** Both day fields restricted: a day matches when either one matches. */
  dayRuleIsOr: boolean;
}

function parseValue(token: string, name: CronFieldName): Result<number, CronErrorCode> {
  const info = CRON_FIELD_INFO[name];
  const lower = token.toLowerCase();
  if (/^\d+$/.test(lower)) {
    const n = Number(lower);
    if (n < info.min || n > info.max) {
      return fail('out-of-range', `El campo ${info.label} admite ${info.hint}; ${n} está fuera de rango.`, name);
    }
    return ok(n);
  }
  if (name === 'month' || name === 'dayOfWeek') {
    const names = name === 'month' ? MONTH_NAMES : DOW_NAMES;
    const idx = names.indexOf(lower);
    if (idx >= 0) return ok(name === 'month' ? idx + 1 : idx);
    if (/^[a-z]+$/.test(lower)) {
      return fail('unknown-name', `"${token}" no es un nombre válido para ${info.label}. Usa ${names.join(', ')}.`, name);
    }
  }
  return fail('invalid-token', `"${token}" no es válido en el campo ${info.label} (${info.hint}).`, name);
}

function parseField(raw: string, name: CronFieldName): Result<CronField, CronErrorCode> {
  const info = CRON_FIELD_INFO[name];
  const set = new Set<number>();
  if (raw === '') return fail('invalid-token', `El campo ${info.label} está vacío.`, name);
  for (const item of raw.split(',')) {
    if (item === '') return fail('invalid-token', `El campo ${info.label} tiene un elemento vacío en la lista "${raw}" (coma de más).`, name);
    const [rangePart, stepPart, ...extra] = item.split('/');
    if (extra.length > 0) return fail('invalid-step', `"${item}" tiene más de un "/" en el campo ${info.label}.`, name);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        return fail('invalid-step', `El paso "/${stepPart}" del campo ${info.label} debe ser un entero mayor que 0.`, name);
      }
      step = Number(stepPart);
    }
    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = info.min;
      hi = name === 'dayOfWeek' ? 6 : info.max;
    } else if (rangePart.includes('-')) {
      const parts = rangePart.split('-');
      if (parts.length !== 2) return fail('invalid-range', `El rango "${rangePart}" del campo ${info.label} no es válido; usa inicio-fin.`, name);
      const a = parseValue(parts[0], name);
      if (!a.ok) return a;
      const b = parseValue(parts[1], name);
      if (!b.ok) return b;
      if (a.value > b.value) {
        return fail('invalid-range', `El rango "${rangePart}" del campo ${info.label} está al revés: el inicio (${a.value}) es mayor que el fin (${b.value}).`, name);
      }
      lo = a.value;
      hi = b.value;
    } else {
      const a = parseValue(rangePart, name);
      if (!a.ok) return a;
      lo = a.value;
      // "5/15" means "from 5 to the maximum, every 15" (Vixie cron).
      hi = stepPart !== undefined ? (name === 'dayOfWeek' ? 6 : info.max) : lo;
    }
    for (let v = lo; v <= hi; v += step) set.add(name === 'dayOfWeek' && v === 7 ? 0 : v);
  }
  const values = [...set].sort((x, y) => x - y);
  const total = name === 'dayOfWeek' ? 7 : info.max - info.min + 1;
  return ok({ name, raw, values, isStar: raw.startsWith('*'), isAll: values.length === total });
}

/** Parses a cron expression. Never throws. */
export function parseCron(expression: string): Result<CronSchedule, CronErrorCode> {
  if (typeof expression !== 'string' || expression.trim() === '') {
    return fail('empty', 'Escribe una expresión cron con cinco campos, por ejemplo 30 2 * * *.', 'expression');
  }
  const text = expression.trim();
  let shortcut: string | null = null;
  let body = text;
  if (text.startsWith('@')) {
    const key = text.toLowerCase();
    if (key === '@reboot') {
      const blank = (name: CronFieldName): CronField => ({ name, raw: '', values: [], isStar: false, isAll: false });
      const empty: Record<CronFieldName, CronField> = { minute: blank('minute'), hour: blank('hour'), dayOfMonth: blank('dayOfMonth'), month: blank('month'), dayOfWeek: blank('dayOfWeek') };
      return ok({ expression, normalized: '@reboot', shortcut: '@reboot', reboot: true, fields: empty, dayRuleIsOr: false });
    }
    if (!(key in CRON_SHORTCUTS)) {
      return fail('invalid-token', `"${text}" no es un atajo conocido. Usa @reboot, @hourly, @daily, @weekly, @monthly o @yearly.`, 'expression');
    }
    shortcut = key;
    body = CRON_SHORTCUTS[key];
  }
  const parts = body.split(/\s+/);
  if (parts.length !== 5) {
    const what = parts.length < 5 ? 'Faltan campos' : 'Sobran campos';
    return fail('field-count', `${what}: se esperan 5 (minuto hora día-del-mes mes día-de-la-semana) y hay ${parts.length}.`, 'expression');
  }
  const fields = {} as Record<CronFieldName, CronField>;
  for (let i = 0; i < 5; i++) {
    const name = CRON_FIELD_ORDER[i];
    const r = parseField(parts[i], name);
    if (!r.ok) return r;
    fields[name] = r.value;
  }
  const dayRuleIsOr = !fields.dayOfMonth.isStar && !fields.dayOfWeek.isStar;
  // Impossible dates (30 feb) never run: report it instead of looping silently.
  if (fields.dayOfMonth.values.length > 0 && fields.month.values.length > 0 && !dayRuleIsOr) {
    const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const possible = fields.month.values.some((m) => fields.dayOfMonth.values.some((d) => d <= maxDays[m - 1]));
    if (!possible) {
      return fail('out-of-range', `Esa combinación nunca ocurre: el mes elegido no tiene el día ${fields.dayOfMonth.values[0]}.`, 'dayOfMonth');
    }
  }
  return ok({ expression, normalized: parts.join(' '), shortcut, reboot: false, fields, dayRuleIsOr });
}

// ---------------------------------------------------------------- description

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Lists values collapsing runs of 3+ consecutive ones into "de X a Y". */
function describeValues(values: number[], namer: (v: number) => string, rangeNamer: (v: number) => string = namer): string {
  const parts: string[] = [];
  let i = 0;
  while (i < values.length) {
    let j = i;
    while (j + 1 < values.length && values[j + 1] === values[j] + 1) j++;
    if (j - i >= 2) parts.push(`de ${rangeNamer(values[i])} a ${rangeNamer(values[j])}`);
    else for (let k = i; k <= j; k++) parts.push(namer(values[k]));
    i = j + 1;
  }
  return joinList(parts);
}

function arithmeticStep(values: number[]): number | null {
  if (values.length < 3) return null;
  const d = values[1] - values[0];
  for (let i = 2; i < values.length; i++) if (values[i] - values[i - 1] !== d) return null;
  return d;
}

function timePhrase(m: CronField, h: CronField): string {
  const M = m.values;
  const H = h.values;
  if (m.isAll && h.isAll) return 'cada minuto';
  if (M.length === 1 && H.length === 1) return `a las ${pad2(H[0])}:${pad2(M[0])}`;
  if (M.length === 1 && h.isAll) return M[0] === 0 ? 'al inicio de cada hora (minuto 0)' : `en el minuto ${M[0]} de cada hora`;
  if (M.length === 1) {
    if (H.length <= 6) return `a las ${joinList(H.map((x) => `${pad2(x)}:${pad2(M[0])}`))}`;
    return `en el minuto ${M[0]} de las horas ${describeValues(H, String)}`;
  }
  if (m.isAll) {
    if (H.length === 1) return `cada minuto entre las ${pad2(H[0])}:00 y las ${pad2(H[0])}:59`;
    return `cada minuto durante las horas ${describeValues(H, String)}`;
  }
  const step = arithmeticStep(M);
  const minutes = step !== null && M[0] === 0 && 60 % step === 0 ? `cada ${step} minutos` : `en los minutos ${describeValues(M, String)}`;
  if (h.isAll) return step !== null && M[0] === 0 && 60 % step === 0 ? minutes : `${minutes} de cada hora`;
  if (H.length === 1) return `${minutes} durante la hora ${pad2(H[0])}`;
  return `${minutes} durante las horas ${describeValues(H, String)}`;
}

function dayPhrase(s: CronSchedule): string {
  const dom = s.fields.dayOfMonth;
  const dow = s.fields.dayOfWeek;
  const month = s.fields.month;
  const monthPart = month.isAll ? '' : ` de ${describeValues(month.values, (v) => MONTHS_ES[v - 1])}`;
  const domText = `el día ${describeValues(dom.values, String)} del mes`;
  const dowList = describeValues(dow.values, (v) => WEEKDAYS_ES[v] + (v === 0 || v === 6 ? 's' : ''), (v) => WEEKDAYS_ES[v]);
  const dowText = dowList.startsWith('de ') ? dowList : `los ${dowList}`;
  let base: string;
  if (dom.isAll && dow.isAll) base = month.isAll ? 'todos los días' : 'todos los días';
  else if (s.dayRuleIsOr) base = `${domText} o ${dowText}`;
  else if (!dow.isAll) base = dowText;
  else base = domText;
  if (dom.isAll && dow.isAll && !month.isAll) return `Todos los días${monthPart}`;
  const cap = base.charAt(0).toUpperCase() + base.slice(1);
  return `${cap}${monthPart}`;
}

export interface CronDescription {
  /** Full sentence, e.g. "Todos los días a las 02:30". */
  text: string;
  /** Per-field explanation, in field order, for a table under the input. */
  fieldNotes: { field: CronFieldName; label: string; raw: string; meaning: string }[];
  warnings: string[];
}

function fieldMeaning(f: CronField): string {
  const info = CRON_FIELD_INFO[f.name];
  if (f.isAll) return `cualquier ${info.label}`;
  const namer = f.name === 'month' ? (v: number) => MONTHS_ES[v - 1] : f.name === 'dayOfWeek' ? (v: number) => WEEKDAYS_ES[v] : String;
  return describeValues(f.values, namer);
}

export function describeCron(input: string | CronSchedule): Result<CronDescription, CronErrorCode> {
  const parsed = typeof input === 'string' ? parseCron(input) : ok(input);
  if (!parsed.ok) return parsed;
  const s = parsed.value;
  if (s.reboot) {
    return ok({ text: 'Una vez, cada vez que arranca el sistema (@reboot)', fieldNotes: [], warnings: ['@reboot no usa hora: corre al iniciar el servicio cron, no en cada reinicio de la sesión.'] });
  }
  const f = s.fields;
  const warnings: string[] = [];
  if (s.dayRuleIsOr) warnings.push('Día del mes y día de la semana están ambos restringidos: cron ejecuta cuando se cumple CUALQUIERA de los dos (OR), no los dos a la vez.');
  if (f.dayOfMonth.values.some((d) => d > 28) && f.dayOfMonth.values.length === 1) warnings.push(`En los meses sin día ${f.dayOfMonth.values[0]} no se ejecuta.`);
  if (f.minute.isAll && !f.hour.isAll) warnings.push('El minuto es "*": se ejecuta cada minuto de esas horas, ¿querías un minuto concreto?');
  const time = timePhrase(f.minute, f.hour);
  const day = dayPhrase(s);
  let text: string;
  if (f.minute.isAll && f.hour.isAll && f.dayOfMonth.isAll && f.dayOfWeek.isAll && f.month.isAll) text = 'Cada minuto';
  else if (/^(cada|al inicio|en el minuto|en los minutos)/.test(time) && f.dayOfMonth.isAll && f.dayOfWeek.isAll && f.month.isAll) text = time.charAt(0).toUpperCase() + time.slice(1);
  else text = `${day} ${time}`;
  const fieldNotes = CRON_FIELD_ORDER.map((n) => ({ field: n, label: CRON_FIELD_INFO[n].label, raw: f[n].raw, meaning: fieldMeaning(f[n]) }));
  return ok({ text, fieldNotes, warnings });
}

// ---------------------------------------------------------------- next runs

export interface NextRunsOptions {
  /** Default 'local'. */
  timezone?: 'local' | 'utc';
}

/** Next `count` run times strictly after `from`. @reboot has none. */
export function nextRuns(input: string | CronSchedule, from: Date, count = 5, options: NextRunsOptions = {}): Result<Date[], CronErrorCode> {
  const parsed = typeof input === 'string' ? parseCron(input) : ok(input);
  if (!parsed.ok) return parsed;
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) return fail('invalid-input', 'La fecha de inicio no es válida.', 'from');
  if (!Number.isInteger(count) || count < 1 || count > 1000) return fail('invalid-input', 'La cantidad de ejecuciones debe ser un entero entre 1 y 1000.', 'count');
  const s = parsed.value;
  if (s.reboot) return ok([]);
  const utc = options.timezone === 'utc';
  const get = (d: Date) => ({
    y: utc ? d.getUTCFullYear() : d.getFullYear(),
    mo: utc ? d.getUTCMonth() : d.getMonth(),
    d: utc ? d.getUTCDate() : d.getDate(),
    h: utc ? d.getUTCHours() : d.getHours(),
    mi: utc ? d.getUTCMinutes() : d.getMinutes(),
  });
  const make = (y: number, mo: number, d: number, h: number, mi: number) => (utc ? new Date(Date.UTC(y, mo, d, h, mi)) : new Date(y, mo, d, h, mi));
  const start = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  const st = get(start);
  const { minute, hour, dayOfMonth, month, dayOfWeek } = s.fields;
  const out: Date[] = [];
  const cursor = make(st.y, st.mo, st.d, 12, 0);
  for (let dayIndex = 0; dayIndex < 366 * 9 && out.length < count; dayIndex++) {
    const c = get(cursor);
    const wd = utc ? cursor.getUTCDay() : cursor.getDay();
    const domOk = dayOfMonth.values.includes(c.d);
    const dowOk = dayOfWeek.values.includes(wd);
    const dayOk = month.values.includes(c.mo + 1) && (s.dayRuleIsOr ? domOk || dowOk : domOk && dowOk);
    if (dayOk) {
      for (const h of hour.values) {
        for (const mi of minute.values) {
          const t = make(c.y, c.mo, c.d, h, mi);
          if (t.getTime() >= start.getTime() && out.length < count) out.push(t);
        }
      }
    }
    cursor.setTime(make(c.y, c.mo, c.d + 1, 12, 0).getTime());
  }
  return ok(out);
}

// ---------------------------------------------------------------- builder

export type CronChoice =
  | { every: 'minutes'; interval: number }
  | { every: 'hour'; minute: number }
  | { every: 'day'; hour: number; minute: number }
  | { every: 'weekdays'; hour: number; minute: number }
  | { every: 'week'; weekdays: number[]; hour: number; minute: number }
  | { every: 'month'; dayOfMonth: number; hour: number; minute: number }
  | { every: 'year'; month: number; dayOfMonth: number; hour: number; minute: number }
  | { every: 'reboot' };

/** Builds an expression from simple choices and returns it validated, with its description. */
export function buildCron(choice: CronChoice): Result<{ expression: string; description: string }, CronErrorCode> {
  let expression: string;
  switch (choice.every) {
    case 'reboot':
      expression = '@reboot';
      break;
    case 'minutes':
      if (!Number.isInteger(choice.interval) || choice.interval < 1 || choice.interval > 59) return fail('invalid-step', 'El intervalo en minutos debe ser un entero entre 1 y 59.', 'interval');
      expression = choice.interval === 1 ? '* * * * *' : `*/${choice.interval} * * * *`;
      break;
    case 'hour':
      expression = `${choice.minute} * * * *`;
      break;
    case 'day':
      expression = `${choice.minute} ${choice.hour} * * *`;
      break;
    case 'weekdays':
      expression = `${choice.minute} ${choice.hour} * * 1-5`;
      break;
    case 'week':
      if (choice.weekdays.length === 0) return fail('invalid-input', 'Elige al menos un día de la semana.', 'weekdays');
      expression = `${choice.minute} ${choice.hour} * * ${[...new Set(choice.weekdays)].sort((a, b) => a - b).join(',')}`;
      break;
    case 'month':
      expression = `${choice.minute} ${choice.hour} ${choice.dayOfMonth} * *`;
      break;
    case 'year':
      expression = `${choice.minute} ${choice.hour} ${choice.dayOfMonth} ${choice.month} *`;
      break;
  }
  const d = describeCron(expression);
  if (!d.ok) return d;
  return ok({ expression, description: d.value.text });
}
