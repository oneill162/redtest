/**
 * MAC address tools: format conversion, the I/G (unicast/multicast) and U/L (universal/local) bits,
 * OUI split, well-known addresses and the modified EUI-64 interface identifier.
 */
import { BROADCAST_MAC, formatMacCisco, isMulticastMac, normalizeMac } from '@/lib/mac';
import { compressGroups } from './ipv6-core';
import { fail, ok } from './result';
import type { Result, SolutionStep } from './result';

export type MacFormatId = 'colon' | 'colon-upper' | 'hyphen' | 'cisco' | 'bare' | 'bare-upper';

export interface MacFormatOption {
  id: MacFormatId;
  /** The MAC written in this format. */
  value: string;
  /** Spanish note on where the format is used. */
  usedBy: string;
}

export interface MacOctet {
  hex: string;
  decimal: number;
  /** 8 bits. */
  binary: string;
}

export interface MacKnownPrefix {
  /** Technical name (English). */
  name: string;
  /** Spanish description. */
  description: string;
  /** 'protocol': reserved by a standard or vendor protocol; 'virtual': conventional prefix of a hypervisor/container platform. */
  kind: 'protocol' | 'virtual';
}

export interface Eui64Id {
  /** Canonical MAC. */
  mac: string;
  /** The 8 bytes of the interface id as hex pairs, after inserting ff:fe and flipping the U/L bit. */
  bytes: string[];
  /** "021a:2bff:fe3c:4d5e" */
  interfaceId: string;
  /** First byte before and after flipping the U/L bit. */
  firstOctetBefore: { hex: string; binary: string };
  firstOctetAfter: { hex: string; binary: string };
  /** Link-local address built with this interface id, RFC 5952 form: "fe80::21a:2bff:fe3c:4d5e". */
  linkLocal: string;
  steps: SolutionStep[];
}

export interface MacAnalysis {
  /** Canonical form: lowercase, colon separated. */
  canonical: string;
  /** Format detected in the input, or null if it was written in an unusual way. */
  detectedFormat: MacFormatId | null;
  /** Same address in every common notation. */
  formats: Record<MacFormatId, string>;
  /** `formats` as a list with usage notes, for a picker/table. */
  formatList: MacFormatOption[];
  octets: MacOctet[];
  /** 48 bits, octets separated by spaces. */
  binary: string;
  /** First 3 octets: Organizationally Unique Identifier. */
  oui: string;
  /** Last 3 octets: identifier assigned by the manufacturer (NIC-specific part). */
  nic: string;
  /** I/G bit (least significant bit of the first octet): 0 = individual (unicast), 1 = group (multicast/broadcast). */
  igBit: 0 | 1;
  /** U/L bit (second least significant bit of the first octet): 0 = universally administered, 1 = locally administered. */
  ulBit: 0 | 1;
  cast: 'unicast' | 'multicast' | 'broadcast';
  administration: 'universal' | 'local';
  isUnicast: boolean;
  isMulticast: boolean;
  isBroadcast: boolean;
  isUniversal: boolean;
  isLocal: boolean;
  /** Spanish explanations. */
  castText: string;
  administrationText: string;
  /** Whether the OUI part is meaningful as a manufacturer id (universal unicast addresses only). */
  ouiMeaningful: boolean;
  /** Matching well-known protocol address or virtualisation prefix, if any. */
  known: MacKnownPrefix | null;
  eui64: Eui64Id | null;
  notes: string[];
}

interface KnownRule {
  /** Hex prefix without separators. */
  prefix: string;
  info: MacKnownPrefix;
}

/** Longest prefix wins. Only well-documented protocol addresses and hypervisor conventions are listed. */
const KNOWN_RULES: KnownRule[] = [
  { prefix: 'ffffffffffff', info: { name: 'Broadcast', description: 'Llega a todos los equipos de la VLAN (broadcast domain). La usan ARP y DHCP Discover.', kind: 'protocol' } },
  { prefix: '0180c2000000', info: { name: 'STP (IEEE 802.1D)', description: 'Destino de las BPDU de Spanning Tree.', kind: 'protocol' } },
  { prefix: '0180c2000002', info: { name: 'Slow Protocols (LACP)', description: 'Destino de LACP (802.3ad), el protocolo que negocia los EtherChannel/LAG.', kind: 'protocol' } },
  { prefix: '0180c200000e', info: { name: 'LLDP', description: 'Destino de los anuncios LLDP (descubrimiento de vecinos, estándar IEEE 802.1AB).', kind: 'protocol' } },
  { prefix: '01000ccccccc', info: { name: 'Cisco CDP / VTP / DTP / PAgP / UDLD', description: 'Multicast de Cisco para CDP, VTP, DTP, PAgP y UDLD.', kind: 'protocol' } },
  { prefix: '01000ccccccd', info: { name: 'Cisco PVST+', description: 'Destino de las BPDU de PVST+ (un Spanning Tree por VLAN).', kind: 'protocol' } },
  { prefix: '01005e', info: { name: 'IPv4 multicast', description: 'MAC de un grupo multicast IPv4: los últimos 23 bits salen de la dirección de grupo (224.0.0.0/4).', kind: 'protocol' } },
  { prefix: '3333', info: { name: 'IPv6 multicast', description: 'MAC de un grupo multicast IPv6: los últimos 32 bits son los de la dirección IPv6 (por ejemplo 33:33:00:00:00:01 para ff02::1).', kind: 'protocol' } },
  { prefix: '00005e0001', info: { name: 'VRRP (IPv4) virtual MAC', description: 'MAC virtual del gateway VRRP; el último octeto es el VRID.', kind: 'protocol' } },
  { prefix: '00000c07ac', info: { name: 'HSRPv1 virtual MAC', description: 'MAC virtual del gateway HSRP versión 1; el último octeto es el número de grupo.', kind: 'protocol' } },
  { prefix: '00000c9ff', info: { name: 'HSRPv2 virtual MAC', description: 'MAC virtual del gateway HSRP versión 2; los últimos 12 bits son el número de grupo.', kind: 'protocol' } },
  { prefix: '0007b400', info: { name: 'GLBP virtual MAC', description: 'MAC virtual de GLBP (grupo y número de forwarder en los dos últimos octetos).', kind: 'protocol' } },
  { prefix: '005056', info: { name: 'VMware', description: 'Prefix de las tarjetas virtuales de VMware (asignación manual o por vCenter).', kind: 'virtual' } },
  { prefix: '000c29', info: { name: 'VMware', description: 'Prefix de las tarjetas virtuales generadas automáticamente por VMware.', kind: 'virtual' } },
  { prefix: '00155d', info: { name: 'Microsoft Hyper-V', description: 'Prefix de las tarjetas virtuales de Hyper-V.', kind: 'virtual' } },
  { prefix: '080027', info: { name: 'Oracle VirtualBox', description: 'Prefix por defecto de las tarjetas virtuales de VirtualBox.', kind: 'virtual' } },
  { prefix: '525400', info: { name: 'QEMU / KVM', description: 'Prefix por defecto de las tarjetas virtuales de QEMU/KVM (libvirt, virt-manager).', kind: 'virtual' } },
  { prefix: '00163e', info: { name: 'Xen', description: 'Prefix de las tarjetas virtuales de Xen.', kind: 'virtual' } },
  { prefix: '0242', info: { name: 'Docker', description: 'Prefix que Docker ha usado tradicionalmente para las interfaces de los contenedores (02:42 seguido de la IP en hexadecimal).', kind: 'virtual' } },
];

function detectFormat(input: string): MacFormatId | null {
  const text = input.trim();
  if (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(text)) return 'colon';
  if (/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(text)) return 'colon-upper';
  if (/^([0-9a-fA-F]{2}-){5}[0-9a-fA-F]{2}$/.test(text)) return 'hyphen';
  if (/^([0-9a-fA-F]{4}\.){2}[0-9a-fA-F]{4}$/.test(text)) return 'cisco';
  if (/^[0-9a-f]{12}$/.test(text)) return 'bare';
  if (/^[0-9A-F]{12}$/.test(text)) return 'bare-upper';
  return null;
}

function explainInvalidMac(input: string): string {
  const text = input.trim();
  const hex = text.replace(/[:.\-\s]/g, '');
  const bad = /[^0-9a-fA-F]/.exec(hex);
  if (bad) return `"${bad[0]}" no es un dígito hexadecimal. Una MAC address solo lleva 0–9 y a–f (ejemplo: 00:1a:2b:3c:4d:5e).`;
  if (hex.length !== 12) {
    return `Una MAC address tiene 12 dígitos hexadecimales (48 bits) y escribiste ${hex.length}. Ejemplo: 00:1a:2b:3c:4d:5e.`;
  }
  return `"${text}" no es una MAC address válida. Ejemplo: 00:1a:2b:3c:4d:5e.`;
}

/** Parses a MAC in any common notation and returns the canonical form or a Spanish error. */
export function parseMac(input: string, field = 'mac'): Result<string> {
  if (typeof input !== 'string' || input.trim() === '') {
    return fail('empty', 'Escribe una MAC address, por ejemplo 00:1a:2b:3c:4d:5e.', { field });
  }
  const canonical = normalizeMac(input);
  if (canonical === null) return fail('invalid-mac', explainInvalidMac(input), { field });
  return ok(canonical);
}

/** Writes a canonical MAC in the requested notation. */
export function formatMac(canonical: string, format: MacFormatId): string {
  const bare = canonical.replace(/:/g, '');
  switch (format) {
    case 'colon':
      return canonical;
    case 'colon-upper':
      return canonical.toUpperCase();
    case 'hyphen':
      return canonical.toUpperCase().replace(/:/g, '-');
    case 'cisco':
      return formatMacCisco(canonical);
    case 'bare':
      return bare;
    case 'bare-upper':
      return bare.toUpperCase();
  }
}

const FORMAT_USAGE: Record<MacFormatId, string> = {
  colon: 'Linux (ip link), macOS, Wireshark y la mayoría de la documentación',
  'colon-upper': 'Etiquetas de equipos y algunas interfaces web',
  hyphen: 'Windows (ipconfig /all, getmac)',
  cisco: 'Cisco IOS (show mac address-table, show arp)',
  bare: 'Bases de datos, scripts y filtros de DHCP',
  'bare-upper': 'Etiquetas y códigos de barras de fábrica',
};

const FORMAT_ORDER: MacFormatId[] = ['colon', 'colon-upper', 'hyphen', 'cisco', 'bare', 'bare-upper'];

/**
 * Converts a MAC address to one notation.
 * @example convertMacFormat('00-1A-2B-3C-4D-5E', 'cisco') → "001a.2b3c.4d5e"
 */
export function convertMacFormat(input: string, format: MacFormatId): Result<string> {
  const parsed = parseMac(input);
  if (!parsed.ok) return parsed;
  if (!FORMAT_ORDER.includes(format)) return fail('invalid-option', 'Formato de MAC desconocido.', { field: 'format' });
  return ok(formatMac(parsed.value, format));
}

/**
 * Modified EUI-64 interface identifier (RFC 4291, appendix A) from a MAC address.
 * @example macToEui64('00:1a:2b:3c:4d:5e') → interfaceId "021a:2bff:fe3c:4d5e", linkLocal "fe80::21a:2bff:fe3c:4d5e"
 */
export function macToEui64(input: string): Result<Eui64Id> {
  const parsed = parseMac(input);
  if (!parsed.ok) return parsed;
  const mac = parsed.value;
  const pairs = mac.split(':');
  const first = parseInt(pairs[0], 16);
  const flipped = first ^ 0x02;
  const bytes = [flipped.toString(16).padStart(2, '0'), pairs[1], pairs[2], 'ff', 'fe', pairs[3], pairs[4], pairs[5]];
  const groups = [0, 1, 2, 3].map((i) => bytes[i * 2] + bytes[i * 2 + 1]);
  const interfaceId = groups.join(':');
  const linkLocal = compressGroups([0xfe80, 0, 0, 0, ...groups.map((g) => parseInt(g, 16))]);
  const before = { hex: pairs[0], binary: first.toString(2).padStart(8, '0') };
  const after = { hex: bytes[0], binary: flipped.toString(2).padStart(8, '0') };

  const steps: SolutionStep[] = [
    {
      id: 'split',
      title: 'Parte la MAC por la mitad',
      text: 'Separa los 48 bits en dos mitades de 24 bits: el OUI (fabricante) y la parte propia de la tarjeta.',
      result: `${pairs.slice(0, 3).join(':')} | ${pairs.slice(3).join(':')}`,
    },
    {
      id: 'insert',
      title: 'Inserta ff:fe en el medio',
      text: 'Para pasar de 48 a 64 bits se insertan los 16 bits fijos ff:fe entre las dos mitades.',
      result: `${pairs.slice(0, 3).join(':')}:ff:fe:${pairs.slice(3).join(':')}`,
    },
    {
      id: 'flip',
      title: 'Invierte el bit U/L',
      text: `Invierte el séptimo bit (contando desde la izquierda) del primer octeto, el bit universal/local. ${before.hex} = ${before.binary} pasa a ${after.binary} = ${after.hex}. En hexadecimal equivale a sumar o restar 2 al segundo dígito.`,
      math: `${before.binary} → ${after.binary}`,
      result: `${bytes.join(':')}`,
    },
    {
      id: 'groups',
      title: 'Agrupa en bloques de 16 bits',
      text: 'Escribe los 8 octetos como 4 grupos de 4 dígitos hexadecimales: ese es el interface ID (los últimos 64 bits de la dirección IPv6).',
      result: interfaceId,
    },
    {
      id: 'link-local',
      title: 'Antepón el prefix',
      text: 'Con el prefix link-local fe80::/64 se obtiene la dirección link-local de la interfaz. Con el prefix /64 que anuncia el router (SLAAC) se obtiene la dirección global.',
      result: linkLocal,
    },
  ];

  return ok({ mac, bytes, interfaceId, firstOctetBefore: before, firstOctetAfter: after, linkLocal, steps });
}

/**
 * Full analysis of a MAC address written in any common notation.
 * @example analyzeMac('001a.2b3c.4d5e') → canonical "00:1a:2b:3c:4d:5e", cast "unicast", administration "universal"
 */
export function analyzeMac(input: string): Result<MacAnalysis> {
  const parsed = parseMac(input);
  if (!parsed.ok) return parsed;
  const canonical = parsed.value;
  const pairs = canonical.split(':');
  const bare = pairs.join('');
  const first = parseInt(pairs[0], 16);
  const igBit: 0 | 1 = isMulticastMac(canonical) ? 1 : 0;
  const ulBit: 0 | 1 = (first & 0x02) === 0x02 ? 1 : 0;
  const isBroadcast = canonical === BROADCAST_MAC;
  const cast = isBroadcast ? 'broadcast' : igBit === 1 ? 'multicast' : 'unicast';
  const administration = ulBit === 1 ? 'local' : 'universal';

  const formats = Object.fromEntries(FORMAT_ORDER.map((id) => [id, formatMac(canonical, id)])) as Record<MacFormatId, string>;
  const formatList = FORMAT_ORDER.map((id) => ({ id, value: formats[id], usedBy: FORMAT_USAGE[id] }));
  const octets: MacOctet[] = pairs.map((hex) => {
    const decimal = parseInt(hex, 16);
    return { hex, decimal, binary: decimal.toString(2).padStart(8, '0') };
  });

  const known =
    KNOWN_RULES.filter((rule) => bare.startsWith(rule.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0]?.info ?? null;

  const firstBinary = octets[0].binary;
  const castText =
    cast === 'broadcast'
      ? 'Broadcast: los 48 bits en 1. La trama llega a todos los equipos del broadcast domain (la VLAN).'
      : cast === 'multicast'
        ? `Multicast: el bit I/G (el último bit del primer octeto, ${firstBinary}) vale 1, así que la trama va dirigida a un grupo de equipos. Nunca aparece como MAC de origen.`
        : `Unicast: el bit I/G (el último bit del primer octeto, ${firstBinary}) vale 0, así que identifica a una sola interfaz.`;
  const administrationText = isBroadcast
    ? 'En la dirección broadcast el bit U/L no tiene significado.'
    : administration === 'local'
      ? `Administrada localmente: el bit U/L (el penúltimo bit del primer octeto, ${firstBinary}) vale 1. No viene de fábrica: la asignó un administrador, un hipervisor o el sistema operativo.`
      : `Administrada universalmente: el bit U/L (el penúltimo bit del primer octeto, ${firstBinary}) vale 0. Es una dirección de fábrica (burned-in address) y su OUI identifica al fabricante.`;

  const notes: string[] = [];
  if (bare === '000000000000') {
    notes.push('00:00:00:00:00:00 no es una MAC utilizable: suele indicar una interfaz sin configurar o una entrada ARP incompleta.');
  }
  if (cast === 'unicast' && administration === 'local' && !known) {
    notes.push('Una MAC unicast administrada localmente suele ser virtual (máquina virtual, contenedor, bond) o una MAC aleatoria de privacidad como las que usan los teléfonos y portátiles en Wi-Fi.');
  }
  if (cast === 'unicast' && administration === 'local') {
    notes.push('Truco: en una MAC unicast local el segundo dígito hexadecimal siempre es 2, 6, A o E.');
  }
  if (cast === 'multicast' && !known) {
    notes.push('Los switches tratan las tramas multicast como broadcast (flooding) salvo que usen IGMP snooping u otro mecanismo de control.');
  }

  const eui = cast === 'unicast' ? macToEui64(canonical) : null;

  return ok({
    canonical,
    detectedFormat: detectFormat(input),
    formats,
    formatList,
    octets,
    binary: octets.map((o) => o.binary).join(' '),
    oui: pairs.slice(0, 3).join(':'),
    nic: pairs.slice(3).join(':'),
    igBit,
    ulBit,
    cast,
    administration,
    isUnicast: cast === 'unicast',
    isMulticast: cast === 'multicast',
    isBroadcast,
    isUniversal: !isBroadcast && administration === 'universal',
    isLocal: !isBroadcast && administration === 'local',
    castText,
    administrationText,
    ouiMeaningful: cast === 'unicast' && administration === 'universal',
    known,
    eui64: eui && eui.ok ? eui.value : null,
    notes,
  });
}
