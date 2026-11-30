/**
 * Command registry (module-level, shared by every simulator: commands are stateless; all state lives in the OS state
 * or in the device configuration). Add a command with `registerCommand`; see README.md.
 */
import type { CommandCategory, FilesystemPort, LinuxCommand, UnitBackend } from './types';

const commands = new Map<string, LinuxCommand>();

export function registerCommand(command: LinuxCommand): void {
  commands.set(command.name, command);
  for (const alias of command.aliases ?? []) commands.set(alias, command);
}

export function getCommand(name: string): LinuxCommand | undefined {
  return commands.get(name);
}

/** Every distinct command (aliases collapsed), sorted by name. */
export function listCommands(opts: { includeHidden?: boolean } = {}): LinuxCommand[] {
  const seen = new Set<LinuxCommand>(commands.values());
  return [...seen].filter((c) => opts.includeHidden || !c.hidden).sort((a, b) => a.name.localeCompare(b.name));
}

/** Every name that can be typed (commands and aliases). */
export function commandNames(): string[] {
  return [...commands.keys()].sort();
}

export const CATEGORY_TITLES: Record<CommandCategory, string> = {
  network: 'Red',
  system: 'Sistema',
  shell: 'Shell',
  files: 'Archivos y usuarios',
  text: 'Texto',
  admin: 'Administración',
};

// ── filesystem hook (filled in by the filesystem phase)
let fsPort: FilesystemPort | undefined;
export function setFilesystemPort(port: FilesystemPort | undefined): void {
  fsPort = port;
}
export function getFilesystemPort(): FilesystemPort | undefined {
  return fsPort;
}

// ── systemd unit backends
const unitBackends: UnitBackend[] = [];
export function registerUnitBackend(backend: UnitBackend): void {
  if (!unitBackends.includes(backend)) unitBackends.push(backend);
}
export function getUnitBackends(): readonly UnitBackend[] {
  return unitBackends;
}
