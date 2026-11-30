/**
 * The shell engine: expansion, pipelines, redirections, command dispatch, history, user stack, interrupts.
 * `LinuxShell` is session-independent (login, prompt and completion live in session.ts), so `runHostCommand`
 * and tests can drive it directly.
 */
import { ShellInterrupt, type ShellIO, type TextStyle } from '@/shell/types';
import { parseLine, ParseError, type ListItem, type SimpleCommand, type Word } from './parser';
import { getCommand, getFilesystemPort } from './registry';
import { createOsApi, findUser } from './state';
import type { CommandContext, ExecOptions, HostAdapter, LinuxCommand, LinuxUser, OsApi, ShellHandle, Writer } from './types';
import { commandHelpText } from './helptext';

const HISTORY_LIMIT = 1000;

export function terminalWriter(io: ShellIO, defaultStyle?: TextStyle): Writer {
  return {
    write: (t, s) => io.write(t, s ?? defaultStyle),
    print: (t = '', s) => io.print(t, s ?? defaultStyle),
  };
}

export function bufferWriter(): Writer & { text(): string } {
  let buf = '';
  return {
    write: (t) => {
      buf += t;
    },
    print: (t = '') => {
      buf += `${t}\n`;
    },
    text: () => buf,
  };
}

const nullWriter: Writer = { write: () => undefined, print: () => undefined };

interface RunEnv {
  io: ShellIO;
  stdin: string | null;
  stdout: Writer;
  stderr: Writer;
  interactive: boolean;
}

interface Frame {
  user: string;
  loginShell: boolean;
  cwd: string;
}

export interface ShellOptions {
  /** User name of the first shell of the session. */
  user: string;
  /** Record commands in the per-user history. */
  recordHistory?: boolean;
  /** stdout is a terminal (affects `interactive`). */
  interactive?: boolean;
}

function rootFallback(): LinuxUser {
  return { name: 'root', uid: 0, gid: 0, home: '/root', shell: '/bin/bash', gecos: 'root', groups: [] };
}

export class LinuxShell {
  readonly os: OsApi;
  private vars = new Map<string, string>();
  private exported = new Set<string>();
  private frames: Frame[];
  private lastStatus = 0;
  private controller: AbortController | null = null;
  private interruptHandlers: (() => void)[] = [];
  private exitFlag = false;
  private env0: RunEnv | null = null;
  private readonly recordHistory: boolean;
  private readonly interactive: boolean;

  constructor(
    readonly adapter: HostAdapter,
    options: ShellOptions,
  ) {
    this.os = createOsApi(adapter);
    this.recordHistory = options.recordHistory ?? true;
    this.interactive = options.interactive ?? true;
    const user = this.findUser(options.user) ?? rootFallback();
    this.frames = [{ user: user.name, loginShell: true, cwd: user.home }];
    for (const [k, v] of Object.entries(this.os.get().env)) {
      this.vars.set(k, v);
      this.exported.add(k);
    }
    this.syncUserVars(user);
  }

  // ───────────── users and state
  private findUser(name: string): LinuxUser | undefined {
    return findUser(this.os.get(), name);
  }
  currentUser(): LinuxUser {
    const name = this.frames[this.frames.length - 1].user;
    return this.findUser(name) ?? rootFallback();
  }
  private syncUserVars(user: LinuxUser): void {
    for (const [k, v] of [['USER', user.name], ['LOGNAME', user.name], ['HOME', user.home], ['SHELL', user.shell]] as const) {
      this.vars.set(k, v);
      this.exported.add(k);
    }
  }
  /** True after `exit`/`logout` asked to leave the innermost shell; the session consumes it. */
  consumeExit(): { levelsLeft: number; loginShell: boolean } | null {
    if (!this.exitFlag) return null;
    this.exitFlag = false;
    const frame = this.frames[this.frames.length - 1];
    if (this.frames.length > 1) {
      this.frames.pop();
      const user = this.currentUser();
      this.syncUserVars(user);
      return { levelsLeft: this.frames.length, loginShell: frame.loginShell };
    }
    return { levelsLeft: 0, loginShell: true };
  }
  cwdPath(): string {
    return this.frames[this.frames.length - 1].cwd;
  }
  /** `~`-abbreviated working directory for the prompt. */
  promptPath(): string {
    const home = this.currentUser().home;
    const cwd = this.cwdPath();
    if (cwd === home) return '~';
    if (cwd.startsWith(`${home}/`)) return `~${cwd.slice(home.length)}`;
    return cwd;
  }
  hostname(): string {
    return this.adapter.device().config.hostname;
  }

  // ───────────── variables
  getVar(name: string): string | undefined {
    switch (name) {
      case '?': return String(this.lastStatus);
      case '$': return '1337';
      case '0': return 'bash';
      case '#': return '0';
      case 'HOSTNAME': return this.hostname();
      case 'PWD': return this.cwdPath();
      case 'UID': case 'EUID': return String(this.currentUser().uid);
      default: return this.vars.get(name);
    }
  }
  private exportedEnv(extra?: Record<string, string>): Record<string, string> {
    const env: Record<string, string> = {};
    for (const n of this.exported) {
      const v = this.getVar(n);
      if (v !== undefined) env[n] = v;
    }
    env.PWD = this.cwdPath();
    return { ...env, ...extra };
  }

  // ───────────── handle given to commands
  handle(runEnv?: RunEnv): ShellHandle {
    const run = (): RunEnv => runEnv ?? this.env0!;
    return {
      getVar: (n) => this.getVar(n),
      setVar: (n, v, exported) => {
        this.vars.set(n, v);
        if (exported) this.exported.add(n);
      },
      unsetVar: (n) => {
        this.vars.delete(n);
        this.exported.delete(n);
      },
      exportedNames: () => [...this.exported].sort(),
      markExported: (n) => {
        this.exported.add(n);
      },
      cwd: () => this.cwdPath(),
      setCwd: (p) => {
        this.frames[this.frames.length - 1].cwd = p;
      },
      history: () => this.os.get().history[this.currentUser().name] ?? [],
      clearHistory: () => {
        const name = this.currentUser().name;
        this.os.update((s) => {
          s.history[name] = [];
        });
      },
      execArgv: (argv, options) => this.runArgv(argv, run(), options),
      execLine: (line, options) => this.runLineIn(line, run(), options),
      pushUser: (user, opts) => {
        this.frames.push({ user: user.name, loginShell: !!opts?.cwd, cwd: opts?.cwd ?? this.cwdPath() });
        this.syncUserVars(user);
      },
      requestExit: () => {
        this.exitFlag = true;
      },
      onInterrupt: (handler) => {
        this.interruptHandlers.push(handler);
        return () => {
          const i = this.interruptHandlers.lastIndexOf(handler);
          if (i >= 0) this.interruptHandlers.splice(i, 1);
        };
      },
    };
  }

  // ───────────── entry points
  /** Ctrl+C. */
  interrupt(): void {
    const handler = this.interruptHandlers[this.interruptHandlers.length - 1];
    if (handler) handler();
    else this.controller?.abort();
  }

  /** Runs one typed line (history expansion, history recording, `$?`). Resolves with the exit status. */
  async run(rawLine: string, io: ShellIO, opts: { stdout?: Writer; stderr?: Writer; stdin?: string | null } = {}): Promise<number> {
    let line = rawLine.replace(/\r?\n$/, '');
    if (line.trim() === '') return this.lastStatus;
    const stdout = opts.stdout ?? terminalWriter(io);
    const stderr = opts.stderr ?? terminalWriter(io, 'error');
    if (this.interactive) {
      const expanded = this.expandHistory(line);
      if (expanded === null) {
        stderr.print(`bash: ${line.trim().split(/\s+/)[0]}: event not found`);
        this.lastStatus = 1;
        return 1;
      }
      if (expanded !== line) {
        io.print(expanded);
        line = expanded;
      }
    }
    if (this.recordHistory && !rawLine.startsWith(' ')) this.record(line);
    const run: RunEnv = { io, stdin: opts.stdin ?? null, stdout, stderr, interactive: this.interactive && !opts.stdout };
    this.env0 = run;
    this.controller = new AbortController();
    let status: number;
    try {
      status = await this.runLineIn(line, run);
    } catch (e) {
      if (e instanceof ShellInterrupt) status = 130;
      else throw e;
    } finally {
      this.controller = null;
      this.interruptHandlers = [];
    }
    this.lastStatus = status;
    return status;
  }

  private record(line: string): void {
    const name = this.currentUser().name;
    const hist = this.os.get().history[name] ?? [];
    if (hist[hist.length - 1] === line) return;
    this.os.update((s) => {
      const list = (s.history[name] ??= []);
      list.push(line);
      if (list.length > HISTORY_LIMIT) list.splice(0, list.length - HISTORY_LIMIT);
    });
  }

  private expandHistory(line: string): string | null {
    if (!line.includes('!')) return line;
    const hist = this.os.get().history[this.currentUser().name] ?? [];
    let failed = false;
    const out = line.replace(/!(!|-?\d+|[A-Za-z][\w./-]*)/g, (m, ref: string, offset: number) => {
      if (line[offset - 1] === "'" || line[offset - 1] === '\\') return m;
      if (ref === '!') {
        if (!hist.length) failed = true;
        return hist[hist.length - 1] ?? '';
      }
      if (/^-?\d+$/.test(ref)) {
        const n = Number(ref);
        const entry = n < 0 ? hist[hist.length + n] : hist[n - 1];
        if (entry === undefined) failed = true;
        return entry ?? '';
      }
      const found = [...hist].reverse().find((h) => h.startsWith(ref));
      if (found === undefined) failed = true;
      return found ?? '';
    });
    return failed ? null : out;
  }

  // ───────────── execution
  private async runLineIn(line: string, run: RunEnv, options?: ExecOptions): Promise<number> {
    let items: ListItem[];
    try {
      items = parseLine(line);
    } catch (e) {
      if (e instanceof ParseError) {
        run.stderr.print(`bash: ${e.message}`);
        return 2;
      }
      throw e;
    }
    const env: RunEnv = { ...run, stdin: options?.stdin !== undefined ? options.stdin : run.stdin, stdout: options?.stdout ?? run.stdout, stderr: options?.stderr ?? run.stderr };
    let status = this.lastStatus;
    let skip: '&&' | '||' | null = null;
    for (const item of items) {
      const should = skip === null || (skip === '&&' ? status === 0 : status !== 0);
      if (should) {
        status = await this.runPipeline(item, env, options);
        this.lastStatus = status;
      }
      // `a && b || c`: a skipped command keeps the previous status, so the connector rule still applies.
      skip = item.next === '&&' || item.next === '||' ? item.next : null;
      if (this.exitFlag) break;
    }
    return status;
  }

  private async runPipeline(item: ListItem, run: RunEnv, options?: ExecOptions): Promise<number> {
    const cmds = item.pipeline.commands;
    let input = run.stdin;
    let status = 0;
    for (let i = 0; i < cmds.length; i++) {
      const last = i === cmds.length - 1;
      const out = last ? run.stdout : bufferWriter();
      status = await this.runSimple(cmds[i], { ...run, stdin: input, stdout: out, interactive: run.interactive && last }, options);
      if (!last) input = (out as ReturnType<typeof bufferWriter>).text();
    }
    return status;
  }

  private async runSimple(cmd: SimpleCommand, run: RunEnv, options?: ExecOptions): Promise<number> {
    // assignments
    const assigns: Record<string, string> = {};
    for (const a of cmd.assigns) assigns[a.name] = (await this.expandWord(a.value, run, { split: false })).join('');
    // argv
    const argv: string[] = [];
    for (const w of cmd.words) argv.push(...(await this.expandWord(w, run, { split: true })));
    // redirections
    const red = await this.applyRedirects(cmd, run);
    if (red.error) {
      run.stderr.print(red.error);
      return 1;
    }
    if (argv.length === 0) {
      for (const [k, v] of Object.entries(assigns)) this.vars.set(k, v);
      return await red.finish(0);
    }
    const status = await this.runArgv(argv, { ...run, stdin: red.stdin, stdout: red.stdout, stderr: red.stderr }, { ...options, env: { ...options?.env, ...assigns } });
    return await red.finish(status);
  }

  private async applyRedirects(
    cmd: SimpleCommand,
    run: RunEnv,
  ): Promise<{ stdin: string | null; stdout: Writer; stderr: Writer; error?: string; finish(status: number): Promise<number> }> {
    let stdin = run.stdin;
    let stdout = run.stdout;
    let stderr = run.stderr;
    const sinks: { path: string; buf: ReturnType<typeof bufferWriter>; append: boolean }[] = [];
    const none = { stdin, stdout, stderr, finish: async (s: number) => s };
    for (const r of cmd.redirs) {
      if (r.mode === 'dup') {
        const src = r.dupTo === 1 ? stdout : stderr;
        if (r.fd === 2) stderr = src;
        else if (r.fd === 1) stdout = src;
        continue;
      }
      const path = (await this.expandWord(r.target!, run, { split: false })).join('');
      if (r.mode === '<') {
        if (path === '/dev/null') {
          stdin = '';
          continue;
        }
        const port = getFilesystemPort();
        if (!port) return { ...none, error: `bash: ${path}: lectura de archivos no disponible todavía (llega con el sistema de archivos)` };
        const res = port.readFile(this.callerOf(run), path);
        if (!res.ok) return { ...none, error: `bash: ${path}: ${res.error}` };
        stdin = res.content;
        continue;
      }
      let writer: Writer;
      if (path === '/dev/null') writer = nullWriter;
      else if (path === '/dev/stdout') writer = stdout;
      else if (path === '/dev/stderr') writer = stderr;
      else {
        if (!getFilesystemPort()) return { ...none, error: `bash: ${path}: redirección a archivos no disponible todavía (llega con el sistema de archivos)` };
        const buf = bufferWriter();
        sinks.push({ path, buf, append: r.mode === '>>' });
        writer = buf;
      }
      if (r.fd === 'both') {
        stdout = writer;
        stderr = writer;
      } else if (r.fd === 2) stderr = writer;
      else stdout = writer;
    }
    return {
      stdin,
      stdout,
      stderr,
      finish: async (status: number) => {
        const port = getFilesystemPort();
        for (const s of sinks) {
          const res = port!.writeFile(this.callerOf(run), s.path, s.buf.text(), { append: s.append });
          if (!res.ok) {
            run.stderr.print(`bash: ${s.path}: ${res.error}`);
            return 1;
          }
        }
        return status;
      },
    };
  }

  private callerOf(run: RunEnv): Pick<CommandContext, 'user' | 'isRoot' | 'os' | 'host' | 'shell'> {
    const user = this.currentUser();
    return { user, isRoot: user.uid === 0, os: this.os, host: this.adapter, shell: this.handle(run) };
  }

  /** Dispatches an expanded command. */
  private async runArgv(argv: string[], run: RunEnv, options?: ExecOptions): Promise<number> {
    const env: RunEnv = { ...run, stdin: options?.stdin !== undefined ? options.stdin : run.stdin, stdout: options?.stdout ?? run.stdout, stderr: options?.stderr ?? run.stderr };
    const name = argv[0];
    const base = name.includes('/') ? name.slice(name.lastIndexOf('/') + 1) : name;
    const command: LinuxCommand | undefined = getCommand(base);
    if (!command || (name.includes('/') && !this.isKnownPath(name, command))) {
      if (name.includes('/')) env.stderr.print(`bash: ${name}: No such file or directory`);
      else env.stderr.print(`bash: ${name}: command not found`);
      return 127;
    }
    const user = options?.user ?? this.currentUser();
    const isRoot = user.uid === 0;
    if (command.needsRoot && !isRoot) {
      const spec = typeof command.needsRoot === 'object' ? command.needsRoot : { message: `${command.name}: Permission denied` };
      env.stderr.print(spec.message);
      return spec.exitCode ?? 1;
    }
    if (argv[1] === '--help' && command.help) {
      env.stdout.print(commandHelpText(command));
      return 0;
    }
    const ctx: CommandContext = {
      argv,
      stdin: env.stdin,
      stdout: env.stdout,
      stderr: env.stderr,
      io: env.io,
      user,
      isRoot,
      env: this.exportedEnv(options?.env),
      os: this.os,
      host: this.adapter,
      signal: (this.controller ?? new AbortController()).signal,
      shell: this.handle(env),
      interactive: env.interactive,
    };
    try {
      const code = await command.run(ctx);
      return typeof code === 'number' ? code : 0;
    } catch (e) {
      if (e instanceof ShellInterrupt) {
        env.stderr.write('^C\n');
        return 130;
      }
      throw e;
    }
  }

  private isKnownPath(path: string, command: LinuxCommand): boolean {
    const dir = path.slice(0, path.lastIndexOf('/')) || '/';
    const own = command.path ?? '/usr/bin';
    return dir === own || ['/bin', '/usr/bin', '/sbin', '/usr/sbin', '/usr/local/bin'].includes(dir);
  }

  // ───────────── expansion
  /** Expands one word into fields (variables, `$(…)`, `~`, splitting of unquoted results, globs). */
  private async expandWord(word: Word, run: RunEnv, opts: { split: boolean }): Promise<string[]> {
    interface Seg {
      text: string;
      quoted: boolean;
    }
    const fields: Seg[][] = [];
    let cur: Seg[] = [];
    const pushField = (): void => {
      if (cur.length > 0) fields.push(cur);
      cur = [];
    };
    const addUnquoted = (value: string): void => {
      if (!opts.split) {
        if (value !== '') cur.push({ text: value, quoted: true });
        return;
      }
      const pieces = value.split(/[ \t\n]+/);
      pieces.forEach((piece, idx) => {
        if (idx > 0) pushField();
        if (piece !== '') cur.push({ text: piece, quoted: false });
      });
    };

    for (let pi = 0; pi < word.parts.length; pi++) {
      const part = word.parts[pi];
      if (part.quote === 'single') {
        cur.push({ text: part.text, quoted: true });
        continue;
      }
      const quoted = part.quote === 'double';
      const text = part.text;
      let lit = '';
      const flushLit = (): void => {
        if (lit !== '') {
          cur.push({ text: lit, quoted: true });
          lit = '';
        }
      };
      const emit = (value: string): void => {
        if (quoted) lit += value;
        else {
          flushLit();
          addUnquoted(value);
        }
      };
      let i = 0;
      if (!quoted && pi === 0 && text.startsWith('~') && (text.length === 1 || text[1] === '/' || /^~[A-Za-z_][\w-]*(\/|$)/.test(text))) {
        const m = /^~([A-Za-z_][\w-]*)?/.exec(text)!;
        const user = m[1] ? this.findUser(m[1]) : this.currentUser();
        if (user && (m[1] || this.getVar('HOME') !== undefined)) {
          lit += m[1] ? user.home : (this.getVar('HOME') ?? user.home);
          i = m[0].length;
        }
      }
      while (i < text.length) {
        const c = text[i];
        if (c === '\\' && quoted && (text[i + 1] === '$' || text[i + 1] === '`')) {
          lit += text[i + 1];
          i += 2;
          continue;
        }
        if (c !== '$') {
          lit += c;
          i++;
          continue;
        }
        const next = text[i + 1];
        if (next === '(') {
          let depth = 0;
          let j = i + 1;
          for (; j < text.length; j++) {
            if (text[j] === '(') depth++;
            else if (text[j] === ')' && --depth === 0) break;
          }
          const inner = text.slice(i + 2, j);
          const buf = bufferWriter();
          const saved = this.lastStatus;
          await this.runLineIn(inner, { ...run, stdout: buf, interactive: false });
          this.lastStatus = saved;
          emit(buf.text().replace(/\n+$/, ''));
          i = j + 1;
        } else if (next === '{') {
          const end = text.indexOf('}', i + 2);
          if (end < 0) {
            lit += '$';
            i++;
            continue;
          }
          emit(this.expandBraced(text.slice(i + 2, end)));
          i = end + 1;
        } else if (next !== undefined && /[A-Za-z_]/.test(next)) {
          const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i + 1))!;
          emit(this.getVar(m[0]) ?? '');
          i += 1 + m[0].length;
        } else if (next !== undefined && /[?$#0-9@*!-]/.test(next)) {
          emit(/[0-9]/.test(next) && next !== '0' ? '' : (this.getVar(next) ?? ''));
          i += 2;
        } else {
          lit += '$';
          i++;
        }
      }
      flushLit();
      if (quoted && text === '' && part.text === '') cur.push({ text: '', quoted: true });
    }
    pushField();

    const out: string[] = [];
    const port = getFilesystemPort();
    for (const f of fields) {
      const joined = f.map((s) => s.text).join('');
      const hasGlob = opts.split && f.some((s) => !s.quoted && /[*?[]/.test(s.text));
      if (hasGlob && port?.expandGlob) {
        const matches = port.expandGlob(this.handle(run), joined);
        if (matches.length > 0) {
          out.push(...matches);
          continue;
        }
      }
      out.push(joined);
    }
    return out;
  }

  private expandBraced(expr: string): string {
    if (expr.startsWith('#')) return String((this.getVar(expr.slice(1)) ?? '').length);
    const m = /^([A-Za-z_][A-Za-z0-9_]*|[?$#0-9])(?::?([-=+?])(.*))?$/.exec(expr);
    if (!m) return '';
    const value = this.getVar(m[1]);
    const colon = expr.includes(':');
    const unset = value === undefined || (colon && value === '');
    switch (m[2]) {
      case '-': return unset ? (m[3] ?? '') : (value ?? '');
      case '=':
        if (unset) this.vars.set(m[1], m[3] ?? '');
        return unset ? (m[3] ?? '') : (value ?? '');
      case '+': return unset ? '' : (m[3] ?? '');
      default: return value ?? '';
    }
  }
}
