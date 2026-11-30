/** Small pure helpers shared by the IOS CLI: text layout, VLAN lists, password encodings, clock formatting. */
import { formatIpv4, maskToPrefix, parseIpv4 } from '@/lib/ipv4';

// ───────────────────────── text ─────────────────────────

export function padEnd(text: string | number, width: number): string {
  return String(text).padEnd(width);
}

export function padStart(text: string | number, width: number): string {
  return String(text).padStart(width);
}

/** Longest common prefix length, case-insensitive. */
export function commonPrefixLength(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  return i;
}

// ───────────────────────── VLAN lists ─────────────────────────

/** "1,10-12,20" → [1,10,11,12,20] (sorted, unique). Null when the text is not a valid list of 1-4094. */
export function parseVlanList(text: string, max = 4094): number[] | null {
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(text)) return null;
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const [a, b] = part.split('-').map(Number) as [number, number | undefined];
    const end = b ?? a;
    if (a < 1 || end > max || end < a) return null;
    for (let v = a; v <= end; v++) out.add(v);
  }
  return [...out].sort((x, y) => x - y);
}

/** [1,10,11,12,20] → "1,10-12,20". */
export function formatVlanList(vlans: readonly number[]): string {
  const sorted = [...new Set(vlans)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!;
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) end = sorted[++i]!;
    parts.push(start === end ? String(start) : `${start}-${end}`);
  }
  return parts.join(',');
}

// ───────────────────────── addresses ─────────────────────────

export function prefixOf(mask: string): number {
  return maskToPrefix(mask) ?? 0;
}

/** Classful network of an address: { network, prefix }. */
export function classfulNetwork(address: string): { network: string; prefix: number } {
  const n = parseIpv4(address) ?? 0;
  const first = n >>> 24;
  const prefix = first < 128 ? 8 : first < 192 ? 16 : 24;
  const mask = prefix === 8 ? 0xff000000 : prefix === 16 ? 0xffff0000 : 0xffffff00;
  return { network: formatIpv4((n & mask) >>> 0), prefix };
}

/** True when `wildcard` is a valid inverse mask written as dotted decimal (any bit pattern is accepted by IOS). */
export function isDotted(text: string): boolean {
  return parseIpv4(text) !== null;
}

// ───────────────────────── passwords ─────────────────────────

const XLAT = 'dsfd;kfoA,.iyewrkldJKDHSUBsgvca69834ncxv9873254k;fg87';

/** The classic reversible "type 7" encoding used by `service password-encryption`. */
export function encodeType7(plain: string): string {
  const seed = plain.length % 16;
  let out = String(seed).padStart(2, '0');
  for (let i = 0; i < plain.length; i++) {
    const x = plain.charCodeAt(i) ^ XLAT.charCodeAt((seed + i) % XLAT.length);
    out += (x & 0xff).toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

export function decodeType7(text: string): string | null {
  if (!/^\d{2}([0-9A-Fa-f]{2})*$/.test(text)) return null;
  const seed = Number(text.slice(0, 2));
  if (seed > 15) return null;
  let out = '';
  for (let i = 2, n = 0; i < text.length; i += 2, n++) {
    out += String.fromCharCode(parseInt(text.slice(i, i + 2), 16) ^ XLAT.charCodeAt((seed + n) % XLAT.length));
  }
  return out;
}

const B64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Marks a secret that was entered already hashed by a real device: it prints verbatim and matches nothing. */
export const OPAQUE_SECRET = '\u0001';

function mix(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function textHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

function keystream(salt: string, length: number): number[] {
  const out: number[] = [];
  let state = textHash(salt);
  for (let i = 0; i < length; i++) {
    state = mix(state + i);
    out.push(state & 0xff);
  }
  return out;
}

/**
 * Text shown for `enable secret` / `username … secret` (looks like the MD5 "type 5" form: `$1$salt$hash`).
 * The simulator keeps secrets in clear inside the device configuration, so this is a reversible stand-in for
 * the real one-way hash: `decodeSecret5` gets the secret back when the text is pasted into another device.
 */
export function encodeSecret5(plain: string): string {
  if (plain.startsWith(OPAQUE_SECRET)) return plain.slice(1);
  const h = textHash(plain);
  let salt = '';
  for (let i = 0; i < 4; i++) salt += B64[(h >>> (i * 6)) & 63];
  const data = [...plain].map((ch) => ch.charCodeAt(0) & 0xff);
  const bytes = [data.length & 0xff, (h >>> 24) & 0xff, ...data];
  while (bytes.length < 16) bytes.push(0);
  const key = keystream(salt, bytes.length);
  const mixed = bytes.map((b, i) => b ^ key[i]!);
  let body = '';
  for (let i = 0; i < mixed.length; i += 3) {
    const chunk = (mixed[i]! << 16) | ((mixed[i + 1] ?? 0) << 8) | (mixed[i + 2] ?? 0);
    const chars = i + 2 < mixed.length ? 4 : i + 1 < mixed.length ? 3 : 2;
    for (let c = 0; c < chars; c++) body += B64[(chunk >>> (18 - 6 * c)) & 63];
  }
  return `$1$${salt}$${body}`;
}

/** Inverse of `encodeSecret5`; null when the text was not produced by it (a hash copied from real equipment). */
export function decodeSecret5(text: string): string | null {
  const m = /^\$1\$([./0-9A-Za-z]{4})\$([./0-9A-Za-z]+)$/.exec(text);
  if (!m) return null;
  const salt = m[1]!;
  const body = m[2]!;
  const mixed: number[] = [];
  for (let i = 0; i < body.length; i += 4) {
    const part = body.slice(i, i + 4);
    let chunk = 0;
    for (let c = 0; c < 4; c++) chunk = (chunk << 6) | (c < part.length ? B64.indexOf(part[c]!) : 0);
    mixed.push((chunk >>> 16) & 0xff);
    if (part.length > 2) mixed.push((chunk >>> 8) & 0xff);
    if (part.length > 3) mixed.push(chunk & 0xff);
  }
  const key = keystream(salt, mixed.length);
  const bytes = mixed.map((b, i) => b ^ key[i]!);
  const length = bytes[0] ?? 0;
  if (length + 2 > bytes.length) return null;
  const plain = String.fromCharCode(...bytes.slice(2, 2 + length));
  const h = textHash(plain);
  if (((h >>> 24) & 0xff) !== bytes[1]) return null;
  if (encodeSecret5(plain) !== text) return null;
  return plain;
}

// ───────────────────────── clock ─────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** A device that never had its clock set starts at 00:00:00 UTC, Mar 1 1993 (and prints a leading "*"). */
export const CLOCK_EPOCH_MS = Date.UTC(1993, 2, 1, 0, 0, 0);

export function monthIndex(text: string): number {
  const t = text.toLowerCase();
  if (t.length < 3) return -1;
  const full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  return full.findIndex((m) => m.startsWith(t));
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** `show clock`: "*00:01:23.456 UTC Mon Mar 1 1993". */
export function formatClock(epochMs: number, authoritative: boolean): string {
  const d = new Date(epochMs);
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}.${String(d.getUTCMilliseconds()).padStart(3, '0')}`;
  return `${authoritative ? '' : '*'}${time} UTC ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${d.getUTCFullYear()}`;
}

/** Syslog timestamp: "*Mar  1 00:01:23.456". */
export function formatLogStamp(epochMs: number, authoritative: boolean): string {
  const d = new Date(epochMs);
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}.${String(d.getUTCMilliseconds()).padStart(3, '0')}`;
  return `${authoritative ? '' : '*'}${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${time}`;
}

/** "Mar 02 1993 12:00 AM" (DHCP lease expiration). */
export function formatLeaseDate(epochMs: number): string {
  const d = new Date(epochMs);
  const h = d.getUTCHours();
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${MONTHS[d.getUTCMonth()]} ${two(d.getUTCDate())} ${d.getUTCFullYear()} ${two(hour12)}:${two(d.getUTCMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

/** hh:mm:ss of a duration (ARP age, idle time, dead timers). */
export function formatHms(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${two(Math.floor(total / 3600))}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
}

/** "1 hour, 2 minutes" / "3 minutes" / "2 days, 1 hour, 5 minutes" (show version uptime). */
export function formatUptime(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const parts: string[] = [];
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) parts.push(plural(days, 'day'));
  if (hours > 0) parts.push(plural(hours, 'hour'));
  parts.push(plural(minutes % 60, 'minute'));
  return parts.join(', ');
}

// ───────────────────────── named TCP/UDP ports ─────────────────────────

export const TCP_PORT_NAMES: Record<string, number> = {
  bgp: 179, daytime: 13, discard: 9, domain: 53, echo: 7, finger: 79, ftp: 21, 'ftp-data': 20, gopher: 70, ident: 113, irc: 194,
  nntp: 119, pop2: 109, pop3: 110, smtp: 25, sunrpc: 111, telnet: 23, time: 37, whois: 43, www: 80,
};
export const UDP_PORT_NAMES: Record<string, number> = {
  biff: 512, bootpc: 68, bootps: 67, discard: 9, dnsix: 195, domain: 53, echo: 7, isakmp: 500, nameserver: 42, 'netbios-dgm': 138,
  'netbios-ns': 137, ntp: 123, rip: 520, snmp: 161, snmptrap: 162, sunrpc: 111, syslog: 514, tftp: 69, time: 37, who: 513,
};

export function portName(protocol: 'tcp' | 'udp', port: number): string {
  const table = protocol === 'tcp' ? TCP_PORT_NAMES : UDP_PORT_NAMES;
  for (const [name, value] of Object.entries(table)) if (value === port) return name;
  return String(port);
}
