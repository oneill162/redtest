/**
 * Linux host shell — PLACEHOLDER. The shell team replaces the bodies; the exported names and
 * signatures below are the contract other modules already import.
 */
import type { ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
import type { ConsoleOptions } from '../console';
import type { DeviceId } from '../types';

/** Interactive Linux shell on a PC or server of the simulated network. */
export function createHostSession(_sim: Simulator, _deviceId: DeviceId, _options: ConsoleOptions = {}): ShellSession {
  return {
    getPrompt: () => '$ ',
    getBanner: () => 'Shell en construcción.',
    execute: async (_line, io) => io.print('Shell en construcción'),
  };
}

/** Runs one command line non-interactively and resolves with its output and exit code (lab validators, UI). */
export async function runHostCommand(_sim: Simulator, _deviceId: DeviceId, _line: string): Promise<{ output: string; exitCode: number }> {
  return { output: '', exitCode: 0 };
}
