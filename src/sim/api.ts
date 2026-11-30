/**
 * RedLab network simulator — public API (CONTRACT).
 *
 * The engine is a deterministic discrete-event simulator driven by a VIRTUAL clock:
 * nothing happens until someone calls `advance()` / `step()`. The UI drives it from
 * requestAnimationFrame; tests and lab validators drive it manually.
 *
 * Promises returned by this API settle when the virtual clock reaches the relevant event
 * (i.e. during or right after an `advance()` call) — never from real timers.
 *
 * Owner: src/sim/core (kernel implements `createSimulator`). Do not edit from other modules.
 *
 * Members marked "(kernel)" were added by the kernel implementation on top of the original scaffold.
 * Error strings returned by this API are stable machine codes in English ('port-in-use', 'unknown-host'…);
 * the UI translates them.
 */
import type {
  CableType,
  Device,
  DeviceConfig,
  DeviceId,
  DeviceModel,
  Link,
  LinkFault,
  LinkId,
  LinkStatus,
  LogEntry,
  NetworkSnapshot,
  NetworkState,
  PortRef,
  SimOptions,
} from './types';

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// ───────────────────────── trace events (for animation, inspectors, logs) ─────────────────────────
export type ProtocolLabel = 'ARP' | 'ICMP' | 'DHCP' | 'DNS' | 'HTTP' | 'SSH' | 'TELNET' | 'TCP' | 'UDP' | 'OSPF' | 'STP' | 'CDP';

/** Human-oriented summary of a frame, enough to draw it and to fill a PDU inspector. */
export interface FrameSummary {
  /** Unique per transmitted copy. */
  id: number;
  /** Shared by every frame that belongs to the same conversation (e.g. one ping and its replies). */
  traceId: number;
  protocol: ProtocolLabel;
  /** Short English label as a real analyzer would show: "Echo request seq=1", "Who has 10.0.0.1?". */
  info: string;
  srcMac: string;
  dstMac: string;
  vlan?: number;
  srcIp?: string;
  dstIp?: string;
  srcPort?: number;
  dstPort?: number;
  ttl?: number;
  sizeBytes: number;
  /** OSI layer breakdown for the inspector: [{ layer: 2, title: 'Ethernet II', fields: { … } }, …] */
  layers: { layer: 2 | 3 | 4 | 7; title: string; fields: Record<string, string> }[];
}

export type DropReason =
  | 'link-down'
  | 'port-blocked-stp'
  | 'vlan-mismatch'
  | 'vlan-not-allowed'
  | 'no-route'
  | 'ttl-expired'
  | 'acl-denied'
  | 'firewall-denied'
  | 'arp-failed'
  | 'port-closed'
  | 'port-security'
  | 'not-for-me'
  | 'device-off'
  | 'cable-fault'
  | 'storm-control'
  | 'nat-failed'
  /** (kernel) Frame lost to a late collision on a link whose ends disagree on duplex. */
  | 'duplex-mismatch';

export type SimEvent =
  | { type: 'frame-tx'; time: number; linkId: LinkId; from: PortRef; to: PortRef; durationMs: number; frame: FrameSummary }
  | { type: 'frame-rx'; time: number; at: PortRef; frame: FrameSummary }
  | { type: 'frame-drop'; time: number; deviceId: DeviceId; port?: string; reason: DropReason; detail: string; frame: FrameSummary }
  | { type: 'link-state'; time: number; linkId: LinkId; up: boolean }
  | { type: 'port-state'; time: number; at: PortRef; what: 'admin' | 'stp' | 'err-disabled' | 'protocol' }
  | { type: 'device-power'; time: number; deviceId: DeviceId; on: boolean }
  | { type: 'log'; time: number; deviceId: DeviceId; severity: number; message: string }
  | { type: 'table-change'; time: number; deviceId: DeviceId; table: 'mac' | 'arp' | 'route' | 'ospf' | 'dhcp' | 'nat' | 'stp' }
  | { type: 'storm'; time: number; deviceId: DeviceId; detail: string };

// ───────────────────────── traffic helpers ─────────────────────────
export interface PingOptions {
  count?: number; // default 4 (Linux) — shells pass what they need
  intervalMs?: number; // default 1000
  timeoutMs?: number; // default 2000
  ttl?: number; // default: the platform's own (64 on Linux, 255 on IOS)
  sizeBytes?: number;
  /** Source interface or address to use. */
  source?: string;
  /**
   * (kernel) IOS style: send the next probe as soon as the previous one finished (reply, error or timeout)
   * instead of every `intervalMs`. When true, `intervalMs` defaults to 0 and is an extra pause between probes.
   */
  sequential?: boolean;
  /** Called as each probe finishes (reply, timeout or ICMP error). */
  onProbe?: (probe: PingProbe) => void;
}
export interface PingProbe {
  seq: number;
  status: 'reply' | 'timeout' | 'unreachable' | 'ttl-exceeded' | 'no-route' | 'send-failed';
  /** Address that answered (the target, or the router that reported the error). */
  from?: string;
  rttMs?: number;
  ttl?: number;
  detail?: string;
}
export interface PingResult {
  target: string;
  /** Resolved IPv4 (after DNS/hosts lookup) or undefined if resolution failed. */
  address?: string;
  sent: number;
  received: number;
  probes: PingProbe[];
  /** Why it could not even start: 'unknown-host', 'no-address', 'device-off'… */
  error?: string;
  /** (kernel) traceId shared by every frame this ping caused (requests, replies, ARP, ICMP errors). */
  traceId?: number;
}

export interface TracerouteHop {
  ttl: number;
  address?: string; // undefined ⇒ "* * *"
  rttMs?: number;
  reached: boolean;
  /** (kernel) Set when the hop answered with an ICMP unreachable; the trace stops there (!H, !N, !X in real tools). */
  error?: 'host-unreachable' | 'net-unreachable' | 'admin-prohibited';
}

/** (kernel) Options of `Simulator.traceroute`. */
export interface TracerouteOptions {
  maxHops?: number; // default 30
  /** Time to wait for each hop before printing "*". Default 1000. */
  timeoutMs?: number;
  /** Source interface or address to use. */
  source?: string;
  onHop?: (hop: TracerouteHop) => void;
  /** Called when the trace cannot start: 'unknown-host', 'no-route', 'device-off'. The task then resolves with []. */
  onError?: (error: string) => void;
}

export interface TcpProbeResult {
  status: 'open' | 'refused' | 'timeout' | 'unreachable' | 'filtered' | 'no-route' | 'unknown-host';
  address?: string;
  banner?: string;
  rttMs?: number;
  /** (kernel) Device that accepted the connection (after NAT, if any). Shells use it to open the remote session. */
  deviceId?: DeviceId;
  /** (kernel) traceId shared by every frame of this connection. */
  traceId?: number;
}

/** (kernel) A port the device is listening on (`ss -tuln`, `show control-plane host open-ports`). */
export interface ListeningPort {
  protocol: 'tcp' | 'udp';
  port: number;
  /** Service name: 'ssh', 'telnet', 'http', a `tcpListeners[].name`, or the id of the module that opened it. */
  name: string;
}

export interface HttpResult {
  status: 'ok' | 'not-found' | 'refused' | 'timeout' | 'unreachable' | 'no-route' | 'unknown-host';
  httpCode?: number;
  body?: string;
  address?: string;
  rttMs?: number;
  /** (kernel) Device that served the request. */
  deviceId?: DeviceId;
  /** (kernel) traceId shared by every frame of this exchange. */
  traceId?: number;
}

/**
 * A cancellable operation tied to the virtual clock.
 * `cancel()` stops it and RESOLVES the promise with whatever was gathered so far (it never rejects).
 */
export interface SimTask<T> {
  promise: Promise<T>;
  cancel(): void;
  /** (kernel) True once the task finished or was cancelled. Lets synchronous code (validators, tests) poll after `advance()`. */
  readonly settled?: boolean;
  /** (kernel) The value `promise` resolved with; undefined until `settled`. */
  readonly result?: T;
}

// ───────────────────────── simulator ─────────────────────────
export interface Simulator {
  /** Live state. READ-ONLY for callers; mutate only through the methods below. */
  readonly state: NetworkState;
  /** Virtual time in ms (same as state.time). */
  readonly now: number;
  /** Increments on every observable state change — use with useSyncExternalStore. */
  readonly version: number;

  // ── catalog
  listModels(): DeviceModel[];
  getModel(modelId: string): DeviceModel | undefined;

  // ── topology
  addDevice(modelId: string, opts?: { id?: DeviceId; hostname?: string; position?: { x: number; y: number } }): Device;
  removeDevice(id: DeviceId): void;
  moveDevice(id: DeviceId, position: { x: number; y: number }): void;
  /** Validates media/port availability. `cable` defaults to a sensible type for the two ports. */
  connect(a: PortRef, b: PortRef, cable?: CableType): Result<Link>;
  disconnect(linkId: LinkId): void;
  /** Maintenance scenarios: damage or repair a cable. */
  setLinkFault(linkId: LinkId, fault: LinkFault | null): void;
  /** Power button. Powering on an IOS device loads startupConfig (or factory defaults when null). */
  setPower(id: DeviceId, on: boolean): void;
  /** IOS `reload`: power-cycle in place. */
  reload(id: DeviceId): void;
  getDevice(id: DeviceId): Device | undefined;
  /** Find a device by hostname (case-insensitive) or id. */
  findDevice(nameOrId: string): Device | undefined;
  /** The link plugged into a port, if any, and the port at the other end. */
  getLinkAt(ref: PortRef): { link: Link; peer: PortRef } | undefined;
  /** (kernel) Layer-1 status of a cable: up/down, why it is down, negotiated speed and duplex. */
  linkStatus(linkId: LinkId): LinkStatus | undefined;

  // ── configuration
  /**
   * The ONLY way to change a device's running config. Applies `mutate` to `device.config`
   * and then reconciles runtime state (link state, connected routes, STP, OSPF, services…).
   */
  configure(id: DeviceId, mutate: (config: DeviceConfig) => void): void;
  /** IOS `copy running-config startup-config`. */
  saveStartupConfig(id: DeviceId): void;
  /** IOS `erase startup-config`. */
  eraseStartupConfig(id: DeviceId): void;
  setOptions(options: Partial<SimOptions>): void;
  /** Clear dynamic tables: 'mac' | 'arp' | 'nat' | 'dhcp' | 'counters' | 'logs' (kernel). */
  clearTable(id: DeviceId, table: 'mac' | 'arp' | 'nat' | 'dhcp' | 'counters' | 'logs'): void;
  /** (kernel) Append a syslog line to the device log (shells use it for %SYS-5-CONFIG_I and friends). */
  log(id: DeviceId, entry: Omit<LogEntry, 'time'>): void;
  /** (kernel) TCP/UDP ports the device is listening on right now. */
  listeningPorts(id: DeviceId): ListeningPort[];

  // ── virtual clock
  /** Process every event scheduled within the next `ms` of virtual time. */
  advance(ms: number): void;
  /** Process just the next scheduled event (plus anything at the same instant). Returns the events emitted. */
  step(): SimEvent[];
  /** True if any user-visible traffic (not periodic control-plane chatter) is still in flight. */
  hasPendingTraffic(): boolean;

  // ── traffic (all start at `now`; results arrive as the clock advances)
  ping(from: DeviceId, target: string, opts?: PingOptions): SimTask<PingResult>;
  traceroute(from: DeviceId, target: string, opts?: TracerouteOptions): SimTask<TracerouteHop[]>;
  /** TCP connect test (nc -zv / telnet host port). `source` (kernel): interface or address to connect from. */
  tcpProbe(from: DeviceId, target: string, port: number, opts?: { timeoutMs?: number; source?: string }): SimTask<TcpProbeResult>;
  httpGet(from: DeviceId, target: string, opts?: { port?: number; path?: string; timeoutMs?: number; source?: string }): SimTask<HttpResult>;
  /** Name resolution as the device would do it: hosts table, then configured name servers. */
  resolveName(from: DeviceId, name: string): SimTask<{ address?: string; server?: string; error?: string }>;
  /** Ask the DHCP client on an interface to (re)acquire a lease. */
  dhcpRenew(id: DeviceId, iface: string): SimTask<{ ok: boolean; address?: string; error?: string }>;
  dhcpRelease(id: DeviceId, iface: string): void;

  // ── observation
  subscribe(listener: () => void): () => void;
  onEvent(listener: (event: SimEvent) => void): () => void;

  // ── persistence
  serialize(): NetworkSnapshot;
  /** Independent deep copy (same virtual time, no listeners) for what-if checks by validators. */
  fork(): Simulator;
}

export interface SimulatorFactory {
  create(options?: Partial<SimOptions>): Simulator;
  load(snapshot: NetworkSnapshot): Simulator;
}
