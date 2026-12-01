/**
 * Glue between the grammar and the command trees: which tree a mode uses, prompts, running one line (with the
 * fall-back from a submode to global configuration, output modifiers and the host-name behaviour of EXEC),
 * help, completion and applying configuration text.
 */
import { isValidIpv4 } from '@/lib/ipv4';
import type { Simulator } from '../api';
import type { DeviceId } from '../types';
import { text as textArg } from './argtypes';
import { aclModeNodes } from './commands/acl';
import { commonConfigNodes, configTree } from './commands/config';
import { connect, execTree, resolveHost } from './commands/exec';
import { interfaceTree } from './commands/iface';
import { dhcpTree, lineTree, ospfTree, vlanTree } from './commands/sub';
import { BatchHost, BufferSink, CliContext } from './context';
import { arg, completeLine, errorText, helpText, kw, parse, tokenize, type Node, type ParseResult, type Token } from './grammar';
import type { Cli, Env, ModeState } from './types';

export interface ConfigError {
  /** 1-based line number in the text that was applied. */
  line: number;
  text: string;
  message: string;
}

const aclTrees = new Map<string, Node[]>();

export function treeFor(mode: ModeState): Node[] {
  switch (mode.id) {
    case 'user':
    case 'priv':
      return execTree();
    case 'config':
      return configTree();
    case 'if':
      return interfaceTree();
    case 'vlan':
      return vlanTree();
    case 'line':
      return lineTree();
    case 'router':
      return ospfTree();
    case 'dhcp':
      return dhcpTree();
    case 'acl': {
      let tree = aclTrees.get(mode.type);
      if (!tree) aclTrees.set(mode.type, (tree = [...aclModeNodes(mode.type), ...commonConfigNodes('Exit from access-list configuration mode')]));
      return tree;
    }
  }
}

export function promptSuffix(env: Pick<Env, 'device'>, mode: ModeState): string {
  switch (mode.id) {
    case 'user':
      return '>';
    case 'priv':
      return '#';
    case 'config':
      return '(config)#';
    case 'if': {
      if (mode.range) return '(config-if-range)#';
      const kind = env.device.config.interfaces.find((i) => i.name === mode.names[0])?.kind;
      return kind === 'subinterface' ? '(config-subif)#' : '(config-if)#';
    }
    case 'vlan':
      return '(config-vlan)#';
    case 'line':
      return '(config-line)#';
    case 'router':
      return '(config-router)#';
    case 'dhcp':
      return '(dhcp-config)#';
    case 'acl':
      return mode.type === 'standard' ? '(config-std-nacl)#' : '(config-ext-nacl)#';
  }
}

const isExec = (mode: ModeState): boolean => mode.id === 'user' || mode.id === 'priv';
const isSubmode = (mode: ModeState): boolean => !isExec(mode) && mode.id !== 'config';

/** The same context seen from global configuration mode (for parsing a global command typed in a submode). */
function asGlobal(c: CliContext): Env {
  return Object.create(c, { mode: { value: { id: 'config' } satisfies ModeState } }) as Env;
}

// ───────────────────────── output modifiers ─────────────────────────

type FilterKind = 'begin' | 'exclude' | 'include' | 'section';

const PIPE_TREE: Node[] = (
  [
    ['begin', 'Begin with the line that matches'],
    ['exclude', 'Exclude lines that match'],
    ['include', 'Include lines that match'],
    ['section', 'Filter a section of output'],
  ] as const
).map(([name, help]) => kw(name, help, arg('pattern', textArg('LINE'), 'Regular Expression', () => undefined)));

const abbreviates = (token: Token | undefined, word: string, min: number): boolean => !!token && token.text.length >= min && word.startsWith(token.text.toLowerCase());

/** Position of the "|" token of a `show … | modifier` line, or -1. */
function pipeIndex(mode: ModeState, tokens: Token[]): number {
  const first = isExec(mode) ? 0 : abbreviates(tokens[0], 'do', 2) ? 1 : -1;
  if (first < 0 || !(abbreviates(tokens[first], 'show', 2) || tokens[first]?.text.toLowerCase() === 's')) return -1;
  return tokens.findIndex((t) => t.text === '|');
}

function regexp(pattern: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch {
    return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
}

export function filterOutput(text: string, kind: FilterKind, pattern: string): string[] {
  const lines = text.replace(/\n$/, '').split('\n');
  const re = regexp(pattern);
  if (kind === 'include') return lines.filter((l) => re.test(l));
  if (kind === 'exclude') return lines.filter((l) => !re.test(l));
  if (kind === 'begin') {
    const at = lines.findIndex((l) => re.test(l));
    return at < 0 ? [] : lines.slice(at);
  }
  const indent = (l: string): number => l.length - l.trimStart().length;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!re.test(lines[i]!)) continue;
    out.push(lines[i]!);
    const depth = indent(lines[i]!);
    while (i + 1 < lines.length && lines[i + 1]!.trim() !== '' && indent(lines[i + 1]!) > depth) out.push(lines[++i]!);
  }
  return out;
}

// ───────────────────────── running a line ─────────────────────────

function isPromise(value: unknown): value is Promise<void> {
  return typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function';
}

/** A lone unknown word in EXEC is taken as a host to telnet to, as IOS does. */
async function unknownWord(c: CliContext, name: string): Promise<void> {
  const cfg = c.device.config;
  if (isValidIpv4(name) || cfg.hosts.some((h) => h.name.toLowerCase() === name.toLowerCase())) return connect(c, name, 23);
  if (!cfg.ios?.domainLookup) {
    c.print(`Translating "${name}"`);
    c.print('% Unknown command or computer name, or unable to find computer address');
    return;
  }
  const address = await resolveHost(c, name);
  if (address) return connect(c, address, 23);
  c.print('% Unknown command or computer name, or unable to find computer address');
}

/**
 * Executes one command line in the context's current mode. Parser errors are printed (the caret is indented by
 * `promptLength`, the length of the prompt the line was typed after). Returns a promise only for commands that
 * wait on the virtual clock or on the terminal.
 */
export function runLine(c: CliContext, raw: string, promptLength: number): void | Promise<void> {
  const line = raw.replace(/[\r\n]+$/, '');
  const trimmed = line.trim();
  if (trimmed === '' || trimmed.startsWith('!')) return;
  c.errors = [];
  c.line = trimmed;

  const tokens = tokenize(line);
  let command = line;
  let filter: { kind: FilterKind; pattern: string } | undefined;
  const pipeAt = pipeIndex(c.mode, tokens);
  if (pipeAt > 0) {
    const pipe = tokens[pipeAt]!;
    const rest = line.slice(pipe.end);
    const parsed = parse(PIPE_TREE, rest, c);
    if (!parsed.ok) {
      c.error(errorText({ error: parsed.error, position: parsed.position + pipe.end }, line, promptLength));
      return;
    }
    // The pattern runs to the end of the line, trailing spaces included (as on IOS: "| include Fa0/1 ").
    const words = tokenize(rest);
    filter = { kind: parsed.path[0]!.name as FilterKind, pattern: rest.slice(words[1]!.start) };
    command = line.slice(0, pipe.start);
  }

  let result: ParseResult = parse(treeFor(c.mode), command, c);
  if (!result.ok && isSubmode(c.mode)) {
    const global = parse(configTree(), command, asGlobal(c));
    if (global.ok) {
      c.setMode({ id: 'config' });
      result = global;
    } else if (global.position > result.position) result = global;
  }
  if (!result.ok) {
    if (isExec(c.mode) && tokens.length === 1 && result.error === 'invalid') return unknownWord(c, tokens[0]!.text);
    c.error(errorText(result, command, promptLength));
    return;
  }

  if (!filter) return result.run(c, result.args);
  const buffer = new BufferSink();
  const active = filter;
  const finish = (): void => {
    c.popSink();
    const lines = filterOutput(buffer.text, active.kind, active.pattern);
    if (lines.length > 0) c.print(lines.join('\n'));
  };
  c.pushSink(buffer);
  try {
    const pending = result.run(c, result.args);
    if (isPromise(pending)) {
      return pending.then(finish, (err: unknown) => {
        c.popSink();
        throw err;
      });
    }
  } catch (err) {
    c.popSink();
    throw err;
  }
  finish();
}

// ───────────────────────── help and completion ─────────────────────────

/** Text printed when "?" is typed after `line`. */
export function helpFor(c: CliContext, line: string): string {
  const tokens = tokenize(line);
  const pipeAt = pipeIndex(c.mode, tokens);
  if (pipeAt > 0) return helpText(PIPE_TREE, line.slice(tokens[pipeAt]!.end), c);
  // Every show command can be followed by an output modifier.
  const first = isExec(c.mode) ? 0 : 1;
  const piped = tokens.length > first && /\s$/.test(line) && pipeIndex(c.mode, [...tokens, { text: '|', start: line.length, end: line.length + 1 }]) > 0;
  const extra = piped ? [{ token: '|', help: 'Output modifiers' }] : [];
  let text = helpText(treeFor(c.mode), line, c, extra);
  if (isSubmode(c.mode) && text === '% Unrecognized command') text = helpText(configTree(), line, asGlobal(c), extra);
  return text;
}

/** Tab completion: the completed line, or null when there is nothing unique to complete. */
export function completeFor(c: CliContext, line: string): string | null {
  const tokens = tokenize(line);
  const pipeAt = pipeIndex(c.mode, tokens);
  if (pipeAt > 0) {
    const cut = tokens[pipeAt]!.end;
    const done = completeLine(PIPE_TREE, line.slice(cut), c);
    return done === null ? null : line.slice(0, cut) + done;
  }
  const own = completeLine(treeFor(c.mode), line, c);
  if (own !== null || !isSubmode(c.mode)) return own;
  return completeLine(configTree(), line, asGlobal(c));
}

// ───────────────────────── configuration text ─────────────────────────

/**
 * Applies configuration text line by line starting in global configuration mode.
 * `file: true` treats it as a configuration file being loaded at boot (interfaces come up unless the text says
 * `shutdown`); by default that is assumed when the text carries a `version` line, as every listing produced by
 * `show running-config` does.
 */
export function applyText(sim: Simulator, deviceId: DeviceId, text: string, opts: { file?: boolean } = {}): ConfigError[] {
  const errors: ConfigError[] = [];
  const dev = sim.getDevice(deviceId);
  if (!dev?.config.ios) return [{ line: 1, text: '', message: '% Not a device with this command line' }];
  if (!dev.powered) return [{ line: 1, text: '', message: '% The device is powered off' }];
  const lines = text.split(/\r?\n/);
  const fileMode = opts.file ?? lines.some((l) => /^version\s+\S/.test(l));
  const sink = new BufferSink();
  const c = new CliContext(sim, deviceId, new BatchHost(sim, deviceId), sink, null, { id: 'config' });
  if (fileMode) {
    sim.configure(deviceId, (cfg) => {
      for (const ifc of cfg.interfaces) ifc.shutdown = false;
    });
  }
  for (let n = 0; n < lines.length; n++) {
    const first = n;
    let line = lines[n]!;
    const banner = /^\s*banner\s+\S+\s+(\S.*)$/i.exec(line);
    if (banner) {
      const delimiter = banner[1]!.startsWith('^C') ? '^C' : banner[1]![0]!;
      if (!banner[1]!.slice(delimiter.length).includes(delimiter)) {
        while (n + 1 < lines.length) {
          line += `\n${lines[++n]}`;
          if (lines[n]!.includes(delimiter)) break;
        }
      }
    }
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('!')) continue;
    const fail = (message: string): void => void errors.push({ line: first + 1, text: lines[first]!, message });
    if (/^do(\s|$)/i.test(trimmed)) {
      fail('% EXEC commands are not run from configuration text');
      continue;
    }
    sink.text = '';
    try {
      const pending = runLine(c, line, 0);
      if (isPromise(pending)) pending.catch(() => undefined);
    } catch (err) {
      fail(`% ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const message of c.errors) fail(message.replace(/^ *\^\n/, ''));
    if (isExec(c.mode)) c.mode = { id: 'config' };
  }
  return errors;
}

/** Runs EXEC command lines without a terminal and returns what they printed. */
export async function runBatch(sim: Simulator, deviceId: DeviceId, text: string): Promise<string> {
  const dev = sim.getDevice(deviceId);
  if (!dev?.config.ios || !dev.powered) return '';
  const sink = new BufferSink();
  const c = new CliContext(sim, deviceId, new BatchHost(sim, deviceId), sink, null, { id: 'priv' });
  for (const line of text.split(/\r?\n/)) {
    if (!sim.getDevice(deviceId)?.powered) break;
    await runLine(c, line, 0);
  }
  return sink.text.replace(/\n$/, '');
}

export type { Cli };
