/** Test helpers: a scripted ShellIO and a driver that advances the virtual clock while a command runs. */
import type { ShellIO, ShellSession, TextStyle } from '@/shell/types';
import { topology } from '../core/builder';
import type { KernelSetup } from '../core';
import type { Simulator } from '../api';
import { createHostSession } from './session';

export interface FakeIO extends ShellIO {
  /** Everything printed so far. */
  text(): string;
  /** Prompts shown to readLine, in order. */
  prompts: string[];
  masks: boolean[];
  /** Answers handed to readLine; push before running a command that asks. */
  answers: string[];
  editors: { title: string; content: string }[];
  cleared: number;
  reset(): void;
}

export function fakeIO(answers: string[] = []): FakeIO {
  let buf = '';
  const io: FakeIO = {
    prompts: [],
    masks: [],
    answers: [...answers],
    editors: [],
    cleared: 0,
    columns: 80,
    print(text = '', _style?: TextStyle) {
      buf += `${text}\n`;
    },
    write(text: string) {
      buf += text;
    },
    clear() {
      io.cleared++;
    },
    async readLine(opts) {
      io.prompts.push(opts?.prompt ?? '');
      io.masks.push(!!opts?.mask);
      const next = io.answers.shift();
      if (next === undefined) throw new Error(`No scripted answer for prompt "${opts?.prompt ?? ''}"`);
      return next;
    },
    async openEditor(opts) {
      io.editors.push({ title: opts.title, content: opts.content });
      return null;
    },
    text: () => buf,
    reset() {
      buf = '';
    },
  };
  return io;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

/** Runs one line on a session, advancing the clock while it waits. Resolves with the output of that line. */
export async function exec(sim: Simulator, session: ShellSession, line: string, io: FakeIO, opts: { stepMs?: number; maxMs?: number } = {}): Promise<string> {
  io.reset();
  let done = false;
  const p = session.execute(line, io).then(() => {
    done = true;
  });
  const step = opts.stepMs ?? 50;
  const max = opts.maxMs ?? 120_000;
  for (let spent = 0; !done && spent < max; spent += step) {
    await flush();
    if (done) break;
    sim.advance(step);
  }
  await flush();
  if (!done) throw new Error(`Command did not finish: ${line}\n--- output so far ---\n${io.text()}`);
  await p;
  return io.text();
}

/** Runs a line, advancing the clock for `ms`, then presses Ctrl+C and waits for the command to end. */
export async function execInterrupted(sim: Simulator, session: ShellSession, line: string, io: FakeIO, ms: number): Promise<string> {
  io.reset();
  let done = false;
  const p = session.execute(line, io).then(() => {
    done = true;
  });
  for (let spent = 0; spent < ms; spent += 50) {
    await flush();
    sim.advance(50);
  }
  session.interrupt?.();
  await flush();
  await flush();
  if (!done) throw new Error(`Command ignored Ctrl+C: ${line}`);
  await p;
  return io.text();
}

/**
 * The reference network of the suites:
 *
 *   PC1 192.168.1.10 ─┐
 *   SRV1 192.168.1.20 ┼─ SW1 ─ R1 (g0/0 192.168.1.1/24, g0/1 10.0.0.1/24) ─ SW2 ─ SRV2 10.0.0.20 (gw 10.0.0.1)
 */
export function referenceNetwork(setup?: KernelSetup): Simulator {
  return topology(undefined, setup)
    .device('R1', 'router-4g')
    .device('SW1', 'switch-24')
    .device('SW2', 'switch-24')
    .device('PC1', 'pc')
    .device('SRV1', 'server-1u')
    .device('SRV2', 'server-1u')
    .link('R1:g0/0', 'SW1:g0/1')
    .link('PC1:eth0', 'SW1:fa0/1')
    .link('SRV1:eth0', 'SW1:fa0/2')
    .link('R1:g0/1', 'SW2:g0/1')
    .link('SRV2:eth0', 'SW2:fa0/1')
    .ip('R1:g0/0', '192.168.1.1/24')
    .ip('R1:g0/1', '10.0.0.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('SRV1:eth0', '192.168.1.20/24', { gateway: '192.168.1.1' })
    .ip('SRV2:eth0', '10.0.0.20/24', { gateway: '10.0.0.1' })
    .build();
}

export function sessionOn(sim: Simulator, host: string, options: Parameters<typeof createHostSession>[2] = {}): ShellSession {
  const dev = sim.findDevice(host);
  if (!dev) throw new Error(`Unknown device ${host}`);
  return createHostSession(sim, dev.id, options);
}
