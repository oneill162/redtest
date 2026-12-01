/**
 * Pure selectors: small view models derived from the simulator for the canvas and the panels.
 *
 * `sim.state` is mutated in place, so components must never keep references into it. Every selector here
 * returns fresh plain data; `useSimSelector` (simStore.ts) compares it with the previous result and keeps the
 * old object when nothing changed, which is what keeps panels from re-rendering on every frame.
 */
import { maskToPrefix } from '@/lib/ipv4';
import { shortInterfaceName } from '@/sim';
import type { Simulator } from '@/sim/api';
import type {
  CableType,
  Device,
  DeviceId,
  DeviceKind,
  InterfaceConfig,
  LinkDownReason,
  LinkFault,
  LinkId,
  PortMedia,
  PortRef,
  PortRuntime,
  StpPortState,
} from '@/sim/types';
import { detourBend } from '../canvas/geometry';

// ───────────────────────── equality helpers ─────────────────────────

/** Same reference, or arrays / plain objects whose entries are identical (one level). */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const key of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

/** Structural equality for JSON-like view models (plain objects, arrays, primitives). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const key of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

// ───────────────────────── devices ─────────────────────────

/** What the canvas draws: 'l3switch' is a switch whose model routes. */
export type VisualKind = 'router' | 'switch' | 'l3switch' | 'pc' | 'server';

export const KIND_LABEL: Record<VisualKind, string> = {
  router: 'Router',
  switch: 'Switch',
  l3switch: 'Switch L3',
  pc: 'PC',
  server: 'Server',
};

export function visualKind(kind: DeviceKind, layer3: boolean): VisualKind {
  if (kind === 'switch') return layer3 ? 'l3switch' : 'switch';
  return kind;
}

export interface DeviceNodeView {
  id: DeviceId;
  hostname: string;
  kind: VisualKind;
  modelLabel: string;
  powered: boolean;
  x: number;
  y: number;
}

export function selectDeviceIds(sim: Simulator): DeviceId[] {
  return Object.keys(sim.state.devices);
}

export function selectLinkIds(sim: Simulator): LinkId[] {
  return Object.keys(sim.state.links);
}

export function selectDeviceNode(sim: Simulator, id: DeviceId): DeviceNodeView | null {
  const device = sim.state.devices[id];
  if (!device) return null;
  const model = sim.getModel(device.modelId);
  return {
    id,
    hostname: device.config.hostname,
    kind: visualKind(device.kind, model?.layer3 ?? false),
    modelLabel: model?.label ?? device.modelId,
    powered: device.powered,
    x: device.position.x,
    y: device.position.y,
  };
}

export function selectHostname(sim: Simulator, id: DeviceId): string {
  return sim.state.devices[id]?.config.hostname ?? id;
}

/** Device positions as a flat list (for bounds and "free spot" searches). */
export function selectPositions(sim: Simulator): { x: number; y: number }[] {
  return Object.values(sim.state.devices).map((d) => ({ x: d.position.x, y: d.position.y }));
}

// ───────────────────────── links ─────────────────────────

export type LinkVisualState = 'up' | 'down' | 'blocked' | 'faulty';
export type LedState = 'up' | 'down' | 'blocked' | 'off';

export interface LinkEndView {
  deviceId: DeviceId;
  port: string;
  /** Short interface name as IOS prints it (Gi0/1, Fa0/3, eth0). */
  short: string;
  hostname: string;
  led: LedState;
  x: number;
  y: number;
  /** Spanning-tree state of the port when it is not simply forwarding. */
  stp?: StpPortState;
}

export interface LinkView {
  id: LinkId;
  cable: CableType;
  a: LinkEndView;
  b: LinkEndView;
  state: LinkVisualState;
  /** Why there is no carrier (only when down). */
  reason?: LinkDownReason;
  /** Injected fault — only reported when the host allows revealing faults. */
  fault?: LinkFault;
  speedMbps?: number;
  duplexMismatch: boolean;
  lossy: boolean;
}

export interface LinkViewOptions {
  /**
   * true (default): a damaged cable is drawn as "faulty" and its fault is named.
   * false (maintenance incidents): only what a technician could observe is shown — a cut cable is just down.
   */
  revealFaults?: boolean;
}

/** Worst spanning-tree state among the VLANs of a port: blocking > listening > learning; undefined when forwarding. */
export function stpAttention(port: PortRuntime | undefined): StpPortState | undefined {
  if (!port?.stp) return undefined;
  let worst: StpPortState | undefined;
  const rank: Record<StpPortState, number> = { forwarding: 0, disabled: 0, learning: 1, listening: 2, blocking: 3 };
  for (const entry of Object.values(port.stp)) {
    if (rank[entry.state] > (worst ? rank[worst] : 0)) worst = entry.state;
  }
  return worst;
}

function endView(sim: Simulator, ref: PortRef, up: boolean): LinkEndView {
  const device = sim.state.devices[ref.deviceId];
  const port = device?.runtime.ports[ref.port];
  const stp = up ? stpAttention(port) : undefined;
  let led: LedState;
  if (!device || !device.powered) led = 'off';
  else if (!up) led = 'down';
  else if (stp) led = 'blocked';
  else led = 'up';
  return {
    deviceId: ref.deviceId,
    port: ref.port,
    short: shortInterfaceName(ref.port),
    hostname: device?.config.hostname ?? ref.deviceId,
    led,
    x: device?.position.x ?? 0,
    y: device?.position.y ?? 0,
    ...(stp ? { stp } : {}),
  };
}

export function selectLink(sim: Simulator, id: LinkId, options: LinkViewOptions = {}): LinkView | null {
  const link = sim.state.links[id];
  if (!link) return null;
  const reveal = options.revealFaults ?? true;
  const status = sim.linkStatus(id);
  const up = status?.up ?? false;
  const a = endView(sim, link.a, up);
  const b = endView(sim, link.b, up);
  const duplexMismatch = status?.duplexMismatch ?? false;
  const lossy = status?.lossy ?? false;

  let state: LinkVisualState;
  if (reveal && link.fault) state = 'faulty';
  else if (!up) state = 'down';
  else if (duplexMismatch) state = 'faulty';
  else if (a.stp === 'blocking' || b.stp === 'blocking' || a.stp || b.stp) state = 'blocked';
  else state = 'up';

  let reason = up ? undefined : status?.reason;
  if (!reveal && (reason === 'cable-cut' || reason === 'flapping')) reason = undefined;

  return {
    id,
    cable: link.cable,
    a,
    b,
    state,
    ...(reason ? { reason } : {}),
    ...(reveal && link.fault ? { fault: link.fault } : {}),
    ...(up && status?.speedMbps ? { speedMbps: status.speedMbps } : {}),
    duplexMismatch,
    lossy: reveal ? lossy : duplexMismatch,
  };
}

/**
 * How far the link must curve sideways to go around devices that sit on its straight path (0 = straight).
 * See `detourBend` in canvas/geometry.ts.
 */
export function selectLinkBend(sim: Simulator, id: LinkId): number {
  const link = sim.state.links[id];
  if (!link) return 0;
  const a = sim.state.devices[link.a.deviceId];
  const b = sim.state.devices[link.b.deviceId];
  if (!a || !b || a === b) return 0;
  const others: { x: number; y: number }[] = [];
  for (const device of Object.values(sim.state.devices)) if (device !== a && device !== b) others.push(device.position);
  return Math.round(detourBend(a.position, b.position, others));
}

/** Minimal link list used to compute parallel-link slots. */
export function selectLinkPairs(sim: Simulator): { id: LinkId; aDevice: DeviceId; bDevice: DeviceId }[] {
  return Object.values(sim.state.links).map((l) => ({ id: l.id, aDevice: l.a.deviceId, bDevice: l.b.deviceId }));
}

// ───────────────────────── interfaces and ports ─────────────────────────

export type InterfaceStatus = 'up' | 'down' | 'admin-down' | 'err-disabled' | 'off';

export interface NeighbourView {
  deviceId: DeviceId;
  hostname: string;
  port: string;
  short: string;
  linkId: LinkId;
}

export interface InterfaceRow {
  name: string;
  short: string;
  kind: InterfaceConfig['kind'];
  status: InterfaceStatus;
  /** "192.168.1.1/24", when the interface has an address right now. */
  address?: string;
  addressSource?: 'static' | 'dhcp';
  /** Layer-2 role: "access · VLAN 10", "trunk · native 1"; undefined for routed ports and hosts. */
  l2?: string;
  neighbour?: NeighbourView;
}

function cidrOf(ipv4: { address: string; mask: string } | undefined): string | undefined {
  if (!ipv4) return undefined;
  const prefix = maskToPrefix(ipv4.mask);
  return prefix === null ? `${ipv4.address} ${ipv4.mask}` : `${ipv4.address}/${prefix}`;
}

export function l2Summary(config: InterfaceConfig | undefined): string | undefined {
  const sw = config?.switchport;
  if (!sw) return undefined;
  if (sw.mode === 'access') return `access · VLAN ${sw.accessVlan}`;
  const allowed = sw.trunkAllowedVlans === 'all' ? '' : ` · ${sw.trunkAllowedVlans.join(',')}`;
  return `trunk · native ${sw.trunkNativeVlan}${allowed}`;
}

function neighbourOf(sim: Simulator, ref: PortRef): NeighbourView | undefined {
  const hit = sim.getLinkAt(ref);
  if (!hit) return undefined;
  return {
    deviceId: hit.peer.deviceId,
    hostname: selectHostname(sim, hit.peer.deviceId),
    port: hit.peer.port,
    short: shortInterfaceName(hit.peer.port),
    linkId: hit.link.id,
  };
}

function interfaceStatus(device: Device, name: string, config: InterfaceConfig | undefined): InterfaceStatus {
  if (!device.powered) return 'off';
  const port = device.runtime.ports[name];
  if (port?.errDisabled) return 'err-disabled';
  const runtime = device.runtime.interfaces[name];
  if (runtime) {
    if (runtime.adminDown) return 'admin-down';
    return runtime.linkUp && runtime.protocolUp ? 'up' : 'down';
  }
  if (config?.shutdown) return 'admin-down';
  return port?.linkUp && port.protocolUp ? 'up' : 'down';
}

/** Every configured interface of a device (ports first, in model order; then SVIs, subinterfaces, loopbacks). */
export function selectInterfaceRows(sim: Simulator, deviceId: DeviceId): InterfaceRow[] {
  const device = sim.state.devices[deviceId];
  if (!device) return [];
  const model = sim.getModel(device.modelId);
  const order = new Map<string, number>((model?.ports ?? []).map((p, i) => [p.name, i]));
  const configs = [...device.config.interfaces].sort((x, y) => {
    const ox = order.get(x.name);
    const oy = order.get(y.name);
    if (ox !== undefined && oy !== undefined) return ox - oy;
    if (ox !== undefined) return -1;
    if (oy !== undefined) return 1;
    return x.name.localeCompare(y.name, undefined, { numeric: true });
  });
  return configs.map((config) => {
    const runtime = device.runtime.interfaces[config.name];
    const ipv4 = device.powered ? (runtime?.ipv4 ?? config.ipv4) : config.ipv4;
    const address = cidrOf(ipv4);
    const neighbour = config.kind === 'physical' ? neighbourOf(sim, { deviceId, port: config.name }) : undefined;
    const l2 = l2Summary(config);
    return {
      name: config.name,
      short: shortInterfaceName(config.name),
      kind: config.kind,
      status: interfaceStatus(device, config.name, config),
      ...(address ? { address, addressSource: runtime?.ipv4Source ?? 'static' } : {}),
      ...(l2 ? { l2 } : {}),
      ...(neighbour ? { neighbour } : {}),
    };
  });
}

export interface PortView {
  name: string;
  short: string;
  media: PortMedia;
  speedMbps: number;
  led: LedState;
  status: InterfaceStatus;
  cable?: CableType;
  neighbour?: NeighbourView;
  l2?: string;
  address?: string;
  mac?: string;
  negotiated?: string;
  errDisabled?: string;
  downReason?: LinkDownReason;
  stp?: StpPortState;
}

/** Every physical port of the model (including the console port) for the faceplate. */
export function selectPorts(sim: Simulator, deviceId: DeviceId, options: LinkViewOptions = {}): PortView[] {
  const device = sim.state.devices[deviceId];
  if (!device) return [];
  const model = sim.getModel(device.modelId);
  if (!model) return [];
  const reveal = options.revealFaults ?? true;
  return model.ports.map((spec) => {
    const config = device.config.interfaces.find((i) => i.name === spec.name);
    const port = device.runtime.ports[spec.name];
    const hit = sim.getLinkAt({ deviceId, port: spec.name });
    const neighbour = neighbourOf(sim, { deviceId, port: spec.name });
    const linkUp = hit ? (sim.linkStatus(hit.link.id)?.up ?? false) : false;
    const stp = linkUp ? stpAttention(port) : undefined;
    let led: LedState;
    if (!device.powered || !hit) led = 'off';
    else if (!linkUp) led = 'down';
    else if (stp) led = 'blocked';
    else led = 'up';
    const status: InterfaceStatus = spec.media === 'console' ? (device.powered ? (hit ? 'up' : 'down') : 'off') : interfaceStatus(device, spec.name, config);
    const runtime = device.runtime.interfaces[spec.name];
    const address = cidrOf(device.powered ? (runtime?.ipv4 ?? config?.ipv4) : config?.ipv4);
    const l2 = l2Summary(config);
    let downReason = hit && !linkUp ? port?.downReason : undefined;
    if (!reveal && (downReason === 'cable-cut' || downReason === 'flapping')) downReason = undefined;
    const negotiated = linkUp && port?.negotiatedSpeedMbps ? `${speedText(port.negotiatedSpeedMbps)} · ${port.negotiatedDuplex ?? 'full'}-duplex` : undefined;
    return {
      name: spec.name,
      short: shortInterfaceName(spec.name),
      media: spec.media,
      speedMbps: spec.speedMbps,
      led,
      status,
      ...(hit ? { cable: hit.link.cable } : {}),
      ...(neighbour ? { neighbour } : {}),
      ...(l2 ? { l2 } : {}),
      ...(address ? { address } : {}),
      ...(port?.mac ? { mac: port.mac } : {}),
      ...(negotiated ? { negotiated } : {}),
      ...(port?.errDisabled ? { errDisabled: port.errDisabled } : {}),
      ...(downReason ? { downReason } : {}),
      ...(stp ? { stp } : {}),
    };
  });
}

/** "100 Mb/s", "1 Gb/s", "10 Gb/s". */
export function speedText(mbps: number): string {
  return mbps >= 1000 ? `${mbps / 1000} Gb/s` : `${mbps} Mb/s`;
}

// ───────────────────────── cabling ─────────────────────────

export type CableChoice = CableType | 'auto';

export interface PortChoice {
  name: string;
  short: string;
  media: PortMedia;
  speedMbps: number;
  /** Already has a cable. */
  inUse: boolean;
  neighbour?: NeighbourView;
  /** The connector of the chosen cable / of the first end does not fit this port. */
  fits: boolean;
}

function plugOf(media: PortMedia): 'rj45' | 'fiber' {
  return media === 'fiber' ? 'fiber' : 'rj45';
}

function cablePlug(cable: CableType): 'rj45' | 'fiber' {
  return cable === 'fiber' ? 'fiber' : 'rj45';
}

/**
 * Ports of a device as offered by the cable tool. `cable` restricts by connector when the learner picked a cable type;
 * `other` (the end chosen first) restricts to ports that take the same connector.
 */
export function selectPortChoices(sim: Simulator, deviceId: DeviceId, cable: CableChoice = 'auto', other?: PortRef): PortChoice[] {
  const device = sim.state.devices[deviceId];
  const model = device ? sim.getModel(device.modelId) : undefined;
  if (!device || !model) return [];
  let wantedPlug: 'rj45' | 'fiber' | undefined = cable === 'auto' ? undefined : cablePlug(cable);
  if (other) {
    const otherDevice = sim.state.devices[other.deviceId];
    const otherSpec = otherDevice ? sim.getModel(otherDevice.modelId)?.ports.find((p) => p.name === other.port) : undefined;
    if (otherSpec) wantedPlug = plugOf(otherSpec.media);
  }
  return model.ports.map((spec) => {
    const neighbour = neighbourOf(sim, { deviceId, port: spec.name });
    const samePort = other !== undefined && other.deviceId === deviceId && other.port === spec.name;
    return {
      name: spec.name,
      short: shortInterfaceName(spec.name),
      media: spec.media,
      speedMbps: spec.speedMbps,
      inUse: neighbour !== undefined || samePort,
      ...(neighbour ? { neighbour } : {}),
      fits: wantedPlug === undefined || plugOf(spec.media) === wantedPlug,
    };
  });
}

/** Number of cables plugged into a device (shown in the delete confirmation). */
export function countLinksOf(sim: Simulator, deviceId: DeviceId): number {
  let n = 0;
  for (const link of Object.values(sim.state.links)) if (link.a.deviceId === deviceId || link.b.deviceId === deviceId) n++;
  return n;
}
