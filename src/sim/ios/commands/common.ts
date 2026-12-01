/** Predicates and small helpers shared by the command trees. */
import { isValidIpv4, parseIpv4 } from '@/lib/ipv4';
import type { InterfaceConfig } from '../../types';
import { text } from '../argtypes';
import { arg, type ArgType, type Node, type NodeOptions } from '../grammar';
import type { Cli, Env } from '../types';

export const PRIV: NodeOptions = { when: (e) => e.privileged };
export const SWITCH: NodeOptions = { when: (e) => e.model.kind === 'switch' };
export const ROUTER: NodeOptions = { when: (e) => e.cls === 'router' };
export const L3SWITCH: NodeOptions = { when: (e) => e.cls === 'l3switch' };
/** Routers and multilayer switches. */
export const L3: NodeOptions = { when: (e) => e.cls !== 'l2switch' };
export const HIDDEN: NodeOptions = { hidden: true };

/**
 * Lines of real configuration listings that mean nothing here (`no service pad`, `mls qos`, `media-type rj45`…).
 * They are swallowed only when text is applied without a terminal, so that a pasted listing loads cleanly; typed
 * at a terminal they are rejected like any command this platform does not have. The word must be written in full
 * (no abbreviation), so that a filler can never shadow a real command of an outer mode (`ip route-cache` in an
 * interface versus the global `ip route`).
 */
export function filler(words: string[]): Node[] {
  const nothing = (): void => undefined;
  const pasted: NodeOptions = { hidden: true, when: (e) => e.interactive === false };
  const exactly = (word: string): ArgType => ({
    label: word,
    match: (tokens, i) => (tokens[i]!.text.toLowerCase() === word ? { ok: true, used: 1, value: word } : { ok: false, offset: 0 }),
  });
  return words.map((word) => arg('filler', exactly(word), 'Not used by this platform', pasted, nothing, arg('rest', text(), 'Options', nothing)));
}

export function selected(e: Env): InterfaceConfig[] {
  if (e.mode.id !== 'if') return [];
  const names = e.mode.names;
  return e.device.config.interfaces.filter((i) => names.includes(i.name));
}

const every = (e: Env, test: (i: InterfaceConfig) => boolean): boolean => {
  const list = selected(e);
  return list.length > 0 && list.every(test);
};

export const ON_PHYSICAL: NodeOptions = { when: (e) => every(e, (i) => i.kind === 'physical') };
export const ON_SWITCH_PORT: NodeOptions = { when: (e) => e.model.kind === 'switch' && every(e, (i) => i.kind === 'physical') };
/** Layer-2 ports (they have a `switchport` block). */
export const ON_L2_PORT: NodeOptions = { when: (e) => every(e, (i) => !!i.switchport) };
/** Anything that can hold an address: routed ports, subinterfaces, SVIs, loopbacks. */
export const ON_ROUTED: NodeOptions = { when: (e) => every(e, (i) => !i.switchport) };
export const ON_SUBIF: NodeOptions = { when: (e) => every(e, (i) => i.kind === 'subinterface') };
export const ON_L3_PHYSICAL: NodeOptions = { when: (e) => e.cls === 'l3switch' && every(e, (i) => i.kind === 'physical') };

/** `%SYS-5-CONFIG_I` when configuration mode is left from a terminal. */
export function logConfigured(c: Cli): void {
  if (!c.interactive) return;
  const by = c.host.via === 'vty' ? `${c.host.user ? `${c.host.user} on ` : ''}vty0${c.host.from ? ` (${c.host.from})` : ''}` : 'console';
  c.sim.log(c.deviceId, { severity: 5, facility: 'SYS', mnemonic: 'CONFIG_I', message: `Configured from console by ${by}` });
}

export function leaveConfig(c: Cli): void {
  if (c.mode.id === 'user' || c.mode.id === 'priv') return;
  c.setMode({ id: 'priv' });
  logConfigured(c);
}

/** `address & ~wildcard` (how IOS stores ACL and OSPF network statements). */
export function maskedByWildcard(address: string, wildcard: string): string {
  const a = parseIpv4(address) ?? 0;
  const w = parseIpv4(wildcard) ?? 0;
  const n = (a & ~w) >>> 0;
  return `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

/** Address of the device a session would use to reach `target` (best effort, for `show users` on the far end). */
export function sourceAddressFor(c: Cli, target: string): string | undefined {
  const dev = c.device;
  const up = Object.values(dev.runtime.interfaces).filter((i) => i.protocolUp && i.ipv4);
  if (!isValidIpv4(target)) return up[0]?.ipv4?.address;
  const t = parseIpv4(target)!;
  const onLink = up.find((i) => ((parseIpv4(i.ipv4!.address)! ^ t) & parseIpv4(i.ipv4!.mask)!) === 0);
  if (onLink) return onLink.ipv4!.address;
  let best: { prefix: number; iface?: string } | undefined;
  for (const r of dev.runtime.routes) {
    const net = parseIpv4(r.network);
    const mask = parseIpv4(r.mask);
    if (net === null || mask === null || ((t & mask) >>> 0) !== net) continue;
    if (!best || r.prefixLen > best.prefix) best = { prefix: r.prefixLen, iface: r.interface };
  }
  return up.find((i) => i.name === best?.iface)?.ipv4?.address ?? up[0]?.ipv4?.address;
}
