// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShellIO, ShellSession } from '@/shell/types';
import { createDemoSession } from './demoShell';
import { Terminal } from './Terminal';
import type { TerminalHandle } from './Terminal';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ── helpers ────────────────────────────────────────────────────────────────

const input = () => screen.getByRole('textbox') as HTMLInputElement;
const log = () => screen.getByRole('log');
/** Scrollback as an array of line texts. */
const lines = () => Array.from(log().children, (el) => el.textContent ?? '');
/** What is drawn before the input on the current line (prompt, or pending output + readLine prompt). */
const prefix = () => document.querySelector('[data-prefix]')?.textContent ?? '';
const key = (id: string) => document.querySelector(`[data-key="${id}"]`) as HTMLButtonElement;

/** Let promises, timers and the per-frame output flush run. */
const settle = (ms = 40) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function type(text: string) {
  fireEvent.change(input(), { target: { value: text } });
}

function press(keyName: string, init: KeyboardEventInit = {}) {
  fireEvent.keyDown(input(), { key: keyName, ...init });
}

async function enter(text: string) {
  type(text);
  press('Enter');
  await settle();
}

function paste(text: string) {
  fireEvent.paste(input(), { clipboardData: { getData: () => text } });
}

function fakeSession(
  execute: (line: string, io: ShellIO) => Promise<void> | void,
  extra: Partial<ShellSession> = {},
): ShellSession {
  return {
    getPrompt: () => 'R1#',
    execute: async (line, io) => {
      await execute(line, io);
    },
    ...extra,
  };
}

const echoSession = (extra: Partial<ShellSession> = {}) => fakeSession((line, io) => io.print(`ran: ${line}`), extra);

// ── tests ──────────────────────────────────────────────────────────────────

describe('<Terminal>', () => {
  describe('input element', () => {
    it('is a real single-line input configured for on-screen keyboards', () => {
      render(<Terminal session={echoSession()} />);
      const el = input();
      expect(el.tagName).toBe('INPUT');
      expect(el.getAttribute('type')).toBe('text');
      expect(el.getAttribute('autocapitalize')).toBe('off');
      expect(el.getAttribute('autocorrect')).toBe('off');
      expect(el.getAttribute('autocomplete')).toBe('off');
      expect(el.getAttribute('spellcheck')).toBe('false');
      expect(el.getAttribute('enterkeyhint')).toBe('send');
      expect(prefix()).toBe('R1#');
    });

    it('focuses on mount with autoFocus, and through the handle', () => {
      const ref = createRef<TerminalHandle>();
      const { unmount } = render(<Terminal session={echoSession()} autoFocus />);
      expect(document.activeElement).toBe(input());
      unmount();
      render(<Terminal ref={ref} session={echoSession()} />);
      expect(document.activeElement).not.toBe(input());
      act(() => ref.current!.focus());
      expect(document.activeElement).toBe(input());
    });
  });

  describe('executing commands', () => {
    it('prints the banner, echoes the command with its prompt and shows the output', async () => {
      const session = echoSession({ getBanner: () => 'Welcome to R1\nPress RETURN to get started.' });
      const onCommand = vi.fn();
      render(<Terminal session={session} onCommand={onCommand} />);
      expect(lines()).toEqual(['Welcome to R1', 'Press RETURN to get started.']);

      await enter('show clock');
      expect(lines().slice(2)).toEqual(['R1#show clock', 'ran: show clock']);
      expect(input().value).toBe('');
      expect(onCommand).toHaveBeenCalledExactlyOnceWith('show clock');
    });

    it('prints a fresh prompt line on an empty Enter without running anything', async () => {
      const execute = vi.fn();
      render(<Terminal session={fakeSession(execute)} />);
      press('Enter');
      press('Enter');
      await settle();
      expect(lines()).toEqual(['R1#', 'R1#']);
      expect(execute).not.toHaveBeenCalled();
    });

    it('submits through the form too (the "send" key of phone keyboards)', async () => {
      render(<Terminal session={echoSession()} />);
      type('show version');
      fireEvent.submit(input().closest('form')!);
      await settle();
      expect(lines()).toEqual(['R1#show version', 'ran: show version']);
    });

    it('maps text styles and keeps progressive output on one line', async () => {
      const session = fakeSession(async (_line, io) => {
        io.write('!');
        io.write('!');
        io.write('.', 'warn');
        io.print();
        io.print('% Invalid input', 'error');
        io.print('ok', 'success');
        io.print('two\nlines', 'dim');
      });
      render(<Terminal session={session} />);
      await enter('ping');
      expect(lines()).toEqual(['R1#ping', '!!.', '% Invalid input', 'ok', 'two', 'lines']);
      const styled = (text: string) =>
        Array.from(log().querySelectorAll('[data-style]')).find((el) => el.textContent === text)?.getAttribute('data-style');
      expect(styled('.')).toBe('warn');
      expect(styled('% Invalid input')).toBe('error');
      expect(styled('ok')).toBe('success');
      expect(styled('two')).toBe('dim');
    });

    it('shows a rejected command as an error and returns to the prompt', async () => {
      const session = fakeSession((line) => {
        if (line === 'bad') throw new Error('kernel panic');
      });
      render(<Terminal session={session} />);
      await enter('bad');
      expect(lines()).toEqual(['R1#bad', 'kernel panic']);
      expect(log().querySelector('[data-style="error"]')?.textContent).toBe('kernel panic');
      expect(prefix()).toBe('R1#');
      await enter('good');
      expect(lines()).toEqual(['R1#bad', 'kernel panic', 'R1#good']);
    });

    it('locks the input while a command runs and shows pending output before it', async () => {
      let finish!: () => void;
      const session = fakeSession(async (_line, io) => {
        io.write('Copying');
        await new Promise<void>((resolve) => (finish = resolve));
        io.print(' done');
      });
      render(<Terminal session={session} />);
      await enter('copy');
      expect(prefix()).toBe('Copying');
      expect(lines()).toEqual(['R1#copy']);
      type('ignored');
      expect(input().value).toBe('');
      await act(async () => finish());
      await settle();
      expect(lines()).toEqual(['R1#copy', 'Copying done']);
      expect(prefix()).toBe('R1#');
    });

    it('refreshes the prompt after a command and on onPromptChange', async () => {
      let prompt = 'R1>';
      const listeners = new Set<() => void>();
      const session = fakeSession(
        (line) => {
          if (line === 'enable') prompt = 'R1#';
        },
        {
          getPrompt: () => prompt,
          onPromptChange: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      );
      const { unmount } = render(<Terminal session={session} />);
      await enter('enable');
      expect(prefix()).toBe('R1#');
      prompt = 'Core#';
      act(() => listeners.forEach((listener) => listener()));
      expect(prefix()).toBe('Core#');
      unmount();
      expect(listeners.size).toBe(0);
    });
  });

  describe('history', () => {
    it('recalls commands with ArrowUp / ArrowDown and collapses consecutive duplicates', async () => {
      render(<Terminal session={echoSession()} />);
      await enter('show ip route');
      await enter('show vlan');
      await enter('show vlan');

      type('dra');
      press('ArrowUp');
      expect(input().value).toBe('show vlan');
      press('ArrowUp');
      expect(input().value).toBe('show ip route');
      press('ArrowUp');
      expect(input().value).toBe('show ip route');
      press('ArrowDown');
      expect(input().value).toBe('show vlan');
      press('ArrowDown');
      expect(input().value).toBe('dra');
    });

    it('puts the caret at the end of a recalled command', async () => {
      render(<Terminal session={echoSession()} autoFocus />);
      await enter('interface g0/1');
      press('ArrowUp');
      expect(input().selectionStart).toBe('interface g0/1'.length);
    });
  });

  describe('completion', () => {
    it('Tab replaces the line when there is a single candidate', () => {
      render(<Terminal session={createDemoSession()} autoFocus />);
      type('show ver');
      press('Tab');
      expect(input().value).toBe('show version ');
      expect(input().selectionStart).toBe('show version '.length);
    });

    it('Tab lists several candidates under the line and keeps the input', () => {
      render(<Terminal session={createDemoSession()} />);
      const before = lines().length;
      type('show c');
      press('Tab');
      expect(input().value).toBe('show c');
      const added = lines().slice(before);
      expect(added[0]).toBe('demo> show c');
      expect(added.slice(1).join(' ').split(/\s+/)).toEqual(['clock', 'colors']);
    });

    it('Tab never leaves the input, Shift+Tab is left alone', () => {
      render(<Terminal session={echoSession()} />);
      expect(fireEvent.keyDown(input(), { key: 'Tab' })).toBe(false); // default prevented
      expect(fireEvent.keyDown(input(), { key: 'Tab', shiftKey: true })).toBe(true);
    });
  });

  describe('instant help', () => {
    it('the "?" key prints context help for the text before it and keeps the line', () => {
      const contextHelp = vi.fn(() => '  clock    Hora\n  version  Versión');
      render(<Terminal session={echoSession({ instantHelp: true, contextHelp })} />);
      type('show ');
      const allowed = fireEvent.keyDown(input(), { key: '?' });
      expect(allowed).toBe(false); // the "?" is not typed
      expect(contextHelp).toHaveBeenCalledWith('show ');
      expect(lines()).toEqual(['R1#show ?', '  clock    Hora', '  version  Versión']);
      expect(input().value).toBe('show ');
    });

    it('also works when the "?" only arrives as text (on-screen keyboards)', () => {
      const contextHelp = vi.fn(() => 'help text');
      render(<Terminal session={echoSession({ instantHelp: true, contextHelp })} />);
      type('show ');
      type('show ?');
      expect(contextHelp).toHaveBeenCalledExactlyOnceWith('show ');
      expect(lines()).toEqual(['R1#show ?', 'help text']);
      expect(input().value).toBe('show ');
    });

    it('types a literal "?" when the shell has no help there or does not use instant help', () => {
      const contextHelp = vi.fn(() => null);
      const { unmount } = render(<Terminal session={echoSession({ instantHelp: true, contextHelp })} />);
      type('echo hola');
      expect(fireEvent.keyDown(input(), { key: '?' })).toBe(true);
      type('echo hola?');
      expect(input().value).toBe('echo hola?');
      expect(contextHelp).toHaveBeenCalledTimes(1);
      expect(lines()).toEqual([]);
      unmount();

      const plain = vi.fn(() => 'never');
      render(<Terminal session={echoSession({ contextHelp: plain })} />);
      type('ls ?');
      expect(input().value).toBe('ls ?');
      expect(plain).not.toHaveBeenCalled();
    });
  });

  describe('readLine', () => {
    it('reads a normal answer on the same input and echoes it', async () => {
      const session = createDemoSession();
      render(<Terminal session={session} />);
      const before = lines().length;
      await enter('confirm');
      expect(prefix()).toBe('Proceed with reload? [confirm] ');
      expect(input().hasAttribute('data-masked')).toBe(false);
      await enter('y');
      expect(lines().slice(before)).toEqual(['demo> confirm', 'Proceed with reload? [confirm] y', 'Confirmado.']);
      expect(prefix()).toBe('demo> ');
    });

    it('masks a password, never echoes it and keeps it out of history', async () => {
      const session = createDemoSession({ password: 's3cret' });
      render(<Terminal session={session} />);
      const before = lines().length;
      await enter('enable');
      expect(prefix()).toBe('Password: ');
      expect(input().hasAttribute('data-masked')).toBe(true);
      // "?" is just a character while answering.
      type('s3cre?');
      expect(input().value).toBe('s3cre?');
      await enter('s3cret');

      expect(lines().slice(before)).toEqual(['demo> enable', 'Password: ']);
      expect(document.body.textContent).not.toContain('s3cret');
      expect(prefix()).toBe('demo# ');
      expect(input().hasAttribute('data-masked')).toBe(false);
      press('ArrowUp');
      expect(input().value).toBe('enable');
      press('ArrowUp');
      expect(input().value).toBe('enable');
    });
  });

  describe('interrupt', () => {
    it('Ctrl+C stops a running command', async () => {
      render(<Terminal session={createDemoSession({ stepMs: 15 })} />);
      const before = lines().length;
      await enter('ping 10.0.0.1 100');
      await settle(60);
      press('c', { ctrlKey: true });
      await settle();
      const added = lines().slice(before);
      expect(added[0]).toBe('demo> ping 10.0.0.1 100');
      expect(added.some((line) => /^!+\^C$/.test(line))).toBe(true);
      expect(added.at(-1)).toMatch(/^Success rate is \d+ percent \(\d+\/100\)$/);
      expect(added.at(-1)).not.toContain('(100/100)');
      expect(prefix()).toBe('demo> ');
    });

    it('Ctrl+C cancels a pending readLine', async () => {
      render(<Terminal session={createDemoSession()} />);
      const before = lines().length;
      await enter('enable');
      type('abc');
      press('c', { ctrlKey: true });
      await settle();
      expect(lines().slice(before)).toEqual(['demo> enable', 'Password: ^C']);
      expect(prefix()).toBe('demo> ');
      expect(input().value).toBe('');
    });

    it('Ctrl+C at the prompt discards the line; the helper key does the same', async () => {
      render(<Terminal session={echoSession()} />);
      type('half typed');
      press('c', { ctrlKey: true });
      expect(input().value).toBe('');
      expect(lines()).toEqual(['R1#half typed^C']);
      type('again');
      fireEvent.click(key('interrupt'));
      expect(input().value).toBe('');
      expect(lines()).toEqual(['R1#half typed^C', 'R1#again^C']);
    });
  });

  describe('editing keys', () => {
    it('Ctrl+L clears the screen, Ctrl+U kills to the start, Ctrl+A / Ctrl+E move the caret', async () => {
      render(<Terminal session={echoSession()} autoFocus />);
      await enter('show version');
      expect(lines().length).toBe(2);
      press('l', { ctrlKey: true });
      expect(lines()).toEqual([]);

      type('show running-config');
      input().setSelectionRange(5, 5);
      press('a', { ctrlKey: true });
      expect(input().selectionStart).toBe(0);
      press('e', { ctrlKey: true });
      expect(input().selectionStart).toBe('show running-config'.length);
      input().setSelectionRange(5, 5);
      press('u', { ctrlKey: true });
      expect(input().value).toBe('running-config');
      expect(input().selectionStart).toBe(0);
    });

    it('AltGr combinations (Ctrl+Alt) are not treated as control keys', () => {
      render(<Terminal session={echoSession()} />);
      type('keep');
      expect(fireEvent.keyDown(input(), { key: 'l', ctrlKey: true, altKey: true })).toBe(true);
      expect(input().value).toBe('keep');
    });
  });

  describe('paste', () => {
    it('runs pasted lines one after another, each waiting for the previous one', async () => {
      const events: string[] = [];
      let running = 0;
      let overlap = false;
      const session = fakeSession(async (line, io) => {
        running++;
        if (running > 1) overlap = true;
        events.push(`start:${line}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        io.print(`ok ${line}`);
        events.push(`end:${line}`);
        running--;
      });
      render(<Terminal session={session} />);
      paste('configure terminal\r\ninterface g0/1\r\nno shutdown\r\nend');
      await settle(120);
      expect(overlap).toBe(false);
      expect(events).toEqual([
        'start:configure terminal',
        'end:configure terminal',
        'start:interface g0/1',
        'end:interface g0/1',
        'start:no shutdown',
        'end:no shutdown',
      ]);
      expect(lines()).toEqual([
        'R1#configure terminal',
        'ok configure terminal',
        'R1#interface g0/1',
        'ok interface g0/1',
        'R1#no shutdown',
        'ok no shutdown',
      ]);
      expect(input().value).toBe('end'); // no trailing newline: typed, not sent
    });

    it('leaves single-line pastes to the browser', () => {
      render(<Terminal session={echoSession()} />);
      const notPrevented = fireEvent.paste(input(), { clipboardData: { getData: () => 'show vlan' } });
      expect(notPrevented).toBe(true);
    });
  });

  describe('helper keys', () => {
    it('offers Tab, ?, arrows, Ctrl+C and the awkward symbols', () => {
      render(<Terminal session={echoSession()} />);
      const toolbar = screen.getByRole('toolbar');
      const labels = Array.from(toolbar.querySelectorAll('button'), (button) => button.textContent);
      for (const expected of ['Tab', '?', 'Ctrl+C', '|', '/', '-', '.', ':', '_', '~', '>']) {
        expect(labels).toContain(expected);
      }
      expect(key('up')).toBeTruthy();
      expect(key('down')).toBeTruthy();
      for (const button of toolbar.querySelectorAll('button')) {
        expect(button.getAttribute('aria-label')).toBeTruthy();
        expect(button.getAttribute('type')).toBe('button');
      }
    });

    it('never takes focus from the input', () => {
      render(<Terminal session={echoSession()} autoFocus />);
      const button = screen.getByRole('button', { name: /pipe/ });
      expect(fireEvent.pointerDown(button)).toBe(false);
      expect(fireEvent.mouseDown(button)).toBe(false);
      fireEvent.click(button);
      expect(document.activeElement).toBe(input());
    });

    it('symbol keys type at the caret', () => {
      render(<Terminal session={echoSession()} autoFocus />);
      type('show run  include vlan');
      input().setSelectionRange(9, 9);
      fireEvent.click(screen.getByRole('button', { name: /pipe/ }));
      expect(input().value).toBe('show run | include vlan');
      expect(input().selectionStart).toBe(10);
      fireEvent.click(screen.getByRole('button', { name: /guion bajo/ }));
      expect(input().value).toBe('show run |_ include vlan');
    });

    it('keep typing in order when the input is not focused', () => {
      render(<Terminal session={echoSession()} />);
      expect(document.activeElement).not.toBe(input());
      fireEvent.click(screen.getByRole('button', { name: /virgulilla/ }));
      fireEvent.click(screen.getByRole('button', { name: /barra/ }));
      fireEvent.click(key('symbol-punto'));
      expect(input().value).toBe('~/.');
    });

    it('Tab, ?, and the arrows act like the physical keys', async () => {
      render(<Terminal session={createDemoSession()} autoFocus />);
      const before = lines().length;
      await enter('show version');
      type('show cl');
      fireEvent.click(key('tab'));
      expect(input().value).toBe('show clock ');
      fireEvent.click(key('help'));
      expect(input().value).toBe('show clock ');
      expect(lines().slice(-2)).toEqual(['demo> show clock ?', '  <cr>']);
      fireEvent.click(key('up'));
      expect(input().value).toBe('show version');
      fireEvent.click(key('down'));
      expect(input().value).toBe('show clock ');
      fireEvent.click(key('left'));
      expect(input().selectionStart).toBe('show clock '.length - 1);
      fireEvent.click(key('right'));
      expect(input().selectionStart).toBe('show clock '.length);
      expect(lines().length).toBeGreaterThan(before);
    });

    it('the ? key types a literal "?" when there is no instant help', () => {
      render(<Terminal session={echoSession()} autoFocus />);
      type('ls ');
      fireEvent.click(key('help'));
      expect(input().value).toBe('ls ?');
    });
  });

  describe('editor overlay', () => {
    it('round trip: open, edit, Guardar resolves with the new content', async () => {
      const session = createDemoSession({ files: { 'hosts.txt': '127.0.0.1 localhost\n' } });
      render(<Terminal session={session} autoFocus />);
      await enter('edit hosts.txt');

      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain('hosts.txt');
      const area = dialog.querySelector('textarea')!;
      expect(area.value).toBe('127.0.0.1 localhost\n');
      expect(area.readOnly).toBe(false);
      expect(document.activeElement).toBe(area);
      expect(screen.getByRole('button', { name: 'Cancelar' })).toBeTruthy();

      fireEvent.change(area, { target: { value: '127.0.0.1 localhost\n10.0.0.5 srv01\n' } });
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await settle();

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(session.files.get('hosts.txt')).toBe('127.0.0.1 localhost\n10.0.0.5 srv01\n');
      expect(lines().at(-1)).toBe('"hosts.txt" 2L, 35B written');
      expect(document.activeElement).toBe(input());
      expect(prefix()).toBe('demo> ');
    });

    it('Cancelar (or Escape) resolves with null and changes nothing', async () => {
      const session = createDemoSession({ files: { 'a.txt': 'original' } });
      render(<Terminal session={session} />);
      await enter('edit a.txt');
      fireEvent.change(screen.getByRole('dialog').querySelector('textarea')!, { target: { value: 'changed' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(session.files.get('a.txt')).toBe('original');
      expect(lines().at(-1)).toMatch(/cancelada/);

      await enter('edit a.txt');
      fireEvent.keyDown(screen.getByRole('dialog').querySelector('textarea')!, { key: 'Escape' });
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(session.files.get('a.txt')).toBe('original');
    });

    it('read-only mode shows only Cerrar and resolves with null', async () => {
      const results: Array<string | null> = [];
      const session = fakeSession(async (_line, io) => {
        results.push(await io.openEditor({ title: '/etc/os-release', content: 'NAME="Ubuntu"', readOnly: true }));
      });
      render(<Terminal session={session} />);
      await enter('less /etc/os-release');
      const dialog = screen.getByRole('dialog');
      expect(dialog.querySelector('textarea')!.readOnly).toBe(true);
      expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
      await settle();
      expect(results).toEqual([null]);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('Ctrl+S saves and Tab indents with spaces', async () => {
      const session = createDemoSession({ files: { 'net.yaml': 'network:' } });
      render(<Terminal session={session} />);
      await enter('edit net.yaml');
      const area = screen.getByRole('dialog').querySelector('textarea')!;
      area.setSelectionRange(0, 0);
      fireEvent.keyDown(area, { key: 'Tab' });
      expect(area.value).toBe('  network:');
      expect(area.selectionStart).toBe(2);
      fireEvent.keyDown(area, { key: 's', ctrlKey: true });
      await settle();
      expect(session.files.get('net.yaml')).toBe('  network:');
    });
  });

  describe('switching sessions', () => {
    it('keeps each session’s scrollback, history and draft, printing each banner once', async () => {
      const a = echoSession({ getPrompt: () => 'A#', getBanner: () => 'banner A' });
      const b = echoSession({ getPrompt: () => 'B#', getBanner: () => 'banner B' });
      const { rerender } = render(<Terminal session={a} />);
      await enter('in a');
      type('draft a');

      rerender(<Terminal session={b} />);
      expect(lines()).toEqual(['banner B']);
      expect(prefix()).toBe('B#');
      expect(input().value).toBe('');
      await enter('in b');
      press('ArrowUp');
      expect(input().value).toBe('in b');
      press('ArrowUp');
      expect(input().value).toBe('in b'); // nothing from session A

      rerender(<Terminal session={a} />);
      expect(lines()).toEqual(['banner A', 'A#in a', 'ran: in a']);
      expect(prefix()).toBe('A#');
      expect(input().value).toBe('draft a');
      press('ArrowUp');
      expect(input().value).toBe('in a');

      rerender(<Terminal session={b} />);
      expect(lines()).toEqual(['banner B', 'B#in b', 'ran: in b']);
    });

    it('keeps receiving the output of a command that finishes while another session is shown', async () => {
      let finish!: () => void;
      const slow = fakeSession(async (_line, io) => {
        await new Promise<void>((resolve) => (finish = resolve));
        io.print('finished in background');
      });
      const other = echoSession({ getPrompt: () => 'B#' });
      const { rerender } = render(<Terminal session={slow} />);
      await enter('long task');
      rerender(<Terminal session={other} />);
      await act(async () => finish());
      await settle();
      expect(lines()).toEqual([]);
      rerender(<Terminal session={slow} />);
      expect(lines()).toEqual(['R1#long task', 'finished in background']);
      expect(prefix()).toBe('R1#');
    });
  });

  describe('ref handle', () => {
    it('run() types and executes a command and resolves when it is done', async () => {
      const ref = createRef<TerminalHandle>();
      const onCommand = vi.fn();
      render(<Terminal ref={ref} session={createDemoSession({ stepMs: 5 })} onCommand={onCommand} />);
      const before = lines().length;
      await act(async () => {
        await ref.current!.run('ping 10.0.0.1 3');
      });
      await settle();
      expect(lines().slice(before)).toEqual([
        'demo> ping 10.0.0.1 3',
        'Type escape sequence to abort.',
        'Sending 3, 100-byte ICMP Echos to 10.0.0.1, timeout is 2 seconds:',
        '!!!',
        'Success rate is 100 percent (3/3)',
      ]);
      expect(onCommand).toHaveBeenCalledExactlyOnceWith('ping 10.0.0.1 3');
      press('ArrowUp');
      expect(input().value).toBe('ping 10.0.0.1 3');
    });

    it('print() and clear() write to and empty the scrollback', async () => {
      const ref = createRef<TerminalHandle>();
      render(<Terminal ref={ref} session={echoSession()} />);
      act(() => ref.current!.print('Pista: usa "show vlan brief"', 'info'));
      await settle();
      expect(lines()).toEqual(['Pista: usa "show vlan brief"']);
      expect(log().querySelector('[data-style="info"]')).toBeTruthy();
      act(() => ref.current!.clear());
      expect(lines()).toEqual([]);
    });
  });

  describe('scrolling', () => {
    function fakeLayout(el: HTMLElement, scrollHeight: number, clientHeight: number) {
      Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
    }

    it('follows new output, stops when the user scrolls up and offers "Ir al final"', async () => {
      const ref = createRef<TerminalHandle>();
      render(<Terminal ref={ref} session={echoSession()} />);
      const screenEl = log().parentElement as HTMLElement;
      fakeLayout(screenEl, 1000, 200);

      await enter('one');
      expect(screenEl.scrollTop).toBe(1000);
      expect(screen.queryByRole('button', { name: /ir al final/i })).toBeNull();

      // The user scrolls up to read.
      screenEl.scrollTop = 300;
      fireEvent.scroll(screenEl);
      const jump = screen.getByRole('button', { name: /ir al final/i });

      fakeLayout(screenEl, 1400, 200);
      act(() => ref.current!.print('more output'));
      await settle();
      expect(screenEl.scrollTop).toBe(300); // not dragged down

      fireEvent.click(jump);
      expect(screenEl.scrollTop).toBe(1400);
      expect(screen.queryByRole('button', { name: /ir al final/i })).toBeNull();
    });

    it('typing brings the view back to the end', () => {
      render(<Terminal session={echoSession()} />);
      const screenEl = log().parentElement as HTMLElement;
      fakeLayout(screenEl, 1000, 200);
      screenEl.scrollTop = 100;
      fireEvent.scroll(screenEl);
      expect(screen.getByRole('button', { name: /ir al final/i })).toBeTruthy();
      type('s');
      expect(screenEl.scrollTop).toBe(1000);
      expect(screen.queryByRole('button', { name: /ir al final/i })).toBeNull();
    });
  });

  describe('selection and focus', () => {
    it('a click focuses the input, but not when it would destroy a text selection', async () => {
      render(<Terminal session={echoSession()} />);
      await enter('show version');
      const screenEl = log().parentElement as HTMLElement;

      const selection = window.getSelection()!;
      const range = document.createRange();
      range.selectNodeContents(log().lastElementChild!);
      selection.removeAllRanges();
      selection.addRange(range);
      expect(selection.toString()).toBe('ran: show version');
      fireEvent.click(screenEl);
      expect(document.activeElement).not.toBe(input());
      expect(selection.toString()).toBe('ran: show version');

      selection.removeAllRanges();
      fireEvent.click(screenEl);
      expect(document.activeElement).toBe(input());
    });
  });

  describe('robustness', () => {
    it('does not dispose the session nor update after unmount', async () => {
      const dispose = vi.fn();
      let io!: ShellIO;
      let finish!: () => void;
      const session = fakeSession(
        async (_line, given) => {
          io = given;
          await new Promise<void>((resolve) => (finish = resolve));
        },
        { dispose },
      );
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { unmount } = render(<Terminal session={session} />);
      await enter('long');
      unmount();
      io.print('late output');
      finish();
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(dispose).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();

      // Mounting again shows what happened meanwhile.
      render(<Terminal session={session} />);
      expect(lines()).toEqual(['R1#long', 'late output']);
      expect(prefix()).toBe('R1#');
    });

    it('renders thousands of lines without keeping more than the scrollback cap', async () => {
      render(<Terminal session={createDemoSession()} />);
      await enter('flood 8000');
      await waitFor(() => expect(lines().at(-1)).toMatch(/^008000 /));
      expect(lines().length).toBeGreaterThanOrEqual(3000);
      expect(lines().length).toBeLessThanOrEqual(3300);
      expect(prefix()).toBe('demo> ');
    });
  });
});
