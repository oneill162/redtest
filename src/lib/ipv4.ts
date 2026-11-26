/** IPv4 helpers shared by the simulator, the CLIs and the calculators. Addresses are dotted strings; uint32 internally. */

export function parseIpv4(text: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(m[i]);
    if (octet > 255) return null;
    n = n * 256 + octet;
  }
  return n >>> 0;
}

export function formatIpv4(n: number): string {
  const v = n >>> 0;
  return `${v >>> 24}.${(v >>> 16) & 255}.${(v >>> 8) & 255}.${v & 255}`;
}

export function isValidIpv4(text: string): boolean {
  return parseIpv4(text) !== null;
}

/** Prefix length for a contiguous mask, or null if the mask is invalid/non-contiguous. */
export function maskToPrefix(mask: string): number | null {
  const n = parseIpv4(mask);
  if (n === null) return null;
  const inverted = ~n >>> 0;
  if ((inverted & (inverted + 1)) !== 0) return null;
  let prefix = 0;
  for (let bit = 31; bit >= 0 && (n >>> bit) & 1; bit--) prefix++;
  return prefix;
}

export function prefixToMask(prefix: number): string {
  if (prefix <= 0) return '0.0.0.0';
  if (prefix >= 32) return '255.255.255.255';
  return formatIpv4((0xffffffff << (32 - prefix)) >>> 0);
}

export function isValidMask(mask: string): boolean {
  return maskToPrefix(mask) !== null;
}

function need(text: string): number {
  const n = parseIpv4(text);
  if (n === null) throw new Error(`Invalid IPv4 address: ${text}`);
  return n;
}

export function networkAddress(ip: string, mask: string): string {
  return formatIpv4((need(ip) & need(mask)) >>> 0);
}

export function broadcastAddress(ip: string, mask: string): string {
  return formatIpv4(((need(ip) & need(mask)) | (~need(mask) >>> 0)) >>> 0);
}

/** True if `ip` belongs to the subnet `network`/`mask` (network may be any address inside it). */
export function inSubnet(ip: string, network: string, mask: string): boolean {
  const m = need(mask);
  return ((need(ip) & m) >>> 0) === ((need(network) & m) >>> 0);
}

export function sameSubnet(a: string, b: string, mask: string): boolean {
  return inSubnet(a, b, mask);
}

export function wildcardFromMask(mask: string): string {
  return formatIpv4(~need(mask) >>> 0);
}

export function maskFromWildcard(wildcard: string): string {
  return formatIpv4(~need(wildcard) >>> 0);
}

/** Cisco wildcard match: bits set in the wildcard are "don't care". */
export function matchesWildcard(ip: string, base: string, wildcard: string): boolean {
  const care = ~need(wildcard) >>> 0;
  return ((need(ip) & care) >>> 0) === ((need(base) & care) >>> 0);
}

export interface Cidr {
  address: string;
  prefix: number;
  mask: string;
}

/** Parses "192.168.1.10/24". Returns null when malformed. */
export function parseCidr(text: string): Cidr | null {
  const m = /^([\d.]+)\/(\d{1,2})$/.exec(text.trim());
  if (!m || !isValidIpv4(m[1])) return null;
  const prefix = Number(m[2]);
  if (prefix > 32) return null;
  return { address: m[1], prefix, mask: prefixToMask(prefix) };
}

/** Usable host addresses in a subnet (RFC 3021: /31 has 2, /32 has 1). */
export function usableHosts(prefix: number): number {
  if (prefix >= 32) return 1;
  if (prefix === 31) return 2;
  return 2 ** (32 - prefix) - 2;
}

export function addToIpv4(ip: string, delta: number): string {
  return formatIpv4((need(ip) + delta) >>> 0);
}

export function compareIpv4(a: string, b: string): number {
  return need(a) - need(b);
}

export function isBetween(ip: string, start: string, end: string): boolean {
  const n = need(ip);
  return n >= need(start) && n <= need(end);
}

/** "11000000.10101000.00000001.00001010" */
export function ipv4ToBinary(ip: string): string {
  return ip
    .split('.')
    .map((o) => Number(o).toString(2).padStart(8, '0'))
    .join('.');
}

export type Ipv4Scope = 'private' | 'public' | 'loopback' | 'link-local' | 'multicast' | 'broadcast' | 'unspecified' | 'cgnat' | 'reserved';

export function ipv4Scope(ip: string): Ipv4Scope {
  const n = need(ip);
  const a = n >>> 24;
  const b = (n >>> 16) & 255;
  if (n === 0) return 'unspecified';
  if (n === 0xffffffff) return 'broadcast';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'link-local';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240 || a === 0) return 'reserved';
  return 'public';
}

export function ipv4Class(ip: string): 'A' | 'B' | 'C' | 'D' | 'E' {
  const a = need(ip) >>> 24;
  if (a < 128) return 'A';
  if (a < 192) return 'B';
  if (a < 224) return 'C';
  if (a < 240) return 'D';
  return 'E';
}
