/** Pure text helpers used by the terminal (no DOM). */

/**
 * Lay out `items` in columns like `ls` / bash completion: filled column by column, every column as
 * wide as the longest item plus a two-space gutter. Returns the lines to print.
 */
export function formatColumns(items: readonly string[], width: number): string[] {
  if (items.length === 0) return [];
  const gutter = 2;
  const longest = items.reduce((max, item) => Math.max(max, item.length), 0);
  const cell = longest + gutter;
  const cols = Math.max(1, Math.min(items.length, Math.floor((Math.max(1, width) + gutter) / cell)));
  const rows = Math.ceil(items.length / cols);
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      const item = items[c * rows + r];
      if (item === undefined) continue;
      line += item.padEnd(cell);
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/**
 * Fallback for shells that return exactly one candidate but no replacement line: complete the word
 * being typed when the candidate clearly extends it. Returns the new text before the caret, or
 * null when the candidate cannot be applied safely.
 */
export function applyCandidate(before: string, candidate: string): string | null {
  if (candidate === '') return null;
  const wordStart = before.search(/\S*$/);
  const word = before.slice(wordStart);
  const lower = candidate.toLowerCase();
  let base: string | null = null;
  if (lower.startsWith(word.toLowerCase())) {
    base = before.slice(0, wordStart);
  } else {
    // Path-like words: the candidate may only name the last path segment ("/etc/ne" + "netplan/").
    const slash = word.lastIndexOf('/');
    if (slash >= 0 && lower.startsWith(word.slice(slash + 1).toLowerCase())) {
      base = before.slice(0, wordStart + slash + 1);
    }
  }
  if (base === null) return null;
  const needsSpace = !/[\s/=:]$/.test(candidate);
  return base + candidate + (needsSpace ? ' ' : '');
}

/** Split pasted text into complete lines plus the unterminated remainder. */
export function splitPaste(text: string): { lines: string[]; rest: string } {
  const parts = text.replace(/\r\n?/g, '\n').split('\n');
  const rest = parts.pop() ?? '';
  return { lines: parts, rest };
}

export interface KeyboardInsetInput {
  /** Terminal box in layout-viewport coordinates (getBoundingClientRect). */
  rootTop: number;
  rootBottom: number;
  /** window.visualViewport values. */
  viewportOffsetTop: number;
  viewportHeight: number;
  viewportScale: number;
  /** Layout viewport height (window.innerHeight). */
  layoutHeight: number;
  /** Never shrink the terminal below this many pixels. */
  minVisible: number;
}

/** Smallest keyboard that counts as an on-screen keyboard (browser toolbars are shorter). */
const MIN_KEYBOARD = 60;

/**
 * How many pixels of the terminal's bottom are covered by the on-screen keyboard, i.e. how much the
 * terminal must lift its content so the input line and the helper keys stay visible.
 * Browsers that overlay the keyboard only shrink the *visual* viewport, so layout does not react by itself.
 */
export function computeKeyboardInset(m: KeyboardInsetInput): number {
  if (Math.abs(m.viewportScale - 1) > 0.01) return 0; // pinch-zoomed: leave the layout alone
  if (m.layoutHeight - m.viewportHeight < MIN_KEYBOARD) return 0;
  const hidden = m.rootBottom - (m.viewportOffsetTop + m.viewportHeight);
  if (hidden <= 0) return 0;
  const max = Math.max(0, m.rootBottom - m.rootTop - m.minVisible);
  return Math.round(Math.min(hidden, max));
}
