/**
 * The kernel: virtual clock and event queue, per-device volatile memory, the reconcile pass that derives every
 * piece of operational state from configuration + topology, module plumbing (hooks, listeners, timers, routes)
 * and power management. Layers 1-4 live in l1.ts … transport.ts and only talk to this class.
 */
import { offsetMac } from '@/lib/mac';
import type { DropReason, SimEvent, SimTask } from '../api';
import type {
  Device,
  DeviceId,
  DeviceModel,
  DeviceRuntime,
  EngineState,
  LinkId,
  LinkStatus,
  LogEntry,
  ModuleTimerRecord,
  NetworkState,
  PortRef,
  PortRuntime,
  RouteEntry,
} from '../types';
import { DEFAULT_OPTIONS, defaultConfig, getModel } from './catalog';
import type { HookStage, IpProtocolHandler, KernelContext, PacketHook, SimModule, TcpListenerSpec, TimerSpec } from './hooks';
import { reconcileLinks } from './l1';
import { applyBpduGuard, cdpCheck, recoverErrDisabled, sweepMacs, syncMacTable } from './l2';
import { ipSend, lookupRoute, reconcileInterfaces, reconcileRoutes, sweepArp, type ArpPending, type FibEntry, type InterfaceChange, type L3If } from './l3';
import { summarizeFrame, type EthFrame, type IpProtocol, type UdpDatagram } from './packets';
import { computeStp, nextStpTransition, stpTick } from './stp';
import { openUdpSocket, type IcmpWaiter, type TcpClient, type TcpServerConn, type UdpSocket } from './transport';

/** Entries kept in `runtime.logs` (older lines are discarded, like a logging buffer). */
export const LOG_LIMIT = 300;
const HOOK_STAGES: HookStage[] = ['ingress', 'local-in', 'forward', 'local-out', 'egress'];

/** Kernel housekeeping timers (all background). They are re-derived from state after load/fork. */
export type TickName = 'l1' | 'mac' | 'arp' | 'stp' | 'cdp';

/** Volatile per-device memory: caches and sockets that are rebuilt (or simply lost) on power-off, load and fork. */
export interface DeviceMem {
  l3: L3If[];
  localIps: Set<string>;
  fib: FibEntry[];
  arpPending: Map<string, ArpPending>;
  udp: Map<number, UdpSocket>;
  tcpClients: Map<number, TcpClient>;
  tcpServer: Map<string, TcpServerConn>;
  tcpHandlers: Map<number, { module: string; spec: TcpListenerSpec }>;
  ipHandlers: Map<IpProtocol, { module: string; handler: IpProtocolHandler }>;
  icmpWaiters: Map<number, IcmpWaiter>;
  nextEphemeral: number;
  nextIcmpId: number;
  /** MAC-flapping detector, keyed by "vlan|mac". */
  flaps: Map<string, { count: number; since: number; loggedAt?: number }>;
  /** Flood-rate limiter (broadcast storm containment). */
  flood: { windowStart: number; count: number; notifiedAt: number };
}

function newMem(): DeviceMem {
  return {
    l3: [],
    localIps: new Set(),
    fib: [],
    arpPending: new Map(),
    udp: new Map(),
    tcpClients: new Map(),
    tcpServer: new Map(),
    tcpHandlers: new Map(),
    ipHandlers: new Map(),
    icmpWaiters: new Map(),
    nextEphemeral: 49152,
    nextIcmpId: 1,
    flaps: new Map(),
    flood: { windowStart: 0, count: 0, notifiedAt: -1 },
  };
}

export function newEngineState(): EngineState {
  return { nextFrameId: 1, nextTraceId: 1, nextIpId: 1, nextLinkSeq: 1, nextDeviceSeq: 1, nextMacIndex: 1, linkFrames: {}, cdpWarnedAt: {}, timers: {} };
}

/** Blank operational state of a device (what it has right after power-on, before the first reconcile). */
export function createRuntime(model: DeviceModel, baseMac: string, now: number, booted: boolean): DeviceRuntime {
  const ports: Record<string, PortRuntime> = {};
  model.ports.forEach((p, i) => {
    ports[p.name] = {
      name: p.name,
      mac: offsetMac(baseMac, i + 1),
      linkUp: false,
      protocolUp: false,
      counters: { rxFrames: 0, txFrames: 0, rxBytes: 0, txBytes: 0, drops: 0, errors: 0 },
      lastTxAt: 0,
      lastRxAt: 0,
    };
  });
  return {
    booted,
    bootedAt: now,
    ports,
    interfaces: {},
    macTable: [],
    arpTable: [],
    routes: [],
    stp: {},
    ospfNeighbors: [],
    dhcpLeases: [],
    dhcpClients: {},
    natTable: [],
    aclHits: {},
    logs: [],
    injectedRoutes: {},
    modules: {},
  };
}

/** Text of a log entry as the platform prints it (IOS: "%LINK-3-UPDOWN: …", Linux: "kernel: …"). */
export function formatLogLine(dev: Device, entry: Omit<LogEntry, 'time'>): string {
  if (dev.config.ios) return `%${entry.facility}-${entry.severity}-${entry.mnemonic}: ${entry.message}`;
  return `${entry.facility}: ${entry.message}`;
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface Scheduled {
  at: number;
  seq: number;
  fn: () => void;
  /** Counts for `hasPendingTraffic()`. */
  traffic: boolean;
  dead: boolean;
}

/** Binary min-heap ordered by (time, insertion order): the order of events is fully deterministic. */
class EventQueue {
  private items: Scheduled[] = [];

  private less(a: Scheduled, b: Scheduled): boolean {
    return a.at < b.at || (a.at === b.at && a.seq < b.seq);
  }

  push(ev: Scheduled): void {
    const items = this.items;
    items.push(ev);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  peek(): Scheduled | undefined {
    return this.items[0];
  }

  pop(): Scheduled | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (last && items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let best = i;
        if (l < items.length && this.less(items[l], items[best])) best = l;
        if (r < items.length && this.less(items[r], items[best])) best = r;
        if (best === i) break;
        [items[i], items[best]] = [items[best], items[i]];
        i = best;
      }
    }
    return top;
  }
}

function timerKey(deviceId: DeviceId, module: string, name: string): string {
  return `${deviceId}|${module}|${name}`;
}

export class Kernel {
  readonly state: NetworkState;
  readonly engine: EngineState;
  /** Layer-1 status of every link after the last reconcile. */
  readonly linkStatus = new Map<LinkId, LinkStatus>();
  /** "device|port" → link plugged into it. */
  readonly portLinks = new Map<string, LinkId>();
  readonly modules: SimModule[];
  readonly hooks: Record<HookStage, PacketHook[]>;
  readonly ctx: KernelContext;
  version = 0;

  private readonly mem = new Map<DeviceId, DeviceMem>();
  private readonly queue = new EventQueue();
  private seq = 0;
  private trafficPending = 0;
  private readonly ticks = new Map<TickName, { at: number; cancel: () => void }>();
  private readonly timerHandles = new Map<string, () => void>();
  private readonly subscribers = new Set<() => void>();
  private readonly eventListeners = new Set<(event: SimEvent) => void>();
  private capture: SimEvent[] | null = null;
  private dirty = false;
  private reconciling = false;
  private reconcilePending = false;
  private readonly routesDirty = new Set<DeviceId>();

  constructor(state: NetworkState, modules: SimModule[]) {
    this.state = state;
    state.options = { ...DEFAULT_OPTIONS, ...(state.options ?? {}) };
    if (typeof state.time !== 'number') state.time = 0;
    state.devices ??= {};
    state.links ??= {};
    state.engine = { ...newEngineState(), ...(state.engine ?? {}) };
    this.engine = state.engine;
    for (const dev of Object.values(state.devices)) this.normalizeDevice(dev);

    this.modules = modules;
    this.hooks = { ingress: [], 'local-in': [], forward: [], 'local-out': [], egress: [] };
    for (const stage of HOOK_STAGES) {
      this.hooks[stage] = modules
        .map((mod, index) => ({ hook: mod.hooks?.[stage], order: mod.order?.[stage] ?? 100, index }))
        .filter((h): h is { hook: PacketHook; order: number; index: number } => !!h.hook)
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map((h) => h.hook);
    }
    this.ctx = this.buildContext();
    for (const mod of modules) mod.init?.(this.ctx);

    this.reconcile();
    // Re-arm what lives on the clock (nothing in the event queue survives serialize/fork).
    const stp = nextStpTransition(this);
    if (stp !== undefined) this.ensureTick('stp', stp);
    const mac = sweepMacs(this);
    if (mac !== undefined) this.ensureTick('mac', mac);
    const arp = sweepArp(this);
    if (arp !== undefined) this.ensureTick('arp', arp);
    for (const key of Object.keys(this.engine.timers)) this.armTimer(key);
    this.dirty = false;
  }

  get now(): number {
    return this.state.time;
  }

  /** Makes sure a device loaded from a (possibly hand-written) snapshot has a complete runtime. */
  private normalizeDevice(dev: Device): void {
    const model = getModel(dev.modelId);
    if (!model) throw new Error(`Unknown device model: ${dev.modelId}`);
    dev.powered = dev.powered !== false;
    dev.position ??= { x: 0, y: 0 };
    dev.config ??= defaultConfig(dev.modelId);
    const fresh = createRuntime(model, dev.baseMac, this.now, dev.powered);
    const old = dev.runtime as Partial<DeviceRuntime> | undefined;
    const runtime: DeviceRuntime = { ...fresh, ...(old ?? {}), ports: fresh.ports };
    for (const [name, port] of Object.entries(old?.ports ?? {})) {
      if (runtime.ports[name]) runtime.ports[name] = { ...runtime.ports[name], ...port };
    }
    dev.runtime = runtime;
  }

  // ───────────────────────── memory ─────────────────────────

  memOf(deviceId: DeviceId): DeviceMem {
    let mem = this.mem.get(deviceId);
    if (!mem) this.mem.set(deviceId, (mem = newMem()));
    return mem;
  }

  /** Like `memOf` but never creates the record (use it from cleanup paths). */
  peekMem(deviceId: DeviceId): DeviceMem | undefined {
    return this.mem.get(deviceId);
  }

  forgetDevice(deviceId: DeviceId): void {
    this.mem.delete(deviceId);
    for (const key of Object.keys(this.engine.timers)) {
      if (this.engine.timers[key].deviceId !== deviceId) continue;
      delete this.engine.timers[key];
      this.timerHandles.get(key)?.();
      this.timerHandles.delete(key);
    }
  }

  portKey(ref: PortRef): string {
    return `${ref.deviceId}|${ref.port}`;
  }

  nextFrameId(): number {
    return this.engine.nextFrameId++;
  }

  newTraceId(): number {
    return this.engine.nextTraceId++;
  }

  nextIpId(): number {
    const id = this.engine.nextIpId;
    this.engine.nextIpId = id >= 65535 ? 1 : id + 1;
    return id;
  }

  // ───────────────────────── observation ─────────────────────────

  touch(): void {
    this.dirty = true;
  }

  emit(event: SimEvent): void {
    this.dirty = true;
    if (this.capture) this.capture.push(event);
    for (const listener of this.eventListeners) listener(event);
  }

  /** True when somebody is looking at frame events (summaries are only built then). */
  wantsFrames(): boolean {
    return this.capture !== null || this.eventListeners.size > 0;
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  onEvent(listener: (event: SimEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /** Publishes pending changes to `subscribe()` listeners (one notification per API call / clock advance). */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.version++;
    for (const listener of [...this.subscribers]) listener();
  }

  log(dev: Device, severity: number, facility: string, mnemonic: string, message: string): void {
    if (!dev.powered) return;
    const entry: LogEntry = { time: this.now, severity, facility, mnemonic, message };
    const logs = dev.runtime.logs;
    logs.push(entry);
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
    this.emit({ type: 'log', time: this.now, deviceId: dev.id, severity, message: formatLogLine(dev, entry) });
  }

  /**
   * Reports a discarded frame. `quiet` marks normal filtering (a flooded frame reaching a host it is not for):
   * the event is still emitted but the port's drop counter is left alone.
   */
  drop(dev: Device, port: string | undefined, reason: DropReason, detail: string, frame: EthFrame, quiet = false): void {
    const rt = port ? dev.runtime.ports[port] : undefined;
    if (rt && !quiet) {
      rt.counters.drops++;
      this.dirty = true;
    }
    const id = frame.id === 0 ? this.nextFrameId() : frame.id;
    if (!this.wantsFrames()) return;
    const event: SimEvent = { type: 'frame-drop', time: this.now, deviceId: dev.id, reason, detail, frame: summarizeFrame(id === frame.id ? frame : { ...frame, id }) };
    if (rt && port) event.port = port;
    this.emit(event);
  }

  // ───────────────────────── clock ─────────────────────────

  /** Runs `fn` after `delayMs` of virtual time. Returns a cancel function. */
  schedule(delayMs: number, fn: () => void, traffic: boolean): () => void {
    return this.scheduleAt(this.now + Math.max(0, delayMs), fn, traffic);
  }

  private scheduleAt(at: number, fn: () => void, traffic: boolean): () => void {
    const ev: Scheduled = { at: Number.isFinite(at) ? Math.max(at, this.now) : this.now, seq: this.seq++, fn, traffic, dead: false };
    this.queue.push(ev);
    if (traffic) this.trafficPending++;
    return () => {
      if (ev.dead) return;
      ev.dead = true;
      if (ev.traffic) this.trafficPending--;
    };
  }

  private fire(ev: Scheduled): void {
    ev.dead = true;
    if (ev.traffic) this.trafficPending--;
    ev.fn();
    this.settle();
  }

  /** Runs the deferred work requested during an event or an API call (reconcile, route recomputation). */
  settle(): void {
    for (let guard = 0; guard < 8 && (this.reconcilePending || this.routesDirty.size > 0); guard++) {
      if (this.reconcilePending) this.reconcile();
      else this.flushRoutes();
    }
  }

  advance(ms: number): void {
    const target = this.now + (Number.isFinite(ms) && ms > 0 ? ms : 0);
    this.settle(); // work requested from outside an event (a module called by a test or a UI callback)
    for (;;) {
      const ev = this.queue.peek();
      if (!ev || ev.at > target) break;
      this.queue.pop();
      if (ev.dead) continue;
      if (ev.at > this.state.time) this.state.time = ev.at;
      this.fire(ev);
    }
    this.state.time = target;
    this.flush();
  }

  step(): SimEvent[] {
    const out: SimEvent[] = [];
    const previous = this.capture;
    this.capture = out;
    try {
      this.settle();
      let first = this.queue.peek();
      while (first?.dead) {
        this.queue.pop();
        first = this.queue.peek();
      }
      if (first) {
        const at = first.at;
        if (at > this.state.time) this.state.time = at;
        for (;;) {
          const ev = this.queue.peek();
          if (!ev || ev.at > at) break;
          this.queue.pop();
          if (!ev.dead) this.fire(ev);
        }
      }
    } finally {
      this.capture = previous;
    }
    this.flush();
    return out;
  }

  hasPendingTraffic(): boolean {
    return this.trafficPending > 0;
  }

  /** Arms (or pulls forward) one of the kernel's housekeeping timers. */
  ensureTick(name: TickName, at: number): void {
    const when = Math.max(at, this.now);
    const current = this.ticks.get(name);
    if (current && current.at <= when) return;
    current?.cancel();
    const cancel = this.scheduleAt(
      when,
      () => {
        this.ticks.delete(name);
        this.runTick(name);
      },
      false,
    );
    this.ticks.set(name, { at: when, cancel });
  }

  private runTick(name: TickName): void {
    switch (name) {
      case 'l1':
        this.reconcile();
        return;
      case 'mac': {
        const next = sweepMacs(this);
        if (next !== undefined) this.ensureTick('mac', next);
        return;
      }
      case 'arp': {
        const next = sweepArp(this);
        if (next !== undefined) this.ensureTick('arp', next);
        return;
      }
      case 'stp':
        // A port that starts forwarding can bring an SVI (and its routes) up.
        if (stpTick(this)) this.reconcile();
        return;
      case 'cdp':
        cdpCheck(this);
        return;
    }
  }

  // ───────────────────────── reconcile ─────────────────────────

  requestReconcile(): void {
    this.reconcilePending = true;
  }

  /**
   * Derives all operational state from configuration and topology. Idempotent: running it twice in a row
   * changes nothing and emits nothing.
   */
  reconcile(): void {
    if (this.reconciling) {
      this.reconcilePending = true;
      return;
    }
    this.reconciling = true;
    try {
      for (let pass = 0; pass < 8; pass++) {
        this.reconcilePending = false;
        this.portLinks.clear();
        for (const link of Object.values(this.state.links)) {
          this.portLinks.set(this.portKey(link.a), link.id);
          this.portLinks.set(this.portKey(link.b), link.id);
        }
        const devices = Object.values(this.state.devices);
        recoverErrDisabled(this);
        reconcileLinks(this);
        if (applyBpduGuard(this)) continue; // a port was err-disabled: carrier changed, start over
        for (const dev of devices) syncMacTable(this, dev);
        computeStp(this);
        const changes = reconcileInterfaces(this);
        for (const dev of devices) reconcileRoutes(this, dev);
        this.routesDirty.clear();
        cdpCheck(this);
        this.reconcileModules(changes);
        this.flushRoutes();
        if (!this.reconcilePending) break;
      }
    } finally {
      this.reconciling = false;
      this.reconcilePending = false; // a module that asks for a pass on every pass must not spin forever
    }
    this.dirty = true;
  }

  private reconcileModules(changes: InterfaceChange[]): void {
    // Module listeners live exactly as long as `reconcile` keeps registering them.
    for (const mem of this.mem.values()) {
      for (const [port, sock] of mem.udp) if (sock.module) mem.udp.delete(port);
      mem.tcpHandlers.clear();
      mem.ipHandlers.clear();
    }
    const devices = Object.values(this.state.devices).filter((d) => d.powered);
    for (const mod of this.modules) {
      if (!mod.reconcile) continue;
      for (const dev of devices) mod.reconcile(this.ctx, dev);
    }
    for (const change of changes) {
      for (const mod of this.modules) mod.onInterfaceChange?.(this.ctx, change.dev, change.iface, change.up);
    }
  }

  private flushRoutes(): void {
    if (this.routesDirty.size === 0) return;
    const ids = [...this.routesDirty];
    this.routesDirty.clear();
    for (const id of ids) {
      const dev = this.state.devices[id];
      if (dev) reconcileRoutes(this, dev);
    }
  }

  // ───────────────────────── power ─────────────────────────

  powerOff(dev: Device): void {
    const model = getModel(dev.modelId);
    if (!model || !dev.powered) return;
    dev.powered = false;
    dev.runtime = createRuntime(model, dev.baseMac, this.now, false);
    this.forgetDevice(dev.id);
    for (const mod of this.modules) mod.onDeviceDown?.(this.ctx, dev);
    this.emit({ type: 'device-power', time: this.now, deviceId: dev.id, on: false });
  }

  powerOn(dev: Device): void {
    const model = getModel(dev.modelId);
    if (!model || dev.powered) return;
    dev.powered = true;
    // IOS boots from NVRAM (or factory defaults); a Linux host keeps what is on its disk.
    if (model.os === 'ios') dev.config = dev.startupConfig ? clone(dev.startupConfig) : defaultConfig(dev.modelId);
    dev.runtime = createRuntime(model, dev.baseMac, this.now, true);
    this.emit({ type: 'device-power', time: this.now, deviceId: dev.id, on: true });
    if (model.os === 'ios') this.log(dev, 5, 'SYS', 'RESTART', 'System restarted --');
    else this.log(dev, 6, 'kernel', 'BOOT', 'Linux version 6.8.0-redlab (boot complete)');
  }

  // ───────────────────────── module timers ─────────────────────────

  private armTimer(key: string): void {
    this.timerHandles.get(key)?.();
    this.timerHandles.delete(key);
    const rec = this.engine.timers[key];
    if (!rec) return;
    this.timerHandles.set(key, this.scheduleAt(rec.at, () => this.fireTimer(key), !rec.background));
  }

  private fireTimer(key: string): void {
    const rec = this.engine.timers[key];
    if (!rec) return;
    this.timerHandles.delete(key);
    const expired: ModuleTimerRecord = { ...rec };
    if (rec.periodMs !== undefined && rec.periodMs > 0) {
      rec.at += rec.periodMs;
      if (rec.at <= this.now) rec.at = this.now + rec.periodMs;
      this.armTimer(key);
    } else {
      delete this.engine.timers[key];
    }
    if (!this.state.devices[rec.deviceId]?.powered) return;
    this.modules.find((m) => m.id === expired.module)?.onTimer?.(this.ctx, expired);
  }

  // ───────────────────────── tasks ─────────────────────────

  createTask<T>(start: (finish: (value: T) => void) => () => T): SimTask<T> {
    let resolve!: (value: T) => void;
    const task: { promise: Promise<T>; cancel: () => void; settled: boolean; result?: T } = {
      promise: new Promise<T>((r) => (resolve = r)),
      cancel: () => undefined,
      settled: false,
    };
    const finish = (value: T): void => {
      if (task.settled) return;
      task.settled = true;
      task.result = value;
      resolve(value);
    };
    const onCancel = start(finish);
    task.cancel = () => {
      if (!task.settled) finish(onCancel());
    };
    return task;
  }

  // ───────────────────────── module context ─────────────────────────

  private buildContext(): KernelContext {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const k = this;
    const powered = (id: DeviceId): Device | undefined => {
      const dev = k.state.devices[id];
      return dev?.powered ? dev : undefined;
    };
    return {
      get now() {
        return k.now;
      },
      get state() {
        return k.state;
      },
      get options() {
        return k.state.options;
      },
      getDevice: (id) => k.state.devices[id],
      interfaces: (id) => k.peekMem(id)?.l3 ?? [],
      getInterface: (id, name) => k.peekMem(id)?.l3.find((i) => i.name === name),
      lookupRoute: (id, destination) => {
        const dev = powered(id);
        return dev ? lookupRoute(k, dev, destination) : undefined;
      },
      isLocalAddress: (id, ip) => !!k.peekMem(id)?.localIps.has(ip),
      moduleState<T>(deviceId: DeviceId, moduleId: string, init: () => T): T {
        const dev = k.state.devices[deviceId];
        if (!dev) return init();
        const store = dev.runtime.modules;
        if (!(moduleId in store)) store[moduleId] = init();
        return store[moduleId] as T;
      },
      log: (id, entry) => {
        const dev = k.state.devices[id];
        if (dev) k.log(dev, entry.severity, entry.facility, entry.mnemonic, entry.message);
      },
      emit: (event) => k.emit(event),
      touch: () => k.touch(),
      newTraceId: () => k.newTraceId(),
      listenUdp: (id, port, module, handler, opts) => {
        if (!powered(id)) return;
        const sock: UdpSocket = { port, name: opts?.name ?? module, module, handler };
        if (opts?.acceptAnyDestination) sock.acceptAny = true;
        k.memOf(id).udp.set(port, sock);
      },
      listenTcp: (id, port, module, spec) => {
        if (powered(id)) k.memOf(id).tcpHandlers.set(port, { module, spec });
      },
      openUdpSocket: (id, handler, onError) => (powered(id) ? openUdpSocket(k, id, handler, onError ?? (() => undefined)) : undefined),
      handleIpProtocol: (id, protocol, module, handler) => {
        if (powered(id)) k.memOf(id).ipHandlers.set(protocol, { module, handler });
      },
      sendUdp: (id, spec, opts) => {
        const dev = powered(id);
        if (!dev) return { ok: false, error: 'device-off' };
        const { src, dst, srcPort, dstPort, ttl, ...app } = spec;
        const payload: UdpDatagram = { kind: 'udp', srcPort, dstPort, ...app };
        return ipSend(k, dev, { src, dst, ttl, protocol: 'udp', payload }, opts);
      },
      sendIp: (id, spec, opts) => {
        const dev = powered(id);
        if (!dev) return { ok: false, error: 'device-off' };
        return ipSend(k, dev, spec, opts);
      },
      setTimer: (spec: TimerSpec) => {
        if (!powered(spec.deviceId)) return;
        const key = timerKey(spec.deviceId, spec.module, spec.name);
        const rec: ModuleTimerRecord = {
          deviceId: spec.deviceId,
          module: spec.module,
          name: spec.name,
          at: k.now + Math.max(0, spec.delayMs),
          background: spec.background ?? true,
        };
        if (spec.periodMs !== undefined) rec.periodMs = Math.max(1, spec.periodMs);
        if (spec.payload !== undefined) rec.payload = spec.payload;
        k.engine.timers[key] = rec;
        k.armTimer(key);
      },
      cancelTimer: (id, module, name) => {
        const key = timerKey(id, module, name);
        delete k.engine.timers[key];
        k.timerHandles.get(key)?.();
        k.timerHandles.delete(key);
      },
      getTimer: (id, module, name) => k.engine.timers[timerKey(id, module, name)],
      after: (delayMs, fn, opts) => k.schedule(delayMs, fn, !(opts?.background ?? false)),
      setRoutes: (id, owner, routes: RouteEntry[]) => {
        const dev = k.state.devices[id];
        if (!dev) return;
        const store = dev.runtime.injectedRoutes;
        const next = clone(routes);
        if (JSON.stringify(store[owner] ?? []) === JSON.stringify(next)) return;
        if (next.length === 0) delete store[owner];
        else store[owner] = next;
        k.routesDirty.add(id);
        k.touch();
      },
      requestReconcile: () => k.requestReconcile(),
      createTask: (start) => k.createTask(start),
    };
  }
}
