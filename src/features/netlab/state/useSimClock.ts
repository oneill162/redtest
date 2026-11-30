/**
 * Clock driver: runs a simulator from requestAnimationFrame.
 *
 *   const clock = useSimClock(sim);            // play / pause / speed / single step with its own state
 *   useClockDriver(sim, running, speed);       // just the loop, state kept elsewhere (what <NetLab> does)
 *
 * Each frame advances the virtual clock by the real time elapsed × speed, clamped (clock.ts) so a tab that was
 * in the background does not jump ahead.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SimEvent, Simulator } from '@/sim/api';
import { createAccumulator, DEFAULT_SPEED, frameAdvance, MAX_FRAME_MS, resetAccumulator } from './clock';

export interface ClockDriverOptions {
  maxFrameMs?: number;
  /** The simulator threw while advancing; the loop has stopped. */
  onError?: (error: unknown) => void;
}

/** Advances `sim` on every animation frame while `running`. */
export function useClockDriver(sim: Simulator, running: boolean, speed: number, options: ClockDriverOptions = {}): void {
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!running || typeof requestAnimationFrame === 'undefined') return;
    const acc = createAccumulator();
    let raf = 0;
    let stopped = false;
    const tick = (ts: number) => {
      if (stopped) return;
      const ms = frameAdvance(acc, ts, speedRef.current, optionsRef.current.maxFrameMs ?? MAX_FRAME_MS);
      if (ms > 0) {
        try {
          sim.advance(ms);
        } catch (error) {
          stopped = true;
          console.error('[netlab] simulator failed while advancing', error);
          optionsRef.current.onError?.(error);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onVisibility = () => resetAccumulator(acc);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sim, running]);
}

const VISIBLE_EVENTS: ReadonlySet<SimEvent['type']> = new Set(['frame-tx', 'frame-drop', 'link-state', 'port-state', 'device-power', 'storm']);

export interface StepResult {
  /** Everything the simulator emitted. */
  events: SimEvent[];
  /** How many `sim.step()` calls were needed. */
  steps: number;
}

/**
 * "Siguiente": runs `sim.step()` until something a person can see happened (a frame left, a frame was discarded,
 * a link or port changed). While user traffic is pending, silent housekeeping instants are skipped; with nothing
 * pending a single step is taken.
 */
export function stepVisible(sim: Simulator, maxSteps = 200): StepResult {
  const events: SimEvent[] = [];
  let steps = 0;
  while (steps < maxSteps) {
    const before = sim.now;
    const emitted = sim.step();
    steps++;
    for (const event of emitted) events.push(event);
    if (emitted.some((event) => VISIBLE_EVENTS.has(event.type))) break;
    if (!sim.hasPendingTraffic()) break;
    if (emitted.length === 0 && sim.now === before) break;
  }
  return { events, steps };
}

export interface SimClockOptions {
  autoPlay?: boolean;
  speed?: number;
  maxFrameMs?: number;
}

export interface SimClock {
  running: boolean;
  speed: number;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  setSpeed: (speed: number) => void;
  /** Pause and run one visible step. */
  step: () => StepResult;
}

/** Self-contained clock for screens that drive a simulator without the full workspace. */
export function useSimClock(sim: Simulator, options: SimClockOptions = {}): SimClock {
  const [running, setRunning] = useState(options.autoPlay ?? true);
  const [speed, setSpeed] = useState(options.speed ?? DEFAULT_SPEED);
  useClockDriver(sim, running, speed, { maxFrameMs: options.maxFrameMs, onError: () => setRunning(false) });
  const play = useCallback(() => setRunning(true), []);
  const pause = useCallback(() => setRunning(false), []);
  const toggle = useCallback(() => setRunning((value) => !value), []);
  const step = useCallback(() => {
    setRunning(false);
    return stepVisible(sim);
  }, [sim]);
  return { running, speed, play, pause, toggle, setSpeed, step };
}
