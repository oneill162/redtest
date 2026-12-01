/** Test helpers: a scripted `ShellIO` and drivers that run commands while advancing the virtual clock. */
import { ShellInterrupt } from '@/shell/types';
import type { ShellIO, ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
import { topology } from '../core/builder';
import { createIosSession } from './index';

export class FakeIO implements ShellIO {
  output = '';
  columns = 80;
  /** Answers handed to `readLine`, in order. */
  answers: string[] = [];
  /** Every prompt `readLine` showed. */
  prompts: { prompt: string; mask: boolean }[] = [];
  private waiting: { resolve: (value: string) => void; reject: (err: unknown) => void } | null = null;

  print(text = ''): void {
    this.output += `${text}\n`;
  }

  write(text: string): void {
    this.output += text;
  }

  clear(): void {
    this.output = '';
  }

  readLine(opts: { prompt?: string; mask?: boolean } = {}): Promise<string> {
    const prompt = opts.prompt ?? '';
    const mask = opts.mask === true;
    this.prompts.push({ prompt, mask });
    this.output += prompt;
    const echo = (value: string): string => {
      this.output += `${mask ? '' : value}\n`;
      return value;
    };
    if (this.answers.length > 0) return Promise.resolve(echo(this.answers.shift()!));
    return new Promise<string>((resolve, reject) => {
      this.waiting = { resolve: (value) => resolve(echo(value)), reject };
    });
  }

  openEditor(): Promise<string | null> {
    return Promise.resolve(null);
  }

  get isWaiting(): boolean {
    return this.waiting !== null;
  }

  /** Answers a pending `readLine`. */
  answer(value: string): void {
    const w = this.waiting;
    this.waiting = null;
    w?.resolve(value);
  }

  /** Ctrl+C at a pending `readLine`. */
  interruptRead(): void {
    const w = this.waiting;
    this.waiting = null;
    w?.reject(new ShellInterrupt());
  }

  /** Returns what was printed since the last call and forgets it. */
  take(): string {
    const text = this.output;
    this.output = '';
    return text;
  }
}

/** Lets pending promise callbacks run (no timers involved). */
export async function flushMicrotasks(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

/**
 * Runs one line on a session, advancing the virtual clock until the command finishes, and returns what it printed.
 * Queue `io.answers` beforehand for commands that ask questions.
 */
export async function run(sim: Simulator, session: ShellSession, io: FakeIO, line: string, maxMs = 400_000, stepMs = 10): Promise<string> {
  const from = io.output.length;
  let done = false;
  let failure: unknown;
  session.execute(line, io).then(
    () => (done = true),
    (err: unknown) => {
      done = true;
      failure = err;
    },
  );
  await flushMicrotasks();
  for (let elapsed = 0; !done && elapsed < maxMs; elapsed += stepMs) {
    if (io.isWaiting) throw new Error(`"${line}" is waiting for input: ${JSON.stringify(io.prompts[io.prompts.length - 1])}`);
    sim.advance(stepMs);
    await flushMicrotasks();
  }
  if (failure) throw failure;
  if (!done) throw new Error(`"${line}" did not finish within ${maxMs} ms of virtual time`);
  return io.output.slice(from);
}

export interface Seat {
  sim: Simulator;
  session: ShellSession;
  io: FakeIO;
  /** Runs lines one after another and returns everything they printed. */
  run(...lines: string[]): Promise<string>;
  prompt(): string;
}

export interface SeatOptions {
  /** Goes straight to privileged EXEC (types `enable`; queue the password in `answers` when one is set). */
  enable?: boolean;
  via?: 'console' | 'vty';
  /** Remote user / address of a vty login. */
  user?: string;
  from?: string;
  /** Answers queued before the first command (login dialogue, enable password). */
  answers?: string[];
}

/** Sits at the console of `host` (hostname or id), or logs in remotely with `via: 'vty'`. */
export async function seat(sim: Simulator, host: string, opts: SeatOptions = {}): Promise<Seat> {
  const dev = sim.findDevice(host);
  if (!dev) throw new Error(`Unknown device "${host}"`);
  const session = createIosSession(sim, dev.id, {
    ...(opts.via ? { via: opts.via } : {}),
    ...(opts.user !== undefined ? { user: opts.user } : {}),
    ...(opts.from !== undefined ? { from: opts.from } : {}),
  });
  const io = new FakeIO();
  if (opts.answers) io.answers.push(...opts.answers);
  const s: Seat = {
    sim,
    session,
    io,
    prompt: () => session.getPrompt(),
    async run(...lines: string[]): Promise<string> {
      let out = '';
      for (const line of lines) out += await run(sim, session, io, line);
      return out;
    },
  };
  if (opts.enable) await s.run('enable');
  return s;
}

/** The caret line + message IOS prints for an invalid token at `column` of the command typed after `prompt`. */
export function invalidAt(prompt: string, column: number): string {
  return `${' '.repeat(prompt.length + column)}^\n% Invalid input detected at '^' marker.\n`;
}

/**
 * The reference network of the suites: two VLANs on SW1 routed by R1 (router-on-a-stick), a second switch behind
 * a trunk, a transit link to R2 and a server LAN behind it. Everything can reach everything.
 *
 *   PC1 (VLAN 10) ─┐                         ┌─ g0/1 10.0.0.1/30 ── 10.0.0.2/30 g0/1 ─ R2 ─ g0/0 172.16.0.1/24 ── SRV1 .10
 *   PC2 (VLAN 20) ─┴─ SW1 ─ g0/1 ══ g0/0 ─ R1
 *                      └─ g0/2 ══ g0/1 ─ SW2
 */
export function campusNetwork(): Simulator {
  return topology()
    .device('R1', 'router-4g')
    .device('R2', 'router-4g')
    .device('SW1', 'switch-24')
    .device('SW2', 'switch-24')
    .device('PC1', 'pc')
    .device('PC2', 'pc')
    .device('SRV1', 'server-1u')
    .link('PC1:eth0', 'SW1:fa0/1')
    .link('PC2:eth0', 'SW1:fa0/2')
    .link('SW1:g0/1', 'R1:g0/0')
    .link('SW1:g0/2', 'SW2:g0/1')
    .link('R1:g0/1', 'R2:g0/1')
    .link('R2:g0/0', 'SRV1:eth0')
    .vlan('SW1', 10, 'VENTAS')
    .vlan('SW1', 20, 'SOPORTE')
    .vlan('SW2', 10, 'VENTAS')
    .vlan('SW2', 20, 'SOPORTE')
    .access('SW1:fa0/1', 10)
    .access('SW1:fa0/2', 20)
    .trunk('SW1:g0/1')
    .trunk('SW1:g0/2')
    .trunk('SW2:g0/1')
    .noShutdown('R1:g0/0')
    .subinterface('R1:g0/0.10', 10, '192.168.10.1/24')
    .subinterface('R1:g0/0.20', 20, '192.168.20.1/24')
    .ip('R1:g0/1', '10.0.0.1/30')
    .ip('R2:g0/1', '10.0.0.2/30')
    .ip('R2:g0/0', '172.16.0.1/24')
    .ip('PC1:eth0', '192.168.10.10/24', { gateway: '192.168.10.1' })
    .ip('PC2:eth0', '192.168.20.10/24', { gateway: '192.168.20.1' })
    .ip('SRV1:eth0', '172.16.0.10/24', { gateway: '172.16.0.1' })
    .route('R1', '172.16.0.0/24', '10.0.0.2')
    .route('R2', 'default', '10.0.0.1')
    .build();
}
