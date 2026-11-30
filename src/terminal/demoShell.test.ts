import { describe, expect, it, vi } from 'vitest';
import { ShellInterrupt } from '@/shell/types';
import type { ShellIO, TextStyle } from '@/shell/types';
import { createDemoSession } from './demoShell';

interface FakeIO extends ShellIO {
  /** Everything written, as text. */
  text(): string;
  styles: TextStyle[];
  answers: string[];
  editor: (opts: { title: string; content: string; readOnly?: boolean }) => string | null;
  reads: Array<{ prompt?: string; mask?: boolean } | undefined>;
}

function fakeIO(columns = 80): FakeIO {
  let out = '';
  const io: FakeIO = {
    styles: [],
    answers: [],
    reads: [],
    editor: () => null,
    text: () => out,
    print(text = '', style = 'normal') {
      out += `${text}\n`;
      io.styles.push(style);
    },
    write(text, style = 'normal') {
      out += text;
      io.styles.push(style);
    },
    clear() {
      out = '';
    },
    async readLine(opts) {
      io.reads.push(opts);
      const answer = io.answers.shift();
      if (answer === undefined) throw new ShellInterrupt();
      return answer;
    },
    async openEditor(opts) {
      return io.editor(opts);
    },
    columns,
  };
  return io;
}

describe('createDemoSession', () => {
  it('has a banner, a prompt and instant help', () => {
    const session = createDemoSession({ hostname: 'lab' });
    expect(session.getPrompt()).toBe('lab> ');
    expect(session.getBanner?.()).toMatch(/help/);
    expect(session.instantHelp).toBe(true);
    expect(createDemoSession({ instantHelp: false }).instantHelp).toBe(false);
  });

  it('echo, help and unknown commands', async () => {
    const session = createDemoSession();
    const io = fakeIO();
    await session.execute('echo  hola   mundo', io);
    expect(io.text()).toBe(' hola   mundo\n');
    await session.execute('help', io);
    for (const name of ['echo', 'ping', 'enable', 'edit', 'show']) expect(io.text()).toContain(`  ${name}`);
    await session.execute('nope', io);
    expect(io.text()).toContain('% Unknown command: nope');
    expect(io.styles.at(-1)).toBe('error');
    await session.execute('   ', io); // nothing happens
  });

  it('ping prints progressively and can be interrupted', async () => {
    const session = createDemoSession({ stepMs: 5 });
    const io = fakeIO();
    await session.execute('ping 10.1.1.1 4', io);
    expect(io.text()).toContain('Sending 4, 100-byte ICMP Echos to 10.1.1.1');
    expect(io.text()).toContain('!!!!\nSuccess rate is 100 percent (4/4)\n');

    const slow = createDemoSession({ stepMs: 10_000 });
    const io2 = fakeIO();
    const started = Date.now();
    const running = slow.execute('ping', io2);
    slow.interrupt?.();
    await running;
    expect(Date.now() - started).toBeLessThan(1000);
    expect(io2.text()).toContain('Success rate is 0 percent (0/5)');
  });

  it('enable asks for a masked password and changes the prompt', async () => {
    const session = createDemoSession({ password: 'cisco' });
    const onPrompt = vi.fn();
    const off = session.onPromptChange?.(onPrompt);
    const io = fakeIO();

    io.answers.push('wrong');
    await session.execute('enable', io);
    expect(io.reads).toEqual([{ prompt: 'Password: ', mask: true }]);
    expect(io.text()).toContain('% Access denied');
    expect(session.getPrompt()).toBe('demo> ');
    expect(onPrompt).not.toHaveBeenCalled();

    io.answers.push('cisco');
    await session.execute('enable', io);
    expect(session.getPrompt()).toBe('demo# ');
    expect(onPrompt).toHaveBeenCalledTimes(1);

    await session.execute('disable', io);
    expect(session.getPrompt()).toBe('demo> ');
    off?.();
    await session.execute('hostname core1', io);
    expect(session.getPrompt()).toBe('core1> ');
    expect(onPrompt).toHaveBeenCalledTimes(2);
  });

  it('a Ctrl+C at the password prompt ends the command quietly', async () => {
    const session = createDemoSession();
    const io = fakeIO(); // no answers: readLine rejects with ShellInterrupt
    await expect(session.execute('enable', io)).resolves.toBeUndefined();
    expect(session.getPrompt()).toBe('demo> ');
  });

  it('edit saves what the editor returns, view is read-only, cat prints files', async () => {
    const session = createDemoSession({ files: { 'a.txt': 'uno\n' } });
    const io = fakeIO();
    const opened: Array<{ title: string; content: string; readOnly?: boolean }> = [];

    io.editor = (opts) => {
      opened.push(opts);
      return 'uno\ndos\n';
    };
    await session.execute('edit a.txt', io);
    expect(session.files.get('a.txt')).toBe('uno\ndos\n');
    expect(io.text()).toContain('"a.txt" 2L, 8B written');

    io.editor = (opts) => {
      opened.push(opts);
      return null;
    };
    await session.execute('edit a.txt', io);
    expect(session.files.get('a.txt')).toBe('uno\ndos\n');
    await session.execute('view a.txt', io);
    expect(opened.map((o) => o.readOnly === true)).toEqual([false, false, true]);
    expect(opened[2]!.content).toBe('uno\ndos\n');

    io.clear();
    await session.execute('cat a.txt', io);
    expect(io.text()).toBe('uno\ndos\n');
    await session.execute('cat missing', io);
    expect(io.text()).toContain('No such file');
    await session.execute('edit nuevo.cfg', io); // cancelled: not created
    expect(session.files.has('nuevo.cfg')).toBe(false);
  });

  it('completes commands, keywords and file names', () => {
    const session = createDemoSession({ files: { 'hosts.txt': '', 'hostname.txt': '' } });
    expect(session.complete?.('pi')).toEqual({ line: 'ping ', candidates: ['ping'] });
    expect(session.complete?.('show ver')).toEqual({ line: 'show version ', candidates: ['version'] });
    expect(session.complete?.('show c')).toEqual({ candidates: ['clock', 'colors'] });
    expect(session.complete?.('cat h')).toEqual({ line: 'cat host', candidates: ['hostname.txt', 'hosts.txt'] });
    expect(session.complete?.('e')?.candidates).toEqual(['echo', 'enable', 'edit']);
    expect(session.complete?.('zzz')).toEqual({ candidates: [] });
    expect(session.complete?.('echo hol')).toEqual({ candidates: [] });
  });

  it('gives IOS-style context help, and none inside free text', () => {
    const session = createDemoSession();
    expect(session.contextHelp?.('show ')).toMatch(/clock\s+Hora actual/);
    expect(session.contextHelp?.('show c')?.split('\n')).toHaveLength(2);
    expect(session.contextHelp?.('sh')).toMatch(/^\s+show\s/);
    expect(session.contextHelp?.('')?.split('\n').length).toBeGreaterThan(8);
    expect(session.contextHelp?.('xyz')).toBe('% Unrecognized command');
    expect(session.contextHelp?.('show version ')).toBe('  <cr>');
    expect(session.contextHelp?.('echo hola')).toBeNull();
  });

  it('flood prints the requested number of lines and fail rejects', async () => {
    const session = createDemoSession();
    const io = fakeIO();
    await session.execute('flood 250', io);
    expect(io.text().trimEnd().split('\n')).toHaveLength(250);
    await expect(session.execute('fail', io)).rejects.toThrow('Fallo simulado');
  });

  it('show terminal reports io.columns', async () => {
    const io = fakeIO(42);
    await createDemoSession().execute('show terminal', io);
    expect(io.text()).toBe('Width: 42 columns\n');
  });
});
