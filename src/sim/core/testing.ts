/** Helpers for tests and lab validators: drive the virtual clock until something finishes, record traces. */
import type { PingOptions, PingResult, SimEvent, SimTask, Simulator } from '../api';

/**
 * Advances the clock until `task` settles and returns its result synchronously (kernel tasks expose `settled` /
 * `result`, so no `await` is needed). Throws if the task is still running after `maxMs` of virtual time.
 */
export function runTask<T>(sim: Simulator, task: SimTask<T>, maxMs = 300_000, stepMs = 5): T {
  for (let elapsed = 0; !task.settled && elapsed < maxMs; elapsed += stepMs) sim.advance(stepMs);
  if (!task.settled) throw new Error(`Task did not finish within ${maxMs} ms of virtual time`);
  return task.result as T;
}

/** Advances until no user traffic is in flight (or `maxMs` passed). Returns the virtual time spent. */
export function settle(sim: Simulator, maxMs = 60_000, stepMs = 5): number {
  let elapsed = 0;
  while (sim.hasPendingTraffic() && elapsed < maxMs) {
    sim.advance(stepMs);
    elapsed += stepMs;
  }
  return elapsed;
}

/** Records every event of a simulator. */
export function collectEvents(sim: Simulator): { events: SimEvent[]; clear(): void; stop(): void } {
  const events: SimEvent[] = [];
  const stop = sim.onEvent((e) => events.push(e));
  return {
    events,
    clear: () => {
      events.length = 0;
    },
    stop,
  };
}

/** One compact, stable line per event: handy for determinism checks and for reading a trace in a failing test. */
export function traceLines(events: SimEvent[]): string[] {
  return events.map((e) => {
    switch (e.type) {
      case 'frame-tx':
        return `${e.time} tx ${e.from.deviceId}:${e.from.port}>${e.to.deviceId}:${e.to.port} #${e.frame.id}/${e.frame.traceId} ${e.frame.protocol} ${e.frame.info}${e.frame.vlan !== undefined ? ` vlan=${e.frame.vlan}` : ''}`;
      case 'frame-rx':
        return `${e.time} rx ${e.at.deviceId}:${e.at.port} #${e.frame.id} ${e.frame.protocol}`;
      case 'frame-drop':
        return `${e.time} drop ${e.deviceId}:${e.port ?? '-'} ${e.reason} #${e.frame.id} ${e.frame.protocol} (${e.detail})`;
      case 'link-state':
        return `${e.time} link ${e.linkId} ${e.up ? 'up' : 'down'}`;
      case 'port-state':
        return `${e.time} port ${e.at.deviceId}:${e.at.port} ${e.what}`;
      case 'device-power':
        return `${e.time} power ${e.deviceId} ${e.on ? 'on' : 'off'}`;
      case 'log':
        return `${e.time} log ${e.deviceId} ${e.message}`;
      case 'table-change':
        return `${e.time} table ${e.deviceId} ${e.table}`;
      case 'storm':
        return `${e.time} storm ${e.deviceId} ${e.detail}`;
    }
  });
}

/** Runs a ping from the device called `host` to completion and returns the result. */
export function pingFrom(sim: Simulator, host: string, target: string, opts?: PingOptions): PingResult {
  const dev = sim.findDevice(host);
  if (!dev) throw new Error(`Unknown device "${host}"`);
  return runTask(sim, sim.ping(dev.id, target, opts));
}
