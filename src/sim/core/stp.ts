/**
 * Spanning tree (PVST / rapid-PVST), computed centrally.
 *
 * Instead of exchanging BPDUs, the kernel rebuilds the tree whenever topology or STP configuration changes:
 *
 *  1. every (switch, port, VLAN) the port is active in becomes an ENDPOINT;
 *  2. endpoints that can hear each other form a SEGMENT. They are joined with the very same `egressTag` /
 *     `ingressVlan` functions the forwarding path uses, so e.g. a native-VLAN mismatch merges two VLANs into one
 *     tree, exactly like the frames would leak. A switch with STP disabled is transparent: it glues together all the
 *     segments of a VLAN it bridges;
 *  3. every (STP-enabled switch, VLAN) is a BRIDGE. The classic vector iteration (root id, cost, sender id, port id)
 *     runs to a fixed point, giving root / designated / alternate roles;
 *  4. roles become port states: alternate ports block at once, ports that must forward walk through
 *     listening → learning → forwarding using the timers in SimOptions (PortFast ports skip the walk).
 */
import type { Device, InterfaceConfig, StpBridgeVlanState, StpPortRole, StpPortVlanState } from '../types';
import { getModel } from './catalog';
import type { Kernel } from './kernel';
import { findInterface } from './l1';
import { egressTag, flushDynamicMacs, ingressVlan, portVlans } from './l2';
import { shortInterfaceName } from './names';

export const DEFAULT_BRIDGE_PRIORITY = 32768;
export const DEFAULT_PORT_PRIORITY = 128;

/** Short-mode path cost for a link speed. */
export function stpPathCost(speedMbps: number | undefined): number {
  if (!speedMbps) return 19;
  if (speedMbps >= 10000) return 2;
  if (speedMbps >= 1000) return 4;
  if (speedMbps >= 100) return 19;
  return 100;
}

interface Endpoint {
  dev: Device;
  ifc: InterfaceConfig;
  vlan: number;
  cost: number;
  /** (priority << 16) | port number */
  portId: number;
  portIdText: string;
  segment: number;
  bridge?: Bridge;
  role?: StpPortRole;
}

interface BridgeId {
  priority: number;
  mac: string;
}

interface Bridge {
  dev: Device;
  vlan: number;
  id: BridgeId;
  ports: Endpoint[];
  root: BridgeId;
  cost: number;
  rootPort?: Endpoint;
}

/** What a bridge port advertises on its segment. */
interface Vector {
  root: BridgeId;
  cost: number;
  sender: BridgeId;
  portId: number;
}

function cmpId(a: BridgeId, b: BridgeId): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0;
}

function cmpVector(a: Vector, b: Vector): number {
  return cmpId(a.root, b.root) || a.cost - b.cost || cmpId(a.sender, b.sender) || a.portId - b.portId;
}

function idText(id: BridgeId): string {
  return `${id.priority}.${id.mac}`;
}

class UnionFind {
  private parent: number[] = [];
  add(): number {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

function isEdgePort(ifc: InterfaceConfig): boolean {
  return !!ifc.stp?.portfast;
}

/** Recomputes roles for every VLAN of every switch and moves port states towards them. */
export function computeStp(k: Kernel): void {
  const uf = new UnionFind();
  const endpoints: Endpoint[] = [];
  const index = new Map<string, number>();
  const key = (devId: string, port: string, vlan: number) => `${devId}|${port}|${vlan}`;

  // 1. endpoints
  for (const dev of Object.values(k.state.devices)) {
    if (!dev.powered) continue;
    const model = getModel(dev.modelId);
    for (const ifc of dev.config.interfaces) {
      if (ifc.kind !== 'physical' || !ifc.switchport) continue;
      const rt = dev.runtime.ports[ifc.name];
      if (!rt?.linkUp) continue;
      const number = (model?.ports.findIndex((p) => p.name === ifc.name) ?? 0) + 1;
      const priority = ifc.stp?.portPriority ?? DEFAULT_PORT_PRIORITY;
      for (const vlan of portVlans(dev, ifc)) {
        const segment = uf.add();
        index.set(key(dev.id, ifc.name, vlan), endpoints.length);
        endpoints.push({
          dev,
          ifc,
          vlan,
          cost: ifc.stp?.cost ?? stpPathCost(rt.negotiatedSpeedMbps),
          portId: (priority << 16) | number,
          portIdText: `${priority}.${number}`,
          segment,
        });
      }
    }
  }

  // 2. segments: what one end sends, the other end classifies
  for (const link of Object.values(k.state.links)) {
    if (!k.linkStatus.get(link.id)?.up) continue;
    for (const [from, to] of [
      [link.a, link.b],
      [link.b, link.a],
    ] as const) {
      const devFrom = k.state.devices[from.deviceId];
      const devTo = k.state.devices[to.deviceId];
      const ifFrom = devFrom && findInterface(devFrom, from.port);
      const ifTo = devTo && findInterface(devTo, to.port);
      if (!ifFrom?.switchport || !ifTo?.switchport) continue;
      for (const vlan of portVlans(devFrom, ifFrom)) {
        const enc = egressTag(devFrom, ifFrom, vlan);
        if (!enc) continue;
        const cls = ingressVlan(devTo, ifTo, enc.tag);
        if (!('vlan' in cls)) continue;
        const a = index.get(key(devFrom.id, from.port, vlan));
        const b = index.get(key(devTo.id, to.port, cls.vlan));
        if (a !== undefined && b !== undefined) uf.union(endpoints[a].segment, endpoints[b].segment);
      }
    }
  }
  // A switch that does not run STP bridges BPDUs like any other frame.
  const firstOf = new Map<string, number>();
  for (const ep of endpoints) {
    if (ep.dev.config.stp.enabled) continue;
    const id = `${ep.dev.id}|${ep.vlan}`;
    const first = firstOf.get(id);
    if (first === undefined) firstOf.set(id, ep.segment);
    else uf.union(first, ep.segment);
  }

  // 3. bridges
  const bridges: Bridge[] = [];
  const bridgeIndex = new Map<string, Bridge>();
  for (const dev of Object.values(k.state.devices)) {
    if (!dev.powered || dev.kind !== 'switch' || !dev.config.stp.enabled) continue;
    for (const v of dev.config.vlans) {
      const id: BridgeId = { priority: (dev.config.stp.priority[v.id] ?? DEFAULT_BRIDGE_PRIORITY) + v.id, mac: dev.baseMac };
      const bridge: Bridge = { dev, vlan: v.id, id, ports: [], root: id, cost: 0 };
      bridges.push(bridge);
      bridgeIndex.set(`${dev.id}|${v.id}`, bridge);
    }
  }
  const segments = new Map<number, Endpoint[]>();
  for (const ep of endpoints) {
    const bridge = bridgeIndex.get(`${ep.dev.id}|${ep.vlan}`);
    if (!bridge) continue;
    ep.bridge = bridge;
    bridge.ports.push(ep);
    const seg = uf.find(ep.segment);
    const list = segments.get(seg);
    if (list) list.push(ep);
    else segments.set(seg, [ep]);
  }

  const advert = (ep: Endpoint): Vector => ({ root: ep.bridge!.root, cost: ep.bridge!.cost, sender: ep.bridge!.id, portId: ep.portId });
  const designatedOf = (): Map<number, Endpoint> => {
    const out = new Map<number, Endpoint>();
    for (const [seg, list] of segments) {
      let best = list[0];
      for (const ep of list) if (cmpVector(advert(ep), advert(best)) < 0) best = ep;
      out.set(seg, best);
    }
    return out;
  };

  // Vector iteration to a fixed point (every bridge starts believing it is the root, as real STP does).
  for (let round = 0; round < bridges.length + 2; round++) {
    const designated = designatedOf();
    let changed = false;
    const updates: { bridge: Bridge; root: BridgeId; cost: number; rootPort?: Endpoint }[] = [];
    for (const bridge of bridges) {
      let bestRoot = bridge.id;
      let bestCost = 0;
      let bestPort: Endpoint | undefined;
      let bestVector: Vector | undefined;
      for (const ep of bridge.ports) {
        const des = designated.get(uf.find(ep.segment))!;
        if (des.bridge === bridge) continue; // our own BPDU: never a way to the root
        const heard = advert(des);
        const candidate: Vector = { root: heard.root, cost: heard.cost + ep.cost, sender: heard.sender, portId: heard.portId };
        if (cmpId(candidate.root, bridge.id) >= 0) continue; // we would be a better root ourselves
        const better =
          !bestVector || cmpVector(candidate, bestVector) < 0 || (cmpVector(candidate, bestVector) === 0 && ep.portId < bestPort!.portId);
        if (better) {
          bestVector = candidate;
          bestRoot = candidate.root;
          bestCost = candidate.cost;
          bestPort = ep;
        }
      }
      if (cmpId(bestRoot, bridge.root) !== 0 || bestCost !== bridge.cost || bestPort !== bridge.rootPort) changed = true;
      updates.push({ bridge, root: bestRoot, cost: bestCost, rootPort: bestPort });
    }
    for (const u of updates) {
      u.bridge.root = u.root;
      u.bridge.cost = u.cost;
      u.bridge.rootPort = u.rootPort;
    }
    if (!changed) break;
  }

  const designated = designatedOf();
  for (const bridge of bridges) {
    for (const ep of bridge.ports) {
      if (ep === bridge.rootPort) ep.role = 'root';
      else if (designated.get(uf.find(ep.segment)) === ep) ep.role = 'designated';
      else ep.role = 'alternate';
    }
  }

  applyStp(k, bridges);
}

function applyStp(k: Kernel, bridges: Bridge[]): void {
  const opts = k.state.options;
  const byDevice = new Map<string, Bridge[]>();
  for (const b of bridges) {
    const list = byDevice.get(b.dev.id);
    if (list) list.push(b);
    else byDevice.set(b.dev.id, [b]);
  }
  const topologyChanged = new Set<number>();
  let nextTick: number | undefined;

  for (const dev of Object.values(k.state.devices)) {
    const mine = byDevice.get(dev.id) ?? [];
    // bridge view
    const view: Record<number, StpBridgeVlanState> = {};
    for (const b of mine) {
      const entry: StpBridgeVlanState = {
        bridgeId: idText(b.id),
        rootId: idText(b.root),
        rootCost: b.cost,
        bridgePriority: b.id.priority,
        bridgeMac: b.id.mac,
        rootPriority: b.root.priority,
        rootMac: b.root.mac,
      };
      if (b.rootPort) entry.rootPort = b.rootPort.ifc.name;
      view[b.vlan] = entry;
      const old = dev.runtime.stp[b.vlan];
      if (old && (old.rootId !== entry.rootId || old.rootPort !== entry.rootPort) && entry.rootPort) {
        k.log(dev, 5, 'SPANTREE', 'ROOTCHANGE', `Root Changed for vlan ${b.vlan}: New Root Port is ${entry.rootPort}. New Root Mac Address is ${b.root.mac}`);
      }
    }
    if (JSON.stringify(view) !== JSON.stringify(dev.runtime.stp)) {
      dev.runtime.stp = view;
      k.emit({ type: 'table-change', time: k.now, deviceId: dev.id, table: 'stp' });
    }

    // port view
    const wanted = new Map<string, Map<number, Endpoint>>();
    for (const b of mine) {
      for (const ep of b.ports) {
        let m = wanted.get(ep.ifc.name);
        if (!m) wanted.set(ep.ifc.name, (m = new Map()));
        m.set(ep.vlan, ep);
      }
    }
    const rapid = dev.config.stp.mode === 'rapid-pvst';
    for (const rt of Object.values(dev.runtime.ports)) {
      const eps = wanted.get(rt.name);
      if (!eps) {
        if (rt.stp) {
          delete rt.stp;
          k.touch();
        }
        continue;
      }
      const prevAll = rt.stp ?? {};
      const nextAll: Record<number, StpPortVlanState> = {};
      for (const [vlan, ep] of eps) {
        const prev = prevAll[vlan];
        const role = ep.role!;
        const rec: StpPortVlanState = { role, state: 'blocking', cost: ep.cost, portId: ep.portIdText };
        if (role === 'root' || role === 'designated') {
          if (prev?.state === 'forwarding' || isEdgePort(ep.ifc)) {
            rec.state = 'forwarding';
          } else if (prev && prev.nextAt !== undefined && (prev.state === 'learning' || (prev.state === 'listening' && !rapid))) {
            // already on its way: keep the running timer (rapid mode never waits longer than its own delay)
            rec.state = prev.state;
            rec.nextAt = rapid ? Math.min(prev.nextAt, k.now + opts.stpRapidDelayMs) : prev.nextAt;
          } else {
            const delay = rapid ? opts.stpRapidDelayMs : opts.stpForwardDelayMs;
            if (delay <= 0) rec.state = 'forwarding';
            else {
              rec.state = rapid ? 'learning' : 'listening';
              rec.nextAt = k.now + delay;
            }
          }
        }
        if (rec.nextAt !== undefined && (nextTick === undefined || rec.nextAt < nextTick)) nextTick = rec.nextAt;
        if (!prev || prev.state !== rec.state || prev.role !== rec.role) {
          k.emit({ type: 'port-state', time: k.now, at: { deviceId: dev.id, port: rt.name }, what: 'stp' });
          const wasForwarding = prev?.state === 'forwarding';
          const isForwarding = rec.state === 'forwarding';
          if (wasForwarding !== isForwarding && !isEdgePort(ep.ifc)) topologyChanged.add(vlan);
        }
        nextAll[vlan] = rec;
      }
      rt.stp = nextAll;
    }
  }
  notifyTopologyChange(k, topologyChanged);
  if (nextTick !== undefined) k.ensureTick('stp', nextTick);
}

/** Topology change: bridges forget dynamic MACs of the VLAN so traffic re-learns the new path. */
function notifyTopologyChange(k: Kernel, vlans: Set<number>): void {
  if (vlans.size === 0) return;
  for (const dev of Object.values(k.state.devices)) {
    if (dev.kind !== 'switch' || !dev.powered) continue;
    for (const vlan of vlans) flushDynamicMacs(k, dev, vlan);
  }
}

/** Timer step: moves ports whose delay expired one state forward. Returns true if any port started forwarding. */
export function stpTick(k: Kernel): boolean {
  const opts = k.state.options;
  let next: number | undefined;
  let anyForwarding = false;
  const changed = new Set<number>();
  for (const dev of Object.values(k.state.devices)) {
    if (!dev.powered) continue;
    for (const rt of Object.values(dev.runtime.ports)) {
      if (!rt.stp) continue;
      for (const [vlanText, rec] of Object.entries(rt.stp)) {
        if (rec.nextAt === undefined) continue;
        if (rec.nextAt <= k.now) {
          if (rec.state === 'listening') {
            rec.state = 'learning';
            rec.nextAt = k.now + opts.stpForwardDelayMs;
          } else {
            rec.state = 'forwarding';
            delete rec.nextAt;
            anyForwarding = true;
            const ifc = findInterface(dev, rt.name);
            if (ifc && !isEdgePort(ifc)) changed.add(Number(vlanText));
          }
          k.emit({ type: 'port-state', time: k.now, at: { deviceId: dev.id, port: rt.name }, what: 'stp' });
        }
        if (rec.nextAt !== undefined && (next === undefined || rec.nextAt < next)) next = rec.nextAt;
      }
    }
  }
  notifyTopologyChange(k, changed);
  if (next !== undefined) k.ensureTick('stp', next);
  return anyForwarding;
}

/** Earliest pending STP transition (used to re-arm the timer after load/fork). */
export function nextStpTransition(k: Kernel): number | undefined {
  let next: number | undefined;
  for (const dev of Object.values(k.state.devices)) {
    for (const rt of Object.values(dev.runtime.ports)) {
      for (const rec of Object.values(rt.stp ?? {})) {
        if (rec.nextAt !== undefined && (next === undefined || rec.nextAt < next)) next = rec.nextAt;
      }
    }
  }
  return next;
}

/** For log lines and tests: "Fa0/1" style list of blocked ports of a VLAN. */
export function blockedPorts(dev: Device, vlan: number): string[] {
  return Object.values(dev.runtime.ports)
    .filter((rt) => rt.stp?.[vlan]?.state === 'blocking')
    .map((rt) => shortInterfaceName(rt.name));
}
