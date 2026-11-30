import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellInterrupt } from '@/shell/types';
import type { ShellIO, ShellSession } from '@/shell/types';
import { lineText } from './buffer';
import { getTerminalController, TerminalController } from './controller';

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const texts = (ctrl: TerminalController) => ctrl.buffer.lines.map(lineText);

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function session(execute: ShellSession['execute'], extra: Partial<ShellSession> = {}): ShellSession {
  return { getPrompt: () => '$ ', execute, ...extra };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TerminalController', () => {
  it('echoes the line with its prompt, runs it and returns to idle', async () => {
    const ctrl = new TerminalController(session(async (line, io) => io.print(`ran ${line}`)));
    ctrl.setInput('date');
    ctrl.submit();
    expect(ctrl.mode).toBe('running');
    expect(ctrl.input).toBe('');
    await tick();
    expect(ctrl.mode).toBe('idle');
    expect(texts(ctrl)).toEqual(['$ date', 'ran date']);
    expect(ctrl.history.list).toEqual(['date']);
  });

  it('echoes with the prompt the line was typed at, then refreshes the prompt', async () => {
    let prompt = 'R1>';
    const ctrl = new TerminalController(
      session(
        async (line) => {
          if (line === 'enable') prompt = 'R1#';
        },
        { getPrompt: () => prompt },
      ),
    );
    await ctrl.run('enable');
    await ctrl.run('show clock');
    expect(texts(ctrl)).toEqual(['R1>enable', 'R1#show clock']);
    expect(ctrl.prompt).toBe('R1#');
  });

  it('an empty line prints a fresh prompt without calling the shell', async () => {
    const execute = vi.fn(async () => {});
    const ctrl = new TerminalController(session(execute));
    ctrl.submit();
    ctrl.setInput('   ');
    ctrl.submit();
    expect(execute).not.toHaveBeenCalled();
    expect(texts(ctrl)).toEqual(['$ ', '$    ']);
    expect(ctrl.history.list).toEqual([]);
    expect(ctrl.mode).toBe('idle');
  });

  it('locks the input while a command runs', async () => {
    const gate = deferred();
    const ctrl = new TerminalController(session(() => gate.promise));
    ctrl.setInput('slow');
    ctrl.submit();
    ctrl.setInput('typed while running');
    ctrl.submit();
    expect(ctrl.input).toBe('');
    expect(ctrl.mode).toBe('running');
    gate.resolve();
    await tick();
    expect(ctrl.mode).toBe('idle');
    expect(texts(ctrl)).toEqual(['$ slow']);
  });

  it('prints a rejected command in error style and gives the prompt back', async () => {
    const ctrl = new TerminalController(
      session(async (line) => {
        if (line === 'sync') throw new Error('boom');
        throw 'plain failure';
      }),
    );
    await ctrl.run('sync');
    await ctrl.run('other');
    expect(ctrl.mode).toBe('idle');
    expect(texts(ctrl)).toEqual(['$ sync', 'boom', '$ other', 'plain failure']);
    expect(ctrl.buffer.lines[1]!.segs[0]!.style).toBe('error');
  });

  it('survives a shell whose execute throws synchronously', async () => {
    const ctrl = new TerminalController(
      session(() => {
        throw new TypeError('not async');
      }),
    );
    await ctrl.run('x');
    expect(ctrl.mode).toBe('idle');
    expect(texts(ctrl)).toEqual(['$ x', 'not async']);
  });

  it('terminates progressive output before showing the prompt again', async () => {
    const ctrl = new TerminalController(
      session(async (line, io) => {
        if (line !== 'ping') return;
        io.write('!!');
        io.write('!');
      }),
    );
    await ctrl.run('ping');
    await ctrl.run('next');
    expect(texts(ctrl)).toEqual(['$ ping', '!!!', '$ next']);
    expect(ctrl.buffer.open).toBe(false);
  });

  it('notifies subscribers immediately for state and once per frame for output', async () => {
    const ctrl = new TerminalController(
      session(async (_line, io) => {
        for (let i = 0; i < 500; i++) io.print(`line ${i}`);
      }),
    );
    const listener = vi.fn();
    ctrl.subscribe(listener);
    const done = ctrl.run('flood');
    await done;
    await tick(40);
    // echo + mode change, the frame-batched output, the return to idle: nowhere near 500.
    expect(listener.mock.calls.length).toBeLessThan(8);
    expect(ctrl.buffer.lines).toHaveLength(501);
  });

  describe('readLine', () => {
    it('reads a normal answer and echoes it', async () => {
      let answer = '';
      const ctrl = new TerminalController(
        session(async (_line, io) => {
          answer = await io.readLine({ prompt: 'Name: ' });
          io.print(`hola ${answer}`);
        }),
      );
      ctrl.setInput('ask');
      ctrl.submit();
      await tick();
      expect(ctrl.mode).toBe('reading');
      expect(ctrl.read).toEqual({ prompt: 'Name: ', mask: false });
      ctrl.setInput('Ana');
      ctrl.submit();
      await tick();
      expect(answer).toBe('Ana');
      expect(ctrl.mode).toBe('idle');
      expect(texts(ctrl)).toEqual(['$ ask', 'Name: Ana', 'hola Ana']);
      expect(ctrl.history.list).toEqual(['ask']);
    });

    it('never echoes nor stores a masked answer', async () => {
      let secret = '';
      const ctrl = new TerminalController(
        session(async (_line, io) => {
          io.write('Password: ');
          secret = await io.readLine({ mask: true });
        }),
      );
      ctrl.setInput('enable');
      ctrl.submit();
      await tick();
      expect(ctrl.read).toEqual({ prompt: '', mask: true });
      expect(ctrl.buffer.openLine && lineText(ctrl.buffer.openLine)).toBe('Password: ');
      ctrl.setInput('s3cret');
      ctrl.submit();
      await tick();
      expect(secret).toBe('s3cret');
      expect(texts(ctrl)).toEqual(['$ enable', 'Password: ']);
      expect(ctrl.history.list).toEqual(['enable']);
      expect(JSON.stringify(ctrl.buffer.lines)).not.toContain('s3cret');
    });

    it('rejects with ShellInterrupt on Ctrl+C without calling session.interrupt', async () => {
      const interrupt = vi.fn();
      let caught: unknown;
      const ctrl = new TerminalController(
        session(
          async (_line, io) => {
            try {
              await io.readLine({ prompt: 'Password: ', mask: true });
            } catch (err) {
              caught = err;
              throw err;
            }
          },
          { interrupt },
        ),
      );
      ctrl.setInput('enable');
      ctrl.submit();
      await tick();
      ctrl.setInput('half typed');
      ctrl.interrupt();
      await tick();
      expect(caught).toBeInstanceOf(ShellInterrupt);
      expect(interrupt).not.toHaveBeenCalled();
      expect(ctrl.mode).toBe('idle');
      expect(ctrl.input).toBe('');
      // A ShellInterrupt rejection is not an error to show.
      expect(texts(ctrl)).toEqual(['$ enable', 'Password: ^C']);
    });

    it('a shell that asks again after Ctrl+C gets its prompt on a new line', async () => {
      const ctrl = new TerminalController(
        session(async (_line, io) => {
          for (;;) {
            try {
              const answer = await io.readLine({ prompt: 'login: ' });
              if (answer === 'root') return;
            } catch {
              /* Ctrl+C: ask again, like a login prompt */
            }
          }
        }),
      );
      ctrl.setInput('telnet');
      ctrl.submit();
      await tick();
      ctrl.setInput('adm');
      ctrl.interrupt();
      await tick();
      expect(ctrl.mode).toBe('reading');
      expect(ctrl.buffer.open).toBe(false);
      ctrl.setInput('root');
      ctrl.submit();
      await tick();
      expect(texts(ctrl)).toEqual(['$ telnet', 'login: ^C', 'login: root']);
      expect(ctrl.mode).toBe('idle');
    });

    it('rejects a read requested after the command already finished', async () => {
      let io!: ShellIO;
      const ctrl = new TerminalController(
        session(async (_line, given) => {
          io = given;
        }),
      );
      await ctrl.run('x');
      await expect(io.readLine()).rejects.toBeInstanceOf(ShellInterrupt);
      expect(ctrl.mode).toBe('idle');
    });

    it('rejects a read left pending when the command finishes', async () => {
      let pending!: Promise<string>;
      const ctrl = new TerminalController(
        session(async (_line, io) => {
          pending = io.readLine();
          pending.catch(() => {});
        }),
      );
      await ctrl.run('x');
      await expect(pending).rejects.toBeInstanceOf(ShellInterrupt);
      expect(ctrl.mode).toBe('idle');
      expect(ctrl.read).toBeNull();
    });
  });

  describe('interrupt', () => {
    it('calls session.interrupt while a command runs', async () => {
      const gate = deferred();
      const interrupt = vi.fn(() => gate.resolve());
      const ctrl = new TerminalController(session(() => gate.promise, { interrupt }));
      ctrl.setInput('ping');
      ctrl.submit();
      ctrl.interrupt();
      await tick();
      expect(interrupt).toHaveBeenCalledTimes(1);
      expect(ctrl.mode).toBe('idle');
      expect(texts(ctrl)).toEqual(['$ ping', '^C']);
    });

    it('at the prompt discards the typed line', () => {
      const ctrl = new TerminalController(session(async () => {}));
      ctrl.setInput('half a comm');
      ctrl.interrupt();
      expect(ctrl.input).toBe('');
      expect(texts(ctrl)).toEqual(['$ half a comm^C']);
    });

    it('forces the prompt back when the command ignores Ctrl+C', async () => {
      const gate = deferred();
      const now = vi.spyOn(Date, 'now');
      const ctrl = new TerminalController(session(() => gate.promise)); // no interrupt() at all
      const onCommand = vi.fn();
      ctrl.onCommand(onCommand);
      ctrl.setInput('hang');
      ctrl.submit();

      now.mockReturnValue(10_000);
      ctrl.interrupt();
      now.mockReturnValue(10_200);
      ctrl.interrupt();
      now.mockReturnValue(10_400);
      ctrl.interrupt(); // third press but the command only had 0.4 s
      expect(ctrl.mode).toBe('running');
      now.mockReturnValue(12_000);
      ctrl.interrupt();
      expect(ctrl.mode).toBe('idle');
      expect(texts(ctrl).at(-1)).toMatch(/abandonado/);
      expect(onCommand).toHaveBeenCalledTimes(1);

      // The abandoned command finishing later changes nothing.
      gate.resolve();
      await tick();
      expect(ctrl.mode).toBe('idle');
      expect(onCommand).toHaveBeenCalledTimes(1);
    });
  });

  describe('type-ahead queue', () => {
    it('runs pasted lines one after another, waiting for each to finish', async () => {
      const log: string[] = [];
      let active = 0;
      let maxActive = 0;
      const ctrl = new TerminalController(
        session(async (line) => {
          active++;
          maxActive = Math.max(maxActive, active);
          log.push(`start ${line}`);
          await tick(5);
          log.push(`end ${line}`);
          active--;
        }),
      );
      ctrl.setInput('conf');
      ctrl.paste('igure terminal\ninterface g0/1\n no shutdown\nexi', 4);
      expect(ctrl.input).toBe('');
      await tick(60);
      expect(maxActive).toBe(1);
      expect(log).toEqual([
        'start configure terminal',
        'end configure terminal',
        'start interface g0/1',
        'end interface g0/1',
        'start  no shutdown',
        'end  no shutdown',
      ]);
      // The unterminated tail is typed but not sent.
      expect(ctrl.input).toBe('exi');
      expect(ctrl.mode).toBe('idle');
      expect(ctrl.history.list).toEqual(['configure terminal', 'interface g0/1', ' no shutdown']);
    });

    it('a single-line paste is just inserted at the caret', () => {
      const ctrl = new TerminalController(session(async () => {}));
      ctrl.setInput('show  brief');
      ctrl.paste('ip interface', 5);
      expect(ctrl.input).toBe('show ip interface brief');
      expect(ctrl.consumeCaret()).toBe(17);
    });

    it('feeds queued lines to a command waiting on readLine', async () => {
      const got: string[] = [];
      const ctrl = new TerminalController(
        session(async (line, io) => {
          if (line === 'enable') got.push(await io.readLine({ prompt: 'Password: ', mask: true }));
          else got.push(line);
        }),
      );
      ctrl.paste('enable\ncisco\nshow version\n', 0);
      await tick(20);
      expect(got).toEqual(['cisco', 'show version']);
      expect(texts(ctrl)).toEqual(['$ enable', 'Password: ', '$ show version']);
    });

    it('Ctrl+C drops what is still queued and nobody is left waiting', async () => {
      const gate = deferred();
      const ran: string[] = [];
      const ctrl = new TerminalController(
        session(
          (line) => {
            ran.push(line);
            return gate.promise;
          },
          { interrupt: () => gate.resolve() },
        ),
      );
      const first = ctrl.run('one');
      const second = ctrl.run('two');
      ctrl.interrupt();
      await Promise.all([first, second]);
      await tick();
      expect(ran).toEqual(['one']);
      expect(ctrl.mode).toBe('idle');
    });

    it('run() resolves when its own command has finished', async () => {
      const gate = deferred();
      const ctrl = new TerminalController(session(() => gate.promise));
      let finished = false;
      const done = ctrl.run('slow').then(() => {
        finished = true;
      });
      await tick();
      expect(finished).toBe(false);
      gate.resolve();
      await done;
      expect(finished).toBe(true);
    });
  });

  describe('history navigation', () => {
    it('recalls commands and puts the caret at the end', async () => {
      const ctrl = new TerminalController(session(async () => {}));
      await ctrl.run('first');
      await ctrl.run('second');
      ctrl.setInput('dra');
      ctrl.historyPrev();
      expect(ctrl.input).toBe('second');
      expect(ctrl.consumeCaret()).toBe(6);
      ctrl.historyPrev();
      expect(ctrl.input).toBe('first');
      ctrl.historyPrev();
      expect(ctrl.input).toBe('first');
      ctrl.historyNext();
      ctrl.historyNext();
      expect(ctrl.input).toBe('dra');
    });
  });

  describe('completion', () => {
    const completing = (complete: ShellSession['complete']) =>
      new TerminalController(session(async () => {}, { complete }));

    it('replaces the line when the shell gives one', () => {
      const ctrl = completing(() => ({ line: 'show ', candidates: ['show'] }));
      ctrl.setInput('sh');
      ctrl.complete();
      expect(ctrl.input).toBe('show ');
      expect(ctrl.consumeCaret()).toBe(5);
      expect(texts(ctrl)).toEqual([]);
    });

    it('lists several candidates in columns under the echoed line and keeps the input', () => {
      const ctrl = completing(() => ({ candidates: ['show', 'shutdown', 'speed'] }));
      ctrl.setColumns(40);
      ctrl.setInput('s');
      ctrl.complete();
      expect(ctrl.input).toBe('s');
      expect(texts(ctrl)).toEqual(['$ s', 'show      shutdown  speed']);
    });

    it('extends to the common prefix and lists', () => {
      const ctrl = completing(() => ({ line: 'sh', candidates: ['show', 'shutdown'] }));
      ctrl.setInput('s');
      ctrl.complete();
      expect(ctrl.input).toBe('sh');
      expect(texts(ctrl)).toEqual(['$ s', 'show      shutdown']);
    });

    it('completes before the caret and keeps what follows', () => {
      const complete = vi.fn(() => ({ line: 'show ip ', candidates: ['ip'] }));
      const ctrl = completing(complete);
      ctrl.setInput('show i brief');
      ctrl.complete(6);
      expect(complete).toHaveBeenCalledWith('show i');
      expect(ctrl.input).toBe('show ip  brief');
      expect(ctrl.consumeCaret()).toBe(8);
    });

    it('applies a lone candidate even when the shell gave no line', () => {
      const ctrl = completing(() => ({ candidates: ['version'] }));
      ctrl.setInput('show ver');
      ctrl.complete();
      expect(ctrl.input).toBe('show version ');
    });

    it('ignores a shell without completion, with nothing to offer, or that throws', () => {
      const plain = new TerminalController(session(async () => {}));
      plain.setInput('x');
      plain.complete();
      expect(plain.input).toBe('x');

      const empty = completing(() => ({ candidates: [] }));
      empty.setInput('x');
      empty.complete();
      expect(empty.input).toBe('x');

      const broken = completing(() => {
        throw new Error('bug');
      });
      broken.setInput('x');
      expect(() => broken.complete()).not.toThrow();
      expect(texts(broken)).toEqual([]);
    });
  });

  describe('instant help', () => {
    it('prints the help for the text before the "?" and keeps the line', () => {
      const contextHelp = vi.fn(() => '  version  System info\n  clock    Time');
      const ctrl = new TerminalController(session(async () => {}, { instantHelp: true, contextHelp }));
      ctrl.setInput('show ');
      expect(ctrl.help()).toBe(true);
      expect(contextHelp).toHaveBeenCalledWith('show ');
      expect(ctrl.input).toBe('show ');
      expect(texts(ctrl)).toEqual(['$ show ?', '  version  System info', '  clock    Time']);
    });

    it('is off without instantHelp, when the shell answers null, or while reading', async () => {
      const contextHelp = vi.fn((): string | null => null);
      const off = new TerminalController(session(async () => {}, { contextHelp }));
      expect(off.help()).toBe(false);
      expect(contextHelp).not.toHaveBeenCalled();

      const declined = new TerminalController(session(async () => {}, { instantHelp: true, contextHelp }));
      expect(declined.help()).toBe(false);
      expect(texts(declined)).toEqual([]);

      const reading = new TerminalController(
        session(async (_line, io) => void (await io.readLine()), { instantHelp: true, contextHelp: () => 'help' }),
      );
      reading.setInput('ask');
      reading.submit();
      await tick();
      expect(reading.help()).toBe(false);
      reading.submit();
      await tick();
    });
  });

  describe('editor', () => {
    it('resolves openEditor with the saved text or null', async () => {
      const results: Array<string | null> = [];
      const ctrl = new TerminalController(
        session(async (_line, io) => {
          results.push(await io.openEditor({ title: '/etc/hosts', content: 'a' }));
        }),
      );
      const first = ctrl.run('nano');
      await tick();
      expect(ctrl.editor).toMatchObject({ title: '/etc/hosts', content: 'a', readOnly: false });
      ctrl.closeEditor('b');
      await first;
      expect(ctrl.editor).toBeNull();

      const second = ctrl.run('nano');
      await tick();
      ctrl.closeEditor(null);
      await second;
      expect(results).toEqual(['b', null]);
    });
  });

  describe('attach', () => {
    it('prints the banner once and follows prompt changes while attached', () => {
      let prompt = 'A> ';
      const listeners = new Set<() => void>();
      const ctrl = new TerminalController(
        session(async () => {}, {
          getPrompt: () => prompt,
          getBanner: () => 'Welcome\nPress RETURN to get started.',
          onPromptChange: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        }),
      );
      const detachA = ctrl.attach();
      const detachB = ctrl.attach();
      expect(texts(ctrl)).toEqual(['Welcome', 'Press RETURN to get started.']);
      expect(listeners.size).toBe(1);

      const listener = vi.fn();
      ctrl.subscribe(listener);
      prompt = 'B> ';
      for (const fn of listeners) fn();
      expect(ctrl.prompt).toBe('B> ');
      expect(listener).toHaveBeenCalledTimes(1);

      detachA();
      detachA(); // idempotent
      expect(listeners.size).toBe(1);
      detachB();
      expect(listeners.size).toBe(0);
    });

    it('never disposes the session', () => {
      const dispose = vi.fn();
      const ctrl = new TerminalController(session(async () => {}, { dispose }));
      ctrl.attach()();
      expect(dispose).not.toHaveBeenCalled();
    });
  });

  it('getTerminalController returns the same controller for the same session', () => {
    const a = session(async () => {});
    const b = session(async () => {});
    expect(getTerminalController(a)).toBe(getTerminalController(a));
    expect(getTerminalController(a)).not.toBe(getTerminalController(b));
  });

  it('io.columns reflects the measured width', async () => {
    let seen = 0;
    const ctrl = new TerminalController(
      session(async (_line, io) => {
        seen = io.columns;
      }),
    );
    ctrl.setColumns(47);
    await ctrl.run('x');
    expect(seen).toBe(47);
  });
});
