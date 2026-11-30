/**
 * Display helpers shared by all tools.
 *
 * Number convention (documented in the README): digit groups are separated by a NO-BREAK SPACE and the
 * decimal mark is a dot ("65 534", "12.5"). Both "65,534" and "65.534" are ambiguous for Spanish speakers
 * from different countries, and CLI output uses the dot, so this is the only unambiguous choice.
 */

export const GROUP_SEPARATOR = ' ';

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, GROUP_SEPARATOR);
}

/** Integer with grouped thousands: 65534 → "65 534" (no-break space). Accepts bigint for IPv6 counts. */
export function formatInteger(value: number | bigint): string {
  if (typeof value === 'bigint') {
    return value < 0n ? `-${groupDigits((-value).toString())}` : groupDigits(value.toString());
  }
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.round(value);
  const text = groupDigits(Math.abs(rounded).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 }));
  return rounded < 0 ? `-${text}` : text;
}

/**
 * Decimal number with at most `maxDecimals` decimals, trailing zeros removed: 12.5 → "12.5", 1000 → "1 000".
 * Values that would round to zero keep three significant digits instead (0.000123 → "0.000123").
 */
export function formatNumber(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  let fixed = abs.toFixed(maxDecimals);
  if (Number(fixed) === 0) {
    // Too small for the requested decimals: fall back to 3 significant digits (never exponent notation).
    const decimals = Math.min(20, Math.max(maxDecimals, 2 - Math.floor(Math.log10(abs))));
    fixed = abs.toFixed(decimals);
  }
  if (fixed.includes('.')) fixed = fixed.replace(/0+$/, '').replace(/\.$/, '');
  const [intPart, fraction] = fixed.split('.');
  return sign + groupDigits(intPart) + (fraction ? `.${fraction}` : '');
}

/** "2^12" style power text used in formulas. */
export function powerOfTwoText(exponent: number): string {
  return `2^${exponent}`;
}

/** Spanish plural helper: plural(1, 'host', 'hosts') → "1 host". */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${formatInteger(count)} ${count === 1 ? singular : pluralForm}`;
}

/** Joins items as a Spanish list: ["a","b","c"] → "a, b y c". */
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export interface DurationText {
  /** Exact value in seconds (not rounded). */
  seconds: number;
  /** Human text: "250 ms", "12.5 s", "1 h 2 min 3 s", "2 d 3 h 4 min". */
  text: string;
  /** "HH:MM:SS" (hours may exceed 24), rounded to the nearest second. */
  clock: string;
  parts: DurationParts;
}

export function formatDuration(seconds: number): DurationText {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const total = Math.round(safe);
  const parts: DurationParts = {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = `${pad(Math.floor(total / 3600))}:${pad(parts.minutes)}:${pad(parts.seconds)}`;

  let text: string;
  if (safe === 0) text = '0 s';
  else if (safe < 0.001) text = 'menos de 1 ms';
  else if (safe < 1) text = `${formatNumber(safe * 1000, safe < 0.01 ? 2 : 0)} ms`;
  else if (safe < 60) text = `${formatNumber(safe, safe < 10 ? 2 : 1)} s`;
  else {
    const chunks: string[] = [];
    if (parts.days) chunks.push(`${formatInteger(parts.days)} d`);
    if (parts.hours) chunks.push(`${parts.hours} h`);
    if (parts.minutes) chunks.push(`${parts.minutes} min`);
    // Seconds are noise once the duration is counted in days.
    if (parts.seconds && !parts.days) chunks.push(`${parts.seconds} s`);
    text = chunks.join(' ');
  }
  return { seconds: safe, text, clock, parts };
}
