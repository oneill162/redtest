/** Typed arguments of the command grammar: addresses, numbers, interface names, VLAN lists, free text… */
import { isValidIpv4 } from '@/lib/ipv4';
import { normalizeMac } from '@/lib/mac';
import { resolveInterfaceName } from '../core/names';
import type { ArgMatch, ArgType, HelpEntry, Token } from './grammar';
import type { Env } from './types';
import { commonPrefixLength, monthIndex, parseVlanList, TCP_PORT_NAMES, UDP_PORT_NAMES } from './util';

const fail = (offset = 0): ArgMatch => ({ ok: false, offset });

/** Any single word. */
export function word(label = 'WORD'): ArgType {
  return { label, match: (tokens, i) => ({ ok: true, used: 1, value: tokens[i]!.text }) };
}

/** A word that is not one of `reserved` (lets keywords win where both are possible). */
export function wordExcept(reserved: string[], label = 'WORD'): ArgType {
  return {
    label,
    match: (tokens, i) => (reserved.includes(tokens[i]!.text.toLowerCase()) ? fail() : { ok: true, used: 1, value: tokens[i]!.text }),
  };
}

/** Free text up to the end of the line (kept verbatim, inner spacing included). */
export function text(label = 'LINE'): ArgType {
  return {
    label,
    greedy: true,
    match: (tokens, i, _env, line) => ({ ok: true, used: tokens.length - i, value: line.slice(tokens[i]!.start).replace(/\s+$/, '') }),
  };
}

export const ipv4: ArgType = {
  label: 'A.B.C.D',
  match(tokens, i) {
    const t = tokens[i]!.text;
    if (isValidIpv4(t)) return { ok: true, used: 1, value: t };
    // Caret under the first character that cannot belong to a dotted-decimal address.
    const m = /^[\d.]*/.exec(t)!;
    return fail(m[0].length < t.length ? m[0].length : 0);
  },
};

export function int(min: number, max: number, label?: string): ArgType {
  return {
    label: label ?? `<${min}-${max}>`,
    match(tokens, i) {
      const t = tokens[i]!.text;
      if (!/^\d+$/.test(t)) return fail(/^\d*/.exec(t)![0].length);
      const n = Number(t);
      return n >= min && n <= max ? { ok: true, used: 1, value: n } : fail();
    },
  };
}

/** "10", "10,20", "10-15,30". Value: sorted number[]. */
export function vlanList(label = 'WORD'): ArgType {
  return {
    label,
    match(tokens, i) {
      const list = parseVlanList(tokens[i]!.text);
      return list ? { ok: true, used: 1, value: list } : fail();
    },
  };
}

/** MAC address in any usual notation (H.H.H on IOS). Value: canonical "aa:bb:cc:dd:ee:ff". */
export const mac: ArgType = {
  label: 'H.H.H',
  match(tokens, i) {
    const m = normalizeMac(tokens[i]!.text);
    return m ? { ok: true, used: 1, value: m } : fail();
  },
};

export const hhmmss: ArgType = {
  label: 'hh:mm:ss',
  match(tokens, i) {
    const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(tokens[i]!.text);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59) return fail();
    return { ok: true, used: 1, value: { h: Number(m[1]), m: Number(m[2]), s: Number(m[3] ?? 0) } };
  },
};

export const month: ArgType = {
  label: 'MONTH',
  match(tokens, i) {
    const idx = monthIndex(tokens[i]!.text);
    return idx >= 0 ? { ok: true, used: 1, value: idx } : fail();
  },
};

/** TCP/UDP port: a number or one of the IOS port names (www, telnet, domain…). */
export function port(protocol: 'tcp' | 'udp'): ArgType {
  const names = protocol === 'tcp' ? TCP_PORT_NAMES : UDP_PORT_NAMES;
  return {
    label: '<0-65535>',
    match(tokens, i) {
      const t = tokens[i]!.text.toLowerCase();
      if (/^\d+$/.test(t)) return Number(t) <= 65535 ? { ok: true, used: 1, value: Number(t) } : fail();
      const hits = Object.keys(names).filter((n) => n.startsWith(t));
      const exact = hits.find((n) => n === t);
      if (exact) return { ok: true, used: 1, value: names[exact]! };
      return hits.length === 1 ? { ok: true, used: 1, value: names[hits[0]!]! } : fail();
    },
    options: (_env, help) => [{ token: '<0-65535>', help }, ...Object.keys(names).sort().map((n) => ({ token: n, help: `${n} (${names[n]})` }))],
    complete: (prefix) => Object.keys(names).filter((n) => n.startsWith(prefix)),
  };
}

// ───────────────────────── interface names ─────────────────────────

const TYPE_HELP: Record<string, string> = {
  FastEthernet: 'FastEthernet IEEE 802.3',
  GigabitEthernet: 'GigabitEthernet IEEE 802.3z',
  TenGigabitEthernet: 'Ten Gigabit Ethernet',
  Loopback: 'Loopback interface',
  Vlan: 'Vlan interface',
};

/** Interface types that can be named on this device, in the order help lists them. */
export function interfaceTypes(env: Env): string[] {
  const types: string[] = [];
  for (const p of env.model.ports) {
    if (p.media === 'console') continue;
    const type = /^[A-Za-z]+/.exec(p.name)?.[0];
    if (type && !types.includes(type)) types.push(type);
  }
  types.push('Loopback');
  if (env.model.kind === 'switch') types.push('Vlan');
  return types.sort();
}

function typeMatches(env: Env, wordText: string): string[] {
  const w = wordText.toLowerCase();
  return interfaceTypes(env).filter((t) => t.toLowerCase().startsWith(w));
}

export interface IfaceOptions {
  /** The interface must already exist in the configuration. */
  existing?: boolean;
  /** Only physical ports. */
  physical?: boolean;
}

function accept(env: Env, name: string, opts: IfaceOptions): boolean {
  const cfg = env.device.config.interfaces.find((i) => i.name === name);
  if (opts.physical && !env.model.ports.some((p) => p.name === name)) return false;
  if (opts.existing && !cfg) return false;
  return true;
}

/**
 * Where the unit of an interface name ("0/9", "0/0.x") stops being possible on this device: the offset of the
 * first slot/port number that no port of that type has, or of what follows a complete port name.
 */
function unitErrorOffset(env: Env, type: string, unit: string): number {
  const units = env.model.ports.filter((p) => p.name.startsWith(type) && /^\d/.test(p.name.slice(type.length))).map((p) => p.name.slice(type.length).split('/'));
  if (units.length === 0) return 0;
  const main = /^[\d/]*/.exec(unit)![0];
  let pool = units;
  let offset = 0;
  for (const [n, segment] of main.split('/').entries()) {
    pool = pool.filter((u) => u[n] === segment);
    if (pool.length === 0) return Math.min(offset, Math.max(0, unit.length - 1));
    offset += segment.length + 1;
  }
  return Math.min(main.length < unit.length ? main.length + 1 : offset, Math.max(0, unit.length - 1));
}

/** "g0/0", "gi 0/0", "GigabitEthernet0/0.10", "vlan 10", "lo0". Value: canonical name. */
export function iface(opts: IfaceOptions = {}): ArgType {
  return {
    label: 'INTERFACE',
    match(tokens: Token[], i: number, env: Env): ArgMatch {
      const t0 = tokens[i]!.text;
      const alpha = /^[A-Za-z-]*/.exec(t0)![0];
      const single = resolveInterfaceName(env.model, t0);
      if (single) return accept(env, single, opts) ? { ok: true, used: 1, value: single } : fail(alpha.length);
      if (alpha.length === 0) return fail();
      const types = typeMatches(env, alpha);
      if (types.length === 0) {
        let best = 0;
        for (const t of interfaceTypes(env)) best = Math.max(best, commonPrefixLength(t, alpha));
        return fail(Math.min(best, t0.length - 1));
      }
      if (alpha.length < t0.length) return fail(alpha.length + unitErrorOffset(env, types[0]!, t0.slice(alpha.length)));
      const next = tokens[i + 1];
      if (!next) return { ok: false, incomplete: true };
      const joined = resolveInterfaceName(env.model, `${t0}${next.text}`);
      if (joined && accept(env, joined, opts)) return { ok: true, used: 2, value: joined };
      return { ok: false, offset: joined ? 0 : unitErrorOffset(env, types[0]!, next.text), index: i + 1 };
    },
    options(env) {
      return interfaceTypes(env).map((t) => ({ token: t, help: TYPE_HELP[t] ?? `${t} interface` }));
    },
    partialOptions(tokens, i, env): HelpEntry[] | null {
      const t0 = tokens[i]?.text ?? '';
      if (tokens.length !== i + 1 || !/^[A-Za-z-]+$/.test(t0)) return null;
      const types = typeMatches(env, t0);
      if (types.length !== 1) return null;
      const type = types[0]!;
      if (type === 'Vlan') return [{ token: '<1-4094>', help: 'Vlan interface number' }];
      if (type === 'Loopback') return [{ token: '<0-2147483647>', help: 'Loopback interface number' }];
      const slots = env.model.ports.filter((p) => p.name.startsWith(type)).map((p) => Number(/\d+/.exec(p.name)?.[0] ?? 0));
      return [{ token: `<${Math.min(...slots)}-${Math.max(...slots)}>`, help: `${type} interface number` }];
    },
    complete: (prefix, env) => (/^[a-z-]+$/i.test(prefix) ? typeMatches(env, prefix) : []),
  };
}

/**
 * `interface range` specification: "fa0/1 - 4 , gi0/1", "fa0/1-4,fa0/10", "vlan 10 - 12".
 * Value: canonical names, in the order written.
 */
export const ifaceRange: ArgType = {
  label: 'RANGE',
  greedy: true,
  match(tokens, i, env, line): ArgMatch {
    const base = tokens[i]!.start;
    const spec = line.slice(base);
    const names: string[] = [];
    let cursor = 0;
    const bad = (at: number): ArgMatch => {
      const absolute = base + at;
      let index = i;
      for (let t = i; t < tokens.length; t++) if (tokens[t]!.start <= absolute) index = t;
      return { ok: false, index, offset: Math.max(0, Math.min(absolute - tokens[index]!.start, tokens[index]!.text.length - 1)) };
    };
    for (const part of spec.split(',')) {
      const lead = part.length - part.trimStart().length;
      const m = /^([A-Za-z-]+)\s*([\d/]+)(?:\s*-\s*(\d+))?\s*$/.exec(part.trimStart());
      if (!m) {
        if (/^[A-Za-z-]*\s*$/.test(part.trimStart()) && cursor + part.length >= spec.length) return { ok: false, incomplete: true };
        return bad(cursor + lead);
      }
      const unit = m[2]!;
      const cut = unit.lastIndexOf('/');
      const prefix = unit.slice(0, cut + 1);
      const first = Number(unit.slice(cut + 1));
      const last = m[3] !== undefined ? Number(m[3]) : first;
      if (!Number.isFinite(first) || last < first) return bad(cursor + lead);
      for (let n = first; n <= last; n++) {
        const name = resolveInterfaceName(env.model, `${m[1]}${prefix}${n}`);
        if (!name) return bad(cursor + lead + m[1]!.length);
        if (!names.includes(name)) names.push(name);
      }
      cursor += part.length + 1;
    }
    return names.length > 0 ? { ok: true, used: tokens.length - i, value: names } : fail();
  },
  options: (env) => interfaceTypes(env).map((t) => ({ token: t, help: TYPE_HELP[t] ?? `${t} interface` })),
};
