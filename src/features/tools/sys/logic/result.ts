/**
 * Shared result, error and explanation shapes used by every `sys` tool.
 * Nothing here throws: invalid input comes back as `{ ok: false, error }` with a Spanish message.
 */

export interface ToolError<C extends string = string> {
  /** Stable machine-readable code (English, kebab-case). */
  code: C;
  /** Spanish message, ready to show to the learner. */
  message: string;
  /** Name of the offending input field, when known. */
  field?: string;
}

export interface Ok<T> {
  ok: true;
  value: T;
}

export interface Err<C extends string = string> {
  ok: false;
  error: ToolError<C>;
}

export type Result<T, C extends string = string> = Ok<T> | Err<C>;

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function fail<C extends string>(code: C, message: string, field?: string): Err<C> {
  return field === undefined ? { ok: false, error: { code, message } } : { ok: false, error: { code, message, field } };
}

/** One step of a worked solution. All strings are Spanish (technical terms stay in English). */
export interface Step {
  /** Short heading, e.g. "Pasa todo a bytes". */
  title: string;
  /** Full sentence explaining what is done and why. */
  detail: string;
  /** The operation written out, e.g. "4 × 1000⁴". */
  formula?: string;
  /** The value obtained in this step, already formatted, e.g. "4 000 000 000 000 B". */
  result?: string;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}
