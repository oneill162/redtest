import type { TextStyle } from '@/shell/types';

/** Styles a scrollback segment can have: the shell's TextStyle plus the two used for echoed input. */
export type SegmentStyle = TextStyle | 'prompt' | 'input';

export interface Segment {
  readonly text: string;
  readonly style: SegmentStyle;
}

/** Immutable line: a line that changes is replaced by a new object with the same `id`. */
export interface Line {
  readonly id: number;
  readonly segs: readonly Segment[];
}

export const MAX_LINES = 3000;
/** Extra lines tolerated before trimming, so trimming happens in batches instead of on every line. */
const TRIM_SLACK = 250;
/** An unterminated line longer than this is force-wrapped (a runaway `write()` loop must not build a 1 MB text node). */
const MAX_OPEN_LINE = 4000;

// CSI / OSC escape sequences and stray control characters a careless shell may emit.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function sanitize(text: string): string {
  if (text.indexOf('\u001b') >= 0) text = text.replace(ANSI, '');
  if (text.indexOf('\r') >= 0) text = text.replace(/\r\n/g, '\n');
  // "\r" is kept (handled as carriage return); everything else below 0x20 except \t and \n is dropped.
  return text.replace(CONTROL, '');
}

/**
 * Scrollback model. Mutable container of immutable lines, so React can memoize per line.
 * `version` changes on every mutation.
 */
export class ScrollBuffer {
  lines: Line[] = [];
  /** True when the last line has not been terminated by "\n" (progressive output). */
  open = false;
  version = 0;

  private nextId = 1;
  private openLength = 0;
  /** See `softBreak`. */
  private breakPending = false;
  private readonly maxLines: number;
  private readonly slack: number;

  constructor(maxLines = MAX_LINES, slack = TRIM_SLACK) {
    this.maxLines = Math.max(1, maxLines);
    this.slack = Math.max(0, slack);
  }

  /** The unterminated last line, if any. */
  get openLine(): Line | null {
    return this.open ? (this.lines[this.lines.length - 1] ?? null) : null;
  }

  /** Append text. "\n" terminates lines; text after the last "\n" stays as an open line. */
  write(text: string, style: SegmentStyle = 'normal'): void {
    const clean = sanitize(String(text));
    if (clean === '') return;
    if (this.breakPending) {
      this.breakPending = false;
      if (clean[0] !== '\n') this.closeLine();
    }
    const parts = clean.split('\n');
    const last = parts.length - 1;
    for (let i = 0; i <= last; i++) {
      let part = parts[i]!;
      if (i === last && part === '') break; // text ended with "\n": nothing left open
      const cr = part.lastIndexOf('\r');
      if (cr >= 0) {
        // Carriage return: restart the current line (progress bars, spinners).
        this.resetOpenLine();
        part = part.slice(cr + 1);
        if (part === '' && i === last) break;
      }
      this.append(part, style);
      if (i !== last) this.closeLine();
    }
    this.trim();
    this.version++;
  }

  /** Append one line made of several styled segments (used for echoed input). */
  writeLine(segs: readonly Segment[]): void {
    for (const seg of segs) this.write(seg.text.replace(/\n/g, ' '), seg.style);
    this.write('\n');
  }

  /**
   * Make whatever is written next start on a new line, unless it begins with "\n" itself (which
   * then just terminates the current line). Used after echoing "^C": shells differ in whether they
   * end the interrupted line themselves, and neither a glued line nor a blank one should result.
   */
  softBreak(): void {
    this.breakPending = this.open;
  }

  /** Carry out a pending soft break now (the next thing on screen is not buffer output). */
  applyBreak(): void {
    if (this.breakPending) this.closeLine();
  }

  /** Terminate the open line, if any. */
  closeLine(): void {
    this.breakPending = false;
    if (!this.open) return;
    this.open = false;
    this.openLength = 0;
    this.version++;
  }

  clear(): void {
    this.lines = [];
    this.breakPending = false;
    this.open = false;
    this.openLength = 0;
    this.version++;
  }

  /** Plain text of the whole scrollback (tests, debugging). */
  toText(): string {
    return this.lines.map(lineText).join('\n');
  }

  private resetOpenLine(): void {
    if (!this.open) return;
    const idx = this.lines.length - 1;
    this.lines[idx] = { id: this.lines[idx]!.id, segs: [] };
    this.openLength = 0;
  }

  private append(text: string, style: SegmentStyle): void {
    while (text.length > 0 && this.openLength + text.length > MAX_OPEN_LINE) {
      const room = Math.max(0, MAX_OPEN_LINE - this.openLength);
      this.appendRaw(text.slice(0, room), style);
      this.open = false;
      this.openLength = 0;
      text = text.slice(room);
    }
    this.appendRaw(text, style);
  }

  private appendRaw(text: string, style: SegmentStyle): void {
    if (!this.open) {
      this.lines.push({ id: this.nextId++, segs: text === '' ? [] : [{ text, style }] });
      this.open = true;
      this.openLength = text.length;
      return;
    }
    if (text === '') return;
    const idx = this.lines.length - 1;
    const line = this.lines[idx]!;
    const tail = line.segs[line.segs.length - 1];
    const segs =
      tail && tail.style === style
        ? [...line.segs.slice(0, -1), { text: tail.text + text, style }]
        : [...line.segs, { text, style }];
    this.lines[idx] = { id: line.id, segs };
    this.openLength += text.length;
  }

  private trim(): void {
    const excess = this.lines.length - this.maxLines;
    if (excess > this.slack) this.lines.splice(0, excess);
  }
}

export function lineText(line: Line): string {
  let out = '';
  for (const seg of line.segs) out += seg.text;
  return out;
}
