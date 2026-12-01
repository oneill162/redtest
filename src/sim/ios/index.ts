/**
 * IOS-style command line of the simulated routers and switches.
 *
 * The exported names and signatures are a contract with the rest of the app (`src/sim/console.ts`, labs, UI).
 * See README.md in this folder for the architecture and the list of supported commands.
 */
import type { ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
import type { ConsoleOptions } from '../console';
import type { DeviceId } from '../types';
import { applyText, runBatch, type ConfigError } from './runner';
import { IosSession } from './session';
import { renderConfig } from './show/config';

export type { ConfigError } from './runner';
export type { ClosableSession } from './types';

/** Interactive IOS-style session on a router or switch. */
export function createIosSession(sim: Simulator, deviceId: DeviceId, options: ConsoleOptions = {}): ShellSession {
  return new IosSession(sim, deviceId, options);
}

/**
 * Applies configuration text exactly as if it were pasted in global configuration mode
 * (lab authors write device start-up configs this way). Returns the lines that were rejected.
 *
 * One refinement makes saved listings load like a real start-up file: when the text contains a `version` line
 * (as every `show running-config` listing does) interfaces without a `shutdown` line come up, as they do when a
 * device boots from that file. Hand-written snippets (no `version` line) behave as a paste: add `no shutdown`.
 */
export function applyIosConfig(sim: Simulator, deviceId: DeviceId, text: string): ConfigError[] {
  return applyText(sim, deviceId, text);
}

/** The running configuration as IOS would print it (without the "Building configuration..." header). */
export function showRunningConfig(sim: Simulator, deviceId: DeviceId): string {
  const dev = sim.getDevice(deviceId);
  const model = dev ? sim.getModel(dev.modelId) : undefined;
  if (!dev || !model || !dev.config.ios) return '';
  return renderConfig(model, dev.config);
}

/**
 * Runs one privileged-EXEC command (typically a `show`) and resolves with what it printed.
 * Used by lab validators and by the UI. Commands that need the clock (ping) resolve as it advances.
 * Several lines separated by "\n" run in sequence (`configure terminal`, …, `end`).
 */
export async function runIosCommand(sim: Simulator, deviceId: DeviceId, line: string): Promise<string> {
  return runBatch(sim, deviceId, line);
}
