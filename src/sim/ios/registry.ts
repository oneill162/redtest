/**
 * Volatile per-device facts that are not configuration: who is logged in on which line (`show users`) and the
 * software clock (`clock set`). Kept outside the simulator state on purpose: they die with the page, like the
 * sessions themselves.
 */
import type { Simulator } from '../api';
import type { DeviceId } from '../types';
import { CLOCK_EPOCH_MS } from './util';

export interface LineSession {
  type: 'con' | 'vty';
  index: number;
  user?: string;
  from?: string;
  /** Virtual time of the last command. */
  lastInputAt: number;
}

const LINES = new WeakMap<Simulator, Map<DeviceId, Set<LineSession>>>();
const CLOCKS = new WeakMap<Simulator, Map<DeviceId, number>>();

function linesOf(sim: Simulator, deviceId: DeviceId): Set<LineSession> {
  let perSim = LINES.get(sim);
  if (!perSim) LINES.set(sim, (perSim = new Map()));
  let set = perSim.get(deviceId);
  if (!set) perSim.set(deviceId, (set = new Set()));
  return set;
}

/** Registers a line as in use. Returns the function that frees it. */
export function registerLine(sim: Simulator, deviceId: DeviceId, line: LineSession): () => void {
  const set = linesOf(sim, deviceId);
  set.add(line);
  return () => {
    set.delete(line);
  };
}

export function activeLines(sim: Simulator, deviceId: DeviceId): LineSession[] {
  return [...linesOf(sim, deviceId)].sort((a, b) => (a.type === b.type ? a.index - b.index : a.type === 'con' ? -1 : 1));
}

/** First vty number not in use on the device. */
export function freeVty(sim: Simulator, deviceId: DeviceId): number {
  const used = new Set([...linesOf(sim, deviceId)].filter((l) => l.type === 'vty').map((l) => l.index));
  let n = 0;
  while (used.has(n)) n++;
  return n;
}

/** Wall-clock time of the device (ms since the Unix epoch) and whether somebody set it. */
export function deviceClock(sim: Simulator, deviceId: DeviceId): { epochMs: number; authoritative: boolean } {
  const base = CLOCKS.get(sim)?.get(deviceId);
  return { epochMs: (base ?? CLOCK_EPOCH_MS) + sim.now, authoritative: base !== undefined };
}

export function setDeviceClock(sim: Simulator, deviceId: DeviceId, epochMs: number | null): void {
  let perSim = CLOCKS.get(sim);
  if (!perSim) CLOCKS.set(sim, (perSim = new Map()));
  if (epochMs === null) perSim.delete(deviceId);
  else perSim.set(deviceId, epochMs - sim.now);
}
