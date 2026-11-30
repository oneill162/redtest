/**
 * Linux shell: shared types (state, command API, host adapter).
 *
 * Everything in `LinuxOsState` is plain JSON: it is stored in `device.config.os` through `sim.configure()`, so it
 * is saved with labs, copied by `fork()` and survives power cycles. Network configuration is NOT duplicated here:
 * it lives in the simulator's `DeviceConfig` and is read/written through the `HostAdapter`.
 */
import type { ShellIO, ShellSession, TextStyle } from '@/shell/types';
import type { PingOptions, PingResult, SimTask, TcpProbeResult, HttpResult, TracerouteHop, TracerouteOptions, ListeningPort } from '../api';
import type { ConsoleOptions } from '../console';
import type { Device, DeviceConfig, DeviceId, DeviceModel } from '../types';

// ───────────────────────── OS state ─────────────────────────

export interface LinuxUser {
  name: string;
  uid: number;
  /** Primary group id (resolved through `LinuxOsState.groups`). */
  gid: number;
  home: string;
  shell: string;
  /** Full name ("GECOS" field). */
  gecos: string;
  /** Supplementary group NAMES (the primary group is not repeated here). */
  groups: string[];
  /** Plain text on purpose (it is a classroom simulator). Absent or `locked` ⇒ password login impossible. */
  password?: string;
  locked?: boolean;
}

export interface LinuxGroup {
  name: string;
  gid: number;
}

/** Bookkeeping of one systemd unit for the units the shell keeps in `LinuxOsState.units`. */
export interface UnitRecord {
  /** Starts at boot (`systemctl enable`). Missing ⇒ the unit's default. */
  enabled?: boolean;
  /** Virtual time (ms) at which the unit last became active. */
  activeSince?: number;
}

export interface LinuxOsState {
  version: 1;
  users: LinuxUser[];
  groups: LinuxGroup[];
  /** Default environment of every login shell (PATH, LANG, TERM…). Sessions copy it. */
  env: Record<string, string>;
  /** Per-user command history (oldest first). */
  history: Record<string, string[]>;
  /** User → virtual time (ms) of the last successful sudo password. */
  sudoTimestamps: Record<string, number>;
  /** User → hosts already accepted by `ssh` (known_hosts). */
  knownHosts: Record<string, string[]>;
  /** User → last login, for the "Last login:" banner. */
  lastLogin: Record<string, { at: number; from: string }>;
  /** `sysctl` keys that have no effect on the simulator's network (stored only). */
  sysctl: Record<string, string>;
  /** Boot flag and start time of units managed by the network-service backend. Key: unit name ("ssh"). */
  units: Record<string, UnitRecord>;
  /** Which web server the `http` service stands for in `ss -p`, `curl -I` and `systemctl status`. */
  httpDaemon: 'nginx' | 'apache2';
  // ── Reserved slots. The colleague who owns each area replaces `unknown` with a real type and creates the data
  //    lazily: `os.update((s) => { s.fs ??= createFilesystem(); })`.
  fs?: unknown;
  processes?: unknown;
  packages?: unknown;
  disks?: unknown;
  cron?: unknown;
  /** Free namespaced storage for anything else (`extensions['mymodule']`). */
  extensions?: Record<string, unknown>;
}

/** Read/update access to the OS state stored in the device configuration. */
export interface OsApi {
  /** Current state (read-only view; never mutate it, use `update`). Always a complete, valid object. */
  get(): Readonly<LinuxOsState>;
  /** Applies `mutate` to the stored state through `sim.configure()` (creates the state on first use). */
  update(mutate: (state: LinuxOsState) => void): void;
}

// ───────────────────────── host adapter ─────────────────────────

export interface DnsQueryOptions {
  /** Ask this server instead of the configured name servers. */
  server?: string;
  /** Ignore the hosts table (dig, nslookup and host never read /etc/hosts). */
  skipHosts?: boolean;
}
export interface DnsQueryResult {
  address?: string;
  server?: string;
  error?: string;
  /** Virtual ms the query took. */
  elapsedMs?: number;
}

/**
 * Everything the shell needs from the outside world. `createSimAdapter` implements it on top of the network
 * simulator; a test (or a future standalone shell) can provide a fake one.
 */
export interface HostAdapter {
  readonly deviceId: DeviceId;
  /** Virtual clock in ms. */
  now(): number;
  /** Live, read-only view of this device (config + runtime). */
  device(): Device;
  model(): DeviceModel | undefined;
  /** The ONLY way to change the device configuration (network and OS state). */
  configure(mutate: (config: DeviceConfig) => void): void;
  findDevice(nameOrId: string): Device | undefined;
  /** The device that owns an IPv4 address (effective address, DHCP included). */
  findDeviceByAddress(address: string): Device | undefined;
  /** What is plugged into one of this device's ports (console cables included). */
  peer(port: string): { deviceId: DeviceId; port: string } | undefined;
  ping(target: string, opts?: PingOptions): SimTask<PingResult>;
  traceroute(target: string, opts?: TracerouteOptions): SimTask<TracerouteHop[]>;
  tcpProbe(target: string, port: number, opts?: { timeoutMs?: number; source?: string }): SimTask<TcpProbeResult>;
  httpGet(target: string, opts?: { port?: number; path?: string; timeoutMs?: number; source?: string }): SimTask<HttpResult>;
  /** Name resolution the way applications do it (hosts table first). */
  resolveName(name: string): SimTask<{ address?: string; server?: string; error?: string }>;
  /** DNS-only resolution (dig, nslookup, host). */
  dnsQuery(name: string, opts?: DnsQueryOptions): SimTask<DnsQueryResult>;
  dhcpRenew(iface: string): SimTask<{ ok: boolean; address?: string; error?: string }>;
  dhcpRelease(iface: string): void;
  listeningPorts(): ListeningPort[];
  clearArp(): void;
  /** Console session of another device (`ssh`, `telnet`, `screen`). */
  openSession(deviceId: DeviceId, options: ConsoleOptions): ShellSession | null;
  /** Power actions. Linux keeps its configuration across a power cycle. */
  power(action: 'reboot' | 'poweroff'): void;
  /** Notifies when the device or its configuration changed (prompt refresh). Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

// ───────────────────────── commands ─────────────────────────

export interface Writer {
  /** Raw text (no newline added). */
  write(text: string, style?: TextStyle): void;
  /** Text followed by a newline. */
  print(text?: string, style?: TextStyle): void;
}

export type CommandCategory = 'network' | 'system' | 'shell' | 'files' | 'text' | 'admin';

export interface ExecOptions {
  /** Run as this user (sudo). Default: the current user. */
  user?: LinuxUser;
  stdin?: string | null;
  stdout?: Writer;
  stderr?: Writer;
  /** Extra environment variables for this execution only. */
  env?: Record<string, string>;
}

/** What a command can ask of the running shell. */
export interface ShellHandle {
  getVar(name: string): string | undefined;
  setVar(name: string, value: string, exported?: boolean): void;
  unsetVar(name: string): void;
  /** Names of the exported variables. */
  exportedNames(): string[];
  markExported(name: string): void;
  /** Current working directory (the filesystem phase makes `cd` change it). */
  cwd(): string;
  setCwd(path: string): void;
  history(): string[];
  clearHistory(): void;
  /** Runs an already-split command (no parsing, no expansion). Resolves with its exit code. */
  execArgv(argv: string[], options?: ExecOptions): Promise<number>;
  /** Parses and runs a full command line (pipes, && …). */
  execLine(line: string, options?: ExecOptions): Promise<number>;
  /** Becomes another user for the rest of the session (`sudo -i`, `su`). `exit` returns to the previous one. */
  pushUser(user: LinuxUser, opts?: { cwd?: string }): void;
  /** `exit` / `logout`: leaves the innermost shell (a `su`) or ends the login session. */
  requestExit(): void;
  /** Register a Ctrl+C handler while a long command (ssh) owns the terminal. Returns the unregister function. */
  onInterrupt(handler: () => void): () => void;
}

export interface CommandContext {
  /** `argv[0]` is the command name as typed. */
  argv: string[];
  /** Text piped into the command, or `null` when it reads from the terminal (nothing was piped). */
  stdin: string | null;
  stdout: Writer;
  stderr: Writer;
  io: ShellIO;
  user: LinuxUser;
  isRoot: boolean;
  /** Exported environment (copy). */
  env: Record<string, string>;
  os: OsApi;
  host: HostAdapter;
  /** Aborted when the user presses Ctrl+C while the command runs. */
  signal: AbortSignal;
  shell: ShellHandle;
  /** True when stdout goes to the terminal (not into a pipe or a capture). */
  interactive: boolean;
}

export interface CompletionArg {
  /** Words before the one being completed (`argv[0]` is the command). */
  argv: string[];
  /** The partial word being completed. */
  current: string;
  host: HostAdapter;
  os: Readonly<LinuxOsState>;
}

export interface LinuxCommand {
  name: string;
  aliases?: string[];
  /** One line, Spanish (technical terms in English). Shown by `help` and `man`. */
  summary: string;
  /** Synopsis, e.g. `ping [-c cuenta] [-i intervalo] destino`. */
  usage: string;
  /** Spanish help body with the options that matter and examples. Shown by `--help` and `man`. */
  help: string;
  category?: CommandCategory;
  /** Directory shown by `which` (default `/usr/bin`). */
  path?: string;
  /** Fails for non-root with `message` (default `<name>: Permission denied`, exit 1). Commands may also check `ctx.isRoot` themselves. */
  needsRoot?: boolean | { message: string; exitCode?: number };
  /** Not listed in `help`. */
  hidden?: boolean;
  run(ctx: CommandContext): Promise<number | void> | number | void;
  /** Candidates for the word being completed (full words). */
  complete?(arg: CompletionArg): string[];
}

/**
 * Hook for the filesystem phase. Until someone registers one (`setFilesystemPort`), redirections to files and
 * `-o`/`-O` downloads explain that files are not available yet.
 */
export type FsCaller = Pick<CommandContext, 'user' | 'isRoot' | 'os' | 'host' | 'shell'>;
export interface FilesystemPort {
  resolvePath(shell: ShellHandle, path: string): string;
  readFile(caller: FsCaller, path: string): { ok: true; content: string } | { ok: false; error: string };
  writeFile(caller: FsCaller, path: string, content: string, opts: { append: boolean }): { ok: true } | { ok: false; error: string };
  /** Expands an unquoted glob pattern into sorted matches (empty ⇒ the pattern stays as typed). */
  expandGlob?(shell: ShellHandle, pattern: string): string[];
  /** Completion candidates for a path being typed. */
  completePath?(shell: ShellHandle, partial: string): string[];
}

/**
 * A provider of systemd units. The network-service backend (ssh, nginx, bind9…) is built in; the system
 * administration phase registers another one for generic units kept in `LinuxOsState`.
 */
export interface UnitInfo {
  /** Unit name without suffix ("ssh"). */
  name: string;
  description: string;
  active: boolean;
  enabled: boolean;
  activeSince?: number;
  /** Main process shown in `status`. */
  process?: { name: string; pid: number; cmdline: string };
  /** `/lib/systemd/system/<x>.service` file name when different from `<name>.service`. */
  unitFile?: string;
  docs?: string[];
}
export interface UnitBackend {
  /** Resolves a unit name typed by the user ("sshd", "ssh.service") or returns undefined if this backend does not own it. */
  find(ctx: CommandContext, name: string): UnitInfo | undefined;
  /** Performs start|stop|restart|reload|enable|disable. Returns an error text (systemd wording) or undefined. */
  apply(ctx: CommandContext, unit: UnitInfo, action: 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'disable'): string | undefined;
  /** For `systemctl list-units`. */
  list?(ctx: CommandContext): UnitInfo[];
}
