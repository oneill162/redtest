/**
 * Shared result, error and "worked solution" types for the network tools logic layer.
 * Nothing here throws: every public function returns a `Result` whose error carries a Spanish message.
 */

export type NetErrorCode =
  | 'empty'
  | 'invalid-format'
  | 'invalid-ipv4'
  | 'invalid-prefix'
  | 'invalid-mask'
  | 'invalid-wildcard'
  | 'invalid-ipv6'
  | 'invalid-mac'
  | 'invalid-number'
  | 'invalid-unit'
  | 'invalid-option'
  | 'out-of-range'
  | 'does-not-fit'
  | 'too-many-items'
  | 'not-enough-items';

export type ErrorDetailValue = string | number | boolean | null;

export interface NetError {
  code: NetErrorCode;
  /** Spanish, ready to show next to the field. */
  message: string;
  /** Name of the offending input (matches the parameter name, e.g. "prefix" or "requirements[2].hosts"). */
  field?: string;
  /** Optional Spanish suggestion on how to fix the input. */
  hint?: string;
  /** Machine-readable extras (indexes, limits, suggested values). */
  details?: Record<string, ErrorDetailValue>;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: NetError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(
  code: NetErrorCode,
  message: string,
  extra: Omit<NetError, 'code' | 'message'> = {},
): Result<T> {
  return { ok: false, error: { code, message, ...extra } };
}

/** Re-types a failed result so it can be returned from a function with another success type. */
export function forward<T>(failed: { ok: false; error: NetError }, field?: string): Result<T> {
  return { ok: false, error: field ? { ...failed.error, field } : failed.error };
}

/** One aligned label/value line inside a step (binary rows, per-octet tables…). */
export interface StepRow {
  label: string;
  value: string;
  note?: string;
}

/**
 * One step of a worked solution. `title` and `text` are Spanish (technical terms in English);
 * `math` is a short calculation and `result` the value the step produces, so the UI can reveal
 * steps one by one and highlight the outcome.
 */
export interface SolutionStep {
  id: string;
  title: string;
  text: string;
  math?: string;
  result?: string;
  rows?: StepRow[];
}
