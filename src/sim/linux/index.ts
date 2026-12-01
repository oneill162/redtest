/**
 * Linux host shell. Public entry points (imported by `src/sim/console.ts`, labs and the UI):
 *  - `createHostSession(sim, deviceId, options)`: interactive shell of a PC or server.
 *  - `runHostCommand(sim, deviceId, line)`: non-interactive, as root, for validators.
 * Everything else is the extension API for the filesystem and system-administration phases (see README.md).
 */
export { createHostSession, runHostCommand, LinuxSession, type RunHostCommandOptions } from './session';
export { registerCommand, getCommand, listCommands, setFilesystemPort, getFilesystemPort, registerUnitBackend } from './registry';
export { createSimAdapter } from './adapter';
export { defaultOsState, createOsApi, findUser, isSudoer } from './state';
export { LinuxShell } from './shell';
export type * from './types';
