/**
 * Number-base tools: binary/octal/decimal/hex conversion of arbitrarily large integers (BigInt), the per-bit
 * view of an IPv4 address and the bitwise AND of address and mask shown bit by bit.
 */
import { formatIpv4, maskToPrefix } from '@/lib/ipv4';
import { formatInteger } from './format';
import { ADDRESS_SPACE, blockSize, dottedBits, octetsOf, parseAddress, parseMaskLike, toBits32 } from './ipv4-core';
import { fail, forward, ok } from './result';
import type { Result, SolutionStep, StepRow } from './result';
import { octetName } from './subnet';

export type NumberBase = 2 | 8 | 10 | 16;

export const BASE_NAMES: Record<NumberBase, string> = { 2: 'binario', 8: 'octal', 10: 'decimal', 16: 'hexadecimal' };

/** Longest input accepted by `convertBase` (digits after cleaning). */
export const BASE_INPUT_MAX_DIGITS = 1024;

/** Worked steps are only generated up to this many digits/bits, to keep them readable. */
export const BASE_STEPS_MAX_DIGITS = 64;

export interface PositionalDigit {
  /** Digit as written ("F"). */
  digit: string;
  /** Its value (15). */
  value: number;
  /** Position counted from the right, starting at 0. */
  position: number;
  /** "16^1" */
  weight: string;
  /** Decimal value of the weight ("16"). */
  weightValue: string;
  /** Decimal contribution digit × weight ("240"). */
  contribution: string;
}

export interface Nibble {
  /** 4 bits. */
  bits: string;
  /** One hex digit, uppercase. */
  hex: string;
  decimal: number;
}

export interface BaseConversion {
  /** Cleaned input digits (separators and base prefix removed), uppercase for hex. */
  input: string;
  /** Base the input was read in. */
  base: NumberBase;
  /** True when the base came from a 0b/0o/0x prefix or was guessed in 'auto' mode. */
  baseDetected: boolean;
  /** The value itself, for further arithmetic. */
  value: bigint;
  binary: string;
  /** Padded to whole nibbles and grouped by 4: "1100 0000". */
  binaryGrouped: string;
  octal: string;
  decimal: string;
  /** Decimal with grouped thousands (no-break spaces). */
  decimalGrouped: string;
  /** Uppercase, no prefix. */
  hex: string;
  /** Padded to whole bytes and grouped by 2: "C0 A8". */
  hexGrouped: string;
  /** Significant bits (1 for zero). */
  bitLength: number;
  /** Bytes needed to store it. */
  byteLength: number;
  /** Smallest common field that holds the value: 8, 16, 32, 48, 64 or 128 bits (null if larger). */
  fitsInBits: number | null;
  /** Positional expansion of the input (empty when it has more than `BASE_STEPS_MAX_DIGITS` digits). */
  digits: PositionalDigit[];
  /** Binary ↔ hex mapping, one entry per hex digit (empty when too long). */
  nibbles: Nibble[];
  steps: SolutionStep[];
}

const DIGIT_PATTERN: Record<NumberBase, RegExp> = {
  2: /^[01]+$/,
  8: /^[0-7]+$/,
  10: /^[0-9]+$/,
  16: /^[0-9a-f]+$/i,
};

const BASE_PREFIX: Record<string, NumberBase> = { '0b': 2, '0o': 8, '0x': 16 };

function parseDigits(digits: string, base: NumberBase): bigint {
  if (base === 10) return BigInt(digits);
  const prefix = base === 2 ? '0b' : base === 8 ? '0o' : '0x';
  return BigInt(prefix + digits);
}

function groupFromRight(text: string, size: number): string {
  const padded = text.padStart(Math.ceil(text.length / size) * size, '0');
  return padded.match(new RegExp(`.{${size}}`, 'g'))?.join(' ') ?? padded;
}

function invalidDigitMessage(digits: string, base: NumberBase): string {
  const bad = [...digits].find((ch) => !DIGIT_PATTERN[base].test(ch)) ?? '';
  const allowed = base === 2 ? '0 y 1' : base === 8 ? '0 a 7' : base === 10 ? '0 a 9' : '0 a 9 y A a F';
  return `"${bad}" no es un dígito válido en ${BASE_NAMES[base]}: solo se permiten ${allowed}.`;
}

/**
 * Converts an unsigned integer between binary, octal, decimal and hexadecimal. Any size (BigInt).
 * Spaces and underscores are ignored; binary also ignores dots and hex ignores ":" "-" "." so that
 * dotted binary octets or a MAC address can be pasted. `from: 'auto'` reads a 0b/0o/0x prefix, otherwise
 * decimal (or hex when the text contains letters A–F).
 * @example convertBase('192', 10) → binary "11000000", hex "C0"; convertBase('0xFF') → decimal "255"
 */
export function convertBase(input: string, from: NumberBase | 'auto' = 'auto'): Result<BaseConversion> {
  if (typeof input !== 'string' || input.trim() === '') {
    return fail('empty', 'Escribe un número para convertir.', { field: 'input' });
  }
  if (from !== 'auto' && ![2, 8, 10, 16].includes(from)) {
    return fail('invalid-option', 'La base debe ser 2, 8, 10 o 16.', { field: 'from' });
  }
  let text = input.trim().replace(/[\s_ ]/g, '');
  if (text.startsWith('-')) {
    return fail('invalid-number', 'Solo se convierten enteros sin signo (0 o mayores).', { field: 'input' });
  }
  if (text.startsWith('+')) text = text.slice(1);

  let base: NumberBase;
  let baseDetected = false;
  const prefixBase = BASE_PREFIX[text.slice(0, 2).toLowerCase()];
  if (prefixBase !== undefined && text.length > 2 && (from === 'auto' || from === prefixBase)) {
    base = prefixBase;
    baseDetected = true;
    text = text.slice(2);
  } else if (from === 'auto') {
    const cleanedHex = text.replace(/[:.-]/g, '');
    base = /^[0-9]+$/.test(text) ? 10 : DIGIT_PATTERN[16].test(cleanedHex) ? 16 : 10;
    baseDetected = true;
  } else base = from;

  if (base === 2) text = text.replace(/\./g, '');
  if (base === 16) text = text.replace(/[:.-]/g, '');
  if (base === 10 && /[.,]/.test(text)) {
    return fail('invalid-number', 'Solo se convierten números enteros: escribe el número sin puntos ni comas.', { field: 'input' });
  }
  if (text === '') return fail('empty', 'Escribe un número para convertir.', { field: 'input' });
  if (!DIGIT_PATTERN[base].test(text)) {
    return fail('invalid-number', invalidDigitMessage(text, base), {
      field: 'input',
      hint: base === 10 && DIGIT_PATTERN[16].test(text) ? 'Si es un número hexadecimal, elige la base 16 o escríbelo con el prefijo 0x.' : undefined,
    });
  }
  if (text.length > BASE_INPUT_MAX_DIGITS) {
    return fail('out-of-range', `El número es demasiado largo: el máximo son ${formatInteger(BASE_INPUT_MAX_DIGITS)} dígitos.`, { field: 'input' });
  }

  const value = parseDigits(text, base);
  const binary = value.toString(2);
  const hex = value.toString(16).toUpperCase();
  const decimal = value.toString(10);
  const bitLength = binary.length;
  const byteLength = Math.ceil(bitLength / 8);
  const fitsInBits = [8, 16, 32, 48, 64, 128].find((width) => bitLength <= width) ?? null;
  const cleanInput = base === 16 ? text.toUpperCase() : text;
  const significant = cleanInput.replace(/^0+(?=.)/, '');

  const digits: PositionalDigit[] = [];
  if (significant.length <= BASE_STEPS_MAX_DIGITS) {
    const bigBase = BigInt(base);
    [...significant].forEach((digit, i) => {
      const position = significant.length - 1 - i;
      const digitValue = parseInt(digit, base);
      const weightValue = bigBase ** BigInt(position);
      digits.push({
        digit,
        value: digitValue,
        position,
        weight: `${base}^${position}`,
        weightValue: weightValue.toString(),
        contribution: (BigInt(digitValue) * weightValue).toString(),
      });
    });
  }

  const nibbles: Nibble[] = [];
  if (hex.length <= BASE_STEPS_MAX_DIGITS) {
    const paddedBits = binary.padStart(hex.length * 4, '0');
    [...hex].forEach((digit, i) => {
      nibbles.push({ bits: paddedBits.slice(i * 4, i * 4 + 4), hex: digit, decimal: parseInt(digit, 16) });
    });
  }

  const steps: SolutionStep[] = [];
  if (base !== 10 && digits.length > 0) {
    const nonZero = digits.filter((d) => d.value !== 0);
    steps.push({
      id: 'positional',
      title: `De ${BASE_NAMES[base]} a decimal: suma los pesos`,
      text: `Cada dígito vale su valor multiplicado por ${base} elevado a su posición (contando desde 0 por la derecha). Suma todos los resultados.`,
      rows: digits.map((d) => ({
        label: `${d.digit} × ${d.weight}`,
        value: d.contribution,
        note: base === 16 && d.value > 9 ? `${d.digit} = ${d.value}` : undefined,
      })),
      math: `${nonZero.length > 0 ? nonZero.map((d) => d.contribution).join(' + ') : '0'} = ${decimal}`,
      result: decimal,
    });
  }
  if (base === 10 && bitLength <= BASE_STEPS_MAX_DIGITS) {
    const rows: StepRow[] = [];
    let current = value;
    if (current === 0n) rows.push({ label: '0 ÷ 2', value: '0', note: 'resto 0' });
    while (current > 0n) {
      const quotient = current / 2n;
      rows.push({ label: `${current} ÷ 2`, value: quotient.toString(), note: `resto ${current % 2n}` });
      current = quotient;
    }
    steps.push({
      id: 'division',
      title: 'De decimal a binario: divisiones sucesivas entre 2',
      text: 'Divide entre 2 una y otra vez anotando el resto (0 o 1) hasta que el cociente sea 0. El número en binario son los restos leídos de abajo hacia arriba.',
      rows,
      result: binary,
    });
  }
  if (nibbles.length > 0 && (base !== 10 || bitLength <= BASE_STEPS_MAX_DIGITS)) {
    steps.push({
      id: 'nibbles',
      title: 'Binario ↔ hexadecimal: grupos de 4 bits',
      text: 'Cada dígito hexadecimal equivale exactamente a 4 bits (un nibble). Agrupa el binario de 4 en 4 empezando por la derecha (completa con ceros a la izquierda) y convierte cada grupo.',
      rows: nibbles.map((n) => ({ label: n.bits, value: n.hex, note: n.decimal > 9 ? `= ${n.decimal}` : undefined })),
      result: `0x${hex}`,
    });
  }

  return ok({
    input: cleanInput,
    base,
    baseDetected,
    value,
    binary,
    binaryGrouped: groupFromRight(binary, 4),
    octal: value.toString(8),
    decimal,
    decimalGrouped: formatInteger(value),
    hex,
    hexGrouped: groupFromRight(hex, 2),
    bitLength,
    byteLength,
    fitsInBits,
    digits,
    nibbles,
    steps,
  });
}

/** Weights of the 8 bits of an octet, most significant first. */
export const OCTET_WEIGHTS: readonly number[] = [128, 64, 32, 16, 8, 4, 2, 1];

export interface OctetBit {
  /** Bit position inside the octet, 7 (leftmost) to 0. */
  position: number;
  /** 2^position. */
  weight: number;
  bit: 0 | 1;
  /** weight when the bit is 1, otherwise 0. */
  contributes: number;
}

export interface OctetView {
  /** 1-based octet position. */
  index: 1 | 2 | 3 | 4;
  decimal: number;
  /** 8 bits. */
  binary: string;
  /** 2 hex digits, uppercase. */
  hex: string;
  bits: OctetBit[];
  /** "128 + 64 = 192" (or "0" when no bit is set). */
  sum: string;
}

export interface Ipv4OctetView {
  address: string;
  octets: OctetView[];
  /** "11000000.10101000.00000001.00001010" */
  binary: string;
  /** "C0.A8.01.0A" */
  hexDotted: string;
  /** "0xC0A8010A" */
  hex: string;
  /** The address as one 32-bit unsigned integer. */
  integer: number;
  weights: readonly number[];
  steps: SolutionStep[];
}

function octetView(index: 1 | 2 | 3 | 4, decimal: number): OctetView {
  const binary = decimal.toString(2).padStart(8, '0');
  const bits: OctetBit[] = OCTET_WEIGHTS.map((weight, i) => {
    const bit = binary[i] === '1' ? 1 : 0;
    return { position: 7 - i, weight, bit, contributes: bit ? weight : 0 };
  });
  const set = bits.filter((b) => b.bit === 1).map((b) => b.weight);
  return {
    index,
    decimal,
    binary,
    hex: decimal.toString(16).toUpperCase().padStart(2, '0'),
    bits,
    sum: set.length === 0 ? '0' : set.length === 1 ? String(set[0]) : `${set.join(' + ')} = ${decimal}`,
  };
}

/** Rows of the "subtract the weights" method used to convert one octet to binary by hand. */
function weightRows(decimal: number): StepRow[] {
  let remaining = decimal;
  return OCTET_WEIGHTS.map((weight) => {
    if (remaining >= weight) {
      const before = remaining;
      remaining -= weight;
      return { label: String(weight), value: '1', note: `${before} − ${weight} = ${remaining}` };
    }
    return { label: String(weight), value: '0', note: `${remaining} < ${weight}` };
  });
}

/**
 * Per-bit view of an IPv4 address: every octet with its 8 bits and their weights (128…1).
 * @example ipv4OctetView('192.168.1.10') → octets[0].sum = "128 + 64 = 192"
 */
export function ipv4OctetView(address: string): Result<Ipv4OctetView> {
  const parsed = parseAddress(address, 'address');
  if (!parsed.ok) return forward(parsed);
  const value = parsed.value;
  const octets = octetsOf(value).map((o, i) => octetView((i + 1) as 1 | 2 | 3 | 4, o));
  const steps: SolutionStep[] = octets.map((o) => ({
    id: `octet-${o.index}`,
    title: `${octetName(o.index).replace(/^./, (c) => c.toUpperCase())}: ${o.decimal}`,
    text: `Recorre los pesos de izquierda a derecha (128, 64, 32, 16, 8, 4, 2, 1). Si el peso cabe en lo que queda, escribe 1 y réstalo; si no cabe, escribe 0.`,
    rows: weightRows(o.decimal),
    math: o.sum,
    result: o.binary,
  }));
  return ok({
    address: formatIpv4(value),
    octets,
    binary: dottedBits(value),
    hexDotted: octets.map((o) => o.hex).join('.'),
    hex: `0x${octets.map((o) => o.hex).join('')}`,
    integer: value,
    weights: OCTET_WEIGHTS,
    steps,
  });
}

export interface AndColumn {
  /** Bit index, 0 = leftmost (most significant). */
  index: number;
  /** 1-based octet the bit belongs to. */
  octet: 1 | 2 | 3 | 4;
  addressBit: 0 | 1;
  maskBit: 0 | 1;
  /** addressBit AND maskBit. */
  resultBit: 0 | 1;
  /** 'network' where the mask bit is 1, 'host' where it is 0. */
  part: 'network' | 'host';
}

export interface AndOctet {
  index: 1 | 2 | 3 | 4;
  address: number;
  mask: number;
  result: number;
  addressBits: string;
  maskBits: string;
  resultBits: string;
  /** 'copy' when the mask octet is 255, 'zero' when it is 0, 'and' when the bits must be worked out. */
  shortcut: 'copy' | 'zero' | 'and';
  /** Spanish explanation of this octet. */
  text: string;
}

export interface Ipv4AndResult {
  address: string;
  mask: string;
  /** Prefix length, or null if the mask is not contiguous. */
  prefix: number | null;
  contiguous: boolean;
  /** address AND mask: the network address. */
  result: string;
  rows: { address: string; mask: string; result: string };
  columns: AndColumn[];
  octets: AndOctet[];
  notes: string[];
  steps: SolutionStep[];
}

/**
 * Bitwise AND of an address and a mask, bit by bit: how a host or router obtains the network address.
 * The mask may be a prefix ("/26" or 26) or dotted ("255.255.255.192").
 * @example ipv4BitwiseAnd('192.168.1.77', 26) → result "192.168.1.64"
 */
export function ipv4BitwiseAnd(address: string, mask: string | number): Result<Ipv4AndResult> {
  const addressResult = parseAddress(address, 'address');
  if (!addressResult.ok) return forward(addressResult);
  const addressValue = addressResult.value;

  let maskValue: number;
  const notes: string[] = [];
  const maskResult = parseMaskLike(mask, { allowWildcard: false }, 'mask');
  if (maskResult.ok) {
    maskValue = ADDRESS_SPACE - blockSize(maskResult.value.prefix);
  } else {
    // A dotted value that is not a contiguous mask can still be ANDed; flag it instead of failing.
    const dotted = typeof mask === 'string' ? parseAddress(mask, 'mask') : null;
    if (!dotted || !dotted.ok) return forward(maskResult);
    maskValue = dotted.value;
    notes.push(
      `${formatIpv4(maskValue)} no es una subnet mask válida (sus bits en 1 no son contiguos). El AND se calcula igual, pero ningún equipo aceptará esa máscara en una interfaz.`,
    );
  }

  const resultValue = (addressValue & maskValue) >>> 0;
  const addressBits = toBits32(addressValue);
  const maskBits = toBits32(maskValue);
  const resultBits = toBits32(resultValue);
  const columns: AndColumn[] = [];
  for (let i = 0; i < 32; i++) {
    columns.push({
      index: i,
      octet: (Math.floor(i / 8) + 1) as 1 | 2 | 3 | 4,
      addressBit: addressBits[i] === '1' ? 1 : 0,
      maskBit: maskBits[i] === '1' ? 1 : 0,
      resultBit: resultBits[i] === '1' ? 1 : 0,
      part: maskBits[i] === '1' ? 'network' : 'host',
    });
  }

  const a = octetsOf(addressValue);
  const m = octetsOf(maskValue);
  const r = octetsOf(resultValue);
  const octets: AndOctet[] = a.map((addressOctet, i) => {
    const shortcut = m[i] === 255 ? 'copy' : m[i] === 0 ? 'zero' : 'and';
    const text =
      shortcut === 'copy'
        ? `La máscara vale 255 (todos los bits en 1): el octeto se copia tal cual → ${r[i]}.`
        : shortcut === 'zero'
          ? 'La máscara vale 0 (todos los bits en 0): el resultado es 0.'
          : `Aquí hay que comparar bit a bit: ${addressBits.slice(i * 8, i * 8 + 8)} AND ${maskBits.slice(i * 8, i * 8 + 8)} = ${resultBits.slice(i * 8, i * 8 + 8)} → ${r[i]}.`;
    return {
      index: (i + 1) as 1 | 2 | 3 | 4,
      address: addressOctet,
      mask: m[i],
      result: r[i],
      addressBits: addressBits.slice(i * 8, i * 8 + 8),
      maskBits: maskBits.slice(i * 8, i * 8 + 8),
      resultBits: resultBits.slice(i * 8, i * 8 + 8),
      shortcut,
      text,
    };
  });

  const prefix = maskToPrefix(formatIpv4(maskValue));
  const steps: SolutionStep[] = [
    {
      id: 'binary',
      title: 'Escribe la dirección y la máscara en binario',
      text: 'Alinea los 32 bits de la dirección sobre los 32 bits de la subnet mask.',
      rows: [
        { label: 'Dirección', value: dottedBits(addressValue), note: formatIpv4(addressValue) },
        { label: 'Subnet mask', value: dottedBits(maskValue), note: formatIpv4(maskValue) },
      ],
    },
    {
      id: 'and',
      title: 'Aplica AND columna por columna',
      text: 'El resultado es 1 solo cuando los dos bits son 1 (1 AND 1 = 1; cualquier otra combinación da 0). Donde la máscara tiene 1 el bit de la dirección pasa igual; donde tiene 0 el bit se borra.',
      rows: [
        { label: 'Dirección', value: dottedBits(addressValue) },
        { label: 'Subnet mask', value: dottedBits(maskValue) },
        { label: 'AND', value: dottedBits(resultValue) },
      ],
    },
    {
      id: 'octets',
      title: 'Atajo por octeto',
      text: 'No hace falta trabajar los 32 bits: con 255 en la máscara copias el octeto, con 0 escribes 0 y solo el octeto restante se calcula en binario.',
      rows: octets.map((o) => ({ label: `${o.address} AND ${o.mask}`, value: String(o.result), note: o.shortcut === 'copy' ? 'se copia' : o.shortcut === 'zero' ? 'queda en 0' : 'bit a bit' })),
    },
    {
      id: 'result',
      title: 'Convierte el resultado a decimal',
      text:
        prefix !== null
          ? `El resultado del AND es la network address: los bits de host quedaron en 0.`
          : 'El resultado conserva solo los bits donde la máscara tiene 1.',
      result: prefix !== null ? `${formatIpv4(resultValue)}/${prefix}` : formatIpv4(resultValue),
    },
  ];

  return ok({
    address: formatIpv4(addressValue),
    mask: formatIpv4(maskValue),
    prefix,
    contiguous: prefix !== null,
    result: formatIpv4(resultValue),
    rows: { address: dottedBits(addressValue), mask: dottedBits(maskValue), result: dottedBits(resultValue) },
    columns,
    octets,
    notes,
    steps,
  });
}
