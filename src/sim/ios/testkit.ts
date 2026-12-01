/** Test helpers: a scripted `ShellIO` and drivers that run commands while advancing the virtual clock. */
import { ShellInterrupt } from '@/shell/types';
import type { ShellIO, ShellSession } from '@/shell/types';
import type { Simulator } from '../api';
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

/** Sits at the console of `host` (hostname or id). `enable: true` goes straight to privileged EXEC. */
export async function seat(sim: Simulator, host: string, opts: { enable?: boolean; via?: 'console' | 'vty' } = {}): Promise<Seat> {
  const dev = sim.findDevice(host);
  if (!dev) throw new Error(`Unknown device "${host}"`);
  const session = createIosSession(sim, dev.id, opts.via ? { via: opts.via } : {});
  const io = new FakeIO();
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
