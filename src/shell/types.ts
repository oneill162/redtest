/**
 * Terminal ↔ shell contract (CONTRACT).
 *
 * A `ShellSession` is anything you can type commands into: an IOS-style CLI on a router,
 * a Linux shell on a server, a nested SSH session… The <Terminal> component (src/terminal)
 * renders any ShellSession and gives it a `ShellIO` to talk back.
 *
 * Owner: scaffold. Do not edit from feature modules.
 */

export type TextStyle = 'normal' | 'dim' | 'bold' | 'error' | 'warn' | 'success' | 'info';

/** Thrown (as a rejected promise) from `readLine` when the user presses Ctrl+C. */
export class ShellInterrupt extends Error {
  constructor() {
    super('interrupted');
    this.name = 'ShellInterrupt';
  }
}

export interface ShellIO {
  /** Append text followed by a newline. `text` may contain "\n". */
  print(text?: string, style?: TextStyle): void;
  /** Append text WITHOUT a trailing newline (progressive output such as "!!!!!"). */
  write(text: string, style?: TextStyle): void;
  clear(): void;
  /** Ask the user for a line (passwords, confirmations). Rejects with ShellInterrupt on Ctrl+C. */
  readLine(opts?: { prompt?: string; mask?: boolean }): Promise<string>;
  /** Open a simple full-screen text editor (nano/vi stand-in). Resolves with the new content, or null if cancelled. */
  openEditor(opts: { title: string; content: string; readOnly?: boolean }): Promise<string | null>;
  /** Current width in characters (shells may wrap/columnize with it). */
  readonly columns: number;
}

export interface Completion {
  /** If set, the terminal replaces the whole input line with this. */
  line?: string;
  /** If there are several options the terminal lists them. */
  candidates: string[];
}

export interface ShellSession {
  /** Prompt shown before the input line, e.g. "Router(config-if)#" or "root@srv01:~# ". */
  getPrompt(): string;
  /** Text printed when the terminal attaches (banner, MOTD, "Press RETURN to get started"). */
  getBanner?(): string | null;
  /**
   * Run one input line. Resolves when the command finished and the prompt may be shown again.
   * Long-running commands (ping) print progressively as the simulator's virtual clock advances.
   */
  execute(line: string, io: ShellIO): Promise<void>;
  /** Tab completion for the current input. */
  complete?(line: string): Completion;
  /**
   * IOS-style inline help. When `instantHelp` is true the terminal calls this as soon as "?"
   * is typed, prints the returned text and keeps the line (without the "?") in the input.
   */
  contextHelp?(line: string): string | null;
  readonly instantHelp?: boolean;
  /** Ctrl+C while a command is running. */
  interrupt?(): void;
  /**
   * True once the session has ended for good (logout/exit on a remote line, connection lost, device
   * powered off under a remote login). Whoever hosts the session (a proxying ssh/telnet client, the
   * terminal) checks it after each `execute` and detaches. Sessions that never end may omit it.
   */
  readonly closed?: boolean;
  /** Subscribe to prompt changes that happen outside `execute` (e.g. hostname changed elsewhere). */
  onPromptChange?(listener: () => void): () => void;
  dispose?(): void;
}
