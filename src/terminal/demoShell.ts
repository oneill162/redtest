import { ShellInterrupt } from '@/shell/types';
import type { Completion, ShellIO, ShellSession } from '@/shell/types';
import { formatColumns } from './text';

export interface DemoSessionOptions {
  /** Shown in the prompt. Default "demo". */
  hostname?: string;
  /** Milliseconds between the steps of the slow command (`ping`). Default 350. */
  stepMs?: number;
  /** Password accepted by `enable`. Default "redlab". */
  password?: string;
  /** IOS-style help as soon as "?" is typed. Default true. */
  instantHelp?: boolean;
  /** Files available to `ls`, `cat`, `edit` and `view`. */
  files?: Record<string, string>;
}

export interface DemoSession extends ShellSession {
  /** In-memory files, exposed so tests and demos can inspect what the editor saved. */
  readonly files: Map<string, string>;
}

type Words = ReadonlyArray<readonly [word: string, summary: string]>;

interface DemoCommand {
  readonly name: string;
  readonly summary: string;
  /** Words accepted as first argument; omitted for commands that take free text or nothing. */
  readonly args?: () => Words;
  run(args: string[], io: ShellIO, raw: string): Promise<void> | void;
}

const DEFAULT_FILES: Record<string, string> = {
  'notas.txt': 'Edita este archivo con: edit notas.txt\nLos cambios se guardan en memoria.\n',
  'interfaces.conf': 'auto eth0\niface eth0 inet static\n  address 192.168.1.10\n  netmask 255.255.255.0\n  gateway 192.168.1.1\n',
};

/** Word-wrap `text` to `width` columns (the demo adapts its help to narrow phone screens). */
function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line !== '' && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line === '' ? word : `${line} ${word}`;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** "  name  description", the description wrapped with a hanging indent. */
function describeWords(entries: Words, columns: number): string[] {
  const nameWidth = entries.reduce((max, [word]) => Math.max(max, word.length), 0);
  const indent = nameWidth + 4;
  const room = Math.max(12, columns - indent);
  const out: string[] = [];
  for (const [word, summary] of entries) {
    const [first = '', ...rest] = wrapWords(summary, room);
    out.push(`  ${word.padEnd(nameWidth)}  ${first}`);
    for (const more of rest) out.push(' '.repeat(indent) + more);
  }
  return out;
}

function commonPrefix(words: readonly string[]): string {
  if (words.length === 0) return '';
  let prefix = words[0]!;
  for (const word of words) {
    while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/**
 * Small self-contained shell used by the terminal tests and demo pages. It exercises every part of
 * the ShellSession contract: progressive output, interrupt, masked readLine, the editor,
 * completions, instant "?" help and prompt changes.
 */
export function createDemoSession(options: DemoSessionOptions = {}): DemoSession {
  const stepMs = options.stepMs ?? 350;
  const password = options.password ?? 'redlab';
  const files = new Map<string, string>(Object.entries(options.files ?? DEFAULT_FILES));
  const promptListeners = new Set<() => void>();

  let hostname = options.hostname ?? 'demo';
  let privileged = false;
  let interrupted = false;
  let wake: (() => void) | null = null;
  /** Width reported by the terminal during the last command (context help has no io of its own). */
  let columns = 80;

  const notifyPrompt = () => {
    for (const listener of [...promptListeners]) listener();
  };

  /** Wait `ms`, or less if Ctrl+C arrives. */
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (interrupted) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });

  const fileWords = (): Words => [...files.keys()].sort().map((name) => [name, 'archivo'] as const);

  const requireFile = (name: string | undefined, io: ShellIO, usage: string): string | null => {
    if (!name) {
      io.print(`Uso: ${usage}`, 'warn');
      return null;
    }
    return name;
  };

  const commands: DemoCommand[] = [
    {
      name: 'help',
      summary: 'Muestra los comandos disponibles',
      run(_args, io) {
        io.print('Comandos de la terminal de demostración:', 'bold');
        for (const line of describeWords(commandWords(), io.columns)) io.print(line);
        const hint = 'Atajos: Tab completa, ? muestra ayuda, ↑/↓ recorren el historial, Ctrl+C interrumpe.';
        for (const line of wrapWords(hint, io.columns)) io.print(line, 'dim');
      },
    },
    {
      name: 'echo',
      summary: 'Repite el texto que escribas',
      run(_args, io, raw) {
        io.print(raw.replace(/^\s*\S+\s?/, ''));
      },
    },
    {
      name: 'ping',
      summary: 'Comando lento con salida progresiva (interrumpe con Ctrl+C)',
      async run(args, io) {
        const host = args[0] ?? '192.168.1.1';
        const total = Math.max(1, Math.min(200, Number.parseInt(args[1] ?? '5', 10) || 5));
        io.print('Type escape sequence to abort.');
        io.print(`Sending ${total}, 100-byte ICMP Echos to ${host}, timeout is 2 seconds:`);
        let sent = 0;
        while (sent < total && !interrupted) {
          await sleep(stepMs);
          if (interrupted) break;
          io.write('!');
          sent++;
        }
        io.print();
        const percent = Math.round((sent / total) * 100);
        io.print(`Success rate is ${percent} percent (${sent}/${total})`, sent === total ? 'success' : 'warn');
      },
    },
    {
      name: 'enable',
      summary: 'Pide una contraseña oculta y activa el modo privilegiado',
      async run(_args, io) {
        if (privileged) return;
        const typed = await io.readLine({ prompt: 'Password: ', mask: true });
        if (typed === password) {
          privileged = true;
        } else {
          io.print('% Access denied', 'error');
        }
      },
    },
    {
      name: 'disable',
      summary: 'Sale del modo privilegiado',
      run() {
        privileged = false;
      },
    },
    {
      name: 'hostname',
      summary: 'Cambia el nombre que aparece en el prompt',
      run(args, io) {
        if (!args[0]) {
          io.print(hostname);
          return;
        }
        hostname = args[0];
        notifyPrompt();
      },
    },
    {
      name: 'confirm',
      summary: 'Hace una pregunta y espera tu respuesta',
      async run(_args, io) {
        const answer = (await io.readLine({ prompt: 'Proceed with reload? [confirm] ' })).trim().toLowerCase();
        if (answer === '' || answer === 'y' || answer === 'yes') io.print('Confirmado.', 'success');
        else io.print('Cancelado.', 'warn');
      },
    },
    {
      name: 'ls',
      summary: 'Lista los archivos en memoria',
      run(_args, io) {
        for (const line of formatColumns([...files.keys()].sort(), io.columns)) io.print(line);
      },
    },
    {
      name: 'cat',
      summary: 'Muestra el contenido de un archivo',
      args: fileWords,
      run(args, io) {
        const name = requireFile(args[0], io, 'cat <archivo>');
        if (!name) return;
        const content = files.get(name);
        if (content === undefined) io.print(`cat: ${name}: No such file or directory`, 'error');
        else io.write(content.endsWith('\n') || content === '' ? content : `${content}\n`);
      },
    },
    {
      name: 'edit',
      summary: 'Abre un archivo en el editor (se crea si no existe)',
      args: fileWords,
      async run(args, io) {
        const name = requireFile(args[0], io, 'edit <archivo>');
        if (!name) return;
        const before = files.get(name) ?? '';
        const after = await io.openEditor({ title: name, content: before });
        if (after === null) {
          io.print(`Edición cancelada: ${name} no cambió.`, 'dim');
        } else {
          files.set(name, after);
          const lines = after === '' ? 0 : after.replace(/\n$/, '').split('\n').length;
          io.print(`"${name}" ${lines}L, ${after.length}B written`, 'success');
        }
      },
    },
    {
      name: 'view',
      summary: 'Abre un archivo en modo solo lectura',
      args: fileWords,
      async run(args, io) {
        const name = requireFile(args[0], io, 'view <archivo>');
        if (!name) return;
        const content = files.get(name);
        if (content === undefined) io.print(`view: ${name}: No such file or directory`, 'error');
        else await io.openEditor({ title: name, content, readOnly: true });
      },
    },
    {
      name: 'show',
      summary: 'Muestra información (prueba "show ?" o show + Tab)',
      args: () => [
        ['clock', 'Hora actual'],
        ['colors', 'Todos los estilos de texto'],
        ['terminal', 'Ancho de la terminal en columnas'],
        ['version', 'Versión de la terminal de demostración'],
      ],
      run(args, io) {
        switch (args[0]) {
          case 'clock':
            io.print(new Date().toTimeString().slice(0, 8));
            break;
          case 'colors':
            io.print('normal');
            io.print('dim', 'dim');
            io.print('bold', 'bold');
            io.print('error', 'error');
            io.print('warn', 'warn');
            io.print('success', 'success');
            io.print('info', 'info');
            break;
          case 'terminal':
            io.print(`Width: ${io.columns} columns`);
            break;
          case 'version':
            io.print('RedLab demo shell, Version 1.0', 'info');
            break;
          case undefined:
            io.print('% Incomplete command.', 'error');
            break;
          default:
            io.print(`% Invalid input detected: ${args[0]}`, 'error');
        }
      },
    },
    {
      name: 'flood',
      summary: 'Imprime muchas líneas de golpe (prueba de rendimiento)',
      run(args, io) {
        const total = Math.max(1, Math.min(100000, Number.parseInt(args[0] ?? '2000', 10) || 2000));
        for (let i = 1; i <= total; i++) {
          io.print(`${String(i).padStart(6, '0')}  GigabitEthernet0/${i % 48} is up, line protocol is up`);
        }
      },
    },
    {
      name: 'fail',
      summary: 'Falla a propósito (el error se muestra y vuelve el prompt)',
      run() {
        throw new Error('Fallo simulado del comando');
      },
    },
    {
      name: 'clear',
      summary: 'Limpia la pantalla',
      run(_args, io) {
        io.clear();
      },
    },
  ];

  const byName = new Map(commands.map((command) => [command.name, command]));
  const commandWords = (): Words => commands.map((command) => [command.name, command.summary] as const);

  /** Words that may come at the position being typed, or null when it is free text. */
  const wordsAt = (line: string): { head: string; partial: string; words: Words } | null => {
    const trimmed = line.replace(/^\s+/, '');
    const parts = trimmed.split(/\s+/);
    const partial = parts.pop() ?? '';
    if (parts.length === 0) return { head: line.slice(0, line.length - partial.length), partial, words: commandWords() };
    if (parts.length > 1) return null;
    const command = byName.get(parts[0]!);
    if (!command?.args) return null;
    return { head: line.slice(0, line.length - partial.length), partial, words: command.args() };
  };

  return {
    files,
    instantHelp: options.instantHelp ?? true,

    getPrompt() {
      return `${hostname}${privileged ? '#' : '>'} `;
    },

    getBanner() {
      return 'Terminal de demostración de RedLab.\nEscribe "help" para ver los comandos.';
    },

    async execute(line: string, io: ShellIO): Promise<void> {
      interrupted = false;
      columns = io.columns;
      const args = line.trim().split(/\s+/);
      const name = args.shift();
      if (!name) return;
      const command = byName.get(name);
      if (!command) {
        io.print(`% Unknown command: ${name}`, 'error');
        return;
      }
      const wasPrivileged = privileged;
      try {
        await command.run(args, io, line);
      } catch (err) {
        if (!(err instanceof ShellInterrupt)) throw err;
      } finally {
        if (wasPrivileged !== privileged) notifyPrompt();
      }
    },

    complete(line: string): Completion {
      const at = wordsAt(line);
      if (!at) return { candidates: [] };
      const matches = at.words.map(([word]) => word).filter((word) => word.startsWith(at.partial));
      if (matches.length === 0) return { candidates: [] };
      if (matches.length === 1) return { line: `${at.head}${matches[0]} `, candidates: matches };
      const prefix = commonPrefix(matches);
      return prefix.length > at.partial.length ? { line: at.head + prefix, candidates: matches } : { candidates: matches };
    },

    contextHelp(line: string): string | null {
      const at = wordsAt(line);
      if (!at) {
        // A complete keyword command: nothing more to type. Free text (echo …): "?" is a character.
        const command = byName.get(line.trim().split(/\s+/)[0] ?? '');
        return command?.args && /\s$/.test(line) ? '  <cr>' : null;
      }
      const matches = at.words.filter(([word]) => word.startsWith(at.partial));
      if (matches.length === 0) return '% Unrecognized command';
      return describeWords(matches, columns).join('\n');
    },

    interrupt() {
      interrupted = true;
      wake?.();
    },

    onPromptChange(listener: () => void) {
      promptListeners.add(listener);
      return () => {
        promptListeners.delete(listener);
      };
    },

    dispose() {
      interrupted = true;
      wake?.();
      promptListeners.clear();
    },
  };
}
