/**
 * Internal IPv4 helpers for the calculators: tolerant input parsing with Spanish errors, block arithmetic on
 * unsigned 32-bit values (kept as plain numbers; no signed bit tricks) and scope/class classification.
 */
import { formatIpv4, ipv4Class, maskToPrefix, parseIpv4, prefixToMask, usableHosts } from '@/lib/ipv4';
import { IPV4_SCOPE_LABELS, IPV4_SPECIAL_RANGES } from './data/reserved';
import type { Ipv4ScopeId, Ipv4SpecialRange } from './data/reserved';
import { fail, forward, ok } from './result';
import type { Result } from './result';

export const ADDRESS_SPACE = 2 ** 32;

/** Number of addresses in a block of the given prefix (2^(32 − prefix)). */
export function blockSize(prefix: number): number {
  return 2 ** (32 - prefix);
}

/** First address of the block of `prefix` that contains `value`. */
export function networkOf(value: number, prefix: number): number {
  const size = blockSize(prefix);
  return Math.floor(value / size) * size;
}

/** Last address of the block of `prefix` that contains `value`. */
export function lastOf(value: number, prefix: number): number {
  return networkOf(value, prefix) + blockSize(prefix) - 1;
}

export function isValidPrefix(prefix: unknown): prefix is number {
  return typeof prefix === 'number' && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32;
}

/** 32 characters, most significant bit first. */
export function toBits32(value: number): string {
  return (value >>> 0).toString(2).padStart(32, '0');
}

/** "11000000.10101000.00000001.00001010" */
export function dottedBits(value: number): string {
  const bits = toBits32(value);
  return `${bits.slice(0, 8)}.${bits.slice(8, 16)}.${bits.slice(16, 24)}.${bits.slice(24)}`;
}

export function octetsOf(value: number): [number, number, number, number] {
  const v = value >>> 0;
  return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

export function popcount32(value: number): number {
  let v = value >>> 0;
  let count = 0;
  while (v) {
    count += v & 1;
    v >>>= 1;
  }
  return count;
}

/** Smallest exponent e with 2^e ≥ n (n ≥ 1). */
export function ceilLog2(n: number): number {
  let exponent = 0;
  let power = 1;
  while (power < n) {
    power *= 2;
    exponent++;
  }
  return exponent;
}

/** Explains in Spanish why a text is not a valid IPv4 address. */
export function explainInvalidIpv4(text: string): string {
  const value = text.trim();
  if (value === '') return 'Falta la dirección IPv4.';
  if (value.includes(':')) return `"${value}" parece una dirección IPv6 o una MAC; aquí se espera una dirección IPv4 como 192.168.1.10.`;
  if (/[^\d.]/.test(value)) return `"${value}" no es una dirección IPv4: solo puede llevar números y puntos (ejemplo: 192.168.1.10).`;
  const parts = value.split('.');
  if (parts.length !== 4) {
    return `Una dirección IPv4 tiene 4 octetos separados por puntos; "${value}" tiene ${parts.length}.`;
  }
  const emptyIndex = parts.findIndex((p) => p === '');
  if (emptyIndex >= 0) return `Al octeto ${emptyIndex + 1} de "${value}" le falta el valor.`;
  const bigIndex = parts.findIndex((p) => Number(p) > 255 || p.length > 3);
  if (bigIndex >= 0) {
    return `El octeto ${bigIndex + 1} (${parts[bigIndex]}) está fuera de rango: cada octeto va de 0 a 255.`;
  }
  return `"${value}" no es una dirección IPv4 válida.`;
}

/** Parses one IPv4 address, returning its uint32 value or a Spanish error. */
export function parseAddress(text: string, field = 'address'): Result<number> {
  if (typeof text !== 'string' || text.trim() === '') {
    return fail('empty', 'Escribe una dirección IPv4, por ejemplo 192.168.1.10.', { field });
  }
  const value = parseIpv4(text.trim().replace(/\s*\.\s*/g, '.'));
  if (value === null) return fail('invalid-ipv4', explainInvalidIpv4(text), { field });
  return ok(value);
}

/** Canonical dotted text for anything `parseAddress` accepts ("010.001.1.1" → "10.1.1.1"). */
export function canonicalIpv4(value: number): string {
  return formatIpv4(value);
}

export type MaskNotation = 'cidr' | 'mask' | 'wildcard' | 'classful';

export interface ParsedMask {
  prefix: number;
  mask: string;
  wildcard: string;
  notation: Exclude<MaskNotation, 'classful'>;
}

export interface ParseMaskOptions {
  /**
   * How to read the two values that are valid both as mask and as wildcard (0.0.0.0 and 255.255.255.255).
   * Default 'mask'.
   */
  ambiguous?: 'mask' | 'wildcard';
  /** Accept a wildcard mask (inverse mask) as well as a subnet mask. Default true. */
  allowWildcard?: boolean;
}

function maskInfo(prefix: number, notation: ParsedMask['notation']): ParsedMask {
  const maskValue = ADDRESS_SPACE - blockSize(prefix);
  return {
    prefix,
    mask: prefixToMask(prefix),
    wildcard: formatIpv4(ADDRESS_SPACE - 1 - maskValue),
    notation,
  };
}

/**
 * Parses the "size" part of a network: "/20", "20", "255.255.240.0" or the wildcard "0.0.15.255".
 */
export function parseMaskLike(text: string | number, options: ParseMaskOptions = {}, field = 'prefix'): Result<ParsedMask> {
  if (typeof text === 'number') {
    if (!isValidPrefix(text)) {
      return fail('invalid-prefix', `El prefix debe ser un número entero entre 0 y 32; recibí ${text}.`, { field });
    }
    return ok(maskInfo(text, 'cidr'));
  }
  const raw = (text ?? '').trim();
  if (raw === '') return fail('empty', 'Falta el prefix o la subnet mask (por ejemplo /24 o 255.255.255.0).', { field });

  const prefixMatch = /^\/?\s*(\d+)$/.exec(raw);
  if (prefixMatch) {
    const prefix = Number(prefixMatch[1]);
    if (prefixMatch[1].length > 2 || prefix > 32) {
      return fail('invalid-prefix', `/${prefixMatch[1]} no existe en IPv4: el prefix va de /0 a /32.`, { field });
    }
    return ok(maskInfo(prefix, 'cidr'));
  }

  const dotted = raw.replace(/^\//, '').trim();
  const value = parseIpv4(dotted.replace(/\s*\.\s*/g, '.'));
  if (value === null) {
    return fail(
      'invalid-mask',
      `"${raw}" no es un prefix ni una subnet mask. Usa /24, 255.255.255.0 o un wildcard como 0.0.0.255.`,
      { field },
    );
  }
  const canonical = formatIpv4(value);
  const asMask = maskToPrefix(canonical);
  const asWildcard = options.allowWildcard === false ? null : maskToPrefix(formatIpv4(ADDRESS_SPACE - 1 - value));
  if (asMask !== null && asWildcard !== null) {
    // Only 0.0.0.0 and 255.255.255.255 are valid both ways.
    return options.ambiguous === 'wildcard' ? ok(maskInfo(asWildcard, 'wildcard')) : ok(maskInfo(asMask, 'mask'));
  }
  if (asMask !== null) return ok(maskInfo(asMask, 'mask'));
  if (asWildcard !== null) return ok(maskInfo(asWildcard, 'wildcard'));
  return fail(
    'invalid-mask',
    `${canonical} no es una subnet mask válida: en binario sus bits en 1 deben ir todos seguidos desde la izquierda (${dottedBits(value)}).`,
    {
      field,
      hint: 'Los únicos valores posibles en un octeto de máscara son 0, 128, 192, 224, 240, 248, 252, 254 y 255.',
    },
  );
}

/** Structured alternative to the text input: an address plus exactly one of prefix / mask / wildcard. */
export interface Ipv4NetworkInput {
  address: string;
  prefix?: number;
  mask?: string;
  wildcard?: string;
}

export interface ParsedIpv4Network {
  /** Address exactly as understood, canonical dotted form (may have host bits set). */
  address: string;
  addressValue: number;
  prefix: number;
  mask: string;
  wildcard: string;
  /** How the size was written: "/20", a dotted mask, a wildcard, or nothing (classful default assumed). */
  notation: MaskNotation;
}

export interface ParseNetworkOptions extends ParseMaskOptions {
  /**
   * When the text has no prefix/mask, assume the classful default mask (A /8, B /16, C /24) instead of failing.
   * Default false.
   */
  assumeClassful?: boolean;
}

const CLASSFUL_PREFIX: Record<'A' | 'B' | 'C', number> = { A: 8, B: 16, C: 24 };

/**
 * Parses a network typed in any of the usual ways:
 * "10.0.0.5/20", "10.0.0.5 /20", "10.0.0.5 255.255.240.0", "10.0.0.5 mask 255.255.240.0",
 * "10.0.0.5 0.0.15.255" (wildcard), "10.0.0.5/255.255.240.0" or a structured `{ address, prefix }`.
 */
export function parseIpv4Network(
  input: string | Ipv4NetworkInput,
  options: ParseNetworkOptions = {},
  field = 'input',
): Result<ParsedIpv4Network> {
  let addressText: string;
  let sizeText: string | number | null;
  let maskOptions: ParseMaskOptions = options;

  if (typeof input === 'string') {
    let text = input.trim();
    if (text === '') {
      return fail('empty', 'Escribe una dirección con su prefix, por ejemplo 192.168.1.10/24.', { field });
    }
    if (/wildcard/i.test(text)) maskOptions = { ...options, ambiguous: 'wildcard' };
    text = text.replace(/\b(netmask|subnet\s+mask|mask|wildcard|m[aá]scara)\b/gi, ' ').trim();
    const slash = text.indexOf('/');
    if (slash >= 0) {
      addressText = text.slice(0, slash).trim();
      sizeText = text.slice(slash + 1).trim();
      if (sizeText === '') {
        return fail('invalid-prefix', 'Falta el número después de la barra (por ejemplo /24).', { field });
      }
    } else {
      const tokens = text.split(/[\s,;]+/).filter(Boolean);
      if (tokens.length > 2) {
        return fail(
          'invalid-format',
          `No entendí "${input.trim()}". Escribe la dirección y luego el prefix o la máscara: 10.0.0.5/20 o 10.0.0.5 255.255.240.0.`,
          { field },
        );
      }
      addressText = tokens[0] ?? '';
      sizeText = tokens.length === 2 ? tokens[1] : null;
    }
  } else if (input && typeof input === 'object') {
    addressText = input.address ?? '';
    const given = [input.prefix, input.mask, input.wildcard].filter((v) => v !== undefined && v !== '');
    if (given.length > 1) {
      return fail('invalid-option', 'Indica solo uno: prefix, mask o wildcard.', { field });
    }
    if (input.wildcard !== undefined && input.wildcard !== '') {
      sizeText = input.wildcard;
      maskOptions = { ...options, ambiguous: 'wildcard' };
    } else if (input.mask !== undefined && input.mask !== '') {
      sizeText = input.mask;
      maskOptions = { ...options, ambiguous: 'mask' };
    } else sizeText = input.prefix ?? null;
  } else {
    return fail('empty', 'Escribe una dirección con su prefix, por ejemplo 192.168.1.10/24.', { field });
  }

  const address = parseAddress(addressText, field);
  if (!address.ok) return forward(address);
  const addressValue = address.value;

  if (sizeText === null) {
    const ipClass = ipv4Class(formatIpv4(addressValue));
    if (!options.assumeClassful) {
      return fail(
        'invalid-prefix',
        `Falta el prefix o la subnet mask de ${formatIpv4(addressValue)}. Escríbelo como ${formatIpv4(addressValue)}/24 o con la máscara separada por un espacio.`,
        { field },
      );
    }
    if (ipClass === 'D' || ipClass === 'E') {
      return fail(
        'invalid-prefix',
        `${formatIpv4(addressValue)} es de clase ${ipClass} y no tiene máscara por defecto; indica el prefix.`,
        { field },
      );
    }
    const info = maskInfo(CLASSFUL_PREFIX[ipClass], 'cidr');
    return ok({ address: formatIpv4(addressValue), addressValue, prefix: info.prefix, mask: info.mask, wildcard: info.wildcard, notation: 'classful' });
  }

  const size = parseMaskLike(sizeText, maskOptions, field);
  if (!size.ok) return forward(size);
  return ok({
    address: formatIpv4(addressValue),
    addressValue,
    prefix: size.value.prefix,
    mask: size.value.mask,
    wildcard: size.value.wildcard,
    notation: size.value.notation,
  });
}

export interface SubnetSummary {
  /** "192.168.1.64/26" */
  cidr: string;
  network: string;
  prefix: number;
  mask: string;
  wildcard: string;
  /** null for /31 and /32, which have no broadcast address. */
  broadcast: string | null;
  firstHost: string;
  lastHost: string;
  /** First and last address of the block (always present). */
  firstAddress: string;
  lastAddress: string;
  totalAddresses: number;
  usableHosts: number;
  /** uint32 value of the network address, handy for sorting. */
  networkValue: number;
  /** Position inside a list of sibling subnets (0-based) when the summary comes from a split. */
  index?: number;
}

/** Builds the standard description of the block of `prefix` that contains `value`. */
export function describeBlock(value: number, prefix: number, index?: number): SubnetSummary {
  const network = networkOf(value, prefix);
  const last = network + blockSize(prefix) - 1;
  const hasBroadcast = prefix <= 30;
  const summary: SubnetSummary = {
    cidr: `${formatIpv4(network)}/${prefix}`,
    network: formatIpv4(network),
    prefix,
    mask: prefixToMask(prefix),
    wildcard: formatIpv4(blockSize(prefix) - 1),
    broadcast: hasBroadcast ? formatIpv4(last) : null,
    firstHost: formatIpv4(hasBroadcast ? network + 1 : network),
    lastHost: formatIpv4(hasBroadcast ? last - 1 : last),
    firstAddress: formatIpv4(network),
    lastAddress: formatIpv4(last),
    totalAddresses: blockSize(prefix),
    usableHosts: usableHosts(prefix),
    networkValue: network,
  };
  if (index !== undefined) summary.index = index;
  return summary;
}

/** Splits an inclusive address range into the minimal list of CIDR blocks: [start, prefix] pairs. */
export function rangeToBlocks(start: number, end: number): Array<{ network: number; prefix: number }> {
  const blocks: Array<{ network: number; prefix: number }> = [];
  let cursor = start;
  while (cursor <= end) {
    let size = 1;
    while (size < ADDRESS_SPACE && cursor % (size * 2) === 0 && cursor + size * 2 - 1 <= end) size *= 2;
    blocks.push({ network: cursor, prefix: 32 - Math.log2(size) });
    cursor += size;
  }
  return blocks;
}

export interface Ipv4ScopeInfo {
  id: Ipv4ScopeId;
  /** Short Spanish label. */
  label: string;
  /** Technical name (English). */
  name: string;
  /** Spanish explanation. */
  description: string;
  /** The special block the address belongs to, or null for ordinary public space. */
  block: string | null;
  rfc: string | null;
  globallyRoutable: boolean;
}

interface CompiledRange {
  range: Ipv4SpecialRange;
  network: number;
  prefix: number;
}

const COMPILED_RANGES: CompiledRange[] = IPV4_SPECIAL_RANGES.map((range) => {
  const [address, prefix] = range.cidr.split('/');
  return { range, network: parseIpv4(address) ?? 0, prefix: Number(prefix) };
}).sort((a, b) => b.prefix - a.prefix);

/** Classifies an address against the IANA special-purpose registry (longest match wins). */
export function classifyIpv4Value(value: number): Ipv4ScopeInfo {
  const match = COMPILED_RANGES.find((r) => networkOf(value, r.prefix) === r.network);
  if (!match) {
    return {
      id: 'public',
      label: IPV4_SCOPE_LABELS.public,
      name: 'Public (globally routable)',
      description:
        'Dirección pública: única en Internet y enrutable globalmente. La asigna un ISP o un registro regional (LACNIC, ARIN, RIPE…).',
      block: null,
      rfc: null,
      globallyRoutable: true,
    };
  }
  return {
    id: match.range.scope,
    label: IPV4_SCOPE_LABELS[match.range.scope],
    name: match.range.name,
    description: match.range.description,
    block: match.range.cidr,
    rfc: match.range.rfc,
    globallyRoutable: match.range.globallyRoutable,
  };
}

export type Ipv4ClassLetter = 'A' | 'B' | 'C' | 'D' | 'E';

export interface Ipv4ClassInfo {
  letter: Ipv4ClassLetter;
  /** Leading bits that identify the class ("110"). */
  leadingBits: string;
  /** First-octet range, e.g. "192–223". */
  firstOctetRange: string;
  /** Default (classful) prefix, null for D and E. */
  defaultPrefix: number | null;
  defaultMask: string | null;
  /** Spanish description. */
  description: string;
}

const CLASS_TABLE: Record<Ipv4ClassLetter, Omit<Ipv4ClassInfo, 'letter'>> = {
  A: {
    leadingBits: '0',
    firstOctetRange: '0–127',
    defaultPrefix: 8,
    defaultMask: '255.0.0.0',
    description: 'Clase A: máscara por defecto /8 (8 bits de red, 24 de host). 0 y 127 están reservados.',
  },
  B: {
    leadingBits: '10',
    firstOctetRange: '128–191',
    defaultPrefix: 16,
    defaultMask: '255.255.0.0',
    description: 'Clase B: máscara por defecto /16 (16 bits de red, 16 de host).',
  },
  C: {
    leadingBits: '110',
    firstOctetRange: '192–223',
    defaultPrefix: 24,
    defaultMask: '255.255.255.0',
    description: 'Clase C: máscara por defecto /24 (24 bits de red, 8 de host).',
  },
  D: {
    leadingBits: '1110',
    firstOctetRange: '224–239',
    defaultPrefix: null,
    defaultMask: null,
    description: 'Clase D: multicast. No tiene máscara por defecto ni se asigna a hosts.',
  },
  E: {
    leadingBits: '1111',
    firstOctetRange: '240–255',
    defaultPrefix: null,
    defaultMask: null,
    description: 'Clase E: reservada/experimental. No se usa en redes reales.',
  },
};

export function classInfoOf(value: number): Ipv4ClassInfo {
  const letter = ipv4Class(formatIpv4(value));
  return { letter, ...CLASS_TABLE[letter] };
}
