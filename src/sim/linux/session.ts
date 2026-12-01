/** Interactive session (login, prompt, banner, completion) and non-interactive `runHostCommand`. */
import { ShellInterrupt, type Completion, type ShellIO, type ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
import type { ConsoleOptions } from '../console';
import type { DeviceId } from '../types';
import { createSimAdapter } from './adapter';
import './commands';
import { OS_PRETTY, KERNEL_RELEASE, MACHINE, dateDefault, wallClock } from './identity';
import { commandNames, getCommand, getFilesystemPort } from './registry';
import { bufferWriter, LinuxShell } from './shell';
import { ADMIN_USER, createOsApi, findUser } from './state';
import type { HostAdapter, LinuxUser } from './types';

const MAX_ATTEMPTS = 3;

type State = 'login-user' | 'login-pass' | 'ready' | 'closed';

export interface LinuxSessionOptions extends ConsoleOptions {
  /** Start already logged in (default for `via: 'console'`). */
  loggedIn?: boolean;
}

/** `ShellSession` of a Linux machine. Extra `isClosed()` tells proxies (ssh, telnet) when `exit` ended the login. */
export class LinuxSession implements ShellSession {
  private state: State;
  private shell: LinuxShell | null = null;
  private pendingUser = '';
  private attempts = 0;
  private readonly remote: boolean;
  private readonly sshStyle: boolean;
  /** True when the login ended because the credentials were refused (ssh then exits with 255). */
  denied = false;
  private listeners = new Set<() => void>();
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly adapter: HostAdapter,
    private readonly options: LinuxSessionOptions,
  ) {
    this.remote = options.via === 'vty';
    this.sshStyle = this.remote && !!options.user;
    if (this.remote) {
      this.state = options.user ? 'login-pass' : 'login-user';
      this.pendingUser = options.user ?? '';
    } else {
      this.state = 'login-user';
      this.loginAs(options.user ?? ADMIN_USER, true);
    }
    this.unsubscribe = adapter.subscribe(() => this.listeners.forEach((l) => l()));
  }

  isClosed(): boolean {
    return this.state === 'closed';
  }

  private hostname(): string {
    return this.adapter.device().config.hostname;
  }

  private loginAs(name: string, quiet: boolean): void {
    this.shell = new LinuxShell(this.adapter, { user: name });
    this.state = 'ready';
    const at = this.adapter.now();
    const from = this.options.from ?? (this.remote ? 'unknown' : 'tty1');
    const previous = this.shellOs().lastLogin[name];
    this.lastLoginText = previous ? `Last login: ${dateDefault(wallClock(previous.at)).replace(/ UTC/, '')} from ${previous.from}` : '';
    if (!quiet || this.remote) {
      this.shell.os.update((s) => {
        s.lastLogin[name] = { at, from };
      });
    }
  }
  private lastLoginText = '';

  private shellOs() {
    return this.shell!.os.get();
  }

  // ───────────── ShellSession
  getPrompt(): string {
    switch (this.state) {
      case 'ready': {
        const sh = this.shell!;
        const u = sh.currentUser();
        return `${u.name}@${this.hostname()}:${sh.promptPath()}${u.uid === 0 ? '#' : '$'} `;
      }
      case 'login-user':
        return `${this.hostname()} login: `;
      case 'login-pass': {
        if (this.sshStyle) return `${this.pendingUser}@${this.addressText()}'s password: `;
        return 'Password: ';
      }
      default:
        return '';
    }
  }

  private addressText(): string {
    const ifc = this.adapter.device().config.interfaces.find((i) => i.ipv4);
    return ifc?.ipv4?.address ?? this.hostname();
  }

  getBanner(): string | null {
    if (this.state === 'ready') return this.welcome(!this.remote);
    if (this.state === 'login-user') return OS_PRETTY;
    return null;
  }

  private welcome(withHint: boolean): string {
    const lines = [
      `Welcome to ${OS_PRETTY} (GNU/Linux ${KERNEL_RELEASE} ${MACHINE})`,
      '',
      ' * Documentation:  https://help.ubuntu.com',
      ' * Management:     https://landscape.canonical.com',
      ' * Support:        https://ubuntu.com/pro',
      '',
    ];
    if (this.lastLoginText) lines.push(this.lastLoginText);
    if (withHint) lines.push('', "Escribe 'help' para ver los comandos disponibles.");
    return lines.join('\n');
  }

  async execute(line: string, io: ShellIO): Promise<void> {
    switch (this.state) {
      case 'closed':
        return;
      case 'login-user': {
        const name = line.trim();
        if (name === '') return;
        this.pendingUser = name;
        let password: string;
        try {
          password = await io.readLine({ prompt: 'Password: ', mask: true });
        } catch (e) {
          if (e instanceof ShellInterrupt) return;
          throw e;
        }
        this.tryLogin(name, password, io);
        return;
      }
      case 'login-pass':
        this.tryLogin(this.pendingUser, line, io);
        return;
      case 'ready':
        await this.runReady(line, io);
    }
  }

  private checkCredentials(name: string, password: string): LinuxUser | undefined {
    const cfg = this.adapter.device().config;
    const user = findUser(createOsApi(this.adapter).get(), name);
    if (!user || user.locked || user.password === undefined || user.password !== password) return undefined;
    if (user.uid === 0 && this.remote && !cfg.services.ssh.permitRootLogin) return undefined;
    return user;
  }

  private tryLogin(name: string, password: string, io: ShellIO): void {
    const user = this.checkCredentials(name, password);
    if (user) {
      this.loginAs(user.name, false);
      io.print(this.welcome(false));
      return;
    }
    this.attempts++;
    if (this.attempts >= MAX_ATTEMPTS) {
      this.state = 'closed';
      this.denied = true;
      if (this.sshStyle) io.print(`${name}@${this.addressText()}: Permission denied (publickey,password).`);
      else io.print('Login incorrect');
      return;
    }
    if (this.sshStyle) io.print('Permission denied, please try again.');
    else {
      io.print('Login incorrect');
      this.state = 'login-user';
    }
  }

  private async runReady(line: string, io: ShellIO): Promise<void> {
    const sh = this.shell!;
    await sh.run(line, io);
    const left = sh.consumeExit();
    if (!left) return;
    io.print(left.loginShell ? 'logout' : 'exit');
    if (left.levelsLeft === 0) {
      if (this.remote) this.state = 'closed';
      else {
        this.state = 'login-user';
        this.attempts = 0;
        this.shell = null;
      }
    }
  }

  complete(line: string): Completion {
    if (this.state !== 'ready' || !this.shell) return { candidates: [] };
    const sh = this.shell;
    const m = /^(.*?)(\S*)$/.exec(line)!;
    const before = m[1];
    const current = m[2];
    const words = before.trim() === '' ? [] : before.trim().split(/\s+/);
    // After a separator the next word is a command again.
    const lastSep = Math.max(words.lastIndexOf('|'), words.lastIndexOf(';'), words.lastIndexOf('&&'), words.lastIndexOf('||'));
    const argv = lastSep >= 0 ? words.slice(lastSep + 1) : words;
    if (argv.length === 0) {
      const names = commandNames().filter((n) => n.startsWith(current) && !getCommand(n)?.hidden);
      return finish(before, current, names, true);
    }
    let cmdName = argv[0];
    let args = argv;
    if (cmdName === 'sudo' && argv.length > 1) {
      const rest = argv.slice(1).filter((a) => !a.startsWith('-'));
      if (rest.length > 0) {
        cmdName = rest[0];
        args = rest;
      } else {
        const names = commandNames().filter((n) => n.startsWith(current) && !getCommand(n)?.hidden);
        return finish(before, current, names, true);
      }
    }
    const command = getCommand(cmdName);
    let candidates: string[] = [];
    if (command?.complete) candidates = command.complete({ argv: args, current, host: this.adapter, os: sh.os.get() });
    const port = getFilesystemPort();
    if (port?.completePath && current !== '' && /[./~]/.test(current)) candidates = candidates.concat(port.completePath(sh.handle(), current));
    candidates = [...new Set(candidates.filter((c) => c.startsWith(current)))].sort();
    return finish(before, current, candidates, !candidates.some((c) => c.endsWith('/')));
  }

  interrupt(): void {
    this.shell?.interrupt();
  }

  onPromptChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.unsubscribe?.();
    this.listeners.clear();
  }
}

function finish(before: string, current: string, candidates: string[], addSpace: boolean): Completion {
  if (candidates.length === 0) return { candidates: [] };
  if (candidates.length === 1) return { line: `${before}${candidates[0]}${addSpace ? ' ' : ''}`, candidates };
  let prefix = candidates[0];
  for (const c of candidates) while (!c.startsWith(prefix)) prefix = prefix.slice(0, -1);
  if (prefix.length > current.length) return { line: `${before}${prefix}`, candidates };
  return { candidates };
}

/** Interactive Linux shell on a PC or server of the simulated network. */
export function createHostSession(sim: Simulator, deviceId: DeviceId, options: ConsoleOptions = {}): ShellSession {
  return new LinuxSession(createSimAdapter(sim, deviceId), options);
}

export interface RunHostCommandOptions {
  /** Advance the virtual clock while the command waits (validators that are not driven by a UI loop). */
  driveClock?: boolean;
  /** Maximum virtual time to wait when `driveClock` is on. Default 120 000 ms. */
  maxMs?: number;
}

/** Runs one command line as root, non-interactively, and resolves with its output (stdout + stderr) and exit code. */
export async function runHostCommand(
  sim: Simulator,
  deviceId: DeviceId,
  line: string,
  options: RunHostCommandOptions = {},
): Promise<{ output: string; exitCode: number }> {
  const adapter = createSimAdapter(sim, deviceId);
  const shell = new LinuxShell(adapter, { user: 'root', recordHistory: false, interactive: false });
  const out = bufferWriter();
  const io: ShellIO = {
    print: (t = '') => out.print(t),
    write: (t) => out.write(t),
    clear: () => undefined,
    readLine: async (opts) => (opts?.mask ? '' : 'y'),
    openEditor: async () => null,
    columns: 80,
  };
  let done = false;
  let exitCode = 0;
  const running = shell.run(line, io, { stdout: out, stderr: out }).then((code) => {
    exitCode = code;
    done = true;
  });
  if (options.driveClock) {
    const limit = options.maxMs ?? 120_000;
    let spent = 0;
    while (!done && spent < limit) {
      await new Promise<void>((r) => setTimeout(r, 0));
      if (done) break;
      sim.advance(10);
      spent += 10;
    }
    if (!done) shell.interrupt();
  }
  await running;
  return { output: out.text(), exitCode };
}
