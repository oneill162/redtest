/**
 * IPv6 tools: validation, expansion/compression (RFC 5952), prefix math, address type,
 * EUI-64 interface ids and solicited-node multicast addresses.
 */
import { formatIpv4 } from '@/lib/ipv4';
import {
  IPV6_MULTICAST_SCOPES,
  IPV6_SPECIAL_RANGES,
  IPV6_WELL_KNOWN_MULTICAST,
} from './data/reserved';
import type { Ipv6SpecialRange, Ipv6TypeId } from './data/reserved';
import { formatInteger } from './format';
import {
  IPV6_MAX,
  bigIntToGroups,
  compressGroups,
  expandGroups,
  formatIpv6,
  groupsToBigInt,
  ipv6Mask,
  longestZeroRun,
  lowIpv4,
  parseIpv6,
} from './ipv6-core';
import type { ParsedIpv6 } from './ipv6-core';
import { macToEui64 } from './mac-tools';
import { fail, forward, ok } from './result';
import type { Result, SolutionStep } from './result';

/** A possibly huge power-of-two count, in every form a UI may need. */
export interface BigCount {
  value: bigint;
  /** The count is 2^exponent. */
  exponent: number;
  /** "2^64" */
  power: string;
  /** Exact decimal with grouped digits: "18 446 744 073 709 551 616". */
  decimal: string;
  /** Short form: exact for values under 10^15, otherwise "≈ 1.84 × 10^19". */
  approx: string;
}

export function bigCount(exponent: number): BigCount {
  const value = 1n << BigInt(exponent);
  const digits = value.toString();
  let approx = formatInteger(value);
  if (digits.length > 15) {
    let mantissa = Math.round(Number(digits.slice(0, 5)) / 100) / 100;
    let power = digits.length - 1;
    if (mantissa >= 10) {
      mantissa /= 10;
      power++;
    }
    approx = `≈ ${mantissa.toFixed(2)} × 10^${power}`;
  }
  return { value, exponent, power: `2^${exponent}`, decimal: formatInteger(value), approx };
}

export interface Ipv6MulticastInfo {
  /** Scope nibble (4th hex digit). */
  scope: number;
  /** Scope name (English), e.g. "Link-Local". */
  scopeName: string;
  /** Spanish description of the scope. */
  scopeLabel: string;
  /** Flags nibble (3rd hex digit) as 4 bits "0RPT". */
  flags: string;
  /** T flag: false = well-known (assigned by IANA), true = transient (dynamically assigned). */
  transient: boolean;
  /** Matching well-known group, if any. */
  wellKnown: { name: string; description: string } | null;
  /** True for ff02::1:ffXX:XXXX. */
  solicitedNode: boolean;
}

export interface Ipv6TypeInfo {
  id: Ipv6TypeId;
  /** Technical name (English). */
  name: string;
  /** Short Spanish label. */
  label: string;
  /** Spanish explanation. */
  description: string;
  /** The registry block that matched ("fe80::/10"), or null when none did. */
  block: string | null;
  rfc: string | null;
  globallyRoutable: boolean;
  multicast: Ipv6MulticastInfo | null;
}

interface CompiledRange {
  range: Ipv6SpecialRange;
  network: bigint;
  prefix: number;
}

const COMPILED: CompiledRange[] = IPV6_SPECIAL_RANGES.map((range) => {
  const parsed = parseIpv6(range.cidr);
  if (!parsed.ok || parsed.value.prefix === null) throw new Error(`Bad IPv6 registry entry: ${range.cidr}`);
  return { range, network: parsed.value.value, prefix: parsed.value.prefix };
}).sort((a, b) => b.prefix - a.prefix);

const WELL_KNOWN_MULTICAST = IPV6_WELL_KNOWN_MULTICAST.map((entry) => {
  const parsed = parseIpv6(entry.address);
  if (!parsed.ok) throw new Error(`Bad IPv6 multicast entry: ${entry.address}`);
  return { value: parsed.value.value, name: entry.name, description: entry.description };
});

const SOLICITED_NODE_BASE = groupsToBigInt([0xff02, 0, 0, 0, 0, 1, 0xff00, 0]);

function multicastInfo(value: bigint): Ipv6MulticastInfo {
  const groups = bigIntToGroups(value);
  const flagsNibble = (groups[0] >> 4) & 0xf;
  const scope = groups[0] & 0xf;
  const scopeInfo = IPV6_MULTICAST_SCOPES[scope];
  const solicitedNode = (value & ipv6Mask(104)) === SOLICITED_NODE_BASE;
  const known = WELL_KNOWN_MULTICAST.find((entry) => entry.value === value);
  return {
    scope,
    scopeName: scopeInfo?.name ?? 'Reserved / unassigned',
    scopeLabel: scopeInfo?.label ?? 'Scope reservado o sin asignar',
    flags: flagsNibble.toString(2).padStart(4, '0'),
    transient: (flagsNibble & 1) === 1,
    wellKnown: known
      ? { name: known.name, description: known.description }
      : solicitedNode
        ? {
            name: 'Solicited-Node multicast',
            description: 'Grupo que Neighbor Discovery usa en lugar del broadcast de ARP: lo escuchan los nodos cuya dirección termina en esos 24 bits.',
          }
        : null,
    solicitedNode,
  };
}

function classifyValue(value: bigint): Ipv6TypeInfo {
  const match = COMPILED.find((r) => (value & ipv6Mask(r.prefix)) === r.network);
  if (!match) {
    return {
      id: 'reserved',
      name: 'Reserved by IETF',
      label: 'Reservada',
      description: 'Está fuera de los bloques asignados (hoy el espacio global unicast es 2000::/3). No debería verse en una red.',
      block: null,
      rfc: 'RFC 4291',
      globallyRoutable: false,
      multicast: null,
    };
  }
  return {
    id: match.range.type,
    name: match.range.name,
    label: match.range.label,
    description: match.range.description,
    block: match.range.cidr,
    rfc: match.range.rfc,
    globallyRoutable: match.range.globallyRoutable,
    multicast: match.range.type === 'multicast' ? multicastInfo(value) : null,
  };
}

/**
 * Address type of an IPv6 address (global unicast, unique local, link-local, multicast…).
 * @example classifyIpv6('fe80::1') → id "link-local"
 */
export function classifyIpv6(input: string): Result<Ipv6TypeInfo> {
  const parsed = parseIpv6(input);
  if (!parsed.ok) return forward(parsed);
  return ok(classifyValue(parsed.value.value));
}

export function isValidIpv6(text: string): boolean {
  return parseIpv6(text).ok;
}

/** Full 8×4-digit form, or null if the text is not a valid IPv6 address. Any "/prefix" is dropped. */
export function expandIpv6(text: string): string | null {
  const parsed = parseIpv6(text);
  return parsed.ok ? expandGroups(parsed.value.groups) : null;
}

/** RFC 5952 canonical form, or null if the text is not a valid IPv6 address. Any "/prefix" is dropped. */
export function compressIpv6(text: string): string | null {
  const parsed = parseIpv6(text);
  return parsed.ok ? compressGroups(parsed.value.groups) : null;
}

export interface Ipv6Notation {
  /** "2001:0db8:0000:0000:0000:0000:0000:0001" */
  expanded: string;
  /** RFC 5952 canonical form: "2001:db8::1" */
  compressed: string;
  /** Mixed notation with a dotted IPv4 tail when the address embeds one (IPv4-mapped, NAT64), else null. */
  mixed: string | null;
  /** The 8 groups, 4 hex digits each. */
  groups: string[];
  /** The 8 groups in binary, 16 bits each. */
  binaryGroups: string[];
  /** Index and length of the zero run replaced by "::", or null. */
  zeroRun: { start: number; length: number } | null;
  /** How to shorten the address by hand. */
  compressSteps: SolutionStep[];
  /** How to write the full address by hand. */
  expandSteps: SolutionStep[];
}

function mixedNotation(groups: readonly number[], type: Ipv6TypeId): string | null {
  if (type !== 'ipv4-mapped' && !(type === 'nat64' && groups[0] === 0x64 && groups[1] === 0xff9b && groups[2] === 0)) return null;
  const head = compressGroups([...groups.slice(0, 6), 1, 1]).replace(/1:1$/, '');
  return `${head}${formatIpv4(groups[6] * 65536 + groups[7])}`;
}

function notationOf(parsed: ParsedIpv6): Ipv6Notation {
  const { groups } = parsed;
  const expanded = expandGroups(groups);
  const compressed = compressGroups(groups);
  const run = longestZeroRun(groups);
  const trimmed = groups.map((g) => g.toString(16));
  const zeroRuns = groups.reduce<number[]>((runs, g, i) => {
    if (g === 0 && (i === 0 || groups[i - 1] !== 0)) runs.push(i);
    return runs;
  }, []);

  const compressSteps: SolutionStep[] = [
    {
      id: 'full',
      title: 'Parte de la dirección completa',
      text: 'Una dirección IPv6 tiene 128 bits escritos como 8 grupos de 4 dígitos hexadecimales.',
      result: expanded,
    },
    {
      id: 'leading-zeros',
      title: 'Quita los ceros a la izquierda de cada grupo',
      text: 'En cada grupo se eliminan los ceros iniciales (0db8 → db8). Un grupo 0000 se queda como un solo 0. Los ceros a la derecha nunca se quitan.',
      result: trimmed.join(':'),
    },
    {
      id: 'double-colon',
      title: 'Reemplaza la secuencia de ceros más larga por "::"',
      text: run
        ? `El "::" reemplaza grupos consecutivos en 0 y solo puede usarse una vez. Según RFC 5952 se aplica a la secuencia más larga (aquí ${run.length} grupos, desde el grupo ${run.start + 1})${zeroRuns.length > 1 ? '; si hay empate, a la primera' : ''}. Un solo grupo en 0 no se abrevia.`
        : 'No hay dos o más grupos consecutivos en 0, así que no se usa "::" (RFC 5952 no permite abreviar un solo grupo).',
      result: compressed,
    },
    {
      id: 'lowercase',
      title: 'Escribe en minúsculas',
      text: 'RFC 5952 recomienda las letras a–f en minúsculas para que la misma dirección siempre se escriba igual (útil al buscar en logs).',
      result: compressed,
    },
  ];

  const expandSteps: SolutionStep[] = [
    {
      id: 'restore-groups',
      title: 'Devuelve los grupos que oculta "::"',
      text: run
        ? `Cuenta los grupos escritos: hay ${8 - run.length}. Faltan ${run.length} para llegar a 8, así que "::" equivale a ${run.length} grupos en 0.`
        : 'La dirección ya tiene sus 8 grupos: no hay "::" que expandir.',
      result: trimmed.join(':'),
    },
    {
      id: 'pad',
      title: 'Completa cada grupo a 4 dígitos',
      text: 'Agrega ceros a la izquierda de cada grupo hasta tener 4 dígitos hexadecimales.',
      result: expanded,
    },
  ];

  return {
    expanded,
    compressed,
    mixed: mixedNotation(groups, classifyValue(parsed.value).id),
    groups: groups.map((g) => g.toString(16).padStart(4, '0')),
    binaryGroups: groups.map((g) => g.toString(2).padStart(16, '0')),
    zeroRun: run,
    compressSteps,
    expandSteps,
  };
}

/**
 * Expanded and compressed (RFC 5952) forms of an address, with the manual method as steps.
 * @example convertIpv6Notation('2001:0DB8:0000:0000:0000:0000:0000:0001') → compressed "2001:db8::1"
 */
export function convertIpv6Notation(input: string): Result<Ipv6Notation> {
  const parsed = parseIpv6(input);
  if (!parsed.ok) return forward(parsed);
  return ok(notationOf(parsed.value));
}

export interface Ipv6PrefixInfo {
  /** "2001:db8:abcd::/48" */
  cidr: string;
  prefix: number;
  /** Network (prefix) address, compressed and expanded. */
  network: string;
  networkExpanded: string;
  /** First and last address of the block. */
  first: string;
  last: string;
  lastExpanded: string;
  /** 128 − prefix. */
  hostBits: number;
  addressCount: BigCount;
  /** Number of /64 subnets inside the block; null when the prefix is longer than /64. */
  slash64Count: BigCount | null;
  /** How many /48, /56, /60 and /64 blocks fit (only the sizes smaller than the block itself). */
  subnetCounts: Array<{ prefix: number; count: BigCount }>;
  /** True when the prefix is a multiple of 4, so the boundary falls between two hex digits. */
  nibbleAligned: boolean;
  /** Hex digits (out of 32) that belong entirely to the network part. */
  networkHexDigits: number;
  /** Spanish note on the typical use of this prefix length (rule of thumb). */
  typicalUse: string;
  notes: string[];
  steps: SolutionStep[];
}

function typicalUseOf(prefix: number): string {
  if (prefix === 128) return 'Una sola dirección: loopbacks y host routes.';
  if (prefix === 127) return 'Enlace punto a punto entre routers (RFC 6164).';
  if (prefix === 64) return 'Una subnet (LAN o VLAN). Es el tamaño estándar: SLAAC necesita exactamente /64.';
  if (prefix === 60) return 'Asignación pequeña a un cliente: 16 subnets /64.';
  if (prefix === 56) return 'Asignación típica a un cliente residencial o sitio pequeño: 256 subnets /64.';
  if (prefix === 48) return 'Asignación típica a un sitio u organización: 65 536 subnets /64.';
  if (prefix === 32) return 'Asignación mínima habitual de un registro regional (RIR) a un ISP.';
  if (prefix > 64) return 'Más largo que /64: SLAAC no funciona; solo para casos puntuales con direccionamiento estático o DHCPv6.';
  if (prefix > 48) return 'Parte de la asignación de un sitio: agrupa varias subnets /64.';
  if (prefix > 32) return 'Bloque de un ISP u organización grande, que luego se reparte en /48 o /56.';
  return 'Bloque de agregación muy grande (nivel RIR o IANA).';
}

function prefixInfoOf(value: bigint, prefix: number): Ipv6PrefixInfo {
  const mask = ipv6Mask(prefix);
  const network = value & mask;
  const last = network | (IPV6_MAX ^ mask);
  const hostBits = 128 - prefix;
  const fullDigits = Math.floor(prefix / 4);
  const remainderBits = prefix % 4;
  const expanded = expandGroups(bigIntToGroups(value));
  const networkExpanded = expandGroups(bigIntToGroups(network));
  const lastExpanded = expandGroups(bigIntToGroups(last));

  const notes: string[] = [];
  if (prefix > 64 && prefix < 127) {
    notes.push('Los prefix más largos que /64 impiden usar SLAAC y varias funciones de IPv6. La práctica recomendada es /64 por subnet, /127 en enlaces punto a punto y /128 en loopbacks.');
  }
  if (remainderBits !== 0) {
    notes.push(`/${prefix} no es múltiplo de 4, así que el límite cae en medio de un dígito hexadecimal. Planificar con prefix múltiplos de 4 (/48, /52, /56, /60, /64) hace las direcciones mucho más fáciles de leer.`);
  }
  if (network !== value) {
    notes.push(`La dirección tiene bits en 1 después del prefix; la red a la que pertenece es ${formatIpv6(network)}/${prefix}.`);
  }

  const steps: SolutionStep[] = [
    {
      id: 'expand',
      title: 'Escribe la dirección completa',
      text: 'Expande la dirección a sus 32 dígitos hexadecimales para poder contar bits: cada dígito son 4 bits.',
      result: expanded,
    },
    {
      id: 'boundary',
      title: 'Ubica el límite del prefix',
      text:
        remainderBits === 0
          ? `/${prefix} ÷ 4 = ${fullDigits}: los primeros ${fullDigits} dígitos hexadecimales son de red y los ${32 - fullDigits} restantes son de la parte de host (interface ID).`
          : `/${prefix} = ${fullDigits} dígitos completos (${fullDigits * 4} bits) + ${remainderBits} ${remainderBits === 1 ? 'bit' : 'bits'} del dígito siguiente. Ese dígito hay que pasarlo a binario y conservar solo sus primeros ${remainderBits} ${remainderBits === 1 ? 'bit' : 'bits'}.`,
      math: `${prefix} ÷ 4 = ${fullDigits}${remainderBits ? ` (resto ${remainderBits})` : ''}`,
    },
    {
      id: 'network',
      title: 'Pon en 0 los bits de host',
      text: 'Conserva los bits de red y cambia todo lo demás por ceros: esa es la dirección de red (el prefix).',
      result: `${networkExpanded} → ${formatIpv6(network)}/${prefix}`,
    },
    {
      id: 'last',
      title: 'Última dirección del bloque',
      text: 'Conserva los bits de red y pon todos los bits de host en 1 (dígitos f). En IPv6 no hay broadcast, así que la última dirección también es utilizable.',
      result: formatIpv6(last),
    },
    {
      id: 'count',
      title: 'Cuenta direcciones y subnets /64',
      text:
        prefix <= 64
          ? `Hay 128 − ${prefix} = ${hostBits} bits libres, o sea 2^${hostBits} direcciones. Para subnets /64 quedan 64 − ${prefix} = ${64 - prefix} bits: 2^${64 - prefix} subnets.`
          : `Hay 128 − ${prefix} = ${hostBits} bits libres, o sea 2^${hostBits} direcciones. El bloque es más pequeño que un /64, así que no contiene ninguna subnet /64 completa.`,
      math: prefix <= 64 ? `2^(64 − ${prefix}) = ${bigCount(64 - prefix).approx}` : `2^${hostBits} = ${bigCount(hostBits).approx}`,
      result: prefix <= 64 ? `${bigCount(64 - prefix).approx} subnets /64` : `${bigCount(hostBits).approx} direcciones`,
    },
  ];

  return {
    cidr: `${formatIpv6(network)}/${prefix}`,
    prefix,
    network: formatIpv6(network),
    networkExpanded,
    first: formatIpv6(network),
    last: formatIpv6(last),
    lastExpanded,
    hostBits,
    addressCount: bigCount(hostBits),
    slash64Count: prefix <= 64 ? bigCount(64 - prefix) : null,
    subnetCounts: [48, 56, 60, 64].filter((p) => p > prefix).map((p) => ({ prefix: p, count: bigCount(p - prefix) })),
    nibbleAligned: remainderBits === 0,
    networkHexDigits: fullDigits,
    typicalUse: typicalUseOf(prefix),
    notes,
    steps,
  };
}

function validPrefixOption(prefix: unknown): prefix is number {
  return typeof prefix === 'number' && Number.isInteger(prefix) && prefix >= 0 && prefix <= 128;
}

/**
 * Prefix math for an IPv6 block: network, range, address count and number of /64 subnets.
 * The prefix can be part of the text ("2001:db8:abcd:12::1/48") or passed separately.
 * @example ipv6PrefixInfo('2001:db8:abcd:12::1/48') → network "2001:db8:abcd::", slash64Count.decimal "65 536"
 */
export function ipv6PrefixInfo(input: string, prefix?: number): Result<Ipv6PrefixInfo> {
  const parsed = parseIpv6(input);
  if (!parsed.ok) return forward(parsed);
  const length = prefix ?? parsed.value.prefix;
  if (length === null || length === undefined) {
    return fail('invalid-prefix', 'Falta el prefix. Escríbelo al final de la dirección, por ejemplo 2001:db8::/48.', { field: 'prefix' });
  }
  if (!validPrefixOption(length)) {
    return fail('invalid-prefix', `El prefix IPv6 debe ser un entero entre 0 y 128; recibí ${length}.`, { field: 'prefix' });
  }
  return ok(prefixInfoOf(parsed.value.value, length));
}

export interface Ipv6Analysis {
  /** RFC 5952 form of the address (without prefix or zone). */
  address: string;
  notation: Ipv6Notation;
  /** Zone id typed after "%", or null. */
  zone: string | null;
  /** Prefix length typed after "/", or null. */
  prefix: number | null;
  type: Ipv6TypeInfo;
  /** Present when a prefix was given. */
  network: Ipv6PrefixInfo | null;
  /** Last 64 bits as 4 groups: "021a:2bff:fe3c:4d5e". */
  interfaceId: string;
  /** Result of looking for a modified EUI-64 pattern (ff:fe in the middle of the interface id). */
  eui64: { detected: boolean; mac: string | null; text: string };
  /** IPv4 address embedded in the address (IPv4-mapped, NAT64, 6to4), or null. */
  embeddedIpv4: string | null;
  /** Solicited-node multicast group of this address (unicast addresses only). */
  solicitedNode: string | null;
  /** PTR name under ip6.arpa. */
  reverseDns: string;
  notes: string[];
}

function detectEui64(groups: readonly number[], type: Ipv6TypeId): Ipv6Analysis['eui64'] {
  const unicast = type === 'global-unicast' || type === 'link-local' || type === 'unique-local' || type === 'documentation' || type === 'site-local';
  if (!unicast || (groups[5] & 0xff) !== 0xff || groups[6] >> 8 !== 0xfe) {
    return { detected: false, mac: null, text: 'El interface ID no sigue el patrón EUI-64 (no tiene ff:fe en el medio).' };
  }
  const bytes = [groups[4] >> 8, groups[4] & 0xff, groups[5] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
  bytes[0] ^= 0x02;
  const mac = bytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
  return {
    detected: true,
    mac,
    text: `El interface ID tiene ff:fe en el medio: probablemente se generó con EUI-64 a partir de la MAC ${mac}.`,
  };
}

/**
 * Full analysis of an IPv6 address (optionally with "/prefix" and "%zone").
 * @example analyzeIpv6('FE80::021A:2BFF:FE3C:4D5E%eth0') → type.id "link-local", eui64.mac "00:1a:2b:3c:4d:5e"
 */
export function analyzeIpv6(input: string): Result<Ipv6Analysis> {
  const parsedResult = parseIpv6(input);
  if (!parsedResult.ok) return forward(parsedResult);
  const parsed = parsedResult.value;
  const { groups, value } = parsed;
  const type = classifyValue(value);
  const notation = notationOf(parsed);

  let embeddedIpv4: string | null = null;
  if (type.id === 'ipv4-mapped' || (type.id === 'nat64' && notation.mixed !== null)) embeddedIpv4 = lowIpv4(value);
  else if (type.id === '6to4') embeddedIpv4 = formatIpv4(groups[1] * 65536 + groups[2]);

  const hasSolicitedNode = !['multicast', 'unspecified', 'loopback', 'ipv4-mapped'].includes(type.id);
  const solicitedNode = hasSolicitedNode ? formatIpv6(SOLICITED_NODE_BASE | (value & 0xffffffn)) : null;

  const notes: string[] = [];
  if (type.id === 'link-local') {
    notes.push(
      parsed.zone
        ? `El zone id "%${parsed.zone}" indica por cuál interfaz sale el tráfico; es obligatorio al usar una link-local porque el mismo prefix fe80::/10 existe en todas las interfaces.`
        : 'Para usar una link-local en un comando hay que indicar la interfaz con un zone id, por ejemplo ping fe80::1%eth0.',
    );
  }
  if (type.id === 'unique-local' && groups[0] >> 8 === 0xfc) {
    notes.push('Empieza por fc: esa mitad del bloque ULA (fc00::/8) está reservada. Las ULA que se usan en la práctica empiezan por fd y llevan 40 bits aleatorios (Global ID).');
  }
  if (parsed.embeddedIpv4Text && embeddedIpv4 === null) {
    notes.push('Escribiste los últimos 32 bits en formato IPv4. Es una notación válida, pero solo se recomienda para direcciones IPv4-mapped o NAT64.');
  }
  if (notation.mixed) {
    notes.push(`Para este tipo de dirección RFC 5952 recomienda la notación mixta: ${notation.mixed}.`);
  }

  const nibbles = [...expandGroups(groups).replace(/:/g, '')].reverse().join('.');

  return ok({
    address: notation.compressed,
    notation,
    zone: parsed.zone,
    prefix: parsed.prefix,
    type,
    network: parsed.prefix !== null ? prefixInfoOf(value, parsed.prefix) : null,
    interfaceId: groups.slice(4).map((g) => g.toString(16).padStart(4, '0')).join(':'),
    eui64: detectEui64(groups, type.id),
    embeddedIpv4,
    solicitedNode,
    reverseDns: `${nibbles}.ip6.arpa`,
    notes,
  });
}

export interface Eui64Address {
  /** Canonical MAC. */
  mac: string;
  /** "021a:2bff:fe3c:4d5e" */
  interfaceId: string;
  /** The /64 prefix used: "2001:db8:1:1::/64" */
  prefix: string;
  /** Full address, RFC 5952 form. */
  address: string;
  addressExpanded: string;
  /** Link-local address with the same interface id. */
  linkLocal: string;
  steps: SolutionStep[];
  notes: string[];
}

/**
 * Builds the SLAAC address that the modified EUI-64 method derives from a MAC and a /64 prefix.
 * @example eui64Address('00:1a:2b:3c:4d:5e', '2001:db8:1:1::/64') → address "2001:db8:1:1:21a:2bff:fe3c:4d5e"
 */
export function eui64Address(mac: string, prefix = 'fe80::/64'): Result<Eui64Address> {
  const eui = macToEui64(mac);
  if (!eui.ok) return forward(eui);
  const parsedPrefix = parseIpv6(prefix, 'prefix');
  if (!parsedPrefix.ok) return forward(parsedPrefix);
  const length = parsedPrefix.value.prefix ?? 64;
  if (length !== 64) {
    return fail('invalid-prefix', `EUI-64 genera un interface ID de 64 bits, así que el prefix debe ser /64 (recibí /${length}).`, { field: 'prefix' });
  }
  const network = parsedPrefix.value.value & ipv6Mask(64);
  const iid = groupsToBigInt(eui.value.interfaceId.split(':').map((g) => parseInt(g, 16)));
  const address = network | iid;
  const prefixText = `${formatIpv6(network)}/64`;

  const steps: SolutionStep[] = [
    ...eui.value.steps.filter((step) => step.id !== 'link-local'),
    {
      id: 'join',
      title: 'Une el prefix y el interface ID',
      text: `Los primeros 64 bits vienen del prefix ${prefixText} y los últimos 64 son el interface ID.`,
      result: formatIpv6(address),
    },
  ];
  return ok({
    mac: eui.value.mac,
    interfaceId: eui.value.interfaceId,
    prefix: prefixText,
    address: formatIpv6(address),
    addressExpanded: expandGroups(bigIntToGroups(address)),
    linkLocal: eui.value.linkLocal,
    steps,
    notes: [
      'Hoy muchos sistemas (Windows, Android, iOS, Linux recientes) no usan EUI-64 para SLAAC: generan interface IDs aleatorios o estables por red (RFC 8981, RFC 7217) para no exponer la MAC. Los routers Cisco con "ipv6 address … eui-64" sí lo usan.',
    ],
  });
}

export interface SolicitedNode {
  /** The unicast address, RFC 5952 form. */
  address: string;
  /** Last 24 bits as 6 hex digits. */
  last24Bits: string;
  /** "ff02::1:ff3c:4d5e" */
  solicitedNode: string;
  solicitedNodeExpanded: string;
  /** Ethernet multicast MAC the group maps to: "33:33:ff:3c:4d:5e". */
  multicastMac: string;
  steps: SolutionStep[];
}

/**
 * Solicited-node multicast address of a unicast address (used by Neighbor Discovery instead of ARP broadcast).
 * @example solicitedNodeAddress('2001:db8::21a:2bff:fe3c:4d5e') → "ff02::1:ff3c:4d5e", MAC "33:33:ff:3c:4d:5e"
 */
export function solicitedNodeAddress(input: string): Result<SolicitedNode> {
  const parsed = parseIpv6(input);
  if (!parsed.ok) return forward(parsed);
  const value = parsed.value.value;
  const type = classifyValue(value);
  if (type.id === 'multicast') {
    return fail('invalid-ipv6', 'La dirección solicited-node se calcula a partir de una dirección unicast o anycast, no de una multicast.', { field: 'address' });
  }
  if (type.id === 'unspecified') {
    return fail('invalid-ipv6', 'La dirección sin especificar (::) no tiene solicited-node address.', { field: 'address' });
  }
  const low = value & 0xffffffn;
  const last24Bits = low.toString(16).padStart(6, '0');
  const group = SOLICITED_NODE_BASE | low;
  const groupGroups = bigIntToGroups(group);
  const macBytes = [0x33, 0x33, groupGroups[6] >> 8, groupGroups[6] & 0xff, groupGroups[7] >> 8, groupGroups[7] & 0xff];
  const multicastMac = macBytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
  const expanded = expandGroups(parsed.value.groups);

  const steps: SolutionStep[] = [
    {
      id: 'last-24',
      title: 'Toma los últimos 24 bits',
      text: 'Son los últimos 6 dígitos hexadecimales de la dirección completa.',
      result: `${expanded} → ${last24Bits.slice(0, 2)}:${last24Bits.slice(2)}`,
    },
    {
      id: 'append',
      title: 'Añádelos al prefix ff02::1:ff00:0/104',
      text: 'El prefix fijo ff02:0:0:0:0:1:ff00::/104 ocupa los primeros 104 bits; los 24 bits de la dirección completan los 128.',
      result: formatIpv6(group),
    },
    {
      id: 'mac',
      title: 'MAC multicast de destino',
      text: 'En Ethernet, un grupo multicast IPv6 usa la MAC 33:33 seguida de los últimos 32 bits de la dirección de grupo.',
      result: multicastMac,
    },
  ];
  return ok({
    address: compressGroups(parsed.value.groups),
    last24Bits,
    solicitedNode: formatIpv6(group),
    solicitedNodeExpanded: expandGroups(groupGroups),
    multicastMac,
    steps,
  });
}

export interface Ipv6SubnetList {
  parent: Ipv6PrefixInfo;
  newPrefix: number;
  /** newPrefix − parent prefix. */
  borrowedBits: number;
  subnetCount: BigCount;
  /** Index of the first subnet returned. */
  offset: bigint;
  subnets: Array<{ index: bigint; cidr: string; network: string; last: string }>;
  truncated: boolean;
}

export const IPV6_SUBNET_LIST_MAX = 256;

/**
 * Lists the subnets obtained by splitting an IPv6 block into a longer prefix (paged).
 * @example listIpv6Subnets('2001:db8:abcd::/48', 64, { limit: 4 }) → 2001:db8:abcd::/64, 2001:db8:abcd:1::/64, …
 */
export function listIpv6Subnets(
  parent: string,
  newPrefix: number,
  options: { offset?: number | bigint; limit?: number } = {},
): Result<Ipv6SubnetList> {
  const parentInfo = ipv6PrefixInfo(parent);
  if (!parentInfo.ok) return forward(parentInfo);
  if (!validPrefixOption(newPrefix) || newPrefix <= parentInfo.value.prefix) {
    return fail(
      'invalid-prefix',
      `El nuevo prefix debe ser más largo que /${parentInfo.value.prefix} (un número mayor, hasta 128).`,
      { field: 'newPrefix' },
    );
  }
  const limit = options.limit ?? 16;
  if (!Number.isInteger(limit) || limit < 1) {
    return fail('invalid-option', 'El límite de subnets a listar debe ser un entero mayor que 0.', { field: 'limit' });
  }
  const borrowed = newPrefix - parentInfo.value.prefix;
  const count = bigCount(borrowed);
  let offset: bigint;
  try {
    offset = BigInt(options.offset ?? 0);
  } catch {
    return fail('invalid-option', 'El índice inicial debe ser un número entero.', { field: 'offset' });
  }
  if (offset < 0n || offset >= count.value) {
    return fail('out-of-range', `El índice inicial debe estar entre 0 y ${formatInteger(count.value - 1n)}.`, { field: 'offset' });
  }
  const parentParsed = parseIpv6(parentInfo.value.network);
  if (!parentParsed.ok) return forward(parentParsed);
  const base = parentParsed.value.value;
  const step = 1n << BigInt(128 - newPrefix);
  const max = Math.min(limit, IPV6_SUBNET_LIST_MAX);
  const subnets: Ipv6SubnetList['subnets'] = [];
  for (let i = offset; i < count.value && subnets.length < max; i++) {
    const network = base + i * step;
    subnets.push({ index: i, cidr: `${formatIpv6(network)}/${newPrefix}`, network: formatIpv6(network), last: formatIpv6(network + step - 1n) });
  }
  return ok({
    parent: parentInfo.value,
    newPrefix,
    borrowedBits: borrowed,
    subnetCount: count,
    offset,
    subnets,
    truncated: count.value > BigInt(subnets.length),
  });
}
