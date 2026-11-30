/**
 * IPv4 subnet analysis: everything a learner needs about "address + prefix", including the worked
 * "magic number" (block size) method as structured steps, and splitting a block into equal subnets.
 */
import { formatIpv4, prefixToMask, usableHosts } from '@/lib/ipv4';
import { formatInteger } from './format';
import {
  ADDRESS_SPACE,
  blockSize,
  classInfoOf,
  classifyIpv4Value,
  describeBlock,
  dottedBits,
  isValidPrefix,
  networkOf,
  octetsOf,
  parseAddress,
  parseIpv4Network,
  parseMaskLike,
  toBits32,
} from './ipv4-core';
import type {
  Ipv4ClassInfo,
  Ipv4NetworkInput,
  Ipv4ScopeInfo,
  MaskNotation,
  ParseNetworkOptions,
  SubnetSummary,
} from './ipv4-core';
import { fail, forward, ok } from './result';
import type { Result, SolutionStep } from './result';

export type AddressRole = 'network' | 'broadcast' | 'host';

export type SubnetSpecialCase = 'none' | 'point-to-point' | 'host-route' | 'default-route';

export interface BinaryLine {
  key: 'address' | 'mask' | 'wildcard' | 'network' | 'broadcast' | 'first-host' | 'last-host';
  /** Spanish/technical label for the row. */
  label: string;
  /** Dotted decimal value. */
  decimal: string;
  /** 32 bits without separators. */
  bits: string;
  /** "11000000.10101000.00000001.00001010" */
  dotted: string;
  /** The four octets in binary. */
  octets: [string, string, string, string];
  /** Bits that belong to the network part (the first `prefix` bits). */
  networkPart: string;
  /** Bits that belong to the host part. */
  hostPart: string;
}

export interface SubnetBinary {
  /** Number of leading bits that are network bits (= prefix). The network/host boundary sits after this bit. */
  boundary: number;
  /** Boundary of the classful default mask (8/16/24), or null for class D/E. */
  classBoundary: number | null;
  lines: BinaryLine[];
}

export interface MagicNumber {
  /** 1-based octet where the mask stops being 255, or null for /0 (no network bits at all). */
  interestingOctet: 1 | 2 | 3 | 4 | null;
  /** Value of the mask in that octet. */
  maskOctet: number;
  /** 256 − maskOctet: how much the interesting octet grows from one subnet to the next. */
  blockSize: number;
  /** Value of the address in that octet. */
  addressOctet: number;
  /** Value of the network address in that octet (largest multiple of blockSize ≤ addressOctet). */
  networkOctet: number;
  /** Value of the last address in that octet (networkOctet + blockSize − 1). */
  lastOctet: number;
  /** True when the prefix is 8, 16, 24 or 32: the mask only has 255 and 0 octets. */
  onOctetBoundary: boolean;
  /** Multiples of the block size around the address (subnet starts in the interesting octet). */
  nearbyMultiples: number[];
}

export interface ClassfulView {
  /** Classful default prefix (8, 16, 24) or null for classes D and E. */
  defaultPrefix: number | null;
  /**
   * 'subnet': prefix longer than the class default (bits were borrowed);
   * 'classful': exactly the default mask; 'supernet': shorter than the default (CIDR aggregate); 'none': class D/E.
   */
  relation: 'subnet' | 'classful' | 'supernet' | 'none';
  /** Bits borrowed from the host part (prefix − defaultPrefix) when relation is 'subnet', else 0. */
  borrowedBits: number;
  /** 2^borrowedBits: subnets of this size inside the classful network (1 when not subnetted). */
  subnetsInClassfulNetwork: number;
  /** Spanish sentence describing the relation. */
  text: string;
}

export interface SubnetAnalysis {
  /** How the input was understood. */
  input: { address: string; prefix: number; notation: MaskNotation };
  address: string;
  prefix: number;
  mask: string;
  wildcard: string;
  /** Canonical block: network address + prefix, e.g. "10.0.0.0/20". */
  cidr: string;
  network: string;
  /** null for /31 and /32 (no broadcast address exists). */
  broadcast: string | null;
  firstHost: string;
  lastHost: string;
  firstAddress: string;
  lastAddress: string;
  /** "10.0.0.1 – 10.0.15.254" */
  hostRangeText: string;
  totalAddresses: number;
  usableHosts: number;
  networkBits: number;
  hostBits: number;
  /** "2^12 − 2 = 4 094" */
  hostFormula: string;
  /** What the typed address is inside its subnet. */
  addressRole: AddressRole;
  /** Spanish explanation of the role. */
  addressRoleText: string;
  /** Whether the typed address can be configured on a host interface of this subnet. */
  assignable: boolean;
  /** Offset of the address from the network address (0 = network address). */
  offsetInSubnet: number;
  special: SubnetSpecialCase;
  ipClass: Ipv4ClassInfo;
  classful: ClassfulView;
  scope: Ipv4ScopeInfo;
  binary: SubnetBinary;
  magic: MagicNumber;
  /** Adjacent blocks of the same size, null at the edges of the IPv4 space. */
  previous: SubnetSummary | null;
  next: SubnetSummary | null;
  /** Present when `parentPrefix` was requested: the subnets of this size inside the parent block. */
  siblings?: SubnetSplit;
  /** Spanish remarks worth showing (special cases, mixed scopes, assumptions). */
  notes: string[];
  /** The block-size ("magic number") method, step by step. */
  steps: SolutionStep[];
}

export interface AnalyzeSubnetOptions extends ParseNetworkOptions {
  /** Also list the sibling subnets obtained by splitting the parent block of this prefix into this subnet's size. */
  parentPrefix?: number;
  /** Maximum sibling subnets returned (default 64, max 1024); the window is centred on the analysed subnet. */
  siblingLimit?: number;
}

const OCTET_NAMES = ['primer', 'segundo', 'tercer', 'cuarto'] as const;

/** Scopes whose addresses can be configured on an ordinary host interface. */
const ASSIGNABLE_SCOPES: ReadonlySet<string> = new Set([
  'public',
  'private',
  'cgnat',
  'link-local',
  'documentation',
  'benchmarking',
]);

export function octetName(index1: number): string {
  return `${OCTET_NAMES[index1 - 1] ?? `${index1}.º`} octeto`;
}

function binaryLine(key: BinaryLine['key'], label: string, value: number, prefix: number): BinaryLine {
  const bits = toBits32(value);
  return {
    key,
    label,
    decimal: formatIpv4(value),
    bits,
    dotted: dottedBits(value),
    octets: [bits.slice(0, 8), bits.slice(8, 16), bits.slice(16, 24), bits.slice(24)],
    networkPart: bits.slice(0, prefix),
    hostPart: bits.slice(prefix),
  };
}

function buildMagic(addressValue: number, prefix: number): MagicNumber {
  if (prefix === 0) {
    return {
      interestingOctet: null,
      maskOctet: 0,
      blockSize: 256,
      addressOctet: octetsOf(addressValue)[0],
      networkOctet: 0,
      lastOctet: 255,
      onOctetBoundary: true,
      nearbyMultiples: [0],
    };
  }
  const octetIndex = Math.ceil(prefix / 8); // 1..4
  const maskOctet = octetsOf(ADDRESS_SPACE - blockSize(prefix))[octetIndex - 1];
  const size = 256 - maskOctet;
  const addressOctet = octetsOf(addressValue)[octetIndex - 1];
  const networkOctet = Math.floor(addressOctet / size) * size;
  const nearby: number[] = [];
  for (let m = networkOctet - 2 * size; m <= networkOctet + 2 * size; m += size) {
    if (m >= 0 && m <= 255) nearby.push(m);
  }
  return {
    interestingOctet: octetIndex as 1 | 2 | 3 | 4,
    maskOctet,
    blockSize: size,
    addressOctet,
    networkOctet,
    lastOctet: networkOctet + size - 1,
    onOctetBoundary: prefix % 8 === 0,
    nearbyMultiples: nearby,
  };
}

function classfulView(ipClass: Ipv4ClassInfo, prefix: number): ClassfulView {
  const def = ipClass.defaultPrefix;
  if (def === null) {
    return {
      defaultPrefix: null,
      relation: 'none',
      borrowedBits: 0,
      subnetsInClassfulNetwork: 1,
      text: `La clase ${ipClass.letter} no tiene máscara por defecto, así que no aplica la vista classful.`,
    };
  }
  if (prefix > def) {
    const borrowed = prefix - def;
    return {
      defaultPrefix: def,
      relation: 'subnet',
      borrowedBits: borrowed,
      subnetsInClassfulNetwork: 2 ** borrowed,
      text: `Es una subnet de una red clase ${ipClass.letter}: se tomaron ${borrowed} bits prestados de la parte de host (/${def} → /${prefix}), lo que da 2^${borrowed} = ${formatInteger(2 ** borrowed)} subnets de este tamaño.`,
    };
  }
  if (prefix === def) {
    return {
      defaultPrefix: def,
      relation: 'classful',
      borrowedBits: 0,
      subnetsInClassfulNetwork: 1,
      text: `Usa exactamente la máscara por defecto de la clase ${ipClass.letter} (/${def}): no hay subnetting.`,
    };
  }
  return {
    defaultPrefix: def,
    relation: 'supernet',
    borrowedBits: 0,
    subnetsInClassfulNetwork: 1,
    text: `El prefix /${prefix} es más corto que la máscara por defecto de la clase ${ipClass.letter} (/${def}): es un supernet (bloque CIDR) que agrupa ${formatInteger(2 ** (def - prefix))} redes classful.`,
  };
}

function roleOf(addressValue: number, network: number, last: number, prefix: number): AddressRole {
  if (prefix >= 31) return 'host';
  if (addressValue === network) return 'network';
  if (addressValue === last) return 'broadcast';
  return 'host';
}

function buildSteps(
  parsed: { address: string; addressValue: number; prefix: number; mask: string; wildcard: string; notation: MaskNotation },
  magic: MagicNumber,
  summary: SubnetSummary,
  role: AddressRole,
  roleText: string,
): SolutionStep[] {
  const { address, addressValue, prefix, mask, wildcard, notation } = parsed;
  const steps: SolutionStep[] = [];
  const maskBits = dottedBits(ADDRESS_SPACE - blockSize(prefix));
  const hostBits = 32 - prefix;

  let maskText: string;
  if (notation === 'mask') {
    maskText = `La subnet mask ${mask} en binario es ${maskBits}: tiene ${prefix} bits en 1, así que el prefix es /${prefix}.`;
  } else if (notation === 'wildcard') {
    maskText = `El wildcard ${wildcard} es la máscara invertida. Resta cada octeto de 255 para obtener la subnet mask: ${mask}, que tiene ${prefix} bits en 1 (/${prefix}).`;
  } else if (notation === 'classful') {
    maskText = `No indicaste prefix, así que se usa la máscara por defecto de su clase: /${prefix} = ${mask}.`;
  } else {
    maskText = `/${prefix} significa ${prefix} bits en 1 seguidos de ${hostBits} bits en 0: ${maskBits} = ${mask}.`;
  }
  steps.push({
    id: 'mask',
    title: 'Escribe la subnet mask',
    text: maskText,
    result: `${mask} (/${prefix})`,
    rows: [
      { label: 'Dirección', value: dottedBits(addressValue), note: address },
      { label: 'Subnet mask', value: maskBits, note: mask },
    ],
  });

  if (magic.interestingOctet === null) {
    steps.push({
      id: 'default-route',
      title: 'Caso especial: /0',
      text: 'Con /0 no hay ningún bit de red: el bloque abarca todo el espacio IPv4, de 0.0.0.0 a 255.255.255.255. En routing, 0.0.0.0/0 es la default route.',
      result: '0.0.0.0/0',
    });
  } else {
    const name = octetName(magic.interestingOctet);
    steps.push({
      id: 'interesting-octet',
      title: 'Ubica el octeto interesante',
      text: magic.onOctetBoundary
        ? `La máscara solo tiene octetos 255 y 0, así que el límite entre red y host cae justo al final del ${name}. Los octetos con 255 se copian de la dirección y los que tienen 0 son de host.`
        : `Es el octeto de la máscara que no es 255 ni 0: el ${name} (${magic.maskOctet}). Los octetos anteriores (255) se copian tal cual de la dirección; los siguientes (0) son todos de host.`,
      result: `${name} = ${magic.maskOctet}`,
    });
    steps.push({
      id: 'block-size',
      title: 'Calcula el block size (número mágico)',
      text: magic.onOctetBoundary
        ? `256 − 255 = 1: en el ${name} cada valor es una subnet distinta, así que la dirección ya trae el valor correcto en ese octeto.`
        : `Resta de 256 el valor de la máscara en ese octeto. Las subnets empiezan en los múltiplos de ${magic.blockSize} dentro del ${name}: ${listMultiples(magic.blockSize)}.`,
      math: `256 − ${magic.maskOctet} = ${magic.blockSize}`,
      result: `Block size = ${magic.blockSize}`,
    });
    steps.push({
      id: 'network',
      title: 'Encuentra la network address',
      text: magic.onOctetBoundary
        ? `Copia los octetos donde la máscara vale 255 y pon en 0 los que valen 0.`
        : `Busca el múltiplo de ${magic.blockSize} más grande que no pase de ${magic.addressOctet} (el ${name} de la dirección): es ${magic.networkOctet}. Copia los octetos anteriores y pon en 0 los siguientes.`,
      math: magic.onOctetBoundary
        ? undefined
        : `⌊${magic.addressOctet} ÷ ${magic.blockSize}⌋ × ${magic.blockSize} = ${magic.networkOctet}`,
      result: summary.network,
    });
  }

  if (prefix >= 31) {
    steps.push({
      id: 'broadcast',
      title: prefix === 31 ? 'Caso especial: /31' : 'Caso especial: /32',
      text:
        prefix === 31
          ? 'Un /31 solo tiene 2 direcciones. Según RFC 3021 ambas se usan como hosts en un enlace punto a punto: no hay network address ni broadcast address reservadas.'
          : 'Un /32 es una sola dirección: no hay bits de host, ni broadcast. Se usa para loopbacks y host routes.',
      result: prefix === 31 ? `${summary.firstAddress} y ${summary.lastAddress}` : summary.firstAddress,
    });
  } else {
    const nextStart = magic.interestingOctet === null ? null : magic.networkOctet + magic.blockSize;
    steps.push({
      id: 'broadcast',
      title: 'Encuentra la broadcast address',
      text:
        magic.interestingOctet === null
          ? 'La broadcast address es la última del bloque: todos los bits de host en 1.'
          : magic.onOctetBoundary
            ? `Como el límite cae al final del ${octetName(magic.interestingOctet)}, la broadcast address conserva los octetos de red y lleva 255 en cada octeto de host (todos los bits de host en 1).`
            : `La siguiente subnet empezaría en ${magic.networkOctet} + ${magic.blockSize} = ${nextStart} en el ${octetName(magic.interestingOctet)}${nextStart === 256 ? ' (se pasa de 255: es la última subnet posible con esos octetos anteriores)' : ''}. La broadcast address es una dirección antes: ${magic.lastOctet} en ese octeto${magic.interestingOctet < 4 ? ' y 255 en los octetos que siguen' : ''}.`,
      math:
        magic.interestingOctet === null || magic.onOctetBoundary
          ? undefined
          : `${magic.networkOctet} + ${magic.blockSize} − 1 = ${magic.lastOctet}`,
      result: summary.broadcast ?? undefined,
    });
    steps.push({
      id: 'host-range',
      title: 'Rango de hosts utilizables',
      text: 'El primer host es la network address + 1 y el último host es la broadcast address − 1.',
      result: `${summary.firstHost} – ${summary.lastHost}`,
    });
  }

  steps.push({
    id: 'host-count',
    title: 'Cuenta los hosts',
    text:
      prefix === 32
        ? 'No quedan bits de host: el bloque es una sola dirección.'
        : prefix === 31
          ? 'Queda 1 bit de host: 2^1 = 2 direcciones, y en un /31 las dos son utilizables (RFC 3021).'
          : `Quedan 32 − ${prefix} = ${hostBits} bits de host. Con ${hostBits} bits hay 2^${hostBits} = ${formatInteger(blockSize(prefix))} direcciones; se restan 2 porque la network address y la broadcast address no se asignan a equipos.`,
    math: hostFormula(prefix),
    result: `${formatInteger(summary.usableHosts)} ${summary.usableHosts === 1 ? 'host' : 'hosts'}`,
  });

  steps.push({
    id: 'address-role',
    title: '¿Qué es la dirección que escribiste?',
    text: roleText,
    result: role === 'network' ? 'Network address' : role === 'broadcast' ? 'Broadcast address' : 'Dirección de host',
  });

  return steps;
}

function listMultiples(size: number): string {
  const values: number[] = [];
  for (let m = 0; m < 256 && values.length < 5; m += size) values.push(m);
  const complete = 256 / size <= 5;
  return complete ? values.join(', ') : `${values.join(', ')}…`;
}

/** "2^12 − 2 = 4 094" (or the /31 and /32 variants). */
export function hostFormula(prefix: number): string {
  if (prefix === 32) return '2^0 = 1';
  if (prefix === 31) return '2^1 = 2';
  const hostBits = 32 - prefix;
  return `2^${hostBits} − 2 = ${formatInteger(usableHosts(prefix))}`;
}

/**
 * Full analysis of an IPv4 address and its subnet.
 * @example analyzeSubnet('10.0.0.5/20'), analyzeSubnet('10.0.0.5 255.255.240.0'), analyzeSubnet({ address: '10.0.0.5', prefix: 20 })
 */
export function analyzeSubnet(input: string | Ipv4NetworkInput, options: AnalyzeSubnetOptions = {}): Result<SubnetAnalysis> {
  const parsedResult = parseIpv4Network(input, options);
  if (!parsedResult.ok) return forward(parsedResult);
  const parsed = parsedResult.value;
  const { addressValue, prefix } = parsed;

  const summary = describeBlock(addressValue, prefix);
  const network = summary.networkValue;
  const last = network + blockSize(prefix) - 1;
  const role = roleOf(addressValue, network, last, prefix);
  const special: SubnetSpecialCase =
    prefix === 32 ? 'host-route' : prefix === 31 ? 'point-to-point' : prefix === 0 ? 'default-route' : 'none';

  const ipClass = classInfoOf(addressValue);
  const scope = classifyIpv4Value(addressValue);
  const assignable = role === 'host' && ASSIGNABLE_SCOPES.has(scope.id);

  let roleText: string;
  if (prefix === 32) {
    roleText = `${parsed.address}/32 es una sola dirección de host (host route).`;
  } else if (prefix === 31) {
    roleText = `En un /31 las dos direcciones son de host (enlace punto a punto, RFC 3021): ${parsed.address} es utilizable.`;
  } else if (role === 'network') {
    roleText = `${parsed.address} es la network address: identifica a la subnet completa (así aparece en la routing table) y no se puede asignar a un equipo.`;
  } else if (role === 'broadcast') {
    roleText = `${parsed.address} es la broadcast address: lo que se envía a ella llega a todos los hosts de la subnet y no se puede asignar a un equipo.`;
  } else {
    roleText = `${parsed.address} está entre el primer host (${summary.firstHost}) y el último (${summary.lastHost}): es una dirección de host válida de la subnet ${summary.cidr}.`;
  }

  const magic = buildMagic(addressValue, prefix);
  const maskValue = ADDRESS_SPACE - blockSize(prefix);
  const lines: BinaryLine[] = [
    binaryLine('address', 'Dirección', addressValue, prefix),
    binaryLine('mask', 'Subnet mask', maskValue, prefix),
    binaryLine('wildcard', 'Wildcard', blockSize(prefix) - 1, prefix),
    binaryLine('network', 'Network address', network, prefix),
  ];
  if (prefix <= 30) {
    lines.push(
      binaryLine('first-host', 'Primer host', network + 1, prefix),
      binaryLine('last-host', 'Último host', last - 1, prefix),
      binaryLine('broadcast', 'Broadcast address', last, prefix),
    );
  } else if (prefix === 31) {
    lines.push(binaryLine('last-host', 'Último host', last, prefix));
  }

  const notes: string[] = [];
  if (parsed.notation === 'classful') {
    notes.push(
      `No indicaste prefix: se asumió la máscara por defecto de la clase ${ipClass.letter} (/${prefix}). Hoy las redes usan CIDR, así que indica siempre el prefix real.`,
    );
  }
  if (special === 'point-to-point') {
    notes.push('Un /31 se usa en enlaces punto a punto entre routers (RFC 3021): aprovecha las 2 direcciones y no tiene network ni broadcast address.');
  } else if (special === 'host-route') {
    notes.push('Un /32 identifica un único host. Se usa en interfaces loopback, host routes y reglas de firewall/ACL para un solo equipo.');
  } else if (special === 'default-route') {
    notes.push('0.0.0.0/0 abarca todo el espacio IPv4. En una routing table es la default route (gateway of last resort).');
  }
  if (ipClass.letter === 'D') {
    notes.push('Es una dirección multicast: identifica un grupo, no se divide en subnets ni se asigna a un host. El cálculo es solo aritmético.');
  } else if (ipClass.letter === 'E') {
    notes.push('Es una dirección reservada (antigua clase E): no se usa en redes reales. El cálculo es solo aritmético.');
  }
  const firstScope = classifyIpv4Value(network);
  const lastScope = classifyIpv4Value(last);
  if (prefix < 32 && (firstScope.id !== lastScope.id || firstScope.block !== lastScope.block)) {
    notes.push(
      `Este bloque mezcla direcciones de distinto tipo: empieza en ${formatIpv4(network)} (${firstScope.label}) y termina en ${formatIpv4(last)} (${lastScope.label}). Revisa que el prefix sea el que querías.`,
    );
  }

  const analysis: SubnetAnalysis = {
    input: { address: parsed.address, prefix, notation: parsed.notation },
    address: parsed.address,
    prefix,
    mask: parsed.mask,
    wildcard: parsed.wildcard,
    cidr: summary.cidr,
    network: summary.network,
    broadcast: summary.broadcast,
    firstHost: summary.firstHost,
    lastHost: summary.lastHost,
    firstAddress: summary.firstAddress,
    lastAddress: summary.lastAddress,
    hostRangeText: prefix === 32 ? summary.firstHost : `${summary.firstHost} – ${summary.lastHost}`,
    totalAddresses: summary.totalAddresses,
    usableHosts: summary.usableHosts,
    networkBits: prefix,
    hostBits: 32 - prefix,
    hostFormula: hostFormula(prefix),
    addressRole: role,
    addressRoleText: roleText,
    assignable,
    offsetInSubnet: addressValue - network,
    special,
    ipClass,
    classful: classfulView(ipClass, prefix),
    scope,
    binary: { boundary: prefix, classBoundary: ipClass.defaultPrefix, lines },
    magic,
    previous: network === 0 ? null : describeBlock(network - 1, prefix),
    next: last >= ADDRESS_SPACE - 1 ? null : describeBlock(last + 1, prefix),
    notes,
    steps: buildSteps(parsed, magic, summary, role, roleText),
  };

  if (options.parentPrefix !== undefined) {
    if (!isValidPrefix(options.parentPrefix) || options.parentPrefix >= prefix) {
      return fail(
        'invalid-prefix',
        `El prefix de la red padre debe ser más corto que /${prefix} (un número menor), porque la red padre es más grande que sus subnets.`,
        { field: 'parentPrefix' },
      );
    }
    const split = splitSubnet({ address: parsed.address, prefix: options.parentPrefix }, prefix, {
      limit: options.siblingLimit,
      centerOn: parsed.address,
    });
    if (!split.ok) return forward(split);
    analysis.siblings = split.value;
  }

  return ok(analysis);
}

export interface SubnetSplit {
  parent: SubnetSummary;
  newPrefix: number;
  newMask: string;
  /** newPrefix − parent prefix. */
  borrowedBits: number;
  /** 2^borrowedBits. */
  subnetCount: number;
  hostsPerSubnet: number;
  /** Addresses per subnet (2^(32 − newPrefix)). */
  addressesPerSubnet: number;
  /** Increment between consecutive subnets in the interesting octet (the magic number). */
  blockSize: number;
  /** 1-based octet where consecutive subnets differ. */
  interestingOctet: 1 | 2 | 3 | 4;
  /** Window of the list actually returned: `subnets[i].index` is `offset + i`. */
  offset: number;
  limit: number;
  subnets: SubnetSummary[];
  /** True when `subnetCount` is larger than the returned window. */
  truncated: boolean;
  /** Index (0-based, absolute) of the subnet that contains `centerOn`, or null. */
  highlightIndex: number | null;
  steps: SolutionStep[];
}

export interface SplitOptions {
  /** First subnet index to return (default 0, or centred on `centerOn`). */
  offset?: number;
  /** Maximum subnets to return (default 64, max 1024). */
  limit?: number;
  /** An address inside the parent: its subnet is flagged in `highlightIndex` and the window is centred on it. */
  centerOn?: string;
}

export const SPLIT_DEFAULT_LIMIT = 64;
export const SPLIT_MAX_LIMIT = 1024;

/**
 * Splits a parent block into equal subnets of `newPrefix` and lists them (paged).
 * @example splitSubnet('192.168.1.0/24', 26) → 4 subnets of 62 hosts
 */
export function splitSubnet(
  parent: string | Ipv4NetworkInput,
  newPrefix: number | string,
  options: SplitOptions = {},
): Result<SubnetSplit> {
  const parentResult = parseIpv4Network(parent, {}, 'parent');
  if (!parentResult.ok) return forward(parentResult);
  const sizeResult = parseMaskLike(newPrefix, {}, 'newPrefix');
  if (!sizeResult.ok) return forward(sizeResult);

  const parentPrefix = parentResult.value.prefix;
  const target = sizeResult.value.prefix;
  if (target <= parentPrefix) {
    return fail(
      'invalid-prefix',
      target === parentPrefix
        ? `La red ya es /${parentPrefix}: para dividirla el nuevo prefix debe ser más largo (por ejemplo /${Math.min(32, parentPrefix + 1)}).`
        : `/${target} es más grande que la red padre /${parentPrefix}. Para dividir, el nuevo prefix debe ser un número mayor que ${parentPrefix}.`,
      { field: 'newPrefix' },
    );
  }

  const parentSummary = describeBlock(parentResult.value.addressValue, parentPrefix);
  const borrowed = target - parentPrefix;
  const count = 2 ** borrowed;
  const size = blockSize(target);

  const limitRaw = options.limit ?? SPLIT_DEFAULT_LIMIT;
  if (!Number.isInteger(limitRaw) || limitRaw < 1) {
    return fail('invalid-option', 'El límite de subnets a listar debe ser un entero mayor que 0.', { field: 'limit' });
  }
  const limit = Math.min(limitRaw, SPLIT_MAX_LIMIT);

  let highlightIndex: number | null = null;
  if (options.centerOn !== undefined) {
    const center = parseAddress(options.centerOn, 'centerOn');
    if (!center.ok) return forward(center);
    if (networkOf(center.value, parentPrefix) !== parentSummary.networkValue) {
      return fail('out-of-range', `${formatIpv4(center.value)} no pertenece a la red ${parentSummary.cidr}.`, { field: 'centerOn' });
    }
    highlightIndex = Math.floor((center.value - parentSummary.networkValue) / size);
  }

  let offset: number;
  if (options.offset !== undefined) {
    if (!Number.isInteger(options.offset) || options.offset < 0 || options.offset >= count) {
      return fail('out-of-range', `El índice inicial debe estar entre 0 y ${formatInteger(count - 1)}.`, { field: 'offset' });
    }
    offset = options.offset;
  } else if (highlightIndex !== null) {
    offset = Math.max(0, Math.min(highlightIndex - Math.floor(limit / 2), count - limit));
  } else offset = 0;

  const subnets: SubnetSummary[] = [];
  for (let i = offset; i < count && subnets.length < limit; i++) {
    subnets.push(describeBlock(parentSummary.networkValue + i * size, target, i));
  }

  const interestingOctet = Math.ceil(target / 8) as 1 | 2 | 3 | 4;
  const maskOctet = octetsOf(ADDRESS_SPACE - size)[interestingOctet - 1];
  const magic = 256 - maskOctet;
  const hosts = usableHosts(target);

  const steps: SolutionStep[] = [
    {
      id: 'borrowed-bits',
      title: 'Bits prestados',
      text: `Pasar de /${parentPrefix} a /${target} toma ${borrowed} ${borrowed === 1 ? 'bit prestado' : 'bits prestados'} de la parte de host. Cada bit prestado duplica la cantidad de subnets.`,
      math: `2^${borrowed} = ${formatInteger(count)}`,
      result: `${formatInteger(count)} subnets`,
    },
    {
      id: 'hosts-per-subnet',
      title: 'Hosts por subnet',
      text:
        target >= 31
          ? target === 31
            ? 'Cada /31 tiene 2 direcciones, ambas utilizables en un enlace punto a punto (RFC 3021).'
            : 'Cada /32 es una única dirección.'
          : `Quedan 32 − ${target} = ${32 - target} bits de host en cada subnet.`,
      math: hostFormula(target),
      result: `${formatInteger(hosts)} ${hosts === 1 ? 'host' : 'hosts'} por subnet`,
    },
    {
      id: 'block-size',
      title: 'Block size',
      text: `La nueva máscara es ${prefixToMask(target)}. Su octeto interesante es el ${octetName(interestingOctet)} (${maskOctet}), así que las subnets avanzan de ${magic} en ${magic} en ese octeto.`,
      math: `256 − ${maskOctet} = ${magic}`,
      result: `Block size = ${magic}`,
    },
    {
      id: 'list',
      title: 'Lista las subnets',
      text: `Empieza en la network address de la red padre (${parentSummary.network}) y suma ${magic} al ${octetName(interestingOctet)} para cada subnet siguiente. La broadcast address de cada una es la dirección anterior a la siguiente subnet.`,
      result:
        count > 1
          ? `${parentSummary.network}/${target}, ${formatIpv4(parentSummary.networkValue + size)}/${target}${count > 2 ? ', …' : ''}`
          : `${parentSummary.network}/${target}`,
    },
  ];

  return ok({
    parent: parentSummary,
    newPrefix: target,
    newMask: prefixToMask(target),
    borrowedBits: borrowed,
    subnetCount: count,
    hostsPerSubnet: hosts,
    addressesPerSubnet: size,
    blockSize: magic,
    interestingOctet,
    offset,
    limit,
    subnets,
    truncated: count > subnets.length,
    highlightIndex,
    steps,
  });
}
