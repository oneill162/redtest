/** Small text-formatting helpers shared by the commands. */
import { parseIpv4, formatIpv4, maskToPrefix } from '@/lib/ipv4';

export const padR = (s: string, n: number): string => s.padEnd(n, ' ');
export const padL = (s: string, n: number): string => s.padStart(n, ' ');

/** Aligns rows of cells in columns separated by `gap` spaces (the last column is not padded). */
export function columns(rows: string[][], gap = 2): string[] {
  const widths: number[] = [];
  for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, c.length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i] + gap))).join(''));
}

/** iputils/traceroute number format: three significant digits ("0.512", "12.5", "123"). */
export function rtt3(ms: number): string {
  if (ms >= 100) return ms.toFixed(0);
  if (ms >= 10) return ms.toFixed(1);
  return ms.toFixed(2);
}

/** Link-local IPv6 address derived from a MAC (EUI-64), e.g. "fe80::5054:ff:fe12:3456". */
export function linkLocalFromMac(mac: string): string {
  const b = mac.split(':').map((h) => parseInt(h, 16));
  if (b.length !== 6 || b.some((x) => Number.isNaN(x))) return 'fe80::1';
  b[0] ^= 2;
  const g = (hi: number, lo: number): string => (hi * 256 + lo).toString(16);
  return `fe80::${g(b[0], b[1])}:${g(b[2], 0xff)}:${g(0xfe, b[3])}:${g(b[4], b[5])}`;
}

/** "255.255.255.0" → 24; falls back to 32. */
export function prefixOf(mask: string): number {
  return maskToPrefix(mask) ?? 32;
}

export function broadcastOf(address: string, mask: string): string {
  const a = parseIpv4(address);
  const m = parseIpv4(mask);
  if (a === null || m === null) return '0.0.0.0';
  return formatIpv4(((a & m) | (~m >>> 0)) >>> 0);
}

/** Human bytes as `ifconfig` prints them: "12.0 KB". */
export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Deterministic 43-character base64-like fingerprint (SHA256:xxxx) from any text. */
export function fingerprint(seed: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let h = 2166136261;
  let out = '';
  for (let i = 0; i < 43; i++) {
    h ^= seed.charCodeAt(i % seed.length) + i;
    h = Math.imul(h, 16777619) >>> 0;
    out += alphabet[(h >>> 7) % 64];
  }
  return `SHA256:${out}`;
}

/** Parses "2.5" or "3" seconds into ms; undefined when invalid. */
export function secondsToMs(text: string): number | undefined {
  if (!/^\d+(\.\d+)?$/.test(text)) return undefined;
  return Math.round(Number(text) * 1000);
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}
