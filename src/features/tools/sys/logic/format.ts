/**
 * Number and duration formatting shared by the `sys` tools.
 *
 * Convention (one place to change it): decimal point as decimal separator — the same one the CLI tools the learner
 * will read (`df -h`, `lsblk`) print — and a no-break space between groups of three digits for numbers with five or
 * more integer digits (the convention recommended for Spanish; four-digit numbers are not grouped).
 */

/** No-break space used as thousands separator. */
export const THOUSANDS_SEPARATOR = ' ';

export interface FormatNumberOptions {
  /** Always print at least this many decimals. Default 0 (trailing zeros are removed). */
  minDecimals?: number;
  /** Group the integer part in threes (only when it has 5+ digits). Default true. */
  group?: boolean;
}

/** Rounds half away from zero at `decimals` decimals, avoiding the usual binary artefacts (1.005 → 1.01). */
export function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** decimals;
  const shifted = Math.abs(value) * factor;
  // The tiny nudge undoes representation error such as 1.005 * 100 = 100.49999999999999.
  const rounded = Math.round(shifted + Math.max(1, shifted) * Number.EPSILON);
  return (Math.sign(value) * rounded) / factor;
}

/** Formats a number with at most `maxDecimals` decimals: `formatNumber(3.63797, 2)` → "3.64". */
export function formatNumber(value: number, maxDecimals = 2, options: FormatNumberOptions = {}): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? '—' : value > 0 ? '∞' : '−∞';
  const { minDecimals = 0, group = true } = options;
  const rounded = roundTo(value, maxDecimals);
  let text = Math.abs(rounded).toFixed(maxDecimals);
  if (maxDecimals > 0) {
    let [intPart, decPart = ''] = text.split('.');
    decPart = decPart.replace(/0+$/, '');
    if (decPart.length < minDecimals) decPart = decPart.padEnd(minDecimals, '0');
    if (group && intPart.length >= 5) intPart = groupThousands(intPart);
    text = decPart ? `${intPart}.${decPart}` : intPart;
  } else if (group && text.length >= 5) {
    text = groupThousands(text);
  }
  return rounded < 0 ? `-${text}` : text;
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEPARATOR);
}

/** Formats with a fixed number of significant decimals chosen by magnitude (useful for tiny percentages). */
export function formatPercent(value: number, maxDecimals = 2): string {
  return `${formatNumber(value, maxDecimals)} %`;
}

/**
 * Parses what a learner types as a number: accepts "3.64", "3,64", " 1 000,5 " and "1,000.5".
 * Returns null when it is not a number.
 */
export function parseDecimal(text: string): number | null {
  let t = text.trim().replace(/[\s  ]/g, '');
  if (t === '') return null;
  const hasComma = t.includes(',');
  const hasDot = t.includes('.');
  if (hasComma && hasDot) {
    // The last separator is the decimal one; the other one groups thousands.
    if (t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(/,/g, '');
  } else if (hasComma) {
    if ((t.match(/,/g) ?? []).length > 1) t = t.replace(/,/g, '');
    else t = t.replace(',', '.');
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** Splits a number of seconds (rounded to the nearest second) into days, hours, minutes and seconds. */
export function splitDuration(totalSeconds: number): DurationParts {
  let rest = Math.max(0, Math.round(totalSeconds));
  const days = Math.floor(rest / 86400);
  rest -= days * 86400;
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  rest -= minutes * 60;
  return { days, hours, minutes, seconds: rest };
}

/**
 * Human duration in Spanish abbreviations: "8 h 45 min 36 s", "3 d 15 h 36 min", "8.64 s", "864 ms".
 * Zero-valued parts are skipped; at most `maxParts` parts are printed (default 3).
 */
export function formatDuration(totalSeconds: number, maxParts = 3): string {
  if (!Number.isFinite(totalSeconds)) return totalSeconds > 0 ? '∞' : '—';
  if (totalSeconds <= 0) return '0 s';
  if (totalSeconds < 1) return `${formatNumber(totalSeconds * 1000, totalSeconds < 0.01 ? 2 : 0)} ms`;
  if (totalSeconds < 60) return `${formatNumber(totalSeconds, 2)} s`;
  const { days, hours, minutes, seconds } = splitDuration(totalSeconds);
  const parts: string[] = [];
  if (days) parts.push(`${formatNumber(days, 0)} d`);
  if (hours) parts.push(`${hours} h`);
  if (minutes) parts.push(`${minutes} min`);
  if (seconds) parts.push(`${seconds} s`);
  return parts.slice(0, maxParts).join(' ');
}

/** Joins a list the Spanish way: ["a"] → "a"; ["a","b"] → "a y b"; ["a","b","c"] → "a, b y c". */
export function joinList(items: readonly string[], conjunction = 'y'): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}`;
}

/** "1 disk" / "3 disks": picks singular or plural. */
export function plural(count: number, singular: string, pluralForm: string): string {
  return `${formatNumber(count, 2)} ${count === 1 ? singular : pluralForm}`;
}
