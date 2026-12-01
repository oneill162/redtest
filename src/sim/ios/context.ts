/** Command context: the object handlers receive. It owns no configuration — it reads the device and writes via `sim.configure`. */
import type { ShellIO } from '@/shell/types';
import type { Simulator, SimTask } from '../api';
import type { Device, DeviceConfig, DeviceId, DeviceModel, InterfaceConfig } from '../types';
import { deviceClass } from './show/config';
import type { Cli, ClosableSession, DeviceClass, Host, ModeState } from './types';

export interface Sink {
  /** Whole line(s); a newline is appended. */
  print(text: string): void;
  /** Partial output, no newline. */
  write(text: string): void;
}

/** Collects output as text (pipes, `runIosCommand`, `applyIosConfig`). */
export class BufferSink implements Sink {
  text = '';

  print(text: string): void {
    this.text += `${text}\n`;
  }

  write(text: string): void {
    this.text += text;
  }
}

/**
 * Waits `ms` of virtual time using only the public simulator API: a two-probe ping to the device's own loopback
 * address (it never leaves the device nor emits events) whose second probe is sent `ms` later.
 */
export function sleepTask(sim: Simulator, deviceId: DeviceId, ms: number): SimTask<unknown> {
  return sim.ping(deviceId, '127.0.0.1', { count: 2, intervalMs: Math.max(1, ms), timeoutMs: 1 });
}

/** Host used when nobody is sitting at a terminal: `applyIosConfig`, `runIosCommand`. */
export class BatchHost implements Host {
  readonly via = 'console' as const;
  readonly lineIndex = 0;
  readonly history: string[] = [];
  terminalLength = 0;
  monitor = false;
  interrupted = false;

  constructor(
    private readonly sim: Simulator,
    private readonly deviceId: DeviceId,
  ) {}

  track<T>(task: SimTask<T>): SimTask<T> {
    return task;
  }

  async sleep(ms: number): Promise<void> {
    await sleepTask(this.sim, this.deviceId, ms).promise;
  }

  logout(): void {
    /* nothing to leave */
  }

  attachRemote(remote: ClosableSession): void {
    remote.dispose?.();
  }
}

const MODELS = new Map<string, DeviceModel>();

export class CliContext implements Cli {
  mode: ModeState;
  line = '';
  /** Rejections printed by the command being executed. */
  errors: string[] = [];
  io: ShellIO | null;
  /** ACL remarks typed but not yet attached to an entry, by ACL name. */
  readonly pendingRemarks = new Map<string, string[]>();
  onModeChange?: (previous: ModeState, next: ModeState) => void;
  private sinks: Sink[];

  constructor(
    readonly sim: Simulator,
    readonly deviceId: DeviceId,
    readonly host: Host,
    sink: Sink,
    io: ShellIO | null,
    mode: ModeState,
  ) {
    this.sinks = [sink];
    this.io = io;
    this.mode = mode;
  }

  get interactive(): boolean {
    return this.io !== null;
  }

  get device(): Device {
    const dev = this.sim.getDevice(this.deviceId);
    if (!dev) throw new Error('The device no longer exists');
    return dev;
  }

  get model(): DeviceModel {
    const id = this.device.modelId;
    let model = MODELS.get(id);
    if (!model) {
      model = this.sim.getModel(id);
      if (!model) throw new Error(`Unknown device model: ${id}`);
      MODELS.set(id, model);
    }
    return model;
  }

  get cls(): DeviceClass {
    return deviceClass(this.model);
  }

  get privileged(): boolean {
    return this.mode.id !== 'user';
  }

  setSink(sink: Sink): void {
    this.sinks = [sink];
  }

  pushSink(sink: Sink): void {
    this.sinks.push(sink);
  }

  popSink(): void {
    if (this.sinks.length > 1) this.sinks.pop();
  }

  print(text = ''): void {
    this.sinks[this.sinks.length - 1]!.print(text);
  }

  write(text: string): void {
    this.sinks[this.sinks.length - 1]!.write(text);
  }

  error(text: string): void {
    this.errors.push(text);
    this.print(text);
  }

  ask(prompt: string, opts: { mask?: boolean } = {}): Promise<string> {
    if (!this.io) return Promise.resolve('');
    return this.io.readLine({ prompt, mask: opts.mask === true });
  }

  async confirm(prompt: string): Promise<boolean> {
    if (!this.io) return true;
    const answer = (await this.io.readLine({ prompt })).trim().toLowerCase();
    return answer === '' || answer.startsWith('y');
  }

  configure(mutate: (config: DeviceConfig) => void): void {
    this.sim.configure(this.deviceId, mutate);
  }

  setMode(mode: ModeState): void {
    const previous = this.mode;
    this.mode = mode;
    this.onModeChange?.(previous, mode);
  }

  targets(config: DeviceConfig = this.device.config): InterfaceConfig[] {
    if (this.mode.id !== 'if') return [];
    const names = this.mode.names;
    return names.map((n) => config.interfaces.find((i) => i.name === n)).filter((i): i is InterfaceConfig => !!i);
  }
}
