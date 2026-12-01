/**
 * Interactive IOS session: login, modes, prompts, console messages, nested telnet/ssh sessions.
 * It holds no configuration of its own — everything is read from the device and written through `sim.configure`.
 */
import { ShellInterrupt } from '@/shell/types';
import type { Completion, ShellIO } from '@/shell/types';
import type { SimEvent, SimTask, Simulator } from '../api';
import type { ConsoleOptions } from '../console';
import type { DeviceId, IosMgmtConfig } from '../types';
import { CliContext, sleepTask, type Sink } from './context';
import { freeVty, registerLine, setDeviceClock, type LineSession } from './registry';
import { completeFor, helpFor, promptSuffix, runLine } from './runner';
import { bootText, logLine } from './show/system';
import { sessionEnded, type ClosableSession, type Host, type ModeState } from './types';
import { OPAQUE_SECRET } from './util';

/** Shown instead of a prompt while the device has no power (platform message, hence Spanish). */
export const POWERED_OFF_NOTICE = '[El equipo está apagado: la consola no responde hasta que lo enciendas]';

/**
 * `ready`: at an EXEC/config prompt. `idle`: console waiting for RETURN before its login dialogue.
 * `username` / `password`: a vty line waiting for the first credential (the prompt is the question, so that a
 * proxying client can ask it). `refused`: the line cannot be used (vty with `login` and no password).
 */
type Auth = 'ready' | 'idle' | 'username' | 'password' | 'refused';

const HISTORY_SIZE = 10;
/** Console messages kept while nobody has attached a terminal yet. */
const PENDING_LIMIT = 200;

export class IosSession implements ClosableSession, Host {
  readonly instantHelp = true;
  readonly via: 'console' | 'vty';
  readonly user?: string;
  readonly from?: string;
  readonly lineIndex: number;
  readonly history: string[] = [];
  terminalLength = 24;
  monitor = false;
  interrupted = false;
  closed = false;
  /** Set when a remote login was refused or failed (ssh clients use it to report "permission denied"). */
  denied = false;

  private readonly ctx: CliContext;
  private readonly lineInfo: LineSession;
  private auth: Auth = 'ready';
  private refusal = '';
  private io: ShellIO | null = null;
  private running = false;
  private readonly pending: string[] = [];
  private readonly tasks = new Set<SimTask<unknown>>();
  private readonly promptListeners = new Set<() => void>();
  private remote: { session: ClosableSession; label: string; unsubscribe?: () => void } | null = null;
  private unsubscribe: (() => void) | null;
  private unregister: (() => void) | null = null;
  private lastPrompt = '';

  constructor(
    private readonly sim: Simulator,
    private readonly deviceId: DeviceId,
    options: ConsoleOptions = {},
  ) {
    this.via = options.via === 'vty' ? 'vty' : 'console';
    if (options.user !== undefined) this.user = options.user;
    if (options.from !== undefined) this.from = options.from;
    this.lineIndex = this.via === 'vty' ? freeVty(sim, deviceId) : 0;
    this.lineInfo = { type: this.via === 'vty' ? 'vty' : 'con', index: this.lineIndex, lastInputAt: sim.now };
    if (this.user !== undefined) this.lineInfo.user = this.user;
    if (this.from !== undefined) this.lineInfo.from = this.from;
    const sink: Sink = { print: (text) => this.io?.print(text), write: (text) => this.io?.write(text) };
    this.ctx = new CliContext(sim, deviceId, this, sink, null, { id: 'user' });
    this.ctx.onModeChange = () => this.promptMayHaveChanged();
    const offEvents = sim.onEvent((e) => this.onEvent(e));
    // The hostname (hence the prompt) may be changed from another session or from the graphical editor.
    const offChanges = sim.subscribe(() => {
      if (!this.closed && !this.remote) this.promptMayHaveChanged();
    });
    this.unsubscribe = () => {
      offEvents();
      offChanges();
    };
    this.beginLogin();
    this.lastPrompt = this.getPrompt();
  }

  // ───────────────────────── state helpers ─────────────────────────

  private get ios(): IosMgmtConfig | undefined {
    return this.sim.getDevice(this.deviceId)?.config.ios;
  }

  private get powered(): boolean {
    return this.sim.getDevice(this.deviceId)?.powered === true;
  }

  /** Decides what the line asks for before giving an EXEC prompt. */
  private beginLogin(): void {
    this.ctx.mode = { id: 'user' };
    this.auth = 'ready';
    this.refusal = '';
    this.release();
    const ios = this.ios;
    if (!ios || !this.powered) return;
    const line = this.via === 'vty' ? ios.lineVty : ios.lineConsole;
    if (line.login === 'local') this.auth = this.via === 'console' ? 'idle' : this.user !== undefined ? 'password' : 'username';
    else if (line.login === 'password') {
      if (line.password === undefined && this.via === 'vty') {
        this.auth = 'refused';
        this.refusal = 'Password required, but none set';
        this.denied = true;
        this.closed = true;
      } else if (line.password !== undefined) this.auth = this.via === 'console' ? 'idle' : 'password';
    }
    if (this.auth === 'ready') this.enterExec(1);
  }

  private enterExec(privilege: number): void {
    this.auth = 'ready';
    this.ctx.mode = privilege >= 15 ? { id: 'priv' } : { id: 'user' };
    this.lineInfo.lastInputAt = this.sim.now;
    this.release();
    this.unregister = registerLine(this.sim, this.deviceId, this.lineInfo);
  }

  private release(): void {
    this.unregister?.();
    this.unregister = null;
  }

  private promptMayHaveChanged(): void {
    const prompt = this.getPrompt();
    if (prompt === this.lastPrompt) return;
    this.lastPrompt = prompt;
    for (const listener of [...this.promptListeners]) listener();
  }

  // ───────────────────────── ShellSession ─────────────────────────

  getPrompt(): string {
    if (this.remote) return this.remote.session.getPrompt();
    const dev = this.sim.getDevice(this.deviceId);
    if (this.closed || !dev || !dev.powered || this.auth === 'idle' || this.auth === 'refused') return '';
    if (this.auth === 'username') return 'Username: ';
    if (this.auth === 'password') return 'Password: ';
    return `${dev.config.hostname}${promptSuffix(this.ctx, this.ctx.mode)}`;
  }

  getBanner(): string | null {
    const dev = this.sim.getDevice(this.deviceId);
    if (!dev) return null;
    if (!dev.powered) return POWERED_OFF_NOTICE;
    const out: string[] = [];
    if (this.via === 'console') out.push(...this.availableText(dev.config.hostname));
    if (this.auth === 'refused') {
      out.push('', this.refusal);
      return out.join('\n');
    }
    // A console that asks for credentials shows the banner and the dialogue once RETURN is pressed.
    if (this.auth === 'idle') return out.join('\n');
    const motd = dev.config.ios?.bannerMotd;
    if (motd !== undefined) out.push(motd);
    if (this.auth !== 'ready') out.push('', 'User Access Verification', '');
    return out.length > 0 ? out.join('\n') : null;
  }

  private availableText(hostname: string): string[] {
    return ['', `${hostname} con0 is now available`, '', '', 'Press RETURN to get started.', ''];
  }

  async execute(line: string, io: ShellIO): Promise<void> {
    this.io = io;
    if (this.remote) {
      await this.forward(line, io);
      return;
    }
    this.flush();
    const dev = this.sim.getDevice(this.deviceId);
    if (this.closed || !dev) return;
    if (!dev.powered) {
      io.print(POWERED_OFF_NOTICE);
      return;
    }
    this.running = true;
    this.interrupted = false;
    this.ctx.io = io;
    this.lineInfo.lastInputAt = this.sim.now;
    try {
      if (this.auth === 'idle') {
        const motd = dev.config.ios?.bannerMotd;
        if (motd !== undefined) io.print(motd);
        io.print(['', 'User Access Verification', ''].join('\n'));
        await this.login(undefined, io);
      } else if (this.auth !== 'ready') await this.login(line, io);
      else {
        const mode = this.ctx.mode.id;
        const exec = mode === 'user' || mode === 'priv';
        if (exec && line.trim() !== '') {
          this.history.push(line.trim());
          if (this.history.length > HISTORY_SIZE) this.history.shift();
        }
        // Ctrl+Z typed as text ends configuration mode, like `end`.
        const typed = !exec && /^\s*(\^Z|\x1a)\s*$/i.test(line) ? 'end' : line;
        await runLine(this.ctx, typed, this.getPrompt().length);
      }
    } catch (err) {
      if (!(err instanceof ShellInterrupt)) throw err;
      // Ctrl+C in the middle of the login dialogue: the line goes back to waiting.
      if (this.auth !== 'ready' && !this.closed) {
        if (this.via === 'vty') this.fail();
        else this.beginLogin();
      }
    } finally {
      this.running = false;
      this.ctx.io = null;
      for (const task of [...this.tasks]) task.cancel();
      this.tasks.clear();
      this.flush();
      this.promptMayHaveChanged();
    }
  }

  complete(line: string): Completion {
    if (this.remote) return this.remote.session.complete?.(line) ?? { candidates: [] };
    if (this.auth !== 'ready' || this.closed || !this.powered) return { candidates: [] };
    const completed = completeFor(this.ctx, line);
    return completed === null ? { candidates: [] } : { line: completed, candidates: [] };
  }

  contextHelp(line: string): string | null {
    if (this.remote) return this.remote.session.instantHelp ? (this.remote.session.contextHelp?.(line) ?? null) : null;
    if (this.auth !== 'ready' || this.closed || !this.powered) return null;
    return helpFor(this.ctx, line);
  }

  interrupt(): void {
    if (this.remote) {
      this.remote.session.interrupt?.();
      return;
    }
    this.interrupted = true;
    for (const task of [...this.tasks]) task.cancel();
  }

  onPromptChange(listener: () => void): () => void {
    this.promptListeners.add(listener);
    return () => {
      this.promptListeners.delete(listener);
    };
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.release();
    this.detachRemote();
    for (const task of [...this.tasks]) task.cancel();
    this.tasks.clear();
    this.closed = true;
  }

  // ───────────────────────── Host ─────────────────────────

  track<T>(task: SimTask<T>): SimTask<T> {
    this.tasks.add(task as SimTask<unknown>);
    void task.promise.then(() => this.tasks.delete(task as SimTask<unknown>));
    return task;
  }

  async sleep(ms: number): Promise<void> {
    if (ms <= 0 || this.interrupted) return;
    await this.track(sleepTask(this.sim, this.deviceId, ms)).promise;
  }

  logout(): void {
    this.release();
    if (this.via === 'vty') {
      this.closed = true;
      return;
    }
    this.beginLogin();
    const dev = this.sim.getDevice(this.deviceId);
    if (dev) this.pending.push(this.availableText(dev.config.hostname).join('\n'));
  }

  attachRemote(remote: ClosableSession, label: string): void {
    this.detachRemote();
    const entry: NonNullable<IosSession['remote']> = { session: remote, label };
    entry.unsubscribe = remote.onPromptChange?.(() => {
      if (this.remote === entry && sessionEnded(remote)) {
        this.detachRemote();
        this.announce(`\n[Connection to ${label} closed by foreign host]`);
      }
      this.promptMayHaveChanged();
    });
    this.remote = entry;
  }

  // ───────────────────────── internals ─────────────────────────

  private detachRemote(): void {
    const remote = this.remote;
    if (!remote) return;
    this.remote = null;
    remote.unsubscribe?.();
    remote.session.dispose?.();
  }

  private async forward(line: string, io: ShellIO): Promise<void> {
    const remote = this.remote!;
    try {
      await remote.session.execute(line, io);
    } finally {
      if (sessionEnded(remote.session) && this.remote === remote) {
        this.detachRemote();
        io.print('');
        io.print(`[Connection to ${remote.label} closed by foreign host]`);
      }
      this.flush();
      this.promptMayHaveChanged();
    }
  }

  /**
   * The login dialogue. `first` is what was typed at the "Username:" / "Password:" prompt of a vty line (the
   * console asks everything itself). Every further question goes through `io.readLine`, passwords masked.
   */
  private async login(first: string | undefined, io: ShellIO): Promise<void> {
    const ios = this.ios;
    if (!ios) return;
    const line = this.via === 'vty' ? ios.lineVty : ios.lineConsole;
    const local = line.login === 'local';
    // The line was reconfigured while it waited (from another session or the graphical editor): decide again.
    if (!local && !(line.login === 'password' && line.password !== undefined)) {
      this.beginLogin();
      return;
    }
    let typed = first;
    for (let attempt = 0; attempt < 3; attempt++) {
      let name = this.user;
      if (local && name === undefined) {
        name = typed !== undefined ? typed : await io.readLine({ prompt: 'Username: ' });
        typed = undefined;
      }
      const password: string = typed !== undefined ? typed : await io.readLine({ prompt: 'Password: ', mask: true });
      typed = undefined;
      if (local) {
        const account = ios.users.find((u) => u.username === name);
        if (account && account.secret === password && !account.secret.startsWith(OPAQUE_SECRET)) {
          this.lineInfo.user = account.username;
          this.enterExec(account.privilege);
          return;
        }
        io.print('% Login invalid');
        io.print('');
      } else if (line.password !== undefined && password === line.password) {
        this.enterExec(1);
        return;
      }
    }
    if (!local) io.print('% Bad passwords');
    this.fail();
  }

  /** Authentication failed for good: a remote line is dropped, the console waits for RETURN again. */
  private fail(): void {
    if (this.via === 'vty') {
      this.denied = true;
      this.closed = true;
      this.release();
      return;
    }
    this.beginLogin();
    const dev = this.sim.getDevice(this.deviceId);
    if (dev) this.pending.push(this.availableText(dev.config.hostname).join('\n'));
  }

  private onEvent(e: SimEvent): void {
    if (this.closed) return;
    if (e.type === 'device-power' && e.deviceId === this.deviceId) {
      for (const task of [...this.tasks]) task.cancel();
      if (!e.on) {
        setDeviceClock(this.sim, this.deviceId, null);
        this.release();
        this.pending.length = 0;
        if (this.via === 'vty') this.closed = true;
        else this.detachRemote();
        this.ctx.mode = { id: 'user' };
      } else if (this.via === 'console') {
        const model = this.sim.getModel(this.sim.getDevice(this.deviceId)!.modelId);
        if (model) this.pending.push(bootText(model));
        this.beginLogin();
        const motd = this.ios?.bannerMotd;
        if (motd !== undefined && this.auth === 'ready') this.pending.push(motd);
      }
      this.settle();
      return;
    }
    if (e.type === 'log' && e.deviceId === this.deviceId && (this.via === 'console' || this.monitor)) {
      const dev = this.sim.getDevice(this.deviceId);
      if (dev) this.announce(logLine({ sim: this.sim, device: dev }, e.time, e.message));
    }
  }

  /** Queues a line for the terminal; it is printed at once when no command is running. */
  private announce(text: string): void {
    this.pending.push(text);
    if (this.pending.length > PENDING_LIMIT) this.pending.splice(0, this.pending.length - PENDING_LIMIT);
    this.settle();
  }

  private settle(): void {
    if (!this.running) this.flush();
    this.promptMayHaveChanged();
  }

  private flush(): void {
    if (!this.io || this.pending.length === 0) return;
    const lines = this.pending.splice(0);
    try {
      for (const text of lines) this.io.print(text);
    } catch {
      /* the terminal that owned this io is gone */
    }
  }
}

export type { ModeState };
