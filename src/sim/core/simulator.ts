/**
 * `Simulator` implementation: the public API on top of the kernel (topology editing, configuration, power,
 * persistence). Every mutating method ends in a reconcile so callers never see half-derived state.
 */
import { macFromIndex } from '@/lib/mac';
import type {
  HttpResult,
  ListeningPort,
  PingOptions,
  PingResult,
  Result,
  SimEvent,
  SimTask,
  Simulator,
  TcpProbeResult,
  TracerouteHop,
  TracerouteOptions,
} from '../api';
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
  PortMedia,
  PortRef,
  SimOptions,
} from '../types';
import { DEFAULT_OPTIONS, HOSTNAME_PREFIX, defaultConfig, getModel, listModels, portSpec } from './catalog';
import type { SimModule } from './hooks';
import { Kernel, clone, createRuntime, newEngineState } from './kernel';
import { cableMedia, properCopperCable } from './l1';
import { flushDynamicMacs } from './l2';
import * as traffic from './traffic';
import { listeningPorts } from './transport';

export function emptyState(options?: Partial<SimOptions>): NetworkState {
  return { devices: {}, links: {}, options: { ...DEFAULT_OPTIONS, ...(options ?? {}) }, time: 0, engine: newEngineState() };
}

/** Connector family: copper and console cables share the RJ45 plug, fiber does not fit anywhere else. */
function plug(media: PortMedia): 'rj45' | 'fiber' {
  return media === 'fiber' ? 'fiber' : 'rj45';
}

export class NetworkSimulator implements Simulator {
  /** Kernel behind this simulator (internal: tests and kernel modules only). */
  readonly kernel: Kernel;
  private readonly moduleList: SimModule[];

  constructor(state: NetworkState, modules: SimModule[]) {
    this.moduleList = modules;
    this.kernel = new Kernel(state, modules);
  }

  get state(): NetworkState {
    return this.kernel.state;
  }

  get now(): number {
    return this.kernel.now;
  }

  get version(): number {
    return this.kernel.version;
  }

  /** Reconcile + deferred work + one notification to subscribers. */
  private commit(): void {
    const k = this.kernel;
    k.reconcile();
    k.settle();
    k.flush();
  }

  private done(): void {
    this.kernel.settle();
    this.kernel.flush();
  }

  // ── catalog
  listModels(): DeviceModel[] {
    return listModels();
  }

  getModel(modelId: string): DeviceModel | undefined {
    const model = getModel(modelId);
    return model ? { ...model, ports: model.ports.map((p) => ({ ...p })) } : undefined;
  }

  // ── topology
  addDevice(modelId: string, opts: { id?: DeviceId; hostname?: string; position?: { x: number; y: number } } = {}): Device {
    const model = getModel(modelId);
    if (!model) throw new Error(`Unknown device model: ${modelId}`);
    const k = this.kernel;
    const { state, engine } = k;
    let id = opts.id;
    if (id !== undefined && state.devices[id]) throw new Error(`Device id already in use: ${id}`);
    while (id === undefined || state.devices[id]) id = `dev${engine.nextDeviceSeq++}`;

    const devices = Object.values(state.devices);
    let baseMac = macFromIndex(engine.nextMacIndex++ * 0x100);
    while (devices.some((d) => d.baseMac === baseMac)) baseMac = macFromIndex(engine.nextMacIndex++ * 0x100);

    const config = defaultConfig(modelId);
    if (opts.hostname) {
      config.hostname = opts.hostname;
    } else {
      const taken = new Set(devices.map((d) => d.config.hostname.toLowerCase()));
      const prefix = HOSTNAME_PREFIX[model.kind];
      let n = 1;
      while (taken.has(`${prefix}${n}`.toLowerCase())) n++;
      config.hostname = `${prefix}${n}`;
    }
    const device: Device = {
      id,
      kind: model.kind,
      modelId,
      position: opts.position ? { ...opts.position } : { x: 0, y: 0 },
      powered: true,
      baseMac,
      config,
      runtime: createRuntime(model, baseMac, k.now, true),
    };
    if (model.os === 'ios') device.startupConfig = null;
    state.devices[id] = device;
    this.commit();
    return device;
  }

  removeDevice(id: DeviceId): void {
    const k = this.kernel;
    const dev = k.state.devices[id];
    if (!dev) return;
    for (const link of Object.values(k.state.links)) {
      if (link.a.deviceId === id || link.b.deviceId === id) this.dropLink(link);
    }
    delete k.state.devices[id];
    k.forgetDevice(id);
    for (const mod of k.modules) mod.onDeviceDown?.(k.ctx, dev);
    this.commit();
  }

  moveDevice(id: DeviceId, position: { x: number; y: number }): void {
    const dev = this.kernel.state.devices[id];
    if (!dev) return;
    dev.position = { x: position.x, y: position.y };
    this.kernel.touch();
    this.kernel.flush();
  }

  connect(a: PortRef, b: PortRef, cable?: CableType): Result<Link> {
    const k = this.kernel;
    const devA = k.state.devices[a.deviceId];
    const devB = k.state.devices[b.deviceId];
    if (!devA || !devB) return { ok: false, error: 'unknown-device' };
    const specA = portSpec(getModel(devA.modelId)!, a.port);
    const specB = portSpec(getModel(devB.modelId)!, b.port);
    if (!specA || !specB) return { ok: false, error: 'unknown-port' };
    if (a.deviceId === b.deviceId && a.port === b.port) return { ok: false, error: 'same-port' };
    if (this.getLinkAt(a) || this.getLinkAt(b)) return { ok: false, error: 'port-in-use' };
    // A connector that does not physically fit cannot be plugged; one that fits but is the wrong kind of cable
    // (console cable in an Ethernet port, straight-through where a crossover is needed) just gives no link.
    if (plug(specA.media) !== plug(specB.media)) return { ok: false, error: 'media-mismatch' };
    let chosen = cable;
    if (!chosen) {
      if (specA.media === 'fiber') chosen = 'fiber';
      else if (specA.media === 'console' && specB.media === 'console') chosen = 'console';
      else chosen = properCopperCable(devA.kind, devB.kind);
    }
    if (plug(cableMedia(chosen)) !== plug(specA.media)) return { ok: false, error: 'media-mismatch' };

    let id = `link${k.engine.nextLinkSeq++}`;
    while (k.state.links[id]) id = `link${k.engine.nextLinkSeq++}`;
    const link: Link = { id, a: { deviceId: a.deviceId, port: a.port }, b: { deviceId: b.deviceId, port: b.port }, cable: chosen };
    k.state.links[id] = link;
    this.commit();
    return { ok: true, value: link };
  }

  private dropLink(link: Link): void {
    const k = this.kernel;
    if (k.linkStatus.get(link.id)?.up) k.emit({ type: 'link-state', time: k.now, linkId: link.id, up: false });
    delete k.state.links[link.id];
    delete k.engine.linkFrames[link.id];
    k.linkStatus.delete(link.id);
  }

  disconnect(linkId: LinkId): void {
    const link = this.kernel.state.links[linkId];
    if (!link) return;
    this.dropLink(link);
    this.commit();
  }

  setLinkFault(linkId: LinkId, fault: LinkFault | null): void {
    const link = this.kernel.state.links[linkId];
    if (!link) return;
    if (fault) link.fault = fault;
    else delete link.fault;
    this.commit();
  }

  setPower(id: DeviceId, on: boolean): void {
    const dev = this.kernel.state.devices[id];
    if (!dev || dev.powered === on) return;
    if (on) this.kernel.powerOn(dev);
    else this.kernel.powerOff(dev);
    this.commit();
  }

  reload(id: DeviceId): void {
    const dev = this.kernel.state.devices[id];
    if (!dev) return;
    if (dev.powered) {
      this.kernel.powerOff(dev);
      this.kernel.reconcile(); // neighbours must see the carrier drop before it comes back
    }
    this.kernel.powerOn(dev);
    this.commit();
  }

  getDevice(id: DeviceId): Device | undefined {
    return this.kernel.state.devices[id];
  }

  findDevice(nameOrId: string): Device | undefined {
    const devices = this.kernel.state.devices;
    if (devices[nameOrId]) return devices[nameOrId];
    const wanted = nameOrId.trim().toLowerCase();
    return Object.values(devices).find((d) => d.config.hostname.toLowerCase() === wanted);
  }

  getLinkAt(ref: PortRef): { link: Link; peer: PortRef } | undefined {
    for (const link of Object.values(this.kernel.state.links)) {
      if (link.a.deviceId === ref.deviceId && link.a.port === ref.port) return { link, peer: link.b };
      if (link.b.deviceId === ref.deviceId && link.b.port === ref.port) return { link, peer: link.a };
    }
    return undefined;
  }

  linkStatus(linkId: LinkId): LinkStatus | undefined {
    const status = this.kernel.linkStatus.get(linkId);
    return status ? { ...status } : undefined;
  }

  // ── configuration
  configure(id: DeviceId, mutate: (config: DeviceConfig) => void): void {
    const dev = this.kernel.state.devices[id];
    if (!dev) return;
    mutate(dev.config);
    this.commit();
  }

  saveStartupConfig(id: DeviceId): void {
    const dev = this.kernel.state.devices[id];
    if (!dev || !dev.config.ios) return;
    dev.startupConfig = clone(dev.config);
    this.kernel.touch();
    this.kernel.flush();
  }

  eraseStartupConfig(id: DeviceId): void {
    const dev = this.kernel.state.devices[id];
    if (!dev || !dev.config.ios) return;
    dev.startupConfig = null;
    this.kernel.touch();
    this.kernel.flush();
  }

  setOptions(options: Partial<SimOptions>): void {
    Object.assign(this.kernel.state.options, options);
    this.commit();
  }

  clearTable(id: DeviceId, table: 'mac' | 'arp' | 'nat' | 'dhcp' | 'counters' | 'logs'): void {
    const k = this.kernel;
    const dev = k.state.devices[id];
    if (!dev) return;
    switch (table) {
      case 'mac':
        flushDynamicMacs(k, dev);
        break;
      case 'arp':
        if (dev.runtime.arpTable.length > 0) {
          dev.runtime.arpTable = [];
          k.emit({ type: 'table-change', time: k.now, deviceId: id, table: 'arp' });
        }
        break;
      case 'counters':
        for (const port of Object.values(dev.runtime.ports)) port.counters = { rxFrames: 0, txFrames: 0, rxBytes: 0, txBytes: 0, drops: 0, errors: 0 };
        for (const port of Object.values(dev.runtime.ports)) delete port.securityViolations;
        break;
      case 'logs':
        dev.runtime.logs = [];
        break;
      default:
        break;
    }
    for (const mod of k.modules) mod.onClearTable?.(k.ctx, dev, table);
    k.touch();
    this.done();
  }

  log(id: DeviceId, entry: Omit<LogEntry, 'time'>): void {
    const dev = this.kernel.state.devices[id];
    if (!dev) return;
    this.kernel.log(dev, entry.severity, entry.facility, entry.mnemonic, entry.message);
    this.kernel.flush();
  }

  listeningPorts(id: DeviceId): ListeningPort[] {
    const dev = this.kernel.state.devices[id];
    return dev ? listeningPorts(this.kernel, dev) : [];
  }

  // ── virtual clock
  advance(ms: number): void {
    this.kernel.advance(ms);
  }

  step(): SimEvent[] {
    return this.kernel.step();
  }

  hasPendingTraffic(): boolean {
    return this.kernel.hasPendingTraffic();
  }

  // ── traffic
  ping(from: DeviceId, target: string, opts?: PingOptions): SimTask<PingResult> {
    return this.task(traffic.ping(this.kernel, from, target, opts));
  }

  traceroute(from: DeviceId, target: string, opts?: TracerouteOptions): SimTask<TracerouteHop[]> {
    return this.task(traffic.traceroute(this.kernel, from, target, opts));
  }

  tcpProbe(from: DeviceId, target: string, port: number, opts?: { timeoutMs?: number; source?: string }): SimTask<TcpProbeResult> {
    return this.task(traffic.tcpProbe(this.kernel, from, target, port, opts));
  }

  httpGet(from: DeviceId, target: string, opts?: { port?: number; path?: string; timeoutMs?: number; source?: string }): SimTask<HttpResult> {
    return this.task(traffic.httpGet(this.kernel, from, target, opts));
  }

  resolveName(from: DeviceId, name: string): SimTask<{ address?: string; server?: string; error?: string }> {
    return this.task(traffic.resolveName(this.kernel, from, name));
  }

  dhcpRenew(id: DeviceId, iface: string): SimTask<{ ok: boolean; address?: string; error?: string }> {
    return this.task(traffic.dhcpRenew(this.kernel, id, iface));
  }

  dhcpRelease(id: DeviceId, iface: string): void {
    traffic.dhcpRelease(this.kernel, id, iface);
    this.done();
  }

  /** Starting or cancelling a task may have touched state (first frames already on the wire). */
  private task<T>(task: SimTask<T>): SimTask<T> {
    this.done();
    const cancel = task.cancel;
    task.cancel = () => {
      cancel();
      this.done();
    };
    return task;
  }

  // ── observation
  subscribe(listener: () => void): () => void {
    return this.kernel.subscribe(listener);
  }

  onEvent(listener: (event: SimEvent) => void): () => void {
    return this.kernel.onEvent(listener);
  }

  // ── persistence
  serialize(): NetworkSnapshot {
    return { format: 'redlab-network', version: 1, state: clone(this.kernel.state) };
  }

  fork(): Simulator {
    return new NetworkSimulator(clone(this.kernel.state), this.moduleList);
  }
}
