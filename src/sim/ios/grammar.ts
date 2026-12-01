/**
 * Declarative command grammar and the one engine that interprets it.
 *
 * A mode is a list of `Node`s. Each node is a keyword or a typed argument, has a help text, children and
 * optionally a handler (`run`), which means "<cr> is accepted here". From that single description the engine
 * derives parsing with unique-prefix abbreviations, the three IOS errors (ambiguous / incomplete / invalid input
 * with the caret position), "?" help in both forms and Tab completion.
 */
import { Args, type Env, type Handler } from './types';
import { commonPrefixLength } from './util';

export interface Token {
  text: string;
  start: number;
  end: number;
}

export function tokenize(line: string): Token[] {
  const out: Token[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

export interface HelpEntry {
  token: string;
  help: string;
}

export type ArgMatch =
  | { ok: true; used: number; value: unknown }
  /** `incomplete`: the tokens ran out in the middle of the argument. `offset`: first bad character inside the token. */
  | { ok: false; incomplete?: boolean; offset?: number; index?: number };

export interface ArgType {
  /** Placeholder shown by help: "A.B.C.D", "WORD", "<1-4094>", "LINE". */
  label: string;
  /** Consumes the rest of the line (free text). */
  greedy?: boolean;
  match(tokens: Token[], index: number, env: Env, line: string): ArgMatch;
  /** Replaces the default help entry (label + node help), e.g. the list of interface types. */
  options?(env: Env, help: string): HelpEntry[];
  /** Help while the argument is half typed over several tokens ("interface gigabitEthernet ?"). */
  partialOptions?(tokens: Token[], index: number, env: Env): HelpEntry[] | null;
  /** Words that could complete `prefix` (interface type names). */
  complete?(prefix: string, env: Env): string[];
}

export interface Node {
  kind: 'kw' | 'arg';
  /** Keyword text, or the argument name under which the value is stored. */
  name: string;
  type?: ArgType;
  help: string;
  children: Node[];
  lazy?: () => Node[];
  run?: Handler;
  when?: (env: Env) => boolean;
  /** Accepted but never offered by help or completion (legacy spellings, running-config filler). */
  hidden?: boolean;
  /** Values stored in the arguments when the node matches. */
  set?: Record<string, unknown>;
}

export interface NodeOptions {
  when?: (env: Env) => boolean;
  hidden?: boolean;
  set?: Record<string, unknown>;
  lazy?: () => Node[];
}

export type Part = Node | Node[] | Handler | NodeOptions | undefined | false;

function build(node: Node, parts: Part[]): Node {
  for (const part of parts) {
    if (!part) continue;
    if (typeof part === 'function') node.run = part;
    else if (Array.isArray(part)) node.children.push(...part);
    else if ('kind' in part) node.children.push(part);
    else {
      if (part.when) {
        const previous = node.when;
        const extra = part.when;
        node.when = previous ? (env) => previous(env) && extra(env) : extra;
      }
      if (part.hidden) node.hidden = true;
      if (part.set) node.set = { ...node.set, ...part.set };
      if (part.lazy) node.lazy = part.lazy;
    }
  }
  return node;
}

/** Keyword node. `parts`: child nodes, a handler (⇒ `<cr>` accepted) and/or options. */
export function kw(word: string, help: string, ...parts: Part[]): Node {
  return build({ kind: 'kw', name: word, help, children: [] }, parts);
}

/** Typed-argument node; the parsed value is stored under `name`. */
export function arg(name: string, type: ArgType, help: string, ...parts: Part[]): Node {
  return build({ kind: 'arg', name, type, help, children: [] }, parts);
}

export function childrenOf(node: Node): Node[] {
  return node.lazy ? [...node.children, ...node.lazy()] : node.children;
}

function visible(nodes: Node[], env: Env): Node[] {
  return nodes.filter((n) => !n.when || n.when(env));
}

// ───────────────────────── parsing ─────────────────────────

export type ParseError =
  | { error: 'invalid'; position: number }
  | { error: 'incomplete'; position: number }
  | { error: 'ambiguous'; position: number };

export type ParseResult = { ok: true; run: Handler; args: Args; path: Node[] } | ({ ok: false } & ParseError);

const RANK = { invalid: 0, incomplete: 1, ambiguous: 2 } as const;

function worse(a: ParseError | undefined, b: ParseError): ParseError {
  if (!a) return b;
  if (b.position !== a.position) return b.position > a.position ? b : a;
  return RANK[b.error] > RANK[a.error] ? b : a;
}

interface Candidate {
  node: Node;
  used: number;
  value?: unknown;
}

interface Level {
  candidates: Candidate[];
  /** Set when nothing can be tried, or as the error to report if every candidate fails later. */
  failure?: ParseError;
  ambiguous?: Node[];
}

/** Which nodes of `nodes` can take the token at `index`, following the IOS rules. */
function matchLevel(nodes: Node[], tokens: Token[], index: number, env: Env, line: string): Level {
  const token = tokens[index]!;
  const lower = token.text.toLowerCase();
  const all = visible(nodes, env);
  const keywords = all.filter((n) => n.kind === 'kw');
  const exact = keywords.filter((n) => n.name.toLowerCase() === lower);
  const prefix = exact.length > 0 ? exact : keywords.filter((n) => n.name.toLowerCase().startsWith(lower));

  const candidates: Candidate[] = [];
  let incomplete = false;
  let deepest = 0;
  for (const node of all) {
    if (node.kind !== 'arg') continue;
    const m = node.type!.match(tokens, index, env, line);
    if (m.ok) candidates.push({ node, used: m.used, value: m.value });
    else if (m.incomplete) incomplete = true;
    else if (m.offset !== undefined) deepest = Math.max(deepest, (tokens[m.index ?? index]?.start ?? token.start) - token.start + m.offset);
  }
  if (prefix.length === 1) candidates.unshift({ node: prefix[0]!, used: 1 });

  const level: Level = { candidates };
  if (prefix.length > 1) {
    level.ambiguous = prefix;
    level.failure = { error: 'ambiguous', position: token.start };
  } else if (candidates.length === 0) {
    if (incomplete) level.failure = { error: 'incomplete', position: line.length };
    else {
      for (const k of keywords) deepest = Math.max(deepest, Math.min(commonPrefixLength(k.name, token.text), token.text.length - 1));
      level.failure = { error: 'invalid', position: token.start + Math.max(0, deepest) };
    }
  }
  return level;
}

function descend(nodes: Node[], tokens: Token[], index: number, env: Env, line: string, args: Args, path: Node[], inherited: Handler | undefined): ParseResult {
  if (index >= tokens.length) {
    if (inherited) return { ok: true, run: inherited, args, path };
    return { ok: false, error: 'incomplete', position: line.length };
  }
  const level = matchLevel(nodes, tokens, index, env, line);
  let failure = level.failure;
  for (const cand of level.candidates) {
    const next = args.clone();
    if (cand.node.kind === 'arg') next.set(cand.node.name, cand.value);
    else next.set(cand.node.name, true);
    if (cand.node.set) for (const [k, v] of Object.entries(cand.node.set)) next.set(k, v);
    const res = descend(childrenOf(cand.node), tokens, index + cand.used, env, line, next, [...path, cand.node], cand.node.run);
    if (res.ok) return res;
    failure = worse(failure, res);
  }
  return { ok: false, ...(failure ?? { error: 'invalid', position: tokens[index]!.start }) };
}

/** Parses one command line against the nodes of a mode. */
export function parse(nodes: Node[], line: string, env: Env): ParseResult {
  const tokens = tokenize(line);
  return descend(nodes, tokens, 0, env, line, new Args(), [], undefined);
}

/** The three IOS parser messages. `indent` is the length of the prompt (the caret is drawn under the echoed line). */
export function errorText(err: ParseError, line: string, indent: number): string {
  if (err.error === 'incomplete') return '% Incomplete command.';
  if (err.error === 'ambiguous') return `% Ambiguous command:  "${line.trim()}"`;
  return `${' '.repeat(indent + err.position)}^\n% Invalid input detected at '^' marker.`;
}

// ───────────────────────── help and completion ─────────────────────────

interface Spot {
  nodes: Node[];
  run?: Handler;
  /** Reached in the middle of a multi-token argument. */
  partial?: HelpEntry[];
  /** A free-text argument is being typed. */
  greedy?: Node;
}

/** Every grammar position reachable after consuming exactly `count` tokens. */
function spots(nodes: Node[], tokens: Token[], count: number, env: Env, line: string): { spots: Spot[]; failure?: ParseError } {
  const out: Spot[] = [];
  let failure: ParseError | undefined;
  const walk = (level: Node[], index: number, run: Handler | undefined): void => {
    if (index >= count) {
      out.push({ nodes: level, run });
      return;
    }
    const matched = matchLevel(level, tokens.slice(0, count), index, env, line);
    if (matched.failure) failure = worse(failure, matched.failure);
    if (matched.candidates.length === 0) {
      for (const node of visible(level, env)) {
        if (node.kind !== 'arg' || !node.type!.partialOptions) continue;
        const partial = node.type!.partialOptions(tokens.slice(0, count), index, env);
        if (partial) out.push({ nodes: [], partial });
      }
    }
    for (const cand of matched.candidates) {
      if (cand.node.type?.greedy) out.push({ nodes: [], run: cand.node.run, greedy: cand.node });
      else walk(childrenOf(cand.node), index + cand.used, cand.node.run);
    }
  };
  walk(nodes, 0, undefined);
  return { spots: out, failure };
}

function entriesOf(spot: Spot, env: Env): HelpEntry[] {
  if (spot.partial) return spot.partial;
  if (spot.greedy) return [{ token: spot.greedy.type!.label, help: spot.greedy.help }];
  const args: HelpEntry[] = [];
  const words: HelpEntry[] = [];
  for (const node of visible(spot.nodes, env)) {
    if (node.hidden) continue;
    if (node.kind === 'kw') words.push({ token: node.name, help: node.help });
    else if (node.type!.options) args.push(...node.type!.options(env, node.help));
    else args.push({ token: node.type!.label, help: node.help });
  }
  words.sort((a, b) => (a.token.toLowerCase() < b.token.toLowerCase() ? -1 : a.token.toLowerCase() > b.token.toLowerCase() ? 1 : 0));
  return [...args, ...words];
}

function unique(entries: HelpEntry[]): HelpEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => (seen.has(e.token) ? false : (seen.add(e.token), true)));
}

/**
 * Text for "?" typed at the end of `line`.
 *  - "show ?" (space before): every possible next token with its description, `<cr>` when the command is complete;
 *  - "sho?" (no space): the words that complete the one being typed.
 * `whenComplete` entries are listed just before `<cr>` when the command may end at this point.
 */
export function helpText(nodes: Node[], line: string, env: Env, whenComplete: HelpEntry[] = []): string {
  const tokens = tokenize(line);
  const partialWord = tokens.length > 0 && !/\s$/.test(line);
  const count = partialWord ? tokens.length - 1 : tokens.length;
  const { spots: found, failure } = spots(nodes, tokens, count, env, line);
  if (found.length === 0) {
    if (failure?.error === 'ambiguous') return `% Ambiguous command:  "${line.trim()}"`;
    return '% Unrecognized command';
  }
  if (partialWord) {
    const word = tokens[tokens.length - 1]!.text.toLowerCase();
    const matches: string[] = [];
    for (const spot of found) {
      if (spot.greedy) matches.push(spot.greedy.type!.label);
      for (const node of visible(spot.nodes, env)) {
        if (node.hidden) continue;
        if (node.kind === 'kw') {
          if (node.name.toLowerCase().startsWith(word)) matches.push(node.name);
        } else {
          const type = node.type!;
          const completions = type.complete?.(word, env) ?? [];
          if (completions.length > 0) matches.push(...completions);
          else {
            const m = type.match([...tokens.slice(0, count), tokens[tokens.length - 1]!], count, env, line);
            if (m.ok || m.incomplete) matches.push(type.label);
          }
        }
      }
    }
    const list = [...new Set(matches)];
    if (list.length === 0) return '% Unrecognized command';
    return list.join('  ');
  }
  const entries = unique(found.flatMap((s) => entriesOf(s, env)));
  const cr = found.some((s) => s.run);
  if (entries.length === 0 && !cr) return '% Unrecognized command';
  // Entries that exist wherever the command could end here (the "|" of output modifiers).
  if (cr) entries.push(...whenComplete);
  const width = entries.reduce((w, e) => Math.max(w, e.token.length), cr ? '<cr>'.length : 0);
  const lines = entries.map((e) => `  ${e.token.padEnd(width)}  ${e.help}`.trimEnd());
  if (cr) lines.push('  <cr>');
  return lines.join('\n');
}

/** Tab: the full keyword when the word being typed has exactly one completion, otherwise nothing (as IOS does). */
export function completeLine(nodes: Node[], line: string, env: Env): string | null {
  const tokens = tokenize(line);
  if (tokens.length === 0 || /\s$/.test(line)) return null;
  const last = tokens[tokens.length - 1]!;
  const { spots: found } = spots(nodes, tokens, tokens.length - 1, env, line);
  const word = last.text.toLowerCase();
  const matches = new Set<string>();
  for (const spot of found) {
    for (const node of visible(spot.nodes, env)) {
      if (node.hidden) continue;
      if (node.kind === 'kw') {
        if (node.name.toLowerCase().startsWith(word)) matches.add(node.name);
      } else for (const c of node.type!.complete?.(word, env) ?? []) matches.add(c);
    }
  }
  if (matches.size !== 1) return null;
  const [full] = [...matches];
  return `${line.slice(0, last.start)}${full} `;
}
