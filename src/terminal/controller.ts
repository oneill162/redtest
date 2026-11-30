import { ShellInterrupt } from '@/shell/types';
import type { ShellIO, ShellSession, TextStyle } from '@/shell/types';
import { ScrollBuffer } from './buffer';
import { History } from './history';
import { applyCandidate, formatColumns, splitPaste } from './text';

/**
 * `idle`    → the prompt is shown and a command can be typed.
 * `running` → a command is executing; input is locked (only Ctrl+C works).
 * `reading` → the running command is waiting on `io.readLine`.
 */
export type TerminalMode = 'idle' | 'running' | 'reading';

export interface ReadRequest {
  readonly prompt: string;
  readonly mask: boolean;
}

export interface EditorRequest {
  readonly id: number;
  readonly title: string;
  readonly content: string;
  readonly readOnly: boolean;
}

interface PendingRead extends ReadRequest {
  readonly run: Run;
  resolve(value: string): void;
  reject(reason: unknown): void;
}

interface PendingEditor extends EditorRequest {
  readonly run: Run;
  resolve(value: string | null): void;
}

interface Run {
  readonly line: string;
  done: boolean;
  /** Timestamps of the Ctrl+C presses the command has not reacted to yet. */
  interrupts: number[];
  onDone?: () => void;
}

interface QueuedLine {
  readonly line: string;
  /** Type the text into the input without submitting it (unterminated tail of a paste). */
  readonly fill?: boolean;
  readonly done?: () => void;
}

const FALLBACK_PROMPT = '> ';
const DEFAULT_COLUMNS = 80;
/**
 * Escape hatch for a command that ignores Ctrl+C: the prompt is forced back on the third press,
 * provided the command already had this long to react to the first one.
 */
const FORCE_PRESSES = 3;
const FORCE_GRACE_MS = 1500;

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

function isInterrupt(err: unknown): boolean {
  return err instanceof ShellInterrupt || (err instanceof Error && err.name === 'ShellInterrupt');
}

type Frame = (cb: () => void) => void;

const nextFrame: Frame = (cb) => {
  if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && !document.hidden) {
    requestAnimationFrame(() => cb());
  } else {
    setTimeout(cb, 16);
  }
};

/**
 * All terminal behaviour for one ShellSession, independent of React: scrollback, history, the
 * command/readLine state machine, type-ahead queue (multi-line paste), completion and help.
 * The <Terminal> component is a view over this object (`subscribe` + `getVersion`).
 */
export class TerminalController {
  readonly session: ShellSession;
  readonly buffer = new ScrollBuffer();
  readonly history = new History();

  /** Current content of the input line. */
  input = '';
  /** Caret position the view must apply after a programmatic change of `input` (null = leave it). */
  caret: number | null = null;
  mode: TerminalMode = 'idle';
  prompt = FALLBACK_PROMPT;
  read: ReadRequest | null = null;
  editor: EditorRequest | null = null;
  columns = DEFAULT_COLUMNS;

  private version = 0;
  private dirty = false;
  private scheduled = false;
  private readonly listeners = new Set<() => void>();
  private readonly commandListeners = new Set<(line: string) => void>();

  private current: Run | null = null;
  private pendingRead: PendingRead | null = null;
  private readonly readQueue: PendingRead[] = [];
  private pendingEditor: PendingEditor | null = null;
  private editorSeq = 0;
  private queue: QueuedLine[] = [];
  private pumping = false;

  private attachments = 0;
  private bannerShown = false;
  private unsubscribePrompt: (() => void) | null = null;

  constructor(session: ShellSession) {
    this.session = session;
    this.refreshPrompt();
  }

  // ── store ────────────────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  /** Notify right now (state the user is interacting with). */
  private emit(): void {
    this.dirty = false;
    this.version++;
    for (const listener of [...this.listeners]) listener();
  }

  /** Notify at most once per frame (shell output can arrive thousands of times per frame). */
  private emitSoon(): void {
    this.dirty = true;
    if (this.scheduled) return;
    this.scheduled = true;
    nextFrame(() => {
      this.scheduled = false;
      if (this.dirty) this.emit();
    });
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  /**
   * A view started showing this session. Prints the banner the first time and follows prompt
   * changes while at least one view is attached. Returns the detach function.
   */
  attach(): () => void {
    this.attachments++;
    let changed = false;
    if (this.attachments === 1 && this.session.onPromptChange) {
      try {
        this.unsubscribePrompt = this.session.onPromptChange(() => this.onPromptChanged());
      } catch {
        this.unsubscribePrompt = null;
      }
    }
    if (!this.bannerShown) {
      this.bannerShown = true;
      let banner: string | null | undefined = null;
      try {
        banner = this.session.getBanner?.();
      } catch {
        banner = null;
      }
      if (banner) {
        this.buffer.closeLine();
        this.buffer.write(banner.endsWith('\n') ? banner : `${banner}\n`);
        changed = true;
      }
    }
    if (this.refreshPrompt()) changed = true;
    if (changed) this.emit();
    let detached = false;
    return () => {
      if (detached) return;
      detached = true;
      this.attachments--;
      if (this.attachments === 0 && this.unsubscribePrompt) {
        const unsubscribe = this.unsubscribePrompt;
        this.unsubscribePrompt = null;
        try {
          unsubscribe();
        } catch {
          /* a faulty shell must not break unmounting */
        }
      }
    };
  }

  /** Called after every command that was executed (not for empty lines nor readLine answers). */
  onCommand(listener: (line: string) => void): () => void {
    this.commandListeners.add(listener);
    return () => {
      this.commandListeners.delete(listener);
    };
  }

  setColumns(columns: number): void {
    if (Number.isFinite(columns) && columns > 0) this.columns = Math.floor(columns);
  }

  private refreshPrompt(): boolean {
    let prompt: string;
    try {
      prompt = String(this.session.getPrompt() ?? '');
    } catch {
      prompt = FALLBACK_PROMPT;
    }
    if (prompt === this.prompt) return false;
    this.prompt = prompt;
    return true;
  }

  private onPromptChanged(): void {
    if (this.refreshPrompt() && this.mode === 'idle') this.emit();
  }

  // ── input line ───────────────────────────────────────────────────────────

  /** The user edited the input. Ignored while a command runs and is not reading. */
  setInput(value: string): void {
    if (this.mode === 'running') return;
    const clean = value.replace(/[\r\n]+/g, ' ');
    if (clean === this.input) return;
    this.input = clean;
    this.emit();
  }

  /** Insert text at `caret` (helper keys). */
  insert(text: string, caret: number, selectionEnd = caret): void {
    if (this.mode === 'running') return;
    const start = Math.max(0, Math.min(caret, this.input.length));
    const end = Math.max(start, Math.min(selectionEnd, this.input.length));
    this.input = this.input.slice(0, start) + text + this.input.slice(end);
    this.caret = start + text.length;
    this.emit();
  }

  /** Programmatic edit of the line with an explicit caret (Ctrl+U, Ctrl+K…). */
  edit(value: string, caret: number): void {
    if (this.mode === 'running') return;
    this.input = value;
    this.caret = Math.max(0, Math.min(caret, value.length));
    this.emit();
  }

  /** The view applied `caret`. */
  consumeCaret(): number | null {
    const caret = this.caret;
    this.caret = null;
    return caret;
  }

  /** Enter. */
  submit(): void {
    if (this.mode === 'running') return;
    const line = this.input;
    this.input = '';
    this.caret = null;
    if (this.mode === 'reading') {
      this.answerRead(line);
      return;
    }
    this.queue.push({ line });
    this.pump();
  }

  /**
   * Feed complete lines as if they were typed one after another (multi-line paste). Each one waits
   * for the previous command to finish; a command waiting on readLine consumes the next line.
   */
  enqueue(lines: readonly string[]): void {
    for (const line of lines) this.queue.push({ line });
    this.pump();
  }

  /**
   * Paste at the caret. Single-line text is inserted; text with line breaks is typed line by line,
   * each complete line submitted in order, and whatever follows the last line break stays in the input.
   */
  paste(text: string, caret: number, selectionEnd = caret): void {
    if (this.mode === 'running') return;
    const { lines, rest } = splitPaste(text);
    if (lines.length === 0) {
      if (rest !== '') this.insert(rest, caret, selectionEnd);
      return;
    }
    const start = Math.max(0, Math.min(caret, this.input.length));
    const end = Math.max(start, Math.min(selectionEnd, this.input.length));
    lines[0] = this.input.slice(0, start) + lines[0]! + this.input.slice(end);
    this.input = '';
    this.caret = null;
    for (const line of lines) this.queue.push({ line });
    if (rest !== '') this.queue.push({ line: rest, fill: true });
    this.emit();
    this.pump();
  }

  /** Type and execute `line` as the user would. Resolves when the command has finished. */
  run(line: string): Promise<void> {
    return new Promise<void>((resolve) => {
      this.queue.push({ line: line.replace(/[\r\n]+/g, ' '), done: resolve });
      this.pump();
    });
  }

  historyPrev(): void {
    if (this.mode !== 'idle') return;
    const entry = this.history.prev(this.input);
    if (entry === null) return;
    this.edit(entry, entry.length);
  }

  historyNext(): void {
    if (this.mode !== 'idle') return;
    const entry = this.history.next();
    if (entry === null) return;
    this.edit(entry, entry.length);
  }

  // ── completion and help ──────────────────────────────────────────────────

  /** Tab. `caret` is the caret position in the input. */
  complete(caret = this.input.length): void {
    if (this.mode !== 'idle' || !this.session.complete) return;
    const before = this.input.slice(0, caret);
    const after = this.input.slice(caret);
    let line: string | undefined;
    let candidates: string[] = [];
    try {
      const result = this.session.complete(before);
      if (result) {
        line = typeof result.line === 'string' ? result.line : undefined;
        candidates = Array.isArray(result.candidates) ? result.candidates.map(String) : [];
      }
    } catch {
      return;
    }
    if (line === undefined && candidates.length === 1) {
      line = applyCandidate(before, candidates[0]!) ?? undefined;
      if (line !== undefined) candidates = [];
    }
    const shouldList = candidates.length > 1 || (candidates.length === 1 && line === undefined);
    if (shouldList) {
      // Like bash: the line is echoed, the options are listed under it and the line stays in the input.
      this.echo(this.prompt, this.input);
      this.buffer.write(`${formatColumns(candidates, this.columns).join('\n')}\n`);
    }
    if (line !== undefined && line !== before) {
      this.input = line + after;
      this.caret = line.length;
    } else if (!shouldList) {
      return;
    }
    this.emit();
  }

  /**
   * "?" typed. Returns true when the shell answered with inline help (the "?" must not be inserted),
   * false when "?" is just a character here.
   */
  help(caret = this.input.length): boolean {
    if (this.mode !== 'idle' || !this.session.instantHelp || !this.session.contextHelp) return false;
    const before = this.input.slice(0, caret);
    let text: string | null;
    try {
      text = this.session.contextHelp(before);
    } catch {
      return false;
    }
    if (text === null || text === undefined) return false;
    this.echo(this.prompt, `${before}?`);
    if (text !== '') this.buffer.write(text.endsWith('\n') ? text : `${text}\n`);
    this.caret = before.length; // the line stays as it was, caret where the "?" was typed
    this.emit();
    return true;
  }

  // ── control keys ─────────────────────────────────────────────────────────

  /** Ctrl+C. */
  interrupt(): void {
    this.flushQueue();
    if (this.mode === 'idle') {
      this.echo(this.prompt, `${this.input}^C`);
      this.input = '';
      this.caret = null;
      this.history.reset();
      this.emit();
      return;
    }
    const run = this.current;
    if (!run) return;
    const now = Date.now();
    run.interrupts.push(now);
    const force = run.interrupts.length >= FORCE_PRESSES && now - run.interrupts[0]! >= FORCE_GRACE_MS;

    const read = this.pendingRead;
    if (read) {
      this.pendingRead = null;
      this.read = null;
      this.mode = 'running';
      this.input = '';
      this.buffer.write(`${read.prompt}^C`);
      this.buffer.softBreak();
      const queued = this.readQueue.splice(0);
      this.emit();
      read.reject(new ShellInterrupt());
      for (const other of queued) other.reject(new ShellInterrupt());
    } else {
      this.buffer.write('^C');
      this.buffer.softBreak();
      this.emit();
      if (!force) {
        try {
          this.session.interrupt?.();
        } catch {
          /* ignore: the shell stays responsible for stopping */
        }
      }
    }
    if (force && !run.done) {
      this.buffer.closeLine();
      this.buffer.write('Comando abandonado: no respondió a Ctrl+C.\n', 'dim');
      this.finish(run);
    }
  }

  /** Ctrl+L / handle.clear(). */
  clearScreen(): void {
    this.buffer.clear();
    this.emit();
  }

  /** Print a line into the scrollback from outside the shell (guided labs, hints). */
  print(text: string, style: TextStyle = 'normal'): void {
    this.buffer.closeLine();
    this.buffer.write(`${text}\n`, style);
    this.emitSoon();
  }

  /** Close the editor overlay with the saved content, or null when cancelled. */
  closeEditor(result: string | null): void {
    const pending = this.pendingEditor;
    if (!pending) return;
    this.pendingEditor = null;
    this.editor = null;
    this.emit();
    pending.resolve(result);
  }

  // ── command execution ────────────────────────────────────────────────────

  private echo(prompt: string, text: string): void {
    this.buffer.closeLine();
    this.buffer.writeLine([
      { text: prompt, style: 'prompt' },
      { text, style: 'input' },
    ]);
  }

  /** Drop pending type-ahead; whoever awaits those lines must not hang. */
  private flushQueue(): void {
    const dropped = this.queue;
    this.queue = [];
    for (const item of dropped) item.done?.();
  }

  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0) {
        if (this.mode === 'running') break; // `finish` or the next readLine pumps again
        const item = this.queue.shift()!;
        if (item.fill) {
          this.input += item.line;
          this.caret = this.input.length;
          this.emit();
        } else if (this.mode === 'idle') {
          this.start(item.line, item.done);
        } else {
          this.answerRead(item.line);
          item.done?.();
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private start(line: string, onDone?: () => void): void {
    this.echo(this.prompt, line);
    this.history.reset();
    if (line.trim() === '') {
      // Empty Enter: just a fresh prompt line.
      this.emit();
      onDone?.();
      return;
    }
    this.history.add(line);
    const run: Run = { line, done: false, interrupts: [], onDone };
    this.current = run;
    this.mode = 'running';
    this.emit();

    let result: Promise<void>;
    try {
      result = Promise.resolve(this.session.execute(line, this.createIO(run)));
    } catch (err) {
      result = Promise.reject(err);
    }
    result.then(
      () => this.finish(run),
      (err: unknown) => {
        if (!run.done && !isInterrupt(err)) {
          this.buffer.closeLine();
          this.buffer.write(`${describeError(err)}\n`, 'error');
        }
        this.finish(run);
      },
    );
  }

  private finish(run: Run): void {
    if (run.done) return;
    run.done = true;
    if (this.current === run) {
      this.current = null;
      const reads = this.readQueue.splice(0);
      if (this.pendingRead) reads.unshift(this.pendingRead);
      this.pendingRead = null;
      this.read = null;
      const editor = this.pendingEditor;
      this.pendingEditor = null;
      this.editor = null;
      this.buffer.closeLine();
      this.mode = 'idle';
      this.refreshPrompt();
      this.emit();
      for (const read of reads) read.reject(new ShellInterrupt());
      editor?.resolve(null);
    }
    for (const listener of [...this.commandListeners]) {
      try {
        listener(run.line);
      } catch (err) {
        console.error(err);
      }
    }
    run.onDone?.();
    this.pump();
  }

  private createIO(run: Run): ShellIO {
    const self = this;
    return {
      print(text = '', style = 'normal') {
        self.buffer.write(`${text}\n`, style);
        self.emitSoon();
      },
      write(text, style = 'normal') {
        self.buffer.write(text, style);
        self.emitSoon();
      },
      clear() {
        self.buffer.clear();
        self.emitSoon();
      },
      readLine(opts) {
        return self.requestRead(run, opts);
      },
      openEditor(opts) {
        return self.requestEditor(run, opts);
      },
      get columns() {
        return self.columns;
      },
    };
  }

  private requestRead(run: Run, opts?: { prompt?: string; mask?: boolean }): Promise<string> {
    if (run.done || this.current !== run) return Promise.reject(new ShellInterrupt());
    run.interrupts = []; // asking again is the command's reaction to any earlier Ctrl+C
    return new Promise<string>((resolve, reject) => {
      this.readQueue.push({ run, prompt: opts?.prompt ?? '', mask: opts?.mask === true, resolve, reject });
      this.nextRead();
    });
  }

  private nextRead(): void {
    if (this.pendingRead || this.readQueue.length === 0) return;
    const next = this.readQueue.shift()!;
    this.buffer.applyBreak(); // a prompt shown after "^C" goes on its own line
    this.pendingRead = next;
    this.read = { prompt: next.prompt, mask: next.mask };
    this.mode = 'reading';
    this.input = '';
    this.caret = null;
    this.emit();
    this.pump();
  }

  private answerRead(value: string): void {
    const read = this.pendingRead;
    if (!read) return;
    this.pendingRead = null;
    this.read = null;
    this.mode = this.current ? 'running' : 'idle';
    this.input = '';
    this.caret = null;
    // What was on screen becomes scrollback. Masked answers are never echoed nor stored.
    if (read.prompt !== '') this.buffer.write(read.prompt);
    if (!read.mask && value !== '') this.buffer.write(value, 'input');
    this.buffer.write('\n');
    this.emit();
    read.resolve(value);
    this.nextRead();
  }

  private requestEditor(
    run: Run,
    opts: { title: string; content: string; readOnly?: boolean },
  ): Promise<string | null> {
    if (run.done || this.current !== run) return Promise.resolve(null);
    return new Promise<string | null>((resolve) => {
      const previous = this.pendingEditor;
      this.pendingEditor = {
        run,
        id: ++this.editorSeq,
        title: String(opts.title ?? ''),
        content: String(opts.content ?? ''),
        readOnly: opts.readOnly === true,
        resolve,
      };
      const { id, title, content, readOnly } = this.pendingEditor;
      this.editor = { id, title, content, readOnly };
      this.emit();
      previous?.resolve(null);
    });
  }
}

const controllers = new WeakMap<ShellSession, TerminalController>();

/**
 * One controller per session object, kept for as long as the session itself is alive. That is what
 * lets a terminal switch between sessions (or be unmounted and mounted again) without losing each
 * session's scrollback, history or a command that is still running.
 */
export function getTerminalController(session: ShellSession): TerminalController {
  let controller = controllers.get(session);
  if (!controller) {
    controller = new TerminalController(session);
    controllers.set(session, controller);
  }
  return controller;
}
