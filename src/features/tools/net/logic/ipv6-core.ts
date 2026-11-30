/**
 * IPv6 text parsing and formatting (RFC 4291 text forms, RFC 5952 canonical compression).
 * Addresses are handled as 8 groups of 16 bits or as one 128-bit BigInt.
 */
import { formatIpv4, parseIpv4 } from '@/lib/ipv4';
import { fail, ok } from './result';
import type { Result } from './result';

export const IPV6_BITS = 128;
export const IPV6_MAX = (1n << 128n) - 1n;

export interface ParsedIpv6 {
  /** 8 groups, each 0–65535. */
  groups: number[];
  value: bigint;
  /** Zone id after "%" (e.g. "eth0"), or null. */
  zone: string | null;
  /** Prefix length after "/", or null. */
  prefix: number | null;
  /** True when the text ended in dotted IPv4 ("::ffff:192.0.2.1"). */
  embeddedIpv4Text: boolean;
}

export function groupsToBigInt(groups: readonly number[]): bigint {
  let value = 0n;
  for (const group of groups) value = (value << 16n) | BigInt(group);
  return value;
}

export function bigIntToGroups(value: bigint): number[] {
  const groups: number[] = [];
  for (let i = 7; i >= 0; i--) groups.push(Number((value >> BigInt(i * 16)) & 0xffffn));
  return groups;
}

/** Full form: 8 groups of 4 lowercase hex digits. */
export function expandGroups(groups: readonly number[]): string {
  return groups.map((g) => g.toString(16).padStart(4, '0')).join(':');
}

export interface ZeroRun {
  /** Index of the first group of the run. */
  start: number;
  length: number;
}

/** The run of zero groups that RFC 5952 replaces with "::": the longest one (≥ 2 groups), leftmost on a tie. */
export function longestZeroRun(groups: readonly number[]): ZeroRun | null {
  let best: ZeroRun | null = null;
  let start = -1;
  for (let i = 0; i <= groups.length; i++) {
    if (i < groups.length && groups[i] === 0) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      const length = i - start;
      if (length >= 2 && (best === null || length > best.length)) best = { start, length };
      start = -1;
    }
  }
  return best;
}

/** RFC 5952 canonical text: lowercase, no leading zeros, "::" for the longest run of two or more zero groups. */
export function compressGroups(groups: readonly number[]): string {
  const hex = groups.map((g) => g.toString(16));
  const run = longestZeroRun(groups);
  if (!run) return hex.join(':');
  const head = hex.slice(0, run.start).join(':');
  const tail = hex.slice(run.start + run.length).join(':');
  return `${head}::${tail}`;
}

export function formatIpv6(value: bigint): string {
  return compressGroups(bigIntToGroups(value));
}

export function expandIpv6Value(value: bigint): string {
  return expandGroups(bigIntToGroups(value));
}

/** Mask with the first `prefix` bits set. */
export function ipv6Mask(prefix: number): bigint {
  if (prefix <= 0) return 0n;
  if (prefix >= 128) return IPV6_MAX;
  return IPV6_MAX ^ ((1n << BigInt(128 - prefix)) - 1n);
}

function invalid(message: string, field: string): Result<ParsedIpv6> {
  return fail('invalid-ipv6', message, { field });
}

/**
 * Parses an IPv6 address in any RFC 4291 text form. Accepts an optional "/prefix", a "%zone" suffix,
 * surrounding brackets and an embedded dotted IPv4 tail. Errors are explained in Spanish.
 */
export function parseIpv6(input: string, field = 'address'): Result<ParsedIpv6> {
  if (typeof input !== 'string' || input.trim() === '') {
    return fail('empty', 'Escribe una dirección IPv6, por ejemplo 2001:db8::1.', { field });
  }
  let text = input.trim();

  let prefix: number | null = null;
  const slash = text.lastIndexOf('/');
  if (slash >= 0) {
    const prefixText = text.slice(slash + 1).trim();
    if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > 128) {
      return fail('invalid-prefix', `"/${prefixText}" no es un prefix IPv6 válido: va de /0 a /128.`, { field });
    }
    prefix = Number(prefixText);
    text = text.slice(0, slash).trim();
  }
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1).trim();

  let zone: string | null = null;
  const percent = text.indexOf('%');
  if (percent >= 0) {
    zone = text.slice(percent + 1);
    text = text.slice(0, percent);
    if (zone === '') return invalid('Después de "%" debe ir el nombre de la interfaz (zone id), por ejemplo fe80::1%eth0.', field);
  }

  if (text === '') return fail('empty', 'Escribe una dirección IPv6, por ejemplo 2001:db8::1.', { field });
  if (!text.includes(':')) {
    return invalid(
      parseIpv4(text) !== null
        ? `"${text}" es una dirección IPv4. Una dirección IPv6 se escribe en hexadecimal con grupos separados por ":" (ejemplo: 2001:db8::1).`
        : `"${text}" no es una dirección IPv6: faltan los ":" que separan los grupos (ejemplo: 2001:db8::1).`,
      field,
    );
  }
  const badChar = /[^0-9a-fA-F:.]/.exec(text);
  if (badChar) {
    return invalid(`"${badChar[0]}" no es válido en una dirección IPv6: solo se usan dígitos hexadecimales (0–9, a–f) y ":".`, field);
  }

  // Embedded IPv4 in the last 32 bits.
  let embeddedIpv4Text = false;
  if (text.includes('.')) {
    const lastColon = text.lastIndexOf(':');
    const v4 = parseIpv4(text.slice(lastColon + 1));
    if (v4 === null) {
      return invalid(`La parte IPv4 "${text.slice(lastColon + 1)}" no es válida. Solo los últimos 32 bits pueden escribirse como IPv4 (ejemplo: ::ffff:192.0.2.1).`, field);
    }
    embeddedIpv4Text = true;
    text = `${text.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }

  if (text.includes(':::')) return invalid('Hay tres ":" seguidos. La abreviatura de ceros se escribe con exactamente dos: "::".', field);
  const doubleColons = text.split('::').length - 1;
  if (doubleColons > 1) {
    return invalid('"::" solo puede aparecer una vez; si hubiera dos no se sabría cuántos grupos de ceros reemplaza cada uno.', field);
  }

  let groupTexts: string[];
  if (doubleColons === 1) {
    const [headText, tailText] = text.split('::');
    const head = headText === '' ? [] : headText.split(':');
    const tail = tailText === '' ? [] : tailText.split(':');
    const missing = 8 - head.length - tail.length;
    if (missing < 1) {
      return invalid(`Hay demasiados grupos: una dirección IPv6 tiene 8 y "::" debe reemplazar al menos uno (escribiste ${head.length + tail.length} más el "::").`, field);
    }
    groupTexts = [...head, ...new Array<string>(missing).fill('0'), ...tail];
  } else {
    groupTexts = text.split(':');
    if (groupTexts.length !== 8) {
      return invalid(
        groupTexts.length < 8
          ? `Faltan grupos: una dirección IPv6 tiene 8 grupos de 16 bits y escribiste ${groupTexts.length}. Si omitiste ceros, márcalo con "::".`
          : `Sobran grupos: una dirección IPv6 tiene 8 grupos de 16 bits y escribiste ${groupTexts.length}.`,
        field,
      );
    }
  }

  const groups: number[] = [];
  for (let i = 0; i < groupTexts.length; i++) {
    const group = groupTexts[i];
    if (group === '') return invalid('Hay un ":" suelto al inicio, al final o un grupo vacío. Cada grupo lleva de 1 a 4 dígitos hexadecimales.', field);
    if (group.length > 4) return invalid(`El grupo "${group}" tiene ${group.length} dígitos: cada grupo lleva como máximo 4 dígitos hexadecimales (16 bits).`, field);
    groups.push(parseInt(group, 16));
  }

  return ok({ groups, value: groupsToBigInt(groups), zone, prefix, embeddedIpv4Text });
}

/** Dotted IPv4 text of the last 32 bits of an address. */
export function lowIpv4(value: bigint): string {
  return formatIpv4(Number(value & 0xffffffffn));
}
