/**
 * Special-purpose address blocks (IANA IPv4/IPv6 Special-Purpose Address Registries, RFC 6890 and updates).
 * Used by the subnet/IPv6 analysers to classify an address and shown as a reference table.
 */

export type Ipv4ScopeId =
  | 'public'
  | 'private'
  | 'loopback'
  | 'link-local'
  | 'cgnat'
  | 'multicast'
  | 'broadcast'
  | 'unspecified'
  | 'this-network'
  | 'documentation'
  | 'benchmarking'
  | 'ietf-protocol'
  | 'reserved';

export interface Ipv4SpecialRange {
  /** "10.0.0.0/8" */
  cidr: string;
  scope: Ipv4ScopeId;
  /** Technical name, in English as used in RFCs and vendor docs. */
  name: string;
  /** Spanish explanation. */
  description: string;
  rfc: string;
  /** Whether these addresses are forwarded on the public Internet. */
  globallyRoutable: boolean;
}

/** Ordered from most to least specific where blocks nest; `classifyIpv4` picks the longest matching prefix. */
export const IPV4_SPECIAL_RANGES: readonly Ipv4SpecialRange[] = [
  {
    cidr: '0.0.0.0/32',
    scope: 'unspecified',
    name: 'Unspecified address',
    description:
      'Significa "sin dirección": la usa un host como origen mientras pide su IP por DHCP, y en routing 0.0.0.0/0 representa la default route.',
    rfc: 'RFC 1122',
    globallyRoutable: false,
  },
  {
    cidr: '0.0.0.0/8',
    scope: 'this-network',
    name: '"This network"',
    description: 'Reservado para referirse a hosts de "esta red". No se asigna a equipos ni se enruta.',
    rfc: 'RFC 791',
    globallyRoutable: false,
  },
  {
    cidr: '10.0.0.0/8',
    scope: 'private',
    name: 'Private-Use (RFC 1918)',
    description:
      'Bloque privado más grande (16 777 216 direcciones). Se usa dentro de la organización y necesita NAT para salir a Internet.',
    rfc: 'RFC 1918',
    globallyRoutable: false,
  },
  {
    cidr: '100.64.0.0/10',
    scope: 'cgnat',
    name: 'Shared Address Space (CGNAT)',
    description:
      'Espacio compartido que usan los ISP entre el router del cliente y su carrier-grade NAT. No es público ni RFC 1918.',
    rfc: 'RFC 6598',
    globallyRoutable: false,
  },
  {
    cidr: '127.0.0.0/8',
    scope: 'loopback',
    name: 'Loopback',
    description:
      'El propio equipo. 127.0.0.1 (localhost) sirve para probar el stack TCP/IP sin salir por la tarjeta de red.',
    rfc: 'RFC 1122',
    globallyRoutable: false,
  },
  {
    cidr: '169.254.0.0/16',
    scope: 'link-local',
    name: 'Link-Local (APIPA)',
    description:
      'Dirección que el host se autoasigna cuando no recibe respuesta del servidor DHCP. Solo sirve en el mismo segmento; verla suele indicar un fallo de DHCP.',
    rfc: 'RFC 3927',
    globallyRoutable: false,
  },
  {
    cidr: '172.16.0.0/12',
    scope: 'private',
    name: 'Private-Use (RFC 1918)',
    description:
      'Bloque privado de 172.16.0.0 a 172.31.255.255 (1 048 576 direcciones). Ojo: 172.32.x.x ya es público.',
    rfc: 'RFC 1918',
    globallyRoutable: false,
  },
  {
    cidr: '192.0.0.0/24',
    scope: 'ietf-protocol',
    name: 'IETF Protocol Assignments',
    description: 'Reservado para protocolos de la IETF (por ejemplo DS-Lite). No se usa en redes normales.',
    rfc: 'RFC 6890',
    globallyRoutable: false,
  },
  {
    cidr: '192.0.2.0/24',
    scope: 'documentation',
    name: 'Documentation (TEST-NET-1)',
    description: 'Solo para ejemplos en manuales y cursos. Nunca debe aparecer en una red real.',
    rfc: 'RFC 5737',
    globallyRoutable: false,
  },
  {
    cidr: '192.88.99.0/24',
    scope: 'reserved',
    name: '6to4 Relay Anycast (deprecated)',
    description: 'Se usaba para los relays 6to4; quedó obsoleto y hoy está reservado.',
    rfc: 'RFC 7526',
    globallyRoutable: false,
  },
  {
    cidr: '192.168.0.0/16',
    scope: 'private',
    name: 'Private-Use (RFC 1918)',
    description:
      'Bloque privado típico de redes domésticas y de oficina pequeña (65 536 direcciones). Necesita NAT para salir a Internet.',
    rfc: 'RFC 1918',
    globallyRoutable: false,
  },
  {
    cidr: '198.18.0.0/15',
    scope: 'benchmarking',
    name: 'Benchmarking',
    description: 'Reservado para pruebas de rendimiento entre equipos de red en laboratorio.',
    rfc: 'RFC 2544',
    globallyRoutable: false,
  },
  {
    cidr: '198.51.100.0/24',
    scope: 'documentation',
    name: 'Documentation (TEST-NET-2)',
    description: 'Solo para ejemplos en manuales y cursos. Nunca debe aparecer en una red real.',
    rfc: 'RFC 5737',
    globallyRoutable: false,
  },
  {
    cidr: '203.0.113.0/24',
    scope: 'documentation',
    name: 'Documentation (TEST-NET-3)',
    description: 'Solo para ejemplos en manuales y cursos. Nunca debe aparecer en una red real.',
    rfc: 'RFC 5737',
    globallyRoutable: false,
  },
  {
    cidr: '224.0.0.0/4',
    scope: 'multicast',
    name: 'Multicast (antigua clase D)',
    description:
      'Direcciones de grupo: un paquete llega a todos los equipos suscritos al grupo. Nunca se asignan a una interfaz como IP de host.',
    rfc: 'RFC 5771',
    globallyRoutable: false,
  },
  {
    cidr: '240.0.0.0/4',
    scope: 'reserved',
    name: 'Reserved (antigua clase E)',
    description: 'Reservado para uso futuro o experimental. Los sistemas operativos normalmente lo rechazan.',
    rfc: 'RFC 1112',
    globallyRoutable: false,
  },
  {
    cidr: '255.255.255.255/32',
    scope: 'broadcast',
    name: 'Limited Broadcast',
    description:
      'Broadcast limitado: llega a todos los hosts del segmento local y los routers no lo reenvían. Lo usa DHCP Discover.',
    rfc: 'RFC 919',
    globallyRoutable: false,
  },
];

/** Short Spanish labels for chips/badges. */
export const IPV4_SCOPE_LABELS: Record<Ipv4ScopeId, string> = {
  public: 'Pública',
  private: 'Privada (RFC 1918)',
  loopback: 'Loopback',
  'link-local': 'Link-local (APIPA)',
  cgnat: 'CGNAT (shared address space)',
  multicast: 'Multicast',
  broadcast: 'Limited broadcast',
  unspecified: 'Sin especificar',
  'this-network': '"This network"',
  documentation: 'Documentación (TEST-NET)',
  benchmarking: 'Benchmarking',
  'ietf-protocol': 'Reservada para protocolos IETF',
  reserved: 'Reservada',
};

export interface PrivateRange {
  cidr: string;
  first: string;
  last: string;
  mask: string;
  addresses: number;
  /** Classful view still asked in exams. */
  classful: string;
  /** Spanish note on typical use. */
  typicalUse: string;
}

/** The three RFC 1918 private blocks. */
export const PRIVATE_IPV4_RANGES: readonly PrivateRange[] = [
  {
    cidr: '10.0.0.0/8',
    first: '10.0.0.0',
    last: '10.255.255.255',
    mask: '255.0.0.0',
    addresses: 16_777_216,
    classful: '1 red clase A',
    typicalUse: 'Empresas y data centers: sobra espacio para dividir en muchas subnets.',
  },
  {
    cidr: '172.16.0.0/12',
    first: '172.16.0.0',
    last: '172.31.255.255',
    mask: '255.240.0.0',
    addresses: 1_048_576,
    classful: '16 redes clase B contiguas (172.16.0.0 a 172.31.0.0)',
    typicalUse: 'Redes medianas; también es el rango por defecto de las redes bridge de Docker (172.17.0.0/16).',
  },
  {
    cidr: '192.168.0.0/16',
    first: '192.168.0.0',
    last: '192.168.255.255',
    mask: '255.255.0.0',
    addresses: 65_536,
    classful: '256 redes clase C contiguas (192.168.0.0 a 192.168.255.0)',
    typicalUse: 'Hogares y oficinas pequeñas: los routers domésticos suelen venir con 192.168.0.0/24 o 192.168.1.0/24.',
  },
];

export interface WellKnownMulticast {
  address: string;
  name: string;
  /** Spanish description. */
  description: string;
}

/** IPv4 multicast groups a technician meets in captures and `show` commands. */
export const IPV4_WELL_KNOWN_MULTICAST: readonly WellKnownMulticast[] = [
  { address: '224.0.0.1', name: 'All Hosts', description: 'Todos los hosts multicast del segmento.' },
  { address: '224.0.0.2', name: 'All Routers', description: 'Todos los routers del segmento (también lo usa HSRPv1).' },
  { address: '224.0.0.5', name: 'OSPF AllSPFRouters', description: 'Todos los routers OSPF: hellos y LSAs.' },
  { address: '224.0.0.6', name: 'OSPF AllDRouters', description: 'Solo el DR y el BDR de OSPF.' },
  { address: '224.0.0.9', name: 'RIPv2', description: 'Actualizaciones de routing de RIPv2.' },
  { address: '224.0.0.10', name: 'EIGRP', description: 'Hellos y actualizaciones de EIGRP.' },
  { address: '224.0.0.13', name: 'PIMv2', description: 'Routers PIM (routing multicast).' },
  { address: '224.0.0.18', name: 'VRRP', description: 'Anuncios de VRRP (gateway redundante).' },
  { address: '224.0.0.22', name: 'IGMPv3', description: 'Informes de membresía IGMPv3.' },
  { address: '224.0.0.102', name: 'HSRPv2 / GLBP', description: 'Hellos de HSRP versión 2 y GLBP.' },
  { address: '224.0.0.251', name: 'mDNS', description: 'Multicast DNS (descubrimiento tipo Bonjour/Avahi), UDP 5353.' },
  { address: '224.0.0.252', name: 'LLMNR', description: 'Resolución de nombres local de Windows, UDP 5355.' },
  { address: '224.0.1.1', name: 'NTP', description: 'NTP en modo multicast.' },
  { address: '239.255.255.250', name: 'SSDP', description: 'Descubrimiento UPnP, UDP 1900.' },
];

export type Ipv6TypeId =
  | 'unspecified'
  | 'loopback'
  | 'ipv4-mapped'
  | 'nat64'
  | 'discard'
  | 'teredo'
  | 'documentation'
  | 'orchid'
  | '6to4'
  | 'unique-local'
  | 'link-local'
  | 'site-local'
  | 'multicast'
  | 'global-unicast'
  | 'reserved';

export interface Ipv6SpecialRange {
  /** Prefix in RFC 5952 text form, e.g. "fe80::/10". */
  cidr: string;
  type: Ipv6TypeId;
  /** Technical name in English. */
  name: string;
  /** Short Spanish label. */
  label: string;
  /** Spanish explanation. */
  description: string;
  rfc: string;
  globallyRoutable: boolean;
}

/** `classifyIpv6` picks the longest matching prefix. */
export const IPV6_SPECIAL_RANGES: readonly Ipv6SpecialRange[] = [
  {
    cidr: '::/128',
    type: 'unspecified',
    name: 'Unspecified address',
    label: 'Sin especificar',
    description: 'Equivale a 0.0.0.0: "todavía no tengo dirección". Solo aparece como origen (por ejemplo en DAD).',
    rfc: 'RFC 4291',
    globallyRoutable: false,
  },
  {
    cidr: '::1/128',
    type: 'loopback',
    name: 'Loopback',
    label: 'Loopback',
    description: 'El propio equipo, equivalente a 127.0.0.1.',
    rfc: 'RFC 4291',
    globallyRoutable: false,
  },
  {
    cidr: '::ffff:0:0/96',
    type: 'ipv4-mapped',
    name: 'IPv4-mapped address',
    label: 'IPv4-mapped',
    description:
      'Representa una dirección IPv4 dentro de un socket IPv6 (dual-stack). No viaja por la red como destino real.',
    rfc: 'RFC 4291',
    globallyRoutable: false,
  },
  {
    cidr: '64:ff9b::/96',
    type: 'nat64',
    name: 'NAT64 well-known prefix',
    label: 'NAT64',
    description: 'Prefix estándar de NAT64/DNS64: los últimos 32 bits llevan la dirección IPv4 de destino.',
    rfc: 'RFC 6052',
    globallyRoutable: true,
  },
  {
    cidr: '64:ff9b:1::/48',
    type: 'nat64',
    name: 'Local-use NAT64 prefix',
    label: 'NAT64 (uso local)',
    description: 'Prefix para traducción IPv4/IPv6 dentro de una organización.',
    rfc: 'RFC 8215',
    globallyRoutable: false,
  },
  {
    cidr: '100::/64',
    type: 'discard',
    name: 'Discard-Only prefix',
    label: 'Discard-only',
    description: 'El tráfico hacia este prefix se descarta a propósito (blackhole para mitigar ataques).',
    rfc: 'RFC 6666',
    globallyRoutable: false,
  },
  {
    cidr: '2001::/23',
    type: 'reserved',
    name: 'IETF Protocol Assignments',
    label: 'Reservada para protocolos IETF',
    description: 'Bloque reservado para asignaciones especiales de la IETF (Teredo, ORCHID, benchmarking…). No se asigna a redes normales.',
    rfc: 'RFC 2928',
    globallyRoutable: false,
  },
  {
    cidr: '2001::/32',
    type: 'teredo',
    name: 'Teredo',
    label: 'Teredo',
    description: 'Túnel automático de IPv6 sobre UDP/IPv4 para equipos detrás de NAT (mecanismo de transición).',
    rfc: 'RFC 4380',
    globallyRoutable: true,
  },
  {
    cidr: '2001:20::/28',
    type: 'orchid',
    name: 'ORCHIDv2',
    label: 'ORCHIDv2',
    description: 'Identificadores criptográficos (HIP). No son direcciones enrutables.',
    rfc: 'RFC 7343',
    globallyRoutable: false,
  },
  {
    cidr: '2001:db8::/32',
    type: 'documentation',
    name: 'Documentation prefix',
    label: 'Documentación',
    description: 'Solo para ejemplos en manuales y cursos (como 192.0.2.0/24 en IPv4). No se enruta en Internet.',
    rfc: 'RFC 3849',
    globallyRoutable: false,
  },
  {
    cidr: '3fff::/20',
    type: 'documentation',
    name: 'Documentation prefix',
    label: 'Documentación',
    description: 'Prefix de documentación más grande, para ejemplos con varios sitios. No se enruta en Internet.',
    rfc: 'RFC 9637',
    globallyRoutable: false,
  },
  {
    cidr: '2002::/16',
    type: '6to4',
    name: '6to4 (deprecated)',
    label: '6to4',
    description: 'Túnel automático 6to4: los 32 bits después de 2002 son la IPv4 pública del sitio. En desuso.',
    rfc: 'RFC 3056',
    globallyRoutable: true,
  },
  {
    cidr: 'fc00::/7',
    type: 'unique-local',
    name: 'Unique Local Address (ULA)',
    label: 'Unique local (ULA)',
    description:
      'El equivalente a las direcciones privadas RFC 1918: se enruta dentro de la organización pero no en Internet. En la práctica siempre empieza por fd.',
    rfc: 'RFC 4193',
    globallyRoutable: false,
  },
  {
    cidr: 'fe80::/10',
    type: 'link-local',
    name: 'Link-Local unicast',
    label: 'Link-local',
    description:
      'Toda interfaz IPv6 tiene una. Solo vale dentro del mismo enlace; la usan Neighbor Discovery y los protocolos de routing como next-hop.',
    rfc: 'RFC 4291',
    globallyRoutable: false,
  },
  {
    cidr: 'fec0::/10',
    type: 'site-local',
    name: 'Site-Local (deprecated)',
    label: 'Site-local (obsoleta)',
    description: 'Antiguo espacio privado de IPv6, reemplazado por las ULA. No lo uses en redes nuevas.',
    rfc: 'RFC 3879',
    globallyRoutable: false,
  },
  {
    cidr: 'ff00::/8',
    type: 'multicast',
    name: 'Multicast',
    label: 'Multicast',
    description: 'Dirección de grupo. En IPv6 no existe broadcast: todo lo que era broadcast se hace con multicast.',
    rfc: 'RFC 4291',
    globallyRoutable: false,
  },
  {
    cidr: '2000::/3',
    type: 'global-unicast',
    name: 'Global Unicast Address (GUA)',
    label: 'Global unicast',
    description: 'Dirección pública de IPv6, enrutable en Internet. Hoy se asignan dentro de 2000::/3.',
    rfc: 'RFC 4291',
    globallyRoutable: true,
  },
];

/** IPv6 multicast scopes (the 4th hex digit of an ffXY:: address). */
export const IPV6_MULTICAST_SCOPES: Readonly<Record<number, { name: string; label: string }>> = {
  1: { name: 'Interface-Local', label: 'Solo la propia interfaz' },
  2: { name: 'Link-Local', label: 'Solo el enlace local (los routers no lo reenvían)' },
  3: { name: 'Realm-Local', label: 'Realm-local' },
  4: { name: 'Admin-Local', label: 'Ámbito administrativo' },
  5: { name: 'Site-Local', label: 'Todo el sitio' },
  8: { name: 'Organization-Local', label: 'Toda la organización' },
  14: { name: 'Global', label: 'Global (Internet)' },
};

/** Well-known IPv6 multicast groups. */
export const IPV6_WELL_KNOWN_MULTICAST: readonly WellKnownMulticast[] = [
  { address: 'ff02::1', name: 'All Nodes', description: 'Todos los nodos del enlace (lo más parecido al broadcast).' },
  { address: 'ff02::2', name: 'All Routers', description: 'Todos los routers del enlace (destino de Router Solicitation).' },
  { address: 'ff02::5', name: 'OSPFv3 AllSPFRouters', description: 'Todos los routers OSPFv3.' },
  { address: 'ff02::6', name: 'OSPFv3 AllDRouters', description: 'DR y BDR de OSPFv3.' },
  { address: 'ff02::9', name: 'RIPng', description: 'Routers RIPng.' },
  { address: 'ff02::a', name: 'EIGRP for IPv6', description: 'Routers EIGRP.' },
  { address: 'ff02::d', name: 'PIM', description: 'Routers PIM.' },
  { address: 'ff02::16', name: 'MLDv2', description: 'Informes MLDv2 (membresía multicast).' },
  { address: 'ff02::fb', name: 'mDNSv6', description: 'Multicast DNS, UDP 5353.' },
  { address: 'ff02::1:2', name: 'All DHCP Relay Agents and Servers', description: 'Destino de los clientes DHCPv6, UDP 547.' },
  { address: 'ff02::1:3', name: 'LLMNR', description: 'Resolución de nombres local, UDP 5355.' },
  { address: 'ff05::1:3', name: 'All DHCP Servers', description: 'Servidores DHCPv6 del sitio (lo usan los relay agents).' },
];
