/**
 * IOS-style CLI — PLACEHOLDER. The CLI team replaces the bodies; the exported names and
 * signatures below are the contract other modules already import.
 */
import type { ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
import type { ConsoleOptions } from '../console';
import type { DeviceId } from '../types';

/** Interactive IOS-style session on a router or switch. */
export function createIosSession(_sim: Simulator, _deviceId: DeviceId, _options: ConsoleOptions = {}): ShellSession {
  return {
    getPrompt: () => 'Router>',
    getBanner: () => 'CLI en construcción.',
    execute: async (_line, io) => io.print('% CLI en construcción'),
  };
}

export interface ConfigError {
  /** 1-based line number in the text that was applied. */
  line: number;
  text: string;
  message: string;
}

/**
 * Applies configuration text exactly as if it were pasted in global configuration mode
 * (lab authors write device start-up configs this way). Returns the lines that were rejected.
 */
export function applyIosConfig(_sim: Simulator, _deviceId: DeviceId, _text: string): ConfigError[] {
  return [];
}

/** The running configuration as IOS would print it (without the "Building configuration..." header). */
export function showRunningConfig(_sim: Simulator, _deviceId: DeviceId): string {
  return '';
}

/**
 * Runs one privileged-EXEC command (typically a `show`) and resolves with what it printed.
 * Used by lab validators and by the UI. Commands that need the clock (ping) resolve as it advances.
 */
export async function runIosCommand(_sim: Simulator, _deviceId: DeviceId, _line: string): Promise<string> {
  return '';
}
