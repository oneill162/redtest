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
 *
 * Fields marked "(kernel)" were added by the kernel implementation on top of the original scaffold.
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
  /** (ios) `switchport trunk encapsulation dot1q` was entered (multilayer switches require it before trunk mode). */
  trunkEncapsulation?: 'dot1q';
  /** (ios) `switchport mode access|trunk` was typed (absent ⇒ the factory "dynamic" default, shown as such by the CLI). */
  modeExplicit?: boolean;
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

/** (kernel) `mac address-table static <mac> vlan <id> interface <port>`. */
export interface StaticMacConfig {
  vlan: number;
  mac: string;
  port: string;
}

export interface StpConfig {
  enabled: boolean;
  mode: 'pvst' | 'rapid-pvst';
  /** Bridge priority per VLAN (multiples of 4096). Missing ⇒ 32768. */
  priority: Record<number, number>;
  /**
   * (ios) VLAN list of `no spanning-tree vlan LIST`, canonical text ("1-4094", "10,20-30"). The CLI keeps `enabled`
   * in sync: false only while every VLAN of the switch is in the list.
   */
  disabledVlans?: string;
}

export interface OspfConfig {
  processId: number;
  routerId?: string;
  networks: { address: string; wildcard: string; area: number }[];
  passiveInterfaces: string[];
  passiveDefault?: boolean;
  /** (ios) With `passive-interface default`: interfaces re-enabled by `no passive-interface X`. */
  nonPassiveInterfaces?: string[];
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
  /** (ios) `exec-timeout M S` (stored and shown; sessions do not expire). */
  execTimeout?: { minutes: number; seconds: number };
  /** (ios) `logging synchronous`. */
  loggingSynchronous?: boolean;
}
/** IOS management-plane configuration (only for os === 'ios'). */
export interface IosMgmtConfig {
  enableSecret?: string;
  enablePassword?: string;
  users: { username: string; secret: string; privilege: number; /** (ios) `username X password` instead of `secret`. */ passwordType?: 'secret' | 'password' }[];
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
  /** (ios) Last vty line configured: 4 (`line vty 0 4`, default) or 15 (`line vty 0 15`). All share `lineVty`. */
  vtyLast?: number;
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
  /** (kernel) Static MAC address-table entries (switches). */
  staticMacs?: StaticMacConfig[];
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

/** Spanning-tree view of one port in one VLAN. */
export interface StpPortVlanState {
  role: StpPortRole;
  state: StpPortState;
  /** (kernel) Path cost of the port (from negotiated speed or `spanning-tree cost`). */
  cost?: number;
  /** (kernel) Port identifier "priority.number", e.g. "128.3". */
  portId?: string;
  /** (kernel) Virtual time of the next listening→learning→forwarding transition, if one is pending. */
  nextAt?: number;
}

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
  /**
   * Per-VLAN spanning-tree role/state (switch ports only). Present only while the port is up, carries the VLAN
   * and the switch runs STP; a port without an entry forwards (STP disabled) or is down.
   */
  stp?: Record<number, StpPortVlanState>;
  /** (kernel) Port security: addresses learned dynamically (not sticky; sticky ones live in config). */
  secureMacs?: string[];
  /** (kernel) Port security: violation counter (`show port-security`). */
  securityViolations?: number;
  /** (kernel) Why the cable plugged into this port has no carrier (undefined when up or when nothing is plugged). */
  downReason?: LinkDownReason;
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

/** (kernel) Spanning-tree view of one bridge in one VLAN. */
export interface StpBridgeVlanState {
  /** "priority.mac", e.g. "32769.02:ab:00:00:01:00" (priority already includes the VLAN id as extended system id). */
  bridgeId: string;
  rootId: string;
  rootCost: number;
  rootPort?: string;
  /** (kernel) Same information, already split for `show spanning-tree`. */
  bridgePriority?: number;
  bridgeMac?: string;
  rootPriority?: number;
  rootMac?: string;
}

/**
 * (kernel) Operational state of ONE interface of `config.interfaces` (physical, SVI, subinterface or loopback).
 * This is what `show ip interface brief` / `ip addr` should read.
 */
export interface InterfaceRuntime {
  name: string;
  kind: InterfaceConfig['kind'];
  /** MAC used by the interface when it sends frames (absent on loopbacks). */
  mac?: string;
  /** True when the interface is shutdown (or its parent is) or the port is err-disabled. */
  adminDown: boolean;
  /** "Status" column: carrier for physical ports and subinterfaces, always true for enabled SVIs/loopbacks. */
  linkUp: boolean;
  /** "Protocol" column. Only up/up interfaces own connected routes and answer to their address. */
  protocolUp: boolean;
  /** Address in effect right now (static, or learned by the DHCP client). */
  ipv4?: Ipv4Config;
  ipv4Source?: 'static' | 'dhcp';
}

export interface DeviceRuntime {
  booted: boolean;
  bootedAt: number;
  ports: Record<string, PortRuntime>;
  /** (kernel) Operational state of every configured interface, keyed by canonical name. */
  interfaces: Record<string, InterfaceRuntime>;
  macTable: MacTableEntry[];
  arpTable: ArpEntry[];
  routes: RouteEntry[];
  /** Per-VLAN bridge view of spanning tree. */
  stp: Record<number, StpBridgeVlanState>;
  ospfRouterId?: string;
  ospfNeighbors: OspfNeighbor[];
  dhcpLeases: DhcpLease[];
  dhcpClients: Record<string, DhcpClientState>;
  natTable: NatTranslation[];
  /** acl name → seq → matches */
  aclHits: Record<string, Record<number, number>>;
  logs: LogEntry[];
  /** (kernel) Routes offered by kernel modules (OSPF, DHCP…), keyed by owner. The kernel merges them into `routes`. */
  injectedRoutes: Record<string, RouteEntry[]>;
  /** (kernel) Per-module private runtime state (JSON-serializable), keyed by module id. Survives serialize/fork. */
  modules: Record<string, unknown>;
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

/** (kernel) Why a cable has no carrier. */
export type LinkDownReason =
  | 'device-off'
  | 'admin-down'
  | 'err-disabled'
  /** Cable does not match the media of a port (e.g. console cable plugged into an Ethernet port). */
  | 'cable-media'
  /** strictCabling: straight-through where a crossover is needed, or the other way round. */
  | 'cable-type'
  | 'speed-mismatch'
  /** Fault 'cut'. */
  | 'cable-cut'
  /** Fault 'intermittent', currently in its "down" phase. */
  | 'flapping';

/** (kernel) Physical status of a link as computed by layer 1 (see `Simulator.linkStatus`). */
export interface LinkStatus {
  up: boolean;
  reason?: LinkDownReason;
  speedMbps?: number;
  duplexA?: 'full' | 'half';
  duplexB?: 'full' | 'half';
  duplexMismatch?: boolean;
  /** True while frames are being lost on this link (fault 'degraded' or duplex mismatch). */
  lossy?: boolean;
}

export interface SimOptions {
  /** When true, wrong copper cable type (straight vs crossover) keeps the link down (no auto-MDIX). */
  strictCabling: boolean;
  /** One-way link latency in virtual ms (also the base duration of packet animations). */
  linkDelayMs: number;
  /** (kernel) Classic STP (pvst): duration of EACH of the listening and learning phases. Real gear: 15000. Default 2000. */
  stpForwardDelayMs: number;
  /** (kernel) rapid-pvst: total time a port needs to reach forwarding. Default 50. */
  stpRapidDelayMs: number;
  /** (kernel) MAC address-table aging time. Default 300000 (300 s). */
  macAgingMs: number;
  /** (kernel) ARP cache timeout. Default 14400000 (4 h, the IOS default). */
  arpTimeoutMs: number;
  /** (kernel) Fault 'intermittent': length of one up+down cycle; the link is down during the last 30 % of it. Default 10000. */
  intermittentPeriodMs: number;
  /** (kernel) Containment of bridging loops: how many switches one frame may cross before it is discarded. Default 32. */
  stormHopBudget: number;
}

/** (kernel) A timer owned by a kernel module. Stored in state so it survives serialize/load/fork. */
export interface ModuleTimerRecord {
  deviceId: DeviceId;
  module: string;
  name: string;
  /** Virtual time of the next expiry. */
  at: number;
  periodMs?: number;
  payload?: unknown;
  /** False ⇒ counts as user traffic for `hasPendingTraffic()`. Default true (control-plane chatter). */
  background: boolean;
}

/** (kernel) Bookkeeping the engine needs across save/load. Opaque to everyone but the kernel. */
export interface EngineState {
  nextFrameId: number;
  nextTraceId: number;
  nextIpId: number;
  nextLinkSeq: number;
  nextDeviceSeq: number;
  nextMacIndex: number;
  /** Per-link frame counter that drives deterministic loss on faulty links. */
  linkFrames: Record<LinkId, number>;
  /** Last time a CDP-style warning (native VLAN / duplex mismatch) was logged for a link. */
  cdpWarnedAt: Record<LinkId, number>;
  /** Module timers keyed by "device|module|name". */
  timers: Record<string, ModuleTimerRecord>;
}

export interface NetworkState {
  devices: Record<DeviceId, Device>;
  links: Record<LinkId, Link>;
  options: SimOptions;
  /** Virtual clock in ms. */
  time: number;
  /** (kernel) Engine bookkeeping; absent in hand-written snapshots (the kernel recreates it). */
  engine?: EngineState;
}

/** Saved lab/sandbox file. */
export interface NetworkSnapshot {
  format: 'redlab-network';
  version: 1;
  state: NetworkState;
}
