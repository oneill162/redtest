/**
 * Pure maths of the clock driver: how much virtual time one animation frame is worth.
 * The React side (useSimClock) only feeds timestamps into these functions.
 */

/** Real milliseconds one frame may contribute at most. A tab that was in the background must not jump minutes ahead. */
export const MAX_FRAME_MS = 100;

/** Speeds offered by the UI (multiplier of real time). */
export const SPEEDS = [0.25, 0.5, 1, 2, 5, 10] as const;
export const DEFAULT_SPEED = 1;

export interface ClockAccumulator {
  /** Timestamp of the previous frame (null right after a start/resume: the first frame only sets the origin). */
  lastTs: number | null;
  /** Fraction of a millisecond not advanced yet (the simulator is fed whole milliseconds). */
  carry: number;
}

export function createAccumulator(): ClockAccumulator {
  return { lastTs: null, carry: 0 };
}

/** Forget the previous frame (pause, visibility change): the next frame will not count the gap. */
export function resetAccumulator(acc: ClockAccumulator): void {
  acc.lastTs = null;
  acc.carry = 0;
}

/**
 * Whole virtual milliseconds to advance for the animation frame at `ts`.
 * Elapsed real time is clamped to [0, maxFrameMs], multiplied by `speed`, and the fractional rest is carried over,
 * so slow speeds (0.25×) still add up exactly.
 */
export function frameAdvance(acc: ClockAccumulator, ts: number, speed: number, maxFrameMs: number = MAX_FRAME_MS): number {
  const last = acc.lastTs;
  acc.lastTs = ts;
  if (last === null) return 0;
  const elapsed = Math.min(Math.max(0, ts - last), maxFrameMs);
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 0;
  const total = elapsed * safeSpeed + acc.carry;
  const whole = Math.floor(total);
  acc.carry = total - whole;
  return whole;
}

/** Next entry of SPEEDS after `speed`, wrapping to the first (the phone speed button cycles). */
export function nextSpeed(speed: number): number {
  const index = SPEEDS.findIndex((s) => s === speed);
  return SPEEDS[(index + 1) % SPEEDS.length]!;
}

export function speedLabel(speed: number): string {
  return `${speed}×`;
}

/**
 * Virtual time as a stopwatch: "00:12.345" (mm:ss.mmm), "1:02:03.4" past the hour.
 * `precision` = decimals of the seconds (3 on desktop, 1 where space is tight).
 */
export function formatSimTime(ms: number, precision: 0 | 1 | 3 = 3): string {
  const total = Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  let fraction = '';
  if (precision === 3) fraction = `.${pad(millis, 3)}`;
  else if (precision === 1) fraction = `.${Math.floor(millis / 100)}`;
  const base = `${pad(minutes)}:${pad(seconds)}${fraction}`;
  return hours > 0 ? `${hours}:${base}` : base;
}
