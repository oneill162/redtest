/** Pure helpers for NumberInput. */

export function decimalsOf(step: number): number {
  const text = String(step);
  if (text.includes('e-')) return Number(text.split('e-')[1]) || 0;
  return text.includes('.') ? text.split('.')[1].length : 0;
}

export function clampNumber(value: number, min?: number, max?: number): number {
  let out = value;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

/** Rounds away floating-point noise (0.1 + 0.2) to the precision of the step. */
export function roundToStep(value: number, step: number): number {
  const decimals = decimalsOf(step);
  return Number(value.toFixed(Math.min(decimals, 10)));
}

/** Parses what the learner typed; accepts a comma as decimal separator. Returns null when it is not a number yet. */
export function parseNumber(text: string): number | null {
  const normalised = text.trim().replace(',', '.');
  if (normalised === '' || normalised === '-' || normalised === '.' || normalised === '-.') return null;
  if (!/^-?\d*\.?\d*$/.test(normalised)) return null;
  const value = Number(normalised);
  return Number.isFinite(value) ? value : null;
}

/**
 * Next value when stepping from `value` by `direction * step * multiplier`.
 * From an empty field the first press gives the closest valid value to 0.
 */
export function stepNumber(
  value: number | null,
  direction: 1 | -1,
  opts: { step?: number; min?: number; max?: number; multiplier?: number } = {},
): number {
  const { step = 1, min, max, multiplier = 1 } = opts;
  if (value === null) return clampNumber(0, min, max);
  return clampNumber(roundToStep(value + direction * step * multiplier, step), min, max);
}
