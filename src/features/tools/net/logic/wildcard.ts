/**
 * Wildcard (inverse) mask helpers for ACLs and OSPF `network` statements.
 * In a wildcard a 0 bit means "this bit must match" and a 1 bit means "don't care".
 */
import { formatIpv4, maskToPrefix, matchesWildcard, prefixToMask } from '@/lib/ipv4';
import { formatInteger } from './format';
import {
  ADDRESS_SPACE,
  blockSize,
  describeBlock,
  dottedBits,
  networkOf,
  octetsOf,
  parseAddress,
  parseMaskLike,
  popcount32,
  rangeToBlocks,
  toBits32,
} from './ipv4-core';
import { fail, forward, ok } from './result';
import type { Result, SolutionStep } from './result';
import { octetName } from './subnet';

export interface MaskWildcardOctet {
  /** 1-based octet position. */
  index: 1 | 2 | 3 | 4;
  mask: number;
  wildcard: number;
  /** "255 − 240 = 15" */
  math: string;
}

export interface MaskWildcardConversion {
  mask: string;
  wildcard: string;
  /** Prefix length, or null when the wildcard is non-contiguous (no subnet mask is equivalent). */
  prefix: number | null;
  /** True when the wildcard is the exact inverse of a valid subnet mask. */
  contiguous: boolean;
  octets: MaskWildcardOctet[];
  binary: { mask: string; wildcard: string };
  notes: string[];
  steps: SolutionStep[];
}

function conversion(maskValue: number, direction: 'to-wildcard' | 'to-mask'): MaskWildcardConversion {
  const wildcardValue = ADDRESS_SPACE - 1 - maskValue;
  const mask = formatIpv4(maskValue);
  const wildcard = formatIpv4(wildcardValue);
  const prefix = maskToPrefix(mask);
  const maskOctets = octetsOf(maskValue);
  const wildcardOctets = octetsOf(wildcardValue);
  const octets = maskOctets.map((m, i) => ({
    index: (i + 1) as 1 | 2 | 3 | 4,
    mask: m,
    wildcard: wildcardOctets[i],
    math: direction === 'to-wildcard' ? `255 − ${m} = ${wildcardOctets[i]}` : `255 − ${wildcardOctets[i]} = ${m}`,
  }));
  const notes: string[] = [];
  if (prefix === null) {
    notes.push(
      `${wildcard} es un wildcard no contiguo: sus bits "don't care" no forman un bloque seguido, así que no equivale a ninguna subnet mask. Es válido en una ACL, pero ${mask} no se puede usar como máscara de una interfaz.`,
    );
  }
  const from = direction === 'to-wildcard' ? mask : wildcard;
  const to = direction === 'to-wildcard' ? wildcard : mask;
  const steps: SolutionStep[] = [
    {
      id: 'subtract',
      title: 'Resta cada octeto de 255',
      text:
        direction === 'to-wildcard'
          ? 'El wildcard es la subnet mask invertida bit a bit. En decimal equivale a restar cada octeto de la máscara de 255 (o restar la máscara completa de 255.255.255.255).'
          : 'La subnet mask es el wildcard invertido bit a bit. En decimal equivale a restar cada octeto del wildcard de 255.',
      rows: octets.map((o) => ({ label: octetName(o.index), value: o.math })),
      result: to,
    },
    {
      id: 'binary',
      title: 'Compruébalo en binario',
      text: 'Cada bit se invierte: donde la máscara tiene 1 (bit de red, "debe coincidir") el wildcard tiene 0, y donde la máscara tiene 0 el wildcard tiene 1 ("don\'t care").',
      rows: [
        { label: direction === 'to-wildcard' ? 'Subnet mask' : 'Wildcard', value: dottedBits(direction === 'to-wildcard' ? maskValue : wildcardValue), note: from },
        { label: direction === 'to-wildcard' ? 'Wildcard' : 'Subnet mask', value: dottedBits(direction === 'to-wildcard' ? wildcardValue : maskValue), note: to },
      ],
    },
  ];
  return {
    mask,
    wildcard,
    prefix,
    contiguous: prefix !== null,
    octets,
    binary: { mask: dottedBits(maskValue), wildcard: dottedBits(wildcardValue) },
    notes,
    steps,
  };
}

/**
 * Subnet mask (or prefix) → wildcard.
 * @example maskToWildcard('255.255.240.0') → wildcard 0.0.15.255; maskToWildcard(26) → 0.0.0.63
 */
export function maskToWildcard(mask: string | number): Result<MaskWildcardConversion> {
  const parsed = parseMaskLike(mask, { allowWildcard: false }, 'mask');
  if (!parsed.ok) return forward(parsed);
  return ok(conversion(ADDRESS_SPACE - blockSize(parsed.value.prefix), 'to-wildcard'));
}

/**
 * Wildcard → subnet mask. Non-contiguous wildcards are accepted and flagged (`contiguous: false`, `prefix: null`).
 * @example wildcardToMask('0.0.0.63') → mask 255.255.255.192, prefix 26
 */
export function wildcardToMask(wildcard: string): Result<MaskWildcardConversion> {
  const parsed = parseAddress(wildcard, 'wildcard');
  if (!parsed.ok) {
    return fail(
      parsed.error.code === 'empty' ? 'empty' : 'invalid-wildcard',
      parsed.error.code === 'empty'
        ? 'Escribe un wildcard, por ejemplo 0.0.0.255.'
        : `"${wildcard.trim()}" no es un wildcard válido: debe tener 4 octetos entre 0 y 255, como 0.0.0.255.`,
      { field: 'wildcard' },
    );
  }
  return ok(conversion(ADDRESS_SPACE - 1 - parsed.value, 'to-mask'));
}

export type WildcardOctetKind = 'exact' | 'any' | 'range' | 'pattern';

export interface WildcardOctet {
  index: 1 | 2 | 3 | 4;
  /** Base octet with the don't-care bits cleared. */
  base: number;
  wildcard: number;
  kind: WildcardOctetKind;
  /** How many values this octet may take. */
  count: number;
  /** Every value the octet may take, ascending. */
  values: number[];
  /** 8 characters: fixed bits as 0/1, don't-care bits as "x". */
  pattern: string;
  /** Spanish description. */
  text: string;
}

export type WildcardMatchKind = 'host' | 'any' | 'subnet' | 'non-contiguous';

export interface WildcardMatch {
  /** Base address as typed. */
  base: string;
  /** Base with every don't-care bit set to 0 (what IOS stores in the running-config). */
  effectiveBase: string;
  /** True when the typed base had bits set in don't-care positions. */
  baseAdjusted: boolean;
  wildcard: string;
  kind: WildcardMatchKind;
  contiguous: boolean;
  /** Number of don't-care bits. */
  wildcardBits: number;
  /** Addresses matched: 2^wildcardBits. */
  matchCount: number;
  /** Lowest and highest matching address. */
  first: string;
  last: string;
  /** Equivalent block when the wildcard is contiguous. */
  cidr: string | null;
  mask: string | null;
  prefix: number | null;
  /** "11000000.10101000.00000001.xxxxxxxx" */
  pattern: string;
  octets: WildcardOctet[];
  /** A few matching addresses (lowest ones, then the highest). */
  examples: string[];
  /** How IOS writes it: "host 10.1.1.1", "any" or "10.1.1.0 0.0.0.255". */
  aclNotation: string;
  /** Spanish explanation of what the entry matches. */
  explanation: string;
  steps: SolutionStep[];
}

function describeOctet(index: 1 | 2 | 3 | 4, baseOctet: number, wildcardOctet: number): WildcardOctet {
  const care = ~wildcardOctet & 255;
  const fixed = baseOctet & care;
  const values: number[] = [];
  for (let v = 0; v < 256; v++) if ((v & care) === fixed) values.push(v);
  const count = values.length;
  const min = values[0];
  const max = values[count - 1];
  const baseBits = fixed.toString(2).padStart(8, '0');
  const wildBits = wildcardOctet.toString(2).padStart(8, '0');
  const pattern = [...baseBits].map((bit, i) => (wildBits[i] === '1' ? 'x' : bit)).join('');

  let kind: WildcardOctetKind;
  let text: string;
  if (wildcardOctet === 0) {
    kind = 'exact';
    text = `debe ser exactamente ${fixed}`;
  } else if (wildcardOctet === 255) {
    kind = 'any';
    text = 'puede ser cualquier valor (0–255)';
  } else if (max - min + 1 === count) {
    kind = 'range';
    text = `puede ir de ${min} a ${max} (${count} valores)`;
  } else {
    kind = 'pattern';
    if (wildcardOctet === 254) {
      text = fixed === 0 ? 'solo valores pares (0, 2, 4, … 254)' : 'solo valores impares (1, 3, 5, … 255)';
    } else {
      const sample = values.slice(0, 4).join(', ');
      text = `${count} valores salteados: ${sample}${count > 4 ? `, … ${max}` : ''}`;
    }
  }
  return { index, base: fixed, wildcard: wildcardOctet, kind, count, values, pattern, text };
}

/** Lists up to `limit` addresses matched by base/wildcard in ascending order. */
function enumerateMatches(baseValue: number, wildcardValue: number, limit: number): number[] {
  const out: number[] = [];
  let sub = 0;
  do {
    out.push(baseValue + sub);
    // Next submask of the wildcard in ascending order.
    sub = ((sub - wildcardValue) & wildcardValue) >>> 0;
  } while (sub !== 0 && out.length < limit);
  return out;
}

/**
 * Explains what an ACL entry "base wildcard" matches.
 * @example describeWildcardMatch('192.168.1.0', '0.0.0.255') → the /24; describeWildcardMatch('10.0.0.1', '0.0.0.254') → odd hosts
 */
export function describeWildcardMatch(base: string, wildcard: string): Result<WildcardMatch> {
  const baseResult = parseAddress(base, 'base');
  if (!baseResult.ok) return forward(baseResult);
  const wildResult = parseAddress(wildcard, 'wildcard');
  if (!wildResult.ok) {
    return fail(
      wildResult.error.code === 'empty' ? 'empty' : 'invalid-wildcard',
      wildResult.error.code === 'empty'
        ? 'Escribe el wildcard, por ejemplo 0.0.0.255.'
        : `"${wildcard.trim()}" no es un wildcard válido: debe tener 4 octetos entre 0 y 255, como 0.0.0.255.`,
      { field: 'wildcard' },
    );
  }
  const typedBase = baseResult.value;
  const wildcardValue = wildResult.value;
  const careValue = ADDRESS_SPACE - 1 - wildcardValue;
  const effective = (typedBase & careValue) >>> 0;
  const wildcardBits = popcount32(wildcardValue);
  const matchCount = 2 ** wildcardBits;
  const prefix = maskToPrefix(formatIpv4(careValue));
  const contiguous = prefix !== null;
  const first = effective;
  const last = (effective | wildcardValue) >>> 0;

  const baseOctets = octetsOf(effective);
  const wildOctets = octetsOf(wildcardValue);
  const octets = baseOctets.map((b, i) => describeOctet((i + 1) as 1 | 2 | 3 | 4, b, wildOctets[i]));
  const pattern = octets.map((o) => o.pattern).join('.');

  let kind: WildcardMatchKind;
  let explanation: string;
  let aclNotation: string;
  const effectiveText = formatIpv4(effective);
  const wildcardText = formatIpv4(wildcardValue);
  if (wildcardValue === 0) {
    kind = 'host';
    aclNotation = `host ${effectiveText}`;
    explanation = `Coincide únicamente con la dirección ${effectiveText}. El wildcard 0.0.0.0 obliga a que los 32 bits sean iguales; en IOS se abrevia como "host ${effectiveText}".`;
  } else if (wildcardValue === ADDRESS_SPACE - 1) {
    kind = 'any';
    aclNotation = 'any';
    explanation = 'Coincide con cualquier dirección IPv4. El wildcard 255.255.255.255 ignora los 32 bits; en IOS se abrevia como "any".';
  } else if (contiguous) {
    kind = 'subnet';
    aclNotation = `${effectiveText} ${wildcardText}`;
    explanation = `Coincide con las ${formatInteger(matchCount)} direcciones de ${formatIpv4(first)} a ${formatIpv4(last)}, es decir, el bloque ${effectiveText}/${prefix} (subnet mask ${prefixToMask(prefix as number)}).`;
  } else {
    kind = 'non-contiguous';
    aclNotation = `${effectiveText} ${wildcardText}`;
    const parts = octets.map((o) => `el ${octetName(o.index)} ${o.text}`);
    explanation = `Wildcard no contiguo: coincide con ${formatInteger(matchCount)} direcciones que no forman un rango seguido. Condición por octeto: ${parts.join('; ')}.`;
  }

  const lowest = enumerateMatches(effective, wildcardValue, 6).map(formatIpv4);
  const examples = matchCount > lowest.length ? [...lowest.slice(0, 5), formatIpv4(last)] : lowest;

  const steps: SolutionStep[] = [
    {
      id: 'bits',
      title: 'Lee el wildcard en binario',
      text: 'Un 0 en el wildcard significa "este bit debe ser igual al de la dirección base"; un 1 significa "da igual" (don\'t care). Es la lógica inversa de la subnet mask.',
      rows: [
        { label: 'Base', value: dottedBits(effective), note: effectiveText },
        { label: 'Wildcard', value: dottedBits(wildcardValue), note: wildcardText },
        { label: 'Patrón', value: pattern, note: 'x = da igual' },
      ],
    },
    {
      id: 'count',
      title: 'Cuenta las direcciones que coinciden',
      text: `El wildcard tiene ${wildcardBits} ${wildcardBits === 1 ? 'bit en 1' : 'bits en 1'}. Cada bit libre duplica las combinaciones.`,
      math: `2^${wildcardBits} = ${formatInteger(matchCount)}`,
      result: `${formatInteger(matchCount)} ${matchCount === 1 ? 'dirección' : 'direcciones'}`,
    },
    {
      id: 'meaning',
      title: 'Interpreta el resultado',
      text: explanation,
      result: contiguous && kind === 'subnet' ? `${effectiveText}/${prefix}` : aclNotation,
    },
  ];
  if (effective !== typedBase) {
    steps.unshift({
      id: 'normalize',
      title: 'Ajusta la dirección base',
      text: `La base ${formatIpv4(typedBase)} tiene bits en 1 en posiciones que el wildcard ignora. No cambian el resultado; IOS los pone en 0 al guardar la entrada.`,
      result: effectiveText,
    });
  }

  return ok({
    base: formatIpv4(typedBase),
    effectiveBase: effectiveText,
    baseAdjusted: effective !== typedBase,
    wildcard: wildcardText,
    kind,
    contiguous,
    wildcardBits,
    matchCount,
    first: formatIpv4(first),
    last: formatIpv4(last),
    cidr: contiguous ? `${effectiveText}/${prefix}` : null,
    mask: contiguous ? prefixToMask(prefix as number) : null,
    prefix,
    pattern,
    octets,
    examples,
    aclNotation,
    explanation,
    steps,
  });
}

export interface WildcardTest {
  ip: string;
  base: string;
  wildcard: string;
  matches: boolean;
  /** Bit positions (0 = leftmost) that must match but differ. Empty when it matches. */
  mismatchBits: number[];
  /** 1-based octets that contain a mismatch. */
  mismatchOctets: number[];
  rows: { ip: string; base: string; wildcard: string };
  /** Spanish verdict. */
  text: string;
}

/**
 * Tests one address against "base wildcard", showing which bits break the match.
 * @example testWildcardMatch('192.168.1.77', '192.168.1.0', '0.0.0.63') → matches: false (bit 25 differs)
 */
export function testWildcardMatch(ip: string, base: string, wildcard: string): Result<WildcardTest> {
  const ipResult = parseAddress(ip, 'ip');
  if (!ipResult.ok) return forward(ipResult);
  const baseResult = parseAddress(base, 'base');
  if (!baseResult.ok) return forward(baseResult);
  const wildResult = parseAddress(wildcard, 'wildcard');
  if (!wildResult.ok) return forward({ ok: false, error: { ...wildResult.error, code: wildResult.error.code === 'empty' ? 'empty' : 'invalid-wildcard' } });

  const ipText = formatIpv4(ipResult.value);
  const baseText = formatIpv4(baseResult.value);
  const wildText = formatIpv4(wildResult.value);
  const matches = matchesWildcard(ipText, baseText, wildText);
  const ipBits = toBits32(ipResult.value);
  const baseBits = toBits32(baseResult.value);
  const wildBits = toBits32(wildResult.value);
  const mismatchBits: number[] = [];
  for (let i = 0; i < 32; i++) if (wildBits[i] === '0' && ipBits[i] !== baseBits[i]) mismatchBits.push(i);
  const mismatchOctets = [...new Set(mismatchBits.map((bit) => Math.floor(bit / 8) + 1))];

  return ok({
    ip: ipText,
    base: baseText,
    wildcard: wildText,
    matches,
    mismatchBits,
    mismatchOctets,
    rows: { ip: dottedBits(ipResult.value), base: dottedBits(baseResult.value), wildcard: dottedBits(wildResult.value) },
    text: matches
      ? `${ipText} coincide: todos los bits que el wildcard obliga a comparar son iguales a los de ${baseText}.`
      : `${ipText} no coincide: difiere de ${baseText} en ${mismatchBits.length === 1 ? '1 bit' : `${mismatchBits.length} bits`} que el wildcard obliga a comparar (${mismatchOctets.map((o) => octetName(o)).join(', ')}).`,
  });
}

export interface WildcardEntry {
  base: string;
  wildcard: string;
  cidr: string;
  /** Addresses matched by this entry. */
  count: number;
  /** "host 10.0.0.1" or "10.0.0.0 0.0.0.3" */
  aclNotation: string;
}

export interface WildcardSuggestion {
  /** Number of distinct addresses requested. */
  count: number;
  /** True when one single "base wildcard" entry matches exactly the requested addresses. */
  possible: boolean;
  /** The tightest single entry that matches every requested address (it may match more). */
  single: {
    base: string;
    wildcard: string;
    aclNotation: string;
    contiguous: boolean;
    cidr: string | null;
    matchCount: number;
    /** Addresses matched that were not requested. */
    extraCount: number;
    /** Up to 8 of those extra addresses. */
    extraExamples: string[];
  };
  /**
   * An exact cover made of contiguous (CIDR) entries, in ascending order.
   * It is always exact; with non-contiguous wildcards a shorter list may exist.
   */
  entries: WildcardEntry[];
  /** Spanish explanation. */
  explanation: string;
  steps: SolutionStep[];
}

export const WILDCARD_SET_MAX = 1024;

function entryFor(network: number, prefix: number): WildcardEntry {
  const size = blockSize(prefix);
  const base = formatIpv4(network);
  const wildcard = formatIpv4(size - 1);
  return {
    base,
    wildcard,
    cidr: `${base}/${prefix}`,
    count: size,
    aclNotation: prefix === 32 ? `host ${base}` : prefix === 0 ? 'any' : `${base} ${wildcard}`,
  };
}

function aclNotationOf(baseValue: number, wildcardValue: number): string {
  if (wildcardValue === 0) return `host ${formatIpv4(baseValue)}`;
  if (wildcardValue === ADDRESS_SPACE - 1) return 'any';
  return `${formatIpv4(baseValue)} ${formatIpv4(wildcardValue)}`;
}

/**
 * Finds the wildcard for an explicit set of addresses ("these N hosts"), when one entry can do it.
 * @example wildcardForAddresses(['10.0.0.4', '10.0.0.5', '10.0.0.6', '10.0.0.7']) → 10.0.0.4 0.0.0.3 (possible)
 * @example wildcardForAddresses(['10.0.0.1', '10.0.0.3']) → 10.0.0.1 0.0.0.2 (possible, non-contiguous)
 */
export function wildcardForAddresses(addresses: readonly string[]): Result<WildcardSuggestion> {
  if (!Array.isArray(addresses)) {
    return fail('not-enough-items', 'Escribe al menos una dirección IPv4.', { field: 'addresses' });
  }
  const values = new Set<number>();
  for (let i = 0; i < addresses.length; i++) {
    const text = typeof addresses[i] === 'string' ? addresses[i].trim() : '';
    if (text === '') continue;
    const parsed = parseAddress(text, `addresses[${i}]`);
    if (!parsed.ok) {
      return fail(parsed.error.code, `Dirección ${i + 1}: ${parsed.error.message}`, { field: `addresses[${i}]`, details: { index: i } });
    }
    values.add(parsed.value);
  }
  if (values.size === 0) return fail('not-enough-items', 'Escribe al menos una dirección IPv4.', { field: 'addresses' });
  if (values.size > WILDCARD_SET_MAX) {
    return fail('too-many-items', `Se aceptan hasta ${formatInteger(WILDCARD_SET_MAX)} direcciones; para rangos grandes usa el rango (primera y última).`, {
      field: 'addresses',
      details: { max: WILDCARD_SET_MAX },
    });
  }

  const sorted = [...values].sort((a, b) => a - b);
  let andAll = sorted[0];
  let orAll = sorted[0];
  for (const v of sorted) {
    andAll = (andAll & v) >>> 0;
    orAll = (orAll | v) >>> 0;
  }
  // Bits that differ between any two addresses must be "don't care".
  const wildcardValue = (orAll ^ andAll) >>> 0;
  const baseValue = andAll;
  const matchCount = 2 ** popcount32(wildcardValue);
  const possible = matchCount === sorted.length;
  const contiguous = maskToPrefix(formatIpv4(ADDRESS_SPACE - 1 - wildcardValue)) !== null;
  const prefix = contiguous ? 32 - popcount32(wildcardValue) : null;

  const extraExamples: string[] = [];
  if (!possible) {
    for (const candidate of enumerateMatches(baseValue, wildcardValue, 4096)) {
      if (!values.has(candidate)) extraExamples.push(formatIpv4(candidate));
      if (extraExamples.length >= 8) break;
    }
  }

  // Exact cover with contiguous entries: merge consecutive addresses into ranges, then into CIDR blocks.
  const entries: WildcardEntry[] = [];
  let runStart = sorted[0];
  let previous = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const current = sorted[i];
    if (current !== undefined && current === previous + 1) {
      previous = current;
      continue;
    }
    for (const block of rangeToBlocks(runStart, previous)) entries.push(entryFor(block.network, block.prefix));
    if (current !== undefined) {
      runStart = current;
      previous = current;
    }
  }

  const single = {
    base: formatIpv4(baseValue),
    wildcard: formatIpv4(wildcardValue),
    aclNotation: aclNotationOf(baseValue, wildcardValue),
    contiguous,
    cidr: prefix !== null ? `${formatIpv4(baseValue)}/${prefix}` : null,
    matchCount,
    extraCount: matchCount - sorted.length,
    extraExamples,
  };

  const explanation = possible
    ? `Sí se puede con una sola entrada: ${single.aclNotation} coincide exactamente con ${sorted.length === 1 ? 'esa dirección' : `esas ${formatInteger(sorted.length)} direcciones`}${contiguous ? '' : ' (es un wildcard no contiguo)'}.`
    : `No se puede con una sola entrada: el wildcard más ajustado (${single.aclNotation}) coincide con ${formatInteger(matchCount)} direcciones, ${formatInteger(single.extraCount)} más de las que pediste. Para ser exacto necesitas ${entries.length} entradas.`;

  const steps: SolutionStep[] = [
    {
      id: 'compare-bits',
      title: 'Compara las direcciones bit a bit',
      text: 'Los bits que valen lo mismo en todas las direcciones se quedan fijos (0 en el wildcard). Los bits que cambian en al menos una dirección tienen que ser "don\'t care" (1 en el wildcard).',
      rows: [
        ...sorted.slice(0, 8).map((v) => ({ label: formatIpv4(v), value: dottedBits(v) })),
        ...(sorted.length > 8 ? [{ label: '…', value: `(${sorted.length - 8} direcciones más)` }] : []),
        { label: 'Wildcard', value: dottedBits(wildcardValue), note: single.wildcard },
      ],
      result: `${single.base} ${single.wildcard}`,
    },
    {
      id: 'count-check',
      title: 'Comprueba cuántas direcciones coinciden',
      text: `El wildcard tiene ${popcount32(wildcardValue)} bits en 1, así que coincide con 2^${popcount32(wildcardValue)} = ${formatInteger(matchCount)} direcciones. Solo es exacto si ese número es igual a las ${formatInteger(sorted.length)} que pediste.`,
      math: `${formatInteger(matchCount)} ${possible ? '=' : '≠'} ${formatInteger(sorted.length)}`,
      result: possible ? 'Una sola entrada basta' : `Sobran ${formatInteger(single.extraCount)} direcciones`,
    },
  ];

  return ok({ count: sorted.length, possible, single, entries, explanation, steps });
}

/**
 * Finds the wildcard(s) for a consecutive range of addresses.
 * @example wildcardForRange('192.168.1.64', '192.168.1.127') → 192.168.1.64 0.0.0.63 (possible)
 * @example wildcardForRange('192.168.1.10', '192.168.1.20') → not possible with one entry; 5 exact entries
 */
export function wildcardForRange(first: string, last: string): Result<WildcardSuggestion> {
  const firstResult = parseAddress(first, 'first');
  if (!firstResult.ok) return forward(firstResult);
  const lastResult = parseAddress(last, 'last');
  if (!lastResult.ok) return forward(lastResult);
  const start = Math.min(firstResult.value, lastResult.value);
  const end = Math.max(firstResult.value, lastResult.value);
  const count = end - start + 1;

  let prefix = 32;
  while (prefix > 0 && networkOf(start, prefix) !== networkOf(end, prefix)) prefix--;
  const cover = describeBlock(start, prefix);
  const wildcardValue = blockSize(prefix) - 1;
  const possible = cover.totalAddresses === count;
  const blocks = rangeToBlocks(start, end);
  const entries = blocks.map((b) => entryFor(b.network, b.prefix));

  const extraExamples: string[] = [];
  if (!possible) {
    for (let v = cover.networkValue; v < start && extraExamples.length < 4; v++) extraExamples.push(formatIpv4(v));
    for (let v = end + 1; v <= cover.networkValue + cover.totalAddresses - 1 && extraExamples.length < 8; v++) {
      extraExamples.push(formatIpv4(v));
    }
  }

  const single = {
    base: cover.network,
    wildcard: formatIpv4(wildcardValue),
    aclNotation: aclNotationOf(cover.networkValue, wildcardValue),
    contiguous: true,
    cidr: cover.cidr,
    matchCount: cover.totalAddresses,
    extraCount: cover.totalAddresses - count,
    extraExamples,
  };

  const rangeText = `${formatIpv4(start)} – ${formatIpv4(end)}`;
  const explanation = possible
    ? `Sí se puede con una sola entrada: el rango ${rangeText} es exactamente el bloque ${cover.cidr}, así que basta ${single.aclNotation}.`
    : `No se puede con una sola entrada: un wildcard contiguo solo describe bloques cuyo tamaño es potencia de 2 y que empiezan en un múltiplo de ese tamaño. El rango ${rangeText} tiene ${formatInteger(count)} direcciones; el bloque más pequeño que lo contiene es ${cover.cidr} (${formatInteger(cover.totalAddresses)} direcciones, ${formatInteger(single.extraCount)} de más). Para ser exacto se divide en ${entries.length} entradas.`;

  const steps: SolutionStep[] = [
    {
      id: 'size',
      title: 'Cuenta las direcciones del rango',
      text: 'Resta la primera dirección de la última y suma 1.',
      math: `${formatIpv4(end)} − ${formatIpv4(start)} + 1 = ${formatInteger(count)}`,
      result: `${formatInteger(count)} ${count === 1 ? 'dirección' : 'direcciones'}`,
    },
    {
      id: 'alignment',
      title: '¿Es un bloque alineado?',
      text: possible
        ? `${formatInteger(count)} es potencia de 2 y la primera dirección es múltiplo de ese tamaño: el rango es el bloque ${cover.cidr}. El wildcard es el tamaño del bloque menos 1.`
        : `Para usar un solo wildcard el tamaño debe ser potencia de 2 y la primera dirección debe ser múltiplo de ese tamaño. Este rango no lo cumple.`,
      result: possible ? `${single.base} ${single.wildcard}` : 'No es un bloque único',
    },
  ];
  if (!possible) {
    steps.push({
      id: 'split',
      title: 'Divide el rango en bloques alineados',
      text: 'Desde la primera dirección toma siempre el bloque más grande que empiece ahí y no se pase del final; repite hasta cubrir el rango.',
      rows: entries.slice(0, 16).map((e) => ({ label: e.cidr, value: e.aclNotation, note: `${formatInteger(e.count)} ${e.count === 1 ? 'dirección' : 'direcciones'}` })),
      result: `${entries.length} entradas`,
    });
  }

  return ok({ count, possible, single, entries, explanation, steps });
}
