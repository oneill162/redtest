/** ICMP types, administrative distances, prefix cheat sheet, Ethernet standards. */

import { formatIpv4, prefixToMask } from '../../../../../lib/ipv4';

export interface IcmpType {
  type: number;
  /** Code, or null when the entry covers every code of the type. */
  code: number | null;
  name: string;
  /** Spanish meaning. */
  meaning: string;
  /** Where a technician sees it. */
  seenIn: string;
  version: 4;
}

export const ICMP_TYPES: readonly IcmpType[] = [
  { type: 0, code: 0, name: 'Echo Reply', meaning: 'Respuesta a un ping: el destino está vivo y alcanzable.', seenIn: 'ping (respuesta correcta)', version: 4 },
  { type: 3, code: 0, name: 'Destination Unreachable: Net Unreachable', meaning: 'Un router no tiene ruta hacia la red destino.', seenIn: 'ping: "Destination net unreachable"', version: 4 },
  { type: 3, code: 1, name: 'Destination Unreachable: Host Unreachable', meaning: 'El router no puede alcanzar el host (suele fallar ARP en la última red).', seenIn: 'ping: "Destination host unreachable"', version: 4 },
  { type: 3, code: 3, name: 'Destination Unreachable: Port Unreachable', meaning: 'El host respondió pero ningún servicio escucha en ese puerto UDP.', seenIn: 'traceroute (último salto), pruebas UDP', version: 4 },
  { type: 3, code: 4, name: 'Destination Unreachable: Fragmentation Needed (DF set)', meaning: 'El paquete es mayor que la MTU y tiene el bit DF: base de Path MTU Discovery.', seenIn: 'Problemas de MTU en VPN y túneles', version: 4 },
  { type: 3, code: 13, name: 'Destination Unreachable: Communication Administratively Prohibited', meaning: 'Un filtro (ACL o firewall) rechazó el paquete.', seenIn: 'ping bloqueado por ACL con "deny" que responde', version: 4 },
  { type: 4, code: 0, name: 'Source Quench (obsoleto)', meaning: 'Pedía reducir la velocidad de envío; ya no se usa (RFC 6633).', seenIn: 'Casi nunca', version: 4 },
  { type: 5, code: null, name: 'Redirect', meaning: 'Un router indica un mejor gateway para ese destino.', seenIn: 'Redes con varios gateways', version: 4 },
  { type: 8, code: 0, name: 'Echo Request', meaning: 'Petición de ping: pregunta si el destino responde.', seenIn: 'ping', version: 4 },
  { type: 9, code: 0, name: 'Router Advertisement', meaning: 'Un router anuncia su presencia (descubrimiento de routers).', seenIn: 'Redes que usan ICMP router discovery', version: 4 },
  { type: 11, code: 0, name: 'Time Exceeded: TTL expired in transit', meaning: 'El TTL llegó a 0 en un router; el paquete se descartó (posible bucle).', seenIn: 'traceroute (cada salto intermedio)', version: 4 },
  { type: 11, code: 1, name: 'Time Exceeded: Fragment reassembly time exceeded', meaning: 'Faltaron fragmentos y se agotó el tiempo de reensamblado.', seenIn: 'Redes con pérdida de fragmentos', version: 4 },
  { type: 12, code: 0, name: 'Parameter Problem', meaning: 'Un campo de la cabecera IP es incorrecto.', seenIn: 'Casi nunca', version: 4 },
  { type: 13, code: 0, name: 'Timestamp Request', meaning: 'Petición de marca de tiempo (obsoleto).', seenIn: 'Casi nunca', version: 4 },
  { type: 14, code: 0, name: 'Timestamp Reply', meaning: 'Respuesta de marca de tiempo (obsoleto).', seenIn: 'Casi nunca', version: 4 },
];

export const ICMP_NOTES: readonly string[] = [
  'ICMP viaja directamente sobre IP (protocolo número 1); no usa puertos TCP ni UDP.',
  'Un ping sin respuesta no siempre significa host caído: un firewall puede bloquear ICMP Echo.',
  'traceroute aprovecha el TTL: envía paquetes con TTL 1, 2, 3... y lee los "Time Exceeded" de cada router.',
  'ICMPv6 es obligatorio en IPv6 (descubrimiento de vecinos, RA, PMTUD): bloquearlo completo rompe la red.',
];

export interface AdminDistance {
  source: string;
  distance: number;
  /** Spanish note. */
  note: string;
}

/** Cisco IOS default administrative distances. A lower distance is preferred. */
export const ADMIN_DISTANCES: readonly AdminDistance[] = [
  { source: 'Connected interface', distance: 0, note: 'Red directamente conectada: siempre gana.' },
  { source: 'Static route (next hop / exit interface)', distance: 1, note: 'Ruta estática configurada por el administrador.' },
  { source: 'EIGRP summary route', distance: 5, note: 'Ruta resumen generada por EIGRP.' },
  { source: 'External BGP (eBGP)', distance: 20, note: 'Rutas aprendidas de otro sistema autónomo.' },
  { source: 'Internal EIGRP', distance: 90, note: 'EIGRP dentro del mismo sistema autónomo.' },
  { source: 'IGRP', distance: 100, note: 'Protocolo antiguo, ya retirado.' },
  { source: 'OSPF', distance: 110, note: 'Link-state estándar para redes empresariales.' },
  { source: 'IS-IS', distance: 115, note: 'Link-state usado en proveedores de servicio.' },
  { source: 'RIP', distance: 120, note: 'Vector de distancia; máximo 15 saltos.' },
  { source: 'External EIGRP', distance: 170, note: 'Rutas redistribuidas hacia EIGRP.' },
  { source: 'Internal BGP (iBGP)', distance: 200, note: 'Rutas BGP aprendidas de pares del mismo AS.' },
  { source: 'Floating static route (typical)', distance: 250, note: 'Valor típico de una ruta estática de respaldo: se configura mayor que el protocolo principal (por ejemplo 130).' },
  { source: 'Unknown / unusable', distance: 255, note: 'La ruta no se instala en la tabla.' },
];

export const ADMIN_DISTANCE_NOTE =
  'La administrative distance decide entre rutas al mismo destino aprendidas por protocolos distintos (menor gana). Dentro de un mismo protocolo decide la métrica. Si la longitud de prefix es distinta, gana la más específica (longest prefix match) antes de comparar distancias.';

export interface PrefixRow {
  prefix: number;
  mask: string;
  wildcard: string;
  /** 2^(32-prefix). */
  addresses: number;
  /** Usable hosts: 2^(32-n) - 2; /31 gives 2 (RFC 3021); /32 gives 1 (single host). */
  hosts: number;
  /** Block size (magic number) in the interesting octet: 2^(8 - prefix mod 8); 256 on octet boundaries. */
  blockSize: number;
  /** Spanish remark. */
  note: string;
}

function prefixNote(p: number): string {
  if (p === 0) return 'Ruta por defecto (todo IPv4).';
  if (p === 8) return 'Tamaño de una red clase A.';
  if (p === 16) return 'Tamaño de una red clase B.';
  if (p === 24) return 'Tamaño de una red clase C: LAN típica.';
  if (p === 30) return 'Enlace punto a punto clásico (2 hosts).';
  if (p === 31) return 'Enlace punto a punto sin broadcast (RFC 3021, 2 hosts).';
  if (p === 32) return 'Ruta a un solo host (loopback, host route).';
  if (p < 24) return `Equivale a ${2 ** (24 - p)} redes /24.`;
  return `Divide un /24 en ${2 ** (p - 24)} subnets.`;
}

/** /0 to /32 cheat sheet. */
export const PREFIX_TABLE: readonly PrefixRow[] = Array.from({ length: 33 }, (_, p) => {
  const addresses = 2 ** (32 - p);
  const hosts = p === 32 ? 1 : p === 31 ? 2 : addresses - 2;
  return {
    prefix: p,
    mask: prefixToMask(p),
    wildcard: formatIpv4(addresses - 1),
    addresses,
    hosts,
    blockSize: 2 ** (8 - (p % 8)),
    note: prefixNote(p),
  };
});

/** Rows /8 to /32 as requested by the cheat sheet. */
export const PREFIX_CHEAT_SHEET: readonly PrefixRow[] = PREFIX_TABLE.filter((r) => r.prefix >= 8);

export interface EthernetStandard {
  name: string;
  ieee: string;
  /** Marketing / common name. */
  alias: string;
  speedMbps: number;
  speedText: string;
  medium: string;
  /** Maximum reach in meters. */
  reachMeters: number;
  reachText: string;
  connector: string;
  note: string;
}

export const ETHERNET_STANDARDS: readonly EthernetStandard[] = [
  { name: '10BASE-T', ieee: '802.3i', alias: 'Ethernet', speedMbps: 10, speedText: '10 Mbps', medium: 'UTP Cat 3 o superior (2 pares)', reachMeters: 100, reachText: '100 m', connector: 'RJ-45', note: 'Primera Ethernet sobre par trenzado.' },
  { name: '100BASE-TX', ieee: '802.3u', alias: 'Fast Ethernet', speedMbps: 100, speedText: '100 Mbps', medium: 'UTP Cat 5 o superior (2 pares)', reachMeters: 100, reachText: '100 m', connector: 'RJ-45', note: 'Usa los pares 1-2 y 3-6.' },
  { name: '100BASE-FX', ieee: '802.3u', alias: 'Fast Ethernet fibra', speedMbps: 100, speedText: '100 Mbps', medium: 'Fibra multimodo', reachMeters: 2000, reachText: '2 km', connector: 'SC / ST / LC', note: 'Enlaces de fibra de corto alcance.' },
  { name: '1000BASE-T', ieee: '802.3ab', alias: 'Gigabit Ethernet', speedMbps: 1000, speedText: '1 Gbps', medium: 'UTP Cat 5e o superior (4 pares)', reachMeters: 100, reachText: '100 m', connector: 'RJ-45', note: 'Usa los 4 pares a la vez en ambos sentidos.' },
  { name: '1000BASE-SX', ieee: '802.3z', alias: 'Gigabit fibra multimodo', speedMbps: 1000, speedText: '1 Gbps', medium: 'Fibra multimodo 850 nm', reachMeters: 550, reachText: '220-550 m según la fibra', connector: 'LC (SFP)', note: 'Dentro de edificios y data centers.' },
  { name: '1000BASE-LX', ieee: '802.3z', alias: 'Gigabit fibra larga', speedMbps: 1000, speedText: '1 Gbps', medium: 'Fibra monomodo 1310 nm (o multimodo)', reachMeters: 5000, reachText: '5 km (monomodo)', connector: 'LC (SFP)', note: 'Entre edificios.' },
  { name: '2.5GBASE-T', ieee: '802.3bz', alias: 'Multi-Gig 2.5G', speedMbps: 2500, speedText: '2.5 Gbps', medium: 'UTP Cat 5e o superior', reachMeters: 100, reachText: '100 m', connector: 'RJ-45', note: 'Aprovecha cableado Cat 5e existente (Wi-Fi 6 APs).' },
  { name: '5GBASE-T', ieee: '802.3bz', alias: 'Multi-Gig 5G', speedMbps: 5000, speedText: '5 Gbps', medium: 'UTP Cat 6 o superior', reachMeters: 100, reachText: '100 m', connector: 'RJ-45', note: 'Cat 5e puede funcionar en tramos cortos.' },
  { name: '10GBASE-T', ieee: '802.3an', alias: '10 Gigabit cobre', speedMbps: 10000, speedText: '10 Gbps', medium: 'UTP Cat 6a (Cat 6 hasta 55 m)', reachMeters: 100, reachText: '100 m (Cat 6a)', connector: 'RJ-45', note: 'Consume más energía que la fibra.' },
  { name: '10GBASE-SR', ieee: '802.3ae', alias: '10 Gigabit fibra corta', speedMbps: 10000, speedText: '10 Gbps', medium: 'Fibra multimodo OM3/OM4 850 nm', reachMeters: 400, reachText: '300 m (OM3) / 400 m (OM4)', connector: 'LC (SFP+)', note: 'La más usada dentro de un data center.' },
  { name: '10GBASE-LR', ieee: '802.3ae', alias: '10 Gigabit fibra larga', speedMbps: 10000, speedText: '10 Gbps', medium: 'Fibra monomodo 1310 nm', reachMeters: 10000, reachText: '10 km', connector: 'LC (SFP+)', note: 'Enlaces entre sedes cercanas.' },
  { name: '25GBASE-SR', ieee: '802.3by', alias: '25 Gigabit', speedMbps: 25000, speedText: '25 Gbps', medium: 'Fibra multimodo OM4', reachMeters: 100, reachText: '70 m (OM3) / 100 m (OM4)', connector: 'LC (SFP28)', note: 'Conexión de servidores modernos.' },
  { name: '40GBASE-SR4', ieee: '802.3ba', alias: '40 Gigabit', speedMbps: 40000, speedText: '40 Gbps', medium: 'Fibra multimodo OM3/OM4 (4 carriles)', reachMeters: 150, reachText: '100 m (OM3) / 150 m (OM4)', connector: 'MPO-12 (QSFP+)', note: 'Cuatro carriles de 10 Gbps.' },
  { name: '100GBASE-SR4', ieee: '802.3bm', alias: '100 Gigabit', speedMbps: 100000, speedText: '100 Gbps', medium: 'Fibra multimodo OM4 (4 carriles)', reachMeters: 100, reachText: '70 m (OM3) / 100 m (OM4)', connector: 'MPO-12 (QSFP28)', note: 'Cuatro carriles de 25 Gbps.' },
  { name: '100GBASE-LR4', ieee: '802.3ba', alias: '100 Gigabit larga distancia', speedMbps: 100000, speedText: '100 Gbps', medium: 'Fibra monomodo (4 longitudes de onda)', reachMeters: 10000, reachText: '10 km', connector: 'LC (QSFP28)', note: 'Entre edificios o sedes.' },
];

export interface CableCategory {
  category: string;
  maxMbps: number;
  bandwidthMHz: number;
  note: string;
}

export const CABLE_CATEGORIES: readonly CableCategory[] = [
  { category: 'Cat 5', maxMbps: 100, bandwidthMHz: 100, note: 'Obsoleto; solo Fast Ethernet.' },
  { category: 'Cat 5e', maxMbps: 1000, bandwidthMHz: 100, note: 'Mínimo razonable para Gigabit; 2.5G posible.' },
  { category: 'Cat 6', maxMbps: 10000, bandwidthMHz: 250, note: '10G hasta unos 55 m.' },
  { category: 'Cat 6a', maxMbps: 10000, bandwidthMHz: 500, note: '10G a 100 m; suele ser apantallado.' },
  { category: 'Cat 7', maxMbps: 10000, bandwidthMHz: 600, note: 'Apantallado; conector GG45/TERA, poco habitual.' },
  { category: 'Cat 8', maxMbps: 40000, bandwidthMHz: 2000, note: '25G/40G hasta 30 m, para data center.' },
];
