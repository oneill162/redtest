/**
 * RedLab network simulator — shared state model (CONTRACT).
 *
 * Principles
 *  - Everything here is plain JSON-serializable data (no classes, Maps, functions).
 *  - `config` is what the learner (or a lab author) configures; it survives save/load.
 *  - `runtime` is operational state the engine derives while running (tables, link state…).
 *  - UI and shells treat state as READ-ONLY and mutate only through the `Simulator` API (see api.ts).
 *
 * Owner: src/sim/core (kernel). Other modules may request additions but must not edit this file.
 */

// ───────────────────────── identifiers ─────────────────────────
export type DeviceId = string;
export type LinkId = string;

/** A physical port, addressed by device + canonical interface name (e.g. "GigabitEthernet0/1", "eth0"). */
export interface PortRef {
  deviceId: DeviceId;
  port: string;
}

export type DeviceKind = 'router' | 'switch' | 'pc' | 'server';
export type DeviceOs = 'ios' | 'linux';
export type PortMedia = 'copper' | 'fiber' | 'console';
export type CableType = 'copper-straight' | 'copper-crossover' | 'fiber' | 'console';
export type LinkFault = 'cut' | 'intermittent' | 'degraded';

// ───────────────────────── hardware catalog ─────────────────────────
export interface PortSpec {
  /** Canonical long name, e.g. "GigabitEthernet0/0", "FastEthernet0/12", "eth0", "console". */
  name: string;
  media: PortMedia;
  speedMbps: 10 | 100 | 1000 | 10000;
}

export interface DeviceModel {
  id: string;
  kind: DeviceKind;
  os: DeviceOs;
  /** Short display name, generic (no vendor trademarks). */
  label: string;
  /** One-line Spanish description for the device palette. */
  description: string;
  ports: PortSpec[];
  /** True if the device can route IPv4 between interfaces (routers, L3 switches, Linux with ip_forward). */
  layer3: boolean;
  rackUnits: number;
}

// ───────────────────────── configuration ─────────────────────────
export interface Ipv4Config {
  address: string; // dotted decimal
  mask: string; // dotted decimal
}

export interface PortSecurityConfig {
  enabled: boolean;
  maximum: number;
  violation: 'shutdown' | 'restrict' | 'protect';
  sticky: boolean;
  macs: string[];
}

export interface SwitchportConfig {
  mode: 'access' | 'trunk';
  accessVlan: number;
  trunkNativeVlan: number;
  trunkAllowedVlans: 'all' | number[];
  portSecurity?: PortSecurityConfig;
}

export interface InterfaceConfig {
  /** Canonical name: "GigabitEthernet0/1", "Vlan10", "GigabitEthernet0/0.10", "Loopback0", "eth0". */
  name: string;
  kind: 'physical' | 'svi' | 'subinterface' | 'loopback';
  description?: string;
  /** Administrative state. Router ports default to shutdown=true, switch ports and Linux NICs to false. */
  shutdown: boolean;
  ipv4?: Ipv4Config;
  dhcpClient?: boolean;
  /** Present ⇒ the port works at layer 2 (switch port). Absent ⇒ routed port / host NIC. */
  switchport?: SwitchportConfig;
  /** Subinterfaces only: 802.1Q tag handled by this subinterface. */
  dot1q?: { vlan: number; native?: boolean };
  speed: 'auto' | 10 | 100 | 1000 | 10000;
  duplex: 'auto' | 'full' | 'half';
  aclIn?: string;
  aclOut?: string;
  natRole?: 'inside' | 'outside';
  /** `ip helper-address` (DHCP relay). */
  helperAddresses?: string[];
  ospf?: { cost?: number; priority?: number; helloInterval?: number; deadInterval?: number };
  stp?: { portfast?: boolean; bpduGuard?: boolean; cost?: number; portPriority?: number };
}

export interface StaticRoute {
  network: string;
  mask: string;
  nextHop?: string;
  exitInterface?: string;
  distance?: number;
}

export interface VlanConfig {
  id: number;
  name: string;
}

export interface StpConfig {
  enabled: boolean;
  mode: 'pvst' | 'rapid-pvst';
  /** Bridge priority per VLAN (multiples of 4096). Missing ⇒ 32768. */
  priority: Record<number, number>;
}

export interface OspfConfig {
  processId: number;
  routerId?: string;
  networks: { address: string; wildcard: string; area: number }[];
  passiveInterfaces: string[];
  passiveDefault?: boolean;
  defaultInformationOriginate?: boolean;
  redistributeStatic?: boolean;
}

export type AclAddress = { any: true } | { address: string; wildcard: string };
export interface AclPortMatch {
  op: 'eq' | 'neq' | 'gt' | 'lt' | 'range';
  ports: number[];
}
export interface AclEntry {
  seq: number;
  action: 'permit' | 'deny';
  protocol: 'ip' | 'icmp' | 'tcp' | 'udp';
  src: AclAddress;
  srcPort?: AclPortMatch;
  /** Standard ACLs match source only; dst is `{ any: true }`. */
  dst: AclAddress;
  dstPort?: AclPortMatch;
  established?: boolean;
  remark?: string;
}
export interface AclConfig {
  /** Number ("10", "110") or name. */
  name: string;
  type: 'standard' | 'extended';
  entries: AclEntry[];
}

export interface NatConfig {
  /** `ip nat inside source static <local> <global>` */
  staticEntries: { insideLocal: string; insideGlobal: string }[];
  /** `ip nat inside source static tcp|udp <local> <port> <global> <port>` */
  portForwards: { protocol: 'tcp' | 'udp'; insideLocal: string; localPort: number; insideGlobal: string; globalPort: number }[];
  pools: { name: string; start: string; end: string; mask: string }[];
  /** `ip nat inside source list <acl> (pool <name> | interface <if>) [overload]` */
  dynamicRules: { acl: string; pool?: string; interface?: string; overload: boolean }[];
}

export interface DhcpPool {
  name: string;
  network: string;
  mask: string;
  defaultRouter?: string;
  dnsServers: string[];
  domainName?: string;
  leaseSeconds: number;
  /** Optional explicit range (Linux-style config). If absent, the whole subnet minus exclusions is used. */
  rangeStart?: string;
  rangeEnd?: string;
}
export interface DhcpServerConfig {
  enabled: boolean;
  excluded: { start: string; end: string }[];
  pools: DhcpPool[];
}

export interface DnsRecord {
  name: string;
  type: 'A' | 'CNAME' | 'PTR';
  value: string;
}
export interface DnsServerConfig {
  enabled: boolean;
  records: DnsRecord[];
  forwarders: string[];
}

export interface HttpServerConfig {
  enabled: boolean;
  port: number;
  /** path → body, e.g. { "/": "<h1>Intranet</h1>" } */
  pages: Record<string, string>;
}

export interface SshServerConfig {
  enabled: boolean;
  port: number;
  permitRootLogin: boolean;
}

/** Generic TCP service (e.g. mysql:3306) so port checks and firewall labs have something to hit. */
export interface TcpListenerConfig {
  name: string;
  port: number;
  enabled: boolean;
  banner?: string;
}

export interface ServicesConfig {
  dns: DnsServerConfig;
  http: HttpServerConfig;
  ssh: SshServerConfig;
  tcpListeners: TcpListenerConfig[];
}

/** Host firewall (ufw-like). Evaluated on packets addressed to / originated from the device itself. */
export interface HostFirewallRule {
  action: 'allow' | 'deny' | 'reject';
  direction: 'in' | 'out';
  protocol: 'tcp' | 'udp' | 'any';
  port?: number | [number, number];
  /** "any", an address, or CIDR. */
  from: string;
  comment?: string;
}
export interface HostFirewallConfig {
  enabled: boolean;
  defaultIncoming: 'allow' | 'deny' | 'reject';
  defaultOutgoing: 'allow' | 'deny' | 'reject';
  rules: HostFirewallRule[];
}

export interface LineConfig {
  password?: string;
  login: 'none' | 'password' | 'local';
  transportInput: ('ssh' | 'telnet')[];
}
/** IOS management-plane configuration (only for os === 'ios'). */
export interface IosMgmtConfig {
  enableSecret?: string;
  enablePassword?: string;
  users: { username: string; secret: string; privilege: number }[];
  lineConsole: LineConfig;
  lineVty: LineConfig;
  bannerMotd?: string;
  domainName?: string;
  /** RSA key size once `crypto key generate rsa` ran; required for SSH. */
  cryptoKeyBits?: number;
  sshVersion?: 1 | 2;
  servicePasswordEncryption: boolean;
  cdpEnabled: boolean;
  domainLookup: boolean;
}

export interface DeviceConfig {
  hostname: string;
  interfaces: InterfaceConfig[];
  /** Routers: true. L3 switches: toggled with `ip routing`. Linux: net.ipv4.ip_forward. */
  ipRouting: boolean;
  /** Hosts and L2 switches. */
  defaultGateway?: string;
  staticRoutes: StaticRoute[];
  nameServers: string[];
  /** Static name → address entries (/etc/hosts, `ip host`). */
  hosts: { name: string; address: string }[];
  vlans: VlanConfig[];
  stp: StpConfig;
  ospf?: OspfConfig;
  acls: AclConfig[];
  nat: NatConfig;
  dhcpServer: DhcpServerConfig;
  services: ServicesConfig;
  firewall: HostFirewallConfig;
  ios?: IosMgmtConfig;
  /** Linux OS state (filesystem, users, units, disks…). Opaque to the kernel; owned by src/sim/linux. Must be JSON-serializable. */
  os?: unknown;
}

// ───────────────────────── runtime (operational) state ─────────────────────────
export type StpPortRole = 'root' | 'designated' | 'alternate' | 'disabled';
export type StpPortState = 'forwarding' | 'blocking' | 'listening' | 'learning' | 'disabled';

export interface PortCounters {
  rxFrames: number;
  txFrames: number;
  rxBytes: number;
  txBytes: number;
  drops: number;
  errors: number;
}

export interface PortRuntime {
  name: string;
  mac: string;
  /** Physical carrier: cable present, valid for the media, both ends powered and not admin-down. */
  linkUp: boolean;
  /** Line protocol (what `show ip interface brief` reports in the Protocol column). */
  protocolUp: boolean;
  /** Set when the port was disabled by a protection feature, e.g. "psecure-violation", "bpduguard". */
  errDisabled?: string;
  negotiatedSpeedMbps?: number;
  negotiatedDuplex?: 'full' | 'half';
  duplexMismatch?: boolean;
  /** Per-VLAN spanning-tree role/state (switch ports only). */
  stp?: Record<number, { role: StpPortRole; state: StpPortState }>;
  counters: PortCounters;
  /** Virtual timestamps (ms) of the last frame, used by the UI to blink LEDs. */
  lastTxAt: number;
  lastRxAt: number;
}

export interface MacTableEntry {
  vlan: number;
  mac: string;
  port: string;
  type: 'dynamic' | 'static' | 'sticky';
  learnedAt: number;
}

export interface ArpEntry {
  ip: string;
  mac: string;
  interface: string;
  learnedAt: number;
}

export type RouteSource = 'connected' | 'local' | 'static' | 'ospf' | 'dhcp';
export interface RouteEntry {
  network: string;
  mask: string;
  prefixLen: number;
  source: RouteSource;
  distance: number;
  metric: number;
  nextHop?: string;
  interface?: string;
}

export interface OspfNeighbor {
  routerId: string;
  address: string;
  interface: string;
  area: number;
  state: 'INIT' | '2WAY' | 'FULL';
  role?: 'DR' | 'BDR' | 'DROTHER';
  lastHelloAt: number;
}

export interface DhcpLease {
  ip: string;
  mac: string;
  hostname?: string;
  pool: string;
  expiresAt: number;
}

export interface DhcpClientState {
  state: 'idle' | 'discovering' | 'requesting' | 'bound' | 'failed';
  address?: string;
  mask?: string;
  gateway?: string;
  dnsServers?: string[];
  server?: string;
  leaseExpiresAt?: number;
}

export interface NatTranslation {
  protocol: 'icmp' | 'tcp' | 'udp' | 'ip';
  insideLocal: string;
  insideLocalPort?: number;
  insideGlobal: string;
  insideGlobalPort?: number;
  outsideGlobal?: string;
  outsideGlobalPort?: number;
  type: 'static' | 'dynamic';
  lastUsedAt: number;
}

export interface LogEntry {
  time: number;
  /** syslog severity 0-7 */
  severity: number;
  facility: string;
  mnemonic: string;
  message: string;
}

export interface DeviceRuntime {
  booted: boolean;
  bootedAt: number;
  ports: Record<string, PortRuntime>;
  macTable: MacTableEntry[];
  arpTable: ArpEntry[];
  routes: RouteEntry[];
  /** Per-VLAN bridge view of spanning tree. */
  stp: Record<number, { bridgeId: string; rootId: string; rootCost: number; rootPort?: string }>;
  ospfRouterId?: string;
  ospfNeighbors: OspfNeighbor[];
  dhcpLeases: DhcpLease[];
  dhcpClients: Record<string, DhcpClientState>;
  natTable: NatTranslation[];
  /** acl name → seq → matches */
  aclHits: Record<string, Record<number, number>>;
  logs: LogEntry[];
}

// ───────────────────────── topology ─────────────────────────
export interface Device {
  id: DeviceId;
  kind: DeviceKind;
  modelId: string;
  /** Canvas position (logical units). */
  position: { x: number; y: number };
  powered: boolean;
  /** Stable base MAC; port MACs are derived from it. */
  baseMac: string;
  /** Running configuration. */
  config: DeviceConfig;
  /** IOS only: NVRAM copy written by `copy running-config startup-config`; loaded on reload/power-cycle. */
  startupConfig?: DeviceConfig | null;
  runtime: DeviceRuntime;
}

export interface Link {
  id: LinkId;
  a: PortRef;
  b: PortRef;
  cable: CableType;
  fault?: LinkFault;
}

export interface SimOptions {
  /** When true, wrong copper cable type (straight vs crossover) keeps the link down (no auto-MDIX). */
  strictCabling: boolean;
  /** One-way link latency in virtual ms (also the base duration of packet animations). */
  linkDelayMs: number;
}

export interface NetworkState {
  devices: Record<DeviceId, Device>;
  links: Record<LinkId, Link>;
  options: SimOptions;
  /** Virtual clock in ms. */
  time: number;
}

/** Saved lab/sandbox file. */
export interface NetworkSnapshot {
  format: 'redlab-network';
  version: 1;
  state: NetworkState;
}
