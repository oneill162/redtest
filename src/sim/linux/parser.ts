/**
 * Command-line parser: quoting, escapes, `$(…)`, operators (`|`, `||`, `&&`, `;`, `&`) and redirections.
 * Expansion (variables, `$?`, `$(…)`, `~`, globs) happens later, at execution time (see shell.ts), because it needs
 * the shell state and may run commands.
 */

export type Quote = 'none' | 'single' | 'double';

/** A piece of a word that shares one quoting style. `text` is raw: `$VAR` and `$(…)` are still unexpanded. */
export interface WordPart {
  text: string;
  quote: Quote;
}
export interface Word {
  parts: WordPart[];
}

export interface Redirect {
  /** 0 = stdin, 1 = stdout, 2 = stderr, 'both' = `&>`. */
  fd: 0 | 1 | 2 | 'both';
  mode: '>' | '>>' | '<' | 'dup';
  /** For `dup` (`2>&1`): the fd that `fd` is made a copy of. */
  dupTo?: 1 | 2;
  target?: Word;
}

export interface SimpleCommand {
  assigns: { name: string; value: Word }[];
  words: Word[];
  redirs: Redirect[];
}
export interface Pipeline {
  commands: SimpleCommand[];
}
export interface ListItem {
  pipeline: Pipeline;
  /** Connector that follows this pipeline. */
  next: '&&' | '||' | ';' | null;
}

export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}

type Token = { type: 'word'; word: Word } | { type: 'op'; op: '|' | '||' | '&&' | ';' | '&' } | { type: 'redir'; redir: Redirect };

const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n';

/** Index of the `)` that closes the `$(` whose `(` is at `open`. */
function matchParen(src: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') i += 2;
    else if (c === "'" ) {
      const end = src.indexOf("'", i + 1);
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''");
      i = end + 1;
    } else if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      if (i >= src.length) throw new ParseError('unexpected EOF while looking for matching `"\'');
      i++;
    } else {
      if (c === '(') depth++;
      if (c === ')' && --depth === 0) return i;
      i++;
    }
  }
  throw new ParseError("unexpected EOF while looking for matching `)'");
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let parts: WordPart[] = [];
  let cur = '';
  let curQuote: Quote = 'none';
  let inWord = false;

  const flushPart = (): void => {
    if (cur !== '' || (parts.length === 0 && inWord && curQuote !== 'none')) parts.push({ text: cur, quote: curQuote });
    cur = '';
  };
  const endWord = (): void => {
    flushPart();
    if (inWord) tokens.push({ type: 'word', word: { parts } });
    parts = [];
    inWord = false;
    curQuote = 'none';
  };
  const addText = (text: string, quote: Quote): void => {
    if (quote !== curQuote) {
      flushPart();
      curQuote = quote;
    }
    cur += text;
    inWord = true;
  };

  while (i < src.length) {
    const c = src[i];
    if (isSpace(c)) {
      endWord();
      i++;
      continue;
    }
    if (c === '#' && !inWord) break;
    if (c === '\\') {
      if (i + 1 >= src.length) {
        addText('\\', 'single');
        i++;
      } else {
        addText(src[i + 1], 'single');
        i += 2;
      }
      continue;
    }
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''");
      flushPart();
      curQuote = 'single';
      inWord = true;
      cur = src.slice(i + 1, end);
      flushPart();
      curQuote = 'none';
      i = end + 1;
      continue;
    }
    if (c === '"') {
      flushPart();
      curQuote = 'double';
      inWord = true;
      i++;
      let buf = '';
      let closed = false;
      while (i < src.length) {
        const d = src[i];
        if (d === '\\' && i + 1 < src.length && '$"\\`'.includes(src[i + 1])) {
          // keep the escape for `$` and backtick so expansion sees a literal; drop it for the others
          buf += src[i + 1] === '$' || src[i + 1] === '`' ? `\\${src[i + 1]}` : src[i + 1];
          i += 2;
        } else if (d === '$' && src[i + 1] === '(') {
          const end = matchParen(src, i + 1);
          buf += src.slice(i, end + 1);
          i = end + 1;
        } else if (d === '"') {
          closed = true;
          i++;
          break;
        } else {
          buf += d;
          i++;
        }
      }
      if (!closed) throw new ParseError('unexpected EOF while looking for matching `"\'');
      cur = buf;
      flushPart();
      curQuote = 'none';
      continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      const end = matchParen(src, i + 1);
      addText(src.slice(i, end + 1), 'none');
      i = end + 1;
      continue;
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end < 0) throw new ParseError('unexpected EOF while looking for matching ``\'');
      addText(`$(${src.slice(i + 1, end)})`, 'none');
      i = end + 1;
      continue;
    }
    // ── operators and redirections
    if (c === '|' || c === '&' || c === ';' || c === '>' || c === '<' || /[0-2]/.test(c)) {
      // `2>` / `1>` / `0<` only when the digit starts a word
      if (/[0-2]/.test(c)) {
        if (inWord || (src[i + 1] !== '>' && src[i + 1] !== '<')) {
          addText(c, 'none');
          i++;
          continue;
        }
      }
      endWord();
      if (c === '|') {
        if (src[i + 1] === '|') {
          tokens.push({ type: 'op', op: '||' });
          i += 2;
        } else {
          tokens.push({ type: 'op', op: '|' });
          i++;
        }
      } else if (c === ';') {
        tokens.push({ type: 'op', op: ';' });
        i++;
      } else if (c === '&') {
        if (src[i + 1] === '&') {
          tokens.push({ type: 'op', op: '&&' });
          i += 2;
        } else if (src[i + 1] === '>') {
          const append = src[i + 2] === '>';
          tokens.push({ type: 'redir', redir: { fd: 'both', mode: append ? '>>' : '>' } });
          i += append ? 3 : 2;
        } else {
          tokens.push({ type: 'op', op: '&' });
          i++;
        }
      } else {
        let fd: 0 | 1 | 2 = c === '<' ? 0 : 1;
        if (/[0-2]/.test(c)) {
          fd = Number(c) as 0 | 1 | 2;
          i++;
        }
        const op = src[i];
        if (op === '<') {
          tokens.push({ type: 'redir', redir: { fd: 0, mode: '<' } });
          i++;
        } else if (src[i + 1] === '&' && /[12]/.test(src[i + 2] ?? '')) {
          tokens.push({ type: 'redir', redir: { fd: fd === 0 ? 1 : fd, mode: 'dup', dupTo: Number(src[i + 2]) as 1 | 2 } });
          i += 3;
        } else if (src[i + 1] === '>') {
          tokens.push({ type: 'redir', redir: { fd: fd === 0 ? 1 : fd, mode: '>>' } });
          i += 2;
        } else {
          tokens.push({ type: 'redir', redir: { fd: fd === 0 ? 1 : fd, mode: '>' } });
          i++;
        }
      }
      continue;
    }
    if (c === '(' || c === ')') throw new ParseError(`syntax error near unexpected token \`${c}'`);
    addText(c, 'none');
    i++;
  }
  endWord();
  return tokens;
}

/** Name of a leading `VAR=value` word (only when the name part is unquoted), else undefined. */
function assignmentOf(word: Word): { name: string; value: Word } | undefined {
  const first = word.parts[0];
  if (!first || first.quote !== 'none') return undefined;
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(first.text);
  if (!m) return undefined;
  const rest = first.text.slice(m[0].length);
  const parts = [...(rest !== '' ? [{ text: rest, quote: 'none' as Quote }] : []), ...word.parts.slice(1)];
  return { name: m[1], value: { parts } };
}

export function parseLine(src: string): ListItem[] {
  const tokens = tokenize(src);
  const items: ListItem[] = [];
  let cmd: SimpleCommand = { assigns: [], words: [], redirs: [] };
  let pipe: SimpleCommand[] = [];

  const cmdEmpty = (c: SimpleCommand): boolean => c.words.length === 0 && c.assigns.length === 0 && c.redirs.length === 0;
  const unexpected = (t: string): ParseError => new ParseError(`syntax error near unexpected token \`${t}'`);

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type === 'word') {
      const a = cmd.words.length === 0 ? assignmentOf(t.word) : undefined;
      if (a) cmd.assigns.push(a);
      else cmd.words.push(t.word);
    } else if (t.type === 'redir') {
      if (t.redir.mode === 'dup') {
        cmd.redirs.push(t.redir);
      } else {
        const target = tokens[k + 1];
        if (!target || target.type !== 'word') throw new ParseError(target ? `syntax error near unexpected token \`${target.type === 'op' ? target.op : '>'}'` : "syntax error near unexpected token `newline'");
        cmd.redirs.push({ ...t.redir, target: target.word });
        k++;
      }
    } else if (t.op === '|') {
      if (cmdEmpty(cmd)) throw unexpected('|');
      pipe.push(cmd);
      cmd = { assigns: [], words: [], redirs: [] };
    } else if (t.op === '&') {
      throw new ParseError('los procesos en segundo plano (&) no están disponibles en el simulador');
    } else {
      // && || ;
      if (cmdEmpty(cmd)) {
        if (t.op === ';' && pipe.length === 0 && items.length === 0) throw unexpected(';');
        if (t.op === ';' && pipe.length === 0) throw unexpected(';');
        throw unexpected(t.op);
      }
      pipe.push(cmd);
      items.push({ pipeline: { commands: pipe }, next: t.op });
      pipe = [];
      cmd = { assigns: [], words: [], redirs: [] };
    }
  }
  if (!cmdEmpty(cmd)) {
    pipe.push(cmd);
    items.push({ pipeline: { commands: pipe }, next: null });
  } else if (pipe.length > 0) {
    throw new ParseError("syntax error: unexpected end of file");
  } else if (items.length > 0) {
    const last = items[items.length - 1];
    if (last.next === '&&' || last.next === '||') throw new ParseError("syntax error: unexpected end of file");
  }
  return items;
}
