/** Types shared by the IOS CLI: modes, the environment the grammar is evaluated in and the command context. */
import type { ShellIO, ShellSession } from '@/shell/types';
import type { Simulator, SimTask } from '../api';
import type { Device, DeviceConfig, DeviceId, DeviceModel, InterfaceConfig } from '../types';

export type DeviceClass = 'router' | 'l2switch' | 'l3switch';

export type ModeState =
  | { id: 'user' }
  | { id: 'priv' }
  | { id: 'config' }
  /** `interface X` (one name), `interface range …` (several) and subinterfaces. */
  | { id: 'if'; names: string[]; range: boolean }
  | { id: 'vlan'; ids: number[] }
  /** `aux` exists only so that the `line aux 0` block of a pasted listing is swallowed instead of hitting another line. */
  | { id: 'line'; line: 'console' | 'vty' | 'aux'; first: number; last: number }
  | { id: 'router'; processId: number }
  | { id: 'dhcp'; pool: string }
  | { id: 'acl'; name: string; type: 'standard' | 'extended' };

export type ModeId = ModeState['id'];

/** What the grammar can look at to decide whether a command exists and how arguments resolve. */
export interface Env {
  readonly sim: Simulator;
  readonly deviceId: DeviceId;
  readonly device: Device;
  readonly model: DeviceModel;
  readonly cls: DeviceClass;
  readonly mode: ModeState;
  readonly privileged: boolean;
  /** False while configuration text is being applied without a terminal (`applyIosConfig`, `runIosCommand`). */
  readonly interactive?: boolean;
}

/** Parsed arguments of one command: named values plus flags set by the keywords that matched. */
export class Args {
  private readonly values = new Map<string, unknown>();

  set(name: string, value: unknown): void {
    this.values.set(name, value);
  }

  has(name: string): boolean {
    return this.values.has(name) && this.values.get(name) !== false;
  }

  get<T>(name: string): T | undefined {
    return this.values.get(name) as T | undefined;
  }

  str(name: string): string {
    const v = this.values.get(name);
    return v === undefined ? '' : String(v);
  }

  num(name: string): number {
    return Number(this.values.get(name));
  }

  clone(): Args {
    const copy = new Args();
    for (const [k, v] of this.values) copy.values.set(k, v);
    return copy;
  }
}

export type Handler = (c: Cli, a: Args) => void | Promise<void>;

/** A session a telnet/ssh client proxies: `ShellSession.closed` tells the client when to detach. */
export type ClosableSession = ShellSession;

/** True once a proxied session has ended: the contract's `closed` flag, or the older `isClosed()` some shells expose. */
export function sessionEnded(session: ShellSession): boolean {
  if (session.closed === true) return true;
  const legacy = (session as ShellSession & { isClosed?: () => boolean }).isClosed;
  return typeof legacy === 'function' && legacy.call(session) === true;
}

/** Session-level services a command may need. Batch runs (applyIosConfig, runIosCommand) use a reduced host. */
export interface Host {
  readonly via: 'console' | 'vty';
  /** Number of the line: 0 for the console, the vty number otherwise. */
  readonly lineIndex: number;
  /** Remote user/address of a vty session. */
  readonly user?: string;
  readonly from?: string;
  readonly history: string[];
  terminalLength: number;
  monitor: boolean;
  /** Set by Ctrl+C; long commands poll it. */
  interrupted: boolean;
  /** Registers a running simulator task so that Ctrl+C can cancel it. Returns the same task. */
  track<T>(task: SimTask<T>): SimTask<T>;
  /** Waits `ms` of virtual time (resolves early on Ctrl+C or power-off). */
  sleep(ms: number): Promise<void>;
  /** Leaves the EXEC session (exit/logout). */
  logout(): void;
  /** Hands the terminal over to a remote session until it closes. */
  attachRemote(remote: ClosableSession, label: string): void;
}

/** Everything a command handler can do. Implemented by `CliContext`. */
export interface Cli extends Env {
  mode: ModeState;
  readonly interactive: boolean;
  readonly io: ShellIO | null;
  readonly host: Host;
  /** The command line being executed (after `do`), for history and messages. */
  readonly line: string;
  print(text?: string): void;
  write(text: string): void;
  /** Prints a rejection ("% …") and marks the command as failed (applyIosConfig reports it). */
  error(text: string): void;
  ask(prompt: string, opts?: { mask?: boolean }): Promise<string>;
  /** "[confirm]" prompt: Enter or y accepts. */
  confirm(prompt: string): Promise<boolean>;
  configure(mutate: (config: DeviceConfig) => void): void;
  setMode(mode: ModeState): void;
  /** Interfaces selected by the current interface/range mode. */
  targets(config?: DeviceConfig): InterfaceConfig[];
}
