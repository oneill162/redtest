/**
 * One entry point to "sit at" any simulated device (CONTRACT, owned by the scaffold).
 *
 * UI code and shells (ssh/telnet from one device to another) must obtain sessions through
 * `createConsoleSession` so they never need to know which CLI a device runs.
 */
import type { ShellSession } from '@/shell/types';
import type { Simulator } from './api';
import type { DeviceId } from './types';
import { createIosSession } from './ios';
import { createHostSession } from './linux';

export interface ConsoleOptions {
  /**
   * 'console' (default): the physical console port — console line rules apply.
   * 'vty': a remote login (ssh/telnet) — the caller already checked reachability with sim.tcpProbe;
   * the session itself must still authenticate the user according to the device's configuration.
   */
  via?: 'console' | 'vty';
  /** Username offered by the remote client (ssh user@host). */
  user?: string;
  /** Address of the remote client, for `show users` / `who`. */
  from?: string;
}

/** Returns a shell for the device, or null if the device does not exist. */
export function createConsoleSession(sim: Simulator, deviceId: DeviceId, options: ConsoleOptions = {}): ShellSession | null {
  const device = sim.getDevice(deviceId);
  if (!device) return null;
  const model = sim.getModel(device.modelId);
  return model?.os === 'ios' ? createIosSession(sim, deviceId, options) : createHostSession(sim, deviceId, options);
}
