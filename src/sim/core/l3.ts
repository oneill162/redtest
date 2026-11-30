/**
 * Layer 3: interface state, routing table, ARP, IPv4 input/forward/output with packet hooks, and ICMP.
 */
import { broadcastAddress, formatIpv4, isValidIpv4, isValidMask, maskToPrefix, parseIpv4, prefixToMask } from '@/lib/ipv4';
import { BROADCAST_MAC, isMulticastMac } from '@/lib/mac';
import type { DropReason } from '../api';
import type { ArpEntry, Device, InterfaceConfig, InterfaceRuntime, Ipv4Config, RouteEntry } from '../types';
import type { HookVerdict, L3Interface, PacketHookContext, SendOptions, SendResult, IpSendSpec, RouteLookup } from './hooks';
import type { Kernel } from './kernel';
import { transmit } from './l1';
import { bridgeForward, egressTag, stpStateOf, vlanExists } from './l2';
import { parentInterfaceName, sviVlanId } from './names';
import {
  ZERO_MAC,
  isIcmpError,
  isLoopbackIp,
  isMulticastIp,
  multicastMac,
  quoteOriginal,
  type ArpPacket,
  type EthFrame,
  type IcmpMessage,
  type IcmpOriginal,
  type IcmpType,
  type IcmpUnreachableCode,
  type Ipv4Packet,
} from './packets';
import { tcpInput, udpInput } from './transport';

export const ARP_RETRY_MS = 500;
export const ARP_MAX_TRIES = 3;
export const ARP_QUEUE_LIMIT = 32;
/** Distance of the default route learned by a DHCP client (same as IOS). */
export const DHCP_ROUTE_DISTANCE = 254;

/** Kernel-internal view of an L3 interface (adds what modules do not need to see). */
export interface L3If extends L3Interface {
  /** Subinterface declared `encapsulation dot1Q <vlan> native`: sends and receives untagged. */
  nativeVlan?: number;
  ipNum?: number;
  maskNum?: number;
}

export interface FibEntry {
  net: number;
  mask: number;
  prefixLen: number;
  /** Egress L3 interface. */
  iface: string;
  /** Address to ARP for; undefined ⇒ the destination itself (on-link). */
  gateway?: string;
  /** /32 of one of our own addresses. */
  local: boolean;
  route: RouteEntry;
}

export interface QueuedPacket {
  packet: Ipv4Packet;
  origin: 'local' | 'remote';
  inInterface?: string;
  traceId: number;
}

export interface ArpPending {
  iface: string;
  ip: string;
  tries: number;
  queue: QueuedPacket[];
  traceId: number;
  background: boolean;
  cancel?: () => void;
}

export function defaultTtl(dev: Device): number {
  return dev.config.ios ? 255 : 64;
}

// ───────────────────────── interfaces ─────────────────────────

export function effectiveIpv4(dev: Device, ifc: InterfaceConfig): (Ipv4Config & { source: 'static' | 'dhcp' }) | undefined {
  if (ifc.dhcpClient) {
    const c = dev.runtime.dhcpClients[ifc.name];
    if (c?.state === 'bound' && c.address && c.mask && isValidIpv4(c.address) && isValidMask(c.mask)) {
      return { address: c.address, mask: c.mask, source: 'dhcp' };
    }
    return undefined;
  }
  if (ifc.ipv4 && isValidIpv4(ifc.ipv4.address) && isValidMask(ifc.ipv4.mask)) return { address: ifc.ipv4.address, mask: ifc.ipv4.mask, source: 'static' };
  return undefined;
}

function sviHasForwardingPort(dev: Device, vlan: number): boolean {
  return dev.config.interfaces.some((p) => {
    if (p.kind !== 'physical' || !p.switchport) return false;
    const rt = dev.runtime.ports[p.name];
    return !!rt?.linkUp && egressTag(dev, p, vlan) !== null && stpStateOf(dev, rt, vlan) === 'forwarding';
  });
}

interface IfaceStatus {
  rt: InterfaceRuntime;
  l3?: L3If;
}

function interfaceStatus(dev: Device, ifc: InterfaceConfig): IfaceStatus {
  const rt: InterfaceRuntime = { name: ifc.name, kind: ifc.kind, adminDown: ifc.shutdown, linkUp: false, protocolUp: false };
  let l3: L3If | undefined;
  switch (ifc.kind) {
    case 'physical': {
      const port = dev.runtime.ports[ifc.name];
      if (!port) break;
      rt.mac = port.mac;
      rt.adminDown = ifc.shutdown || !!port.errDisabled;
      rt.linkUp = port.linkUp;
      rt.protocolUp = port.linkUp;
      if (!ifc.switchport) l3 = { name: ifc.name, kind: 'physical', mac: port.mac, up: rt.protocolUp, port: ifc.name };
      break;
    }
    case 'subinterface': {
      const parentName = parentInterfaceName(ifc.name);
      const parent = parentName ? dev.config.interfaces.find((i) => i.name === parentName) : undefined;
      const port = parentName ? dev.runtime.ports[parentName] : undefined;
      if (!parent || !port || parent.switchport) break;
      rt.mac = port.mac;
      rt.adminDown = ifc.shutdown || parent.shutdown || !!port.errDisabled;
      rt.linkUp = !rt.adminDown && port.linkUp;
      rt.protocolUp = rt.linkUp && !!ifc.dot1q;
      l3 = { name: ifc.name, kind: 'subinterface', mac: port.mac, up: rt.protocolUp, port: parentName };
      if (ifc.dot1q) {
        if (ifc.dot1q.native) l3.nativeVlan = ifc.dot1q.vlan;
        else l3.tag = ifc.dot1q.vlan;
      }
      break;
    }
    case 'svi': {
      const vlan = sviVlanId(ifc.name);
      if (vlan === undefined) break;
      rt.mac = dev.baseMac;
      rt.linkUp = !ifc.shutdown && vlanExists(dev, vlan);
      rt.protocolUp = rt.linkUp && sviHasForwardingPort(dev, vlan);
      l3 = { name: ifc.name, kind: 'svi', mac: dev.baseMac, up: rt.protocolUp, sviVlan: vlan };
      break;
    }
    case 'loopback': {
      rt.linkUp = !ifc.shutdown;
      rt.protocolUp = rt.linkUp;
      l3 = { name: ifc.name, kind: 'loopback', mac: '', up: rt.protocolUp };
      break;
    }
  }
  const ip = effectiveIpv4(dev, ifc);
  if (ip) {
    rt.ipv4 = { address: ip.address, mask: ip.mask };
    rt.ipv4Source = ip.source;
    if (l3) {
      l3.ip = ip.address;
      l3.mask = ip.mask;
      l3.ipNum = parseIpv4(ip.address)!;
      l3.maskNum = parseIpv4(ip.mask)!;
    }
  }
  return { rt, l3 };
}

function linkWord(rt: InterfaceRuntime | undefined): 'none' | 'admin' | 'up' | 'down' {
  if (!rt) return 'none';
  if (rt.adminDown) return 'admin';
  return rt.linkUp ? 'up' : 'down';
}

function logInterfaceChange(k: Kernel, dev: Device, prev: InterfaceRuntime | undefined, next: InterfaceRuntime): void {
  const before = linkWord(prev);
  const after = linkWord(next);
  const at = { deviceId: dev.id, port: next.name };
  if (dev.config.ios) {
    if (before !== after) {
      if (after === 'admin') {
        if (before !== 'none') k.log(dev, 5, 'LINK', 'CHANGED', `Interface ${next.name}, changed state to administratively down`);
      } else if (after === 'up') {
        k.log(dev, 3, 'LINK', 'UPDOWN', `Interface ${next.name}, changed state to up`);
      } else if (before !== 'none') {
        k.log(dev, 3, 'LINK', 'UPDOWN', `Interface ${next.name}, changed state to down`);
      }
    }
    if ((prev?.protocolUp ?? false) !== next.protocolUp) {
      k.log(dev, 5, 'LINEPROTO', 'UPDOWN', `Line protocol on Interface ${next.name}, changed state to ${next.protocolUp ? 'up' : 'down'}`);
    }
  } else if (next.kind === 'physical' && (prev?.linkUp ?? false) !== next.linkUp) {
    const port = dev.runtime.ports[next.name];
    const text = next.linkUp
      ? `${next.name}: NIC Link is Up ${port?.negotiatedSpeedMbps ?? 1000} Mbps ${port?.negotiatedDuplex === 'half' ? 'Half' : 'Full'} Duplex`
      : `${next.name}: NIC Link is Down`;
    k.log(dev, 6, 'kernel', 'LINK', text);
  }
  if (prev && prev.adminDown !== next.adminDown) k.emit({ type: 'port-state', time: k.now, at, what: 'admin' });
  if ((prev?.protocolUp ?? false) !== next.protocolUp) k.emit({ type: 'port-state', time: k.now, at, what: 'protocol' });
}

export interface InterfaceChange {
  dev: Device;
  iface: L3If;
  up: boolean;
}

/** Recomputes the state of every configured interface and the kernel's L3 interface list. */
export function reconcileInterfaces(k: Kernel): InterfaceChange[] {
  const changes: InterfaceChange[] = [];
  for (const dev of Object.values(k.state.devices)) {
    const mem = k.memOf(dev.id);
    const prevL3 = mem.l3;
    const prevRt = dev.runtime.interfaces;
    const nextRt: Record<string, InterfaceRuntime> = {};
    const nextL3: L3If[] = [];
    if (dev.powered) {
      for (const ifc of dev.config.interfaces) {
        const { rt, l3 } = interfaceStatus(dev, ifc);
        nextRt[ifc.name] = rt;
        if (l3) nextL3.push(l3);
        const prev = prevRt[ifc.name];
        if (!prev || prev.adminDown !== rt.adminDown || prev.linkUp !== rt.linkUp || prev.protocolUp !== rt.protocolUp) {
          logInterfaceChange(k, dev, prev, rt);
          k.touch();
        } else if (prev.ipv4?.address !== rt.ipv4?.address || prev.ipv4?.mask !== rt.ipv4?.mask) {
          k.touch();
        }
      }
    }
    dev.runtime.interfaces = nextRt;

    for (const now of nextL3) {
      const before = prevL3.find((i) => i.name === now.name);
      const usable = now.up && !!now.ip;
      const wasUsable = !!before && before.up && !!before.ip;
      if (before && (wasUsable !== usable || before.ip !== now.ip || before.mask !== now.mask)) purgeArp(k, dev, now.name);
      if ((before?.up ?? false) !== now.up) changes.push({ dev, iface: now, up: now.up });
    }
    for (const gone of prevL3) {
      if (nextL3.some((i) => i.name === gone.name)) continue;
      purgeArp(k, dev, gone.name);
      if (gone.up) changes.push({ dev, iface: { ...gone, up: false }, up: false });
    }
    mem.l3 = nextL3;
    mem.localIps = new Set(nextL3.filter((i) => i.up && i.ip).map((i) => i.ip!));
  }
  return changes;
}

// ───────────────────────── routing table ─────────────────────────

interface Candidate {
  route: RouteEntry;
  /** Static exit interface / injected interface (canonical name). */
  viaInterface?: string;
  order: number;
}

function routeKey(r: { network: string; prefixLen: number }): string {
  return `${r.network}/${r.prefixLen}`;
}

function fibSort(a: FibEntry, b: FibEntry): number {
  return b.prefixLen - a.prefixLen;
}

function toFib(route: RouteEntry, iface: string, gateway: string | undefined, local: boolean): FibEntry {
  return { net: parseIpv4(route.network)!, mask: parseIpv4(route.mask)!, prefixLen: route.prefixLen, iface, gateway, local, route };
}

export function fibLookup(fib: FibEntry[], dst: number, minPrefix = 0): FibEntry | undefined {
  for (const e of fib) {
    if (e.prefixLen < minPrefix) break;
    if (((dst & e.mask) >>> 0) === e.net) return e;
  }
  return undefined;
}

function normalizeRoute(network: string, mask: string): { network: string; mask: string; prefixLen: number } | undefined {
  const n = parseIpv4(network);
  const prefixLen = maskToPrefix(mask);
  const m = parseIpv4(mask);
  if (n === null || prefixLen === null || m === null) return undefined;
  return { network: formatIpv4((n & m) >>> 0), mask: prefixToMask(prefixLen), prefixLen };
}

/** Builds `runtime.routes` and the forwarding table of one device. Returns true when the routing table changed. */
export function reconcileRoutes(k: Kernel, dev: Device): boolean {
  const mem = k.memOf(dev.id);
  const connected: FibEntry[] = [];
  const routes: RouteEntry[] = [];
  if (dev.powered) {
    for (const i of mem.l3) {
      if (!i.up || !i.ip || !i.mask) continue;
      const norm = normalizeRoute(i.ip, i.mask)!;
      const c: RouteEntry = { ...norm, source: 'connected', distance: 0, metric: 0, interface: i.name };
      const l: RouteEntry = { network: i.ip, mask: '255.255.255.255', prefixLen: 32, source: 'local', distance: 0, metric: 0, interface: i.name };
      routes.push(c, l);
      if (norm.prefixLen < 32) connected.push(toFib(c, i.name, undefined, false));
      connected.push(toFib(l, i.name, undefined, true));
    }
  }
  connected.sort(fibSort);

  const candidates: Candidate[] = [];
  let order = 0;
  if (dev.powered) {
    const cfg = dev.config;
    // `ip default-gateway` only counts on IOS while `no ip routing`; a Linux box keeps its default route when it forwards.
    if ((!cfg.ipRouting || !cfg.ios) && cfg.defaultGateway && isValidIpv4(cfg.defaultGateway)) {
      candidates.push({ route: { network: '0.0.0.0', mask: '0.0.0.0', prefixLen: 0, source: 'static', distance: 1, metric: 0, nextHop: cfg.defaultGateway }, order: order++ });
    }
    for (const s of cfg.staticRoutes) {
      const norm = normalizeRoute(s.network, s.mask);
      if (!norm) continue;
      if (s.nextHop && !isValidIpv4(s.nextHop)) continue;
      if (!s.nextHop && !s.exitInterface) continue;
      const route: RouteEntry = { ...norm, source: 'static', distance: s.distance ?? 1, metric: 0 };
      if (s.nextHop) route.nextHop = s.nextHop;
      candidates.push({ route, viaInterface: s.exitInterface, order: order++ });
    }
    for (const i of mem.l3) {
      if (!i.up) continue;
      const lease = dev.runtime.dhcpClients[i.name];
      if (lease?.state === 'bound' && lease.gateway && isValidIpv4(lease.gateway)) {
        candidates.push({ route: { network: '0.0.0.0', mask: '0.0.0.0', prefixLen: 0, source: 'dhcp', distance: DHCP_ROUTE_DISTANCE, metric: 0, nextHop: lease.gateway }, order: order++ });
      }
    }
    for (const list of Object.values(dev.runtime.injectedRoutes)) {
      for (const r of list) {
        const norm = normalizeRoute(r.network, r.mask);
        if (!norm) continue;
        const route: RouteEntry = { ...norm, source: r.source, distance: r.distance, metric: r.metric };
        if (r.nextHop) route.nextHop = r.nextHop;
        candidates.push({ route, viaInterface: r.interface, order: order++ });
      }
    }
  }

  const upIface = (name: string | undefined) => (name ? mem.l3.find((i) => i.name === name && i.up) : undefined);
  const resolve = (c: Candidate, fib: FibEntry[]): { iface: string; gateway?: string } | undefined => {
    if (c.viaInterface) {
      const i = upIface(c.viaInterface);
      return i ? { iface: i.name, gateway: c.route.nextHop } : undefined;
    }
    if (!c.route.nextHop) return undefined;
    // Recursive lookup. A next hop is never resolved through a default route nor through one of our own addresses.
    const hit = fibLookup(fib, parseIpv4(c.route.nextHop)!, 1);
    if (!hit || hit.local) return undefined;
    return { iface: hit.iface, gateway: hit.gateway ?? c.route.nextHop };
  };
  const pickWinners = (valid: Map<Candidate, { iface: string; gateway?: string }>): Candidate[] => {
    const best = new Map<string, Candidate>();
    for (const c of valid.keys()) {
      const key = routeKey(c.route);
      const cur = best.get(key);
      if (!cur || c.route.distance < cur.route.distance || (c.route.distance === cur.route.distance && (c.route.metric < cur.route.metric || (c.route.metric === cur.route.metric && c.order < cur.order)))) {
        best.set(key, c);
      }
    }
    const connectedKeys = new Set(connected.filter((e) => !e.local).map((e) => routeKey(e.route)));
    return [...best.values()].filter((c) => !connectedKeys.has(routeKey(c.route)) || c.route.distance === 0).sort((a, b) => a.order - b.order);
  };
  const buildFib = (winners: Candidate[], valid: Map<Candidate, { iface: string; gateway?: string }>): FibEntry[] => {
    const fib = [...connected];
    for (const c of winners) {
      const res = valid.get(c)!;
      fib.push(toFib(c.route, res.iface, res.gateway, false));
    }
    return fib.sort(fibSort);
  };

  // Grow the set of resolvable candidates from the connected routes (a route can never justify itself).
  let valid = new Map<Candidate, { iface: string; gateway?: string }>();
  let fib = connected;
  for (let pass = 0; pass < candidates.length + 1; pass++) {
    let added = false;
    for (const c of candidates) {
      if (valid.has(c)) continue;
      const res = resolve(c, fib);
      if (res) {
        valid.set(c, res);
        added = true;
      }
    }
    if (!added) break;
    fib = buildFib(pickWinners(valid), valid);
  }
  // Winners must still resolve against the final table (they may have leaned on a route that lost the election).
  let winners = pickWinners(valid);
  for (let pass = 0; pass < 4; pass++) {
    fib = buildFib(winners, valid);
    const recheck = new Map<Candidate, { iface: string; gateway?: string }>();
    let dropped = false;
    for (const c of valid.keys()) {
      const others = fib.filter((e) => e.route !== c.route);
      const res = resolve(c, others);
      if (res) recheck.set(c, res);
      else dropped = true;
    }
    if (!dropped) break;
    valid = recheck;
    winners = pickWinners(valid);
  }
  fib = buildFib(winners, valid);

  for (const c of winners) {
    const res = valid.get(c)!;
    const r: RouteEntry = { ...c.route, interface: res.iface };
    routes.push(r);
  }
  mem.fib = fib;
  const changed = JSON.stringify(routes) !== JSON.stringify(dev.runtime.routes);
  if (changed) {
    dev.runtime.routes = routes;
    k.emit({ type: 'table-change', time: k.now, deviceId: dev.id, table: 'route' });
  }
  return changed;
}

export function lookupRoute(k: Kernel, dev: Device, destination: string): RouteLookup | undefined {
  const n = parseIpv4(destination);
  if (n === null) return undefined;
  const hit = fibLookup(k.memOf(dev.id).fib, n);
  if (!hit) return undefined;
  return { interface: hit.iface, nextHop: hit.gateway, route: hit.route };
}

// ───────────────────────── ARP ─────────────────────────

function arpExpired(k: Kernel, e: ArpEntry): boolean {
  return k.now - e.learnedAt >= k.state.options.arpTimeoutMs;
}

export function arpLookup(k: Kernel, dev: Device, iface: string, ip: string): ArpEntry | undefined {
  const e = dev.runtime.arpTable.find((x) => x.ip === ip && x.interface === iface);
  return e && !arpExpired(k, e) ? e : undefined;
}

function arpChanged(k: Kernel, dev: Device): void {
  k.emit({ type: 'table-change', time: k.now, deviceId: dev.id, table: 'arp' });
}

function purgeArp(k: Kernel, dev: Device, iface: string): void {
  const before = dev.runtime.arpTable.length;
  dev.runtime.arpTable = dev.runtime.arpTable.filter((e) => e.interface !== iface);
  if (before !== dev.runtime.arpTable.length) arpChanged(k, dev);
}

export function sweepArp(k: Kernel): number | undefined {
  let next: number | undefined;
  for (const dev of Object.values(k.state.devices)) {
    if (dev.runtime.arpTable.length === 0) continue;
    const kept = dev.runtime.arpTable.filter((e) => !arpExpired(k, e));
    if (kept.length !== dev.runtime.arpTable.length) {
      dev.runtime.arpTable = kept;
      arpChanged(k, dev);
    }
    for (const e of kept) {
      const at = e.learnedAt + k.state.options.arpTimeoutMs;
      if (next === undefined || at < next) next = at;
    }
  }
  return next;
}

function arpLearn(k: Kernel, dev: Device, iface: L3If, ip: string, mac: string): void {
  const e = dev.runtime.arpTable.find((x) => x.ip === ip && x.interface === iface.name);
  if (e) {
    if (e.mac !== mac) {
      e.mac = mac;
      arpChanged(k, dev);
    }
    e.learnedAt = k.now;
  } else {
    dev.runtime.arpTable.push({ ip, mac, interface: iface.name, learnedAt: k.now });
    k.ensureTick('arp', k.now + k.state.options.arpTimeoutMs);
    arpChanged(k, dev);
  }
  const mem = k.memOf(dev.id);
  const key = `${iface.name}|${ip}`;
  const pending = mem.arpPending.get(key);
  if (pending) {
    pending.cancel?.();
    mem.arpPending.delete(key);
    for (const q of pending.queue) {
      l2Output(k, dev, iface, ipFrame(iface, mac, q.packet, q.traceId));
    }
  }
}

/**
 * Proxy ARP (on by default on IOS routers): answer for an address of ANOTHER network we have a specific route to.
 * This is what makes exit-interface-only static routes work on Ethernet, and what hides a too-short host mask.
 */
function proxyArpAnswers(k: Kernel, dev: Device, iface: L3If, arp: ArpPacket): boolean {
  if (!dev.config.ios || !dev.config.ipRouting || !iface.ip || !iface.mask) return false;
  const sender = parseIpv4(arp.senderIp);
  const target = parseIpv4(arp.targetIp);
  if (sender === null || target === null || sender === 0) return false;
  if (((sender & iface.maskNum!) >>> 0) !== ((iface.ipNum! & iface.maskNum!) >>> 0)) return false;
  const hit = fibLookup(k.memOf(dev.id).fib, target);
  return !!hit && !hit.local && hit.prefixLen > 0 && hit.iface !== iface.name;
}

function arpInput(k: Kernel, dev: Device, iface: L3If, arp: ArpPacket, frame: EthFrame): void {
  if (!iface.ip) return;
  if (arp.senderIp === iface.ip && arp.senderMac !== iface.mac) {
    if (dev.config.ios) k.log(dev, 4, 'IP', 'DUPADDR', `Duplicate address ${iface.ip} on ${iface.name}, sourced by ${arp.senderMac}`);
    else k.log(dev, 4, 'kernel', 'DUPADDR', `IPv4: ${iface.name}: duplicate address ${iface.ip} detected, used by ${arp.senderMac}`);
    return;
  }
  const forMe = arp.targetIp === iface.ip;
  const known = dev.runtime.arpTable.some((e) => e.ip === arp.senderIp && e.interface === iface.name);
  if (arp.senderIp !== '0.0.0.0' && (forMe || known)) arpLearn(k, dev, iface, arp.senderIp, arp.senderMac);
  if (!forMe && arp.op === 'request' && proxyArpAnswers(k, dev, iface, arp)) {
    arpLearn(k, dev, iface, arp.senderIp, arp.senderMac);
    const proxied: EthFrame = {
      id: 0,
      traceId: frame.traceId,
      srcMac: iface.mac,
      dstMac: arp.senderMac,
      ethertype: 'arp',
      arp: { op: 'reply', senderMac: iface.mac, senderIp: arp.targetIp, targetMac: arp.senderMac, targetIp: arp.senderIp },
      hops: 0,
    };
    if (frame.background) proxied.background = true;
    l2Output(k, dev, iface, proxied);
    return;
  }
  if (!forMe) {
    if (arp.op === 'request') k.drop(dev, iface.port, 'not-for-me', `ARP request for ${arp.targetIp}, not an address of this interface`, frame, true);
    return;
  }
  if (arp.op !== 'request') return;
  const reply: EthFrame = {
    id: 0,
    traceId: frame.traceId,
    srcMac: iface.mac,
    dstMac: arp.senderMac,
    ethertype: 'arp',
    arp: { op: 'reply', senderMac: iface.mac, senderIp: iface.ip, targetMac: arp.senderMac, targetIp: arp.senderIp },
    hops: 0,
  };
  if (frame.background) reply.background = true;
  l2Output(k, dev, iface, reply);
}

function arpQueue(k: Kernel, dev: Device, iface: L3If, ip: string, q: QueuedPacket): void {
  const mem = k.memOf(dev.id);
  const key = `${iface.name}|${ip}`;
  const pending = mem.arpPending.get(key);
  if (pending) {
    if (pending.queue.length < ARP_QUEUE_LIMIT) pending.queue.push(q);
    else k.drop(dev, iface.port, 'arp-failed', `ARP queue for ${ip} is full`, ipFrame(iface, ZERO_MAC, q.packet, q.traceId));
    if (!q.packet.background) pending.background = false;
    return;
  }
  mem.arpPending.set(key, { iface: iface.name, ip, tries: 0, queue: [q], traceId: q.traceId, background: !!q.packet.background });
  arpTry(k, dev.id, key);
}

function arpTry(k: Kernel, deviceId: string, key: string): void {
  const dev = k.state.devices[deviceId];
  if (!dev?.powered) return;
  const mem = k.memOf(deviceId);
  const pending = mem.arpPending.get(key);
  if (!pending) return;
  const iface = mem.l3.find((i) => i.name === pending.iface);
  if (!iface?.up || !iface.ip || pending.tries >= ARP_MAX_TRIES) {
    mem.arpPending.delete(key);
    arpFailed(k, dev, iface, pending);
    return;
  }
  pending.tries++;
  const request: EthFrame = {
    id: 0,
    traceId: pending.traceId,
    srcMac: iface.mac,
    dstMac: BROADCAST_MAC,
    ethertype: 'arp',
    arp: { op: 'request', senderMac: iface.mac, senderIp: iface.ip, targetMac: ZERO_MAC, targetIp: pending.ip },
    hops: 0,
  };
  if (pending.background) request.background = true;
  pending.cancel = k.schedule(ARP_RETRY_MS, () => arpTry(k, deviceId, key), !pending.background);
  l2Output(k, dev, iface, request);
}

function arpFailed(k: Kernel, dev: Device, iface: L3If | undefined, pending: ArpPending): void {
  for (const q of pending.queue) {
    const pseudo = ipFrame(iface ?? { name: pending.iface, kind: 'physical', mac: ZERO_MAC, up: false }, ZERO_MAC, q.packet, q.traceId);
    k.drop(dev, iface?.port, 'arp-failed', `no ARP reply from ${pending.ip} on ${pending.iface}`, pseudo);
    if (q.origin === 'local') {
      socketError(k, dev, quoteOriginal(q.packet), 'dest-unreachable', 'host', iface?.ip ?? q.packet.src);
    } else {
      const inIf = q.inInterface ? k.memOf(dev.id).l3.find((i) => i.name === q.inInterface) : undefined;
      sendIcmpError(k, dev, inIf, q.packet, 'dest-unreachable', 'host', q.traceId);
    }
  }
}

// ───────────────────────── frames in and out of L3 interfaces ─────────────────────────

function ipFrame(iface: Pick<L3If, 'mac'> & Partial<L3If>, dstMac: string, packet: Ipv4Packet, traceId: number): EthFrame {
  const frame: EthFrame = { id: 0, traceId, srcMac: iface.mac || ZERO_MAC, dstMac, ethertype: 'ipv4', ip: packet, hops: 0 };
  if (packet.background) frame.background = true;
  return frame;
}

/** Hands a frame built by an L3 interface to layer 2 (a wire for routed ports, the bridge for SVIs). */
function l2Output(k: Kernel, dev: Device, iface: L3If, frame: EthFrame): void {
  if (iface.kind === 'svi' && iface.sviVlan !== undefined) {
    bridgeForward(k, dev, iface.sviVlan, frame, null);
    return;
  }
  if (!iface.port) return;
  transmit(k, dev, iface.port, iface.tag !== undefined ? { ...frame, vlan: iface.tag } : frame);
}

/** A frame arrived on a routed physical port: pick the (sub)interface that owns its VLAN tag. */
export function routedPortInput(k: Kernel, dev: Device, ifc: InterfaceConfig, frame: EthFrame): void {
  const l3 = k.memOf(dev.id).l3;
  let target: L3If | undefined;
  if (frame.vlan !== undefined) {
    target = l3.find((i) => i.kind === 'subinterface' && i.port === ifc.name && (i.tag === frame.vlan || i.nativeVlan === frame.vlan));
    if (!target) {
      k.drop(dev, ifc.name, 'vlan-mismatch', `tagged frame for VLAN ${frame.vlan}, but ${ifc.name} has no subinterface for it`, frame);
      return;
    }
  } else {
    target = l3.find((i) => i.kind === 'subinterface' && i.port === ifc.name && i.nativeVlan !== undefined) ?? l3.find((i) => i.name === ifc.name);
    if (!target) return;
  }
  if (!target.up) {
    k.drop(dev, ifc.name, 'link-down', `${target.name} is down`, frame);
    return;
  }
  if (frame.vlan !== undefined) {
    const copy: EthFrame = { ...frame };
    delete copy.vlan;
    l3Input(k, dev, target, copy);
  } else {
    l3Input(k, dev, target, frame);
  }
}

/** A frame reached an L3 interface (routed port, subinterface or SVI). */
export function l3Input(k: Kernel, dev: Device, iface: L3If, frame: EthFrame): void {
  if (!iface.up) return;
  if (frame.dstMac !== iface.mac && !isMulticastMac(frame.dstMac)) {
    k.drop(dev, iface.port, 'not-for-me', `destination MAC ${frame.dstMac} is not ${iface.name}`, frame, true);
    return;
  }
  if (frame.ethertype === 'arp' && frame.arp) arpInput(k, dev, iface, frame.arp, frame);
  else if (frame.ip) ipInput(k, dev, iface, frame.ip, frame);
}

// ───────────────────────── hooks ─────────────────────────

function runHooks(k: Kernel, hc: PacketHookContext, carrier: EthFrame | undefined): Ipv4Packet | null {
  const list = k.hooks[hc.stage];
  if (list.length === 0) return hc.packet;
  let ctx = hc;
  for (const hook of list) {
    const verdict: HookVerdict = hook(k.ctx, ctx);
    if (!verdict || verdict.action === 'pass') continue;
    if (verdict.action === 'rewrite') {
      ctx = { ...ctx, packet: verdict.packet };
      continue;
    }
    if (verdict.action === 'consume') return null;
    hookDrop(k, ctx, verdict.reason, verdict.detail, verdict.respond ?? 'none', carrier);
    return null;
  }
  return ctx.packet;
}

function hookDrop(k: Kernel, hc: PacketHookContext, reason: DropReason, detail: string, respond: string, carrier: EthFrame | undefined): void {
  const mem = k.memOf(hc.device.id);
  const inIf = hc.inInterface ? mem.l3.find((i) => i.name === hc.inInterface) : undefined;
  const outIf = hc.outInterface ? mem.l3.find((i) => i.name === hc.outInterface) : undefined;
  const frame = carrier ?? ipFrame(outIf ?? { mac: ZERO_MAC }, ZERO_MAC, hc.packet, hc.traceId);
  k.drop(hc.device, (inIf ?? outIf)?.port, reason, detail, frame);
  if (respond === 'none' || hc.origin === 'local') return; // local senders are told through SendResult
  if (respond === 'tcp-reset') {
    const seg = hc.packet.payload;
    if (seg.kind !== 'tcp' || seg.flags.rst) return;
    ipSend(
      k,
      hc.device,
      {
        src: hc.packet.dst,
        dst: hc.packet.src,
        protocol: 'tcp',
        payload: { kind: 'tcp', srcPort: seg.dstPort, dstPort: seg.srcPort, flags: { rst: true, ack: true }, seq: 0, ack: seg.seq + 1 },
      },
      { traceId: hc.traceId },
    );
    return;
  }
  sendIcmpError(k, hc.device, inIf, hc.packet, 'dest-unreachable', respond.slice(5) as IcmpUnreachableCode, hc.traceId);
}

// ───────────────────────── IPv4 input / forward ─────────────────────────

function isBroadcastFor(iface: L3If | undefined, dst: string): boolean {
  if (dst === '255.255.255.255') return true;
  return !!iface?.ip && !!iface.mask && maskToPrefix(iface.mask)! < 31 && dst === broadcastAddress(iface.ip, iface.mask);
}

function ipInput(k: Kernel, dev: Device, iface: L3If, incoming: Ipv4Packet, frame: EthFrame): void {
  const traceId = frame.traceId;
  let packet = runHooks(k, { stage: 'ingress', device: dev, packet: incoming, inInterface: iface.name, origin: 'remote', traceId }, frame);
  if (!packet) return;
  const mem = k.memOf(dev.id);
  const broadcast = isBroadcastFor(iface, packet.dst);
  const local = broadcast || isMulticastIp(packet.dst) || mem.localIps.has(packet.dst) || isLoopbackIp(packet.dst);
  if (local) {
    packet = runHooks(k, { stage: 'local-in', device: dev, packet, inInterface: iface.name, origin: 'remote', traceId }, frame);
    if (packet) deliverLocal(k, dev, iface, packet, frame, broadcast, traceId);
    return;
  }
  const payload = packet.payload;
  if (payload.kind === 'udp' && mem.udp.get(payload.dstPort)?.acceptAny && frame.dstMac === iface.mac) {
    // e.g. a DHCP client that is offered an address it does not own yet
    deliverLocal(k, dev, iface, packet, frame, false, traceId);
    return;
  }
  if (!dev.config.ipRouting) {
    k.drop(dev, iface.port, 'not-for-me', `${packet.dst} is not an address of this device and IP routing is off`, frame);
    return;
  }
  forward(k, dev, iface, packet, frame);
}

function forward(k: Kernel, dev: Device, inIf: L3If, packet: Ipv4Packet, frame: EthFrame): void {
  const traceId = frame.traceId;
  if (isMulticastMac(frame.dstMac)) {
    k.drop(dev, inIf.port, 'not-for-me', 'layer-2 broadcast/multicast frames are not routed', frame, true);
    return;
  }
  const mem = k.memOf(dev.id);
  const hit = fibLookup(mem.fib, parseIpv4(packet.dst) ?? 0);
  const outIf = hit ? mem.l3.find((i) => i.name === hit.iface) : undefined;
  if (!hit || !outIf) {
    k.drop(dev, inIf.port, 'no-route', `no route to ${packet.dst} in the routing table`, frame);
    sendIcmpError(k, dev, inIf, packet, 'dest-unreachable', 'net', traceId);
    return;
  }
  if (isBroadcastFor(outIf, packet.dst)) {
    k.drop(dev, inIf.port, 'no-route', `directed broadcast to ${packet.dst} is not forwarded`, frame);
    return;
  }
  // The route lookup comes first, as on real routers: an unroutable packet is "unreachable" even with TTL 1.
  if (packet.ttl <= 1) {
    k.drop(dev, inIf.port, 'ttl-expired', `TTL expired in transit (packet from ${packet.src} to ${packet.dst})`, frame);
    sendIcmpError(k, dev, inIf, packet, 'time-exceeded', undefined, traceId);
    return;
  }
  const nextHop = hit.gateway ?? packet.dst;
  let out = runHooks(k, { stage: 'forward', device: dev, packet, inInterface: inIf.name, outInterface: outIf.name, nextHop, origin: 'remote', traceId }, frame);
  if (!out) return;
  out = { ...out, ttl: out.ttl - 1 };
  out = runHooks(k, { stage: 'egress', device: dev, packet: out, inInterface: inIf.name, outInterface: outIf.name, nextHop, origin: 'remote', traceId }, frame);
  if (!out) return;
  l3Transmit(k, dev, outIf, hit.gateway ?? out.dst, { packet: out, origin: 'remote', inInterface: inIf.name, traceId }, undefined);
}

/** Last L3 step: find the destination MAC (broadcast, multicast, ARP cache or ARP resolution) and send. */
function l3Transmit(k: Kernel, dev: Device, outIf: L3If, nextHop: string, q: QueuedPacket, forcedMac: string | undefined): void {
  const packet = q.packet;
  let dstMac = forcedMac;
  if (!dstMac) {
    if (isBroadcastFor(outIf, packet.dst)) dstMac = BROADCAST_MAC;
    else if (isMulticastIp(packet.dst)) dstMac = multicastMac(packet.dst);
  }
  if (outIf.kind === 'loopback') {
    k.drop(dev, undefined, 'no-route', `${packet.dst} is behind ${outIf.name}: nothing answers there`, ipFrame(outIf, ZERO_MAC, packet, q.traceId));
    return;
  }
  if (dstMac) {
    l2Output(k, dev, outIf, ipFrame(outIf, dstMac, packet, q.traceId));
    return;
  }
  const entry = arpLookup(k, dev, outIf.name, nextHop);
  if (entry) {
    l2Output(k, dev, outIf, ipFrame(outIf, entry.mac, packet, q.traceId));
    return;
  }
  if (!outIf.ip) {
    arpFailed(k, dev, outIf, { iface: outIf.name, ip: nextHop, tries: 0, queue: [q], traceId: q.traceId, background: !!packet.background });
    return;
  }
  arpQueue(k, dev, outIf, nextHop, q);
}

// ───────────────────────── local stack ─────────────────────────

/**
 * Sends an IP packet generated by the device itself. Synchronous failures (no route, filtered…) are returned;
 * later ones (ARP failure, ICMP errors) reach the socket that owns the packet.
 */
export function ipSend(k: Kernel, dev: Device, spec: IpSendSpec, opts: SendOptions = {}): SendResult {
  if (!dev.powered) return { ok: false, error: 'device-off' };
  const mem = k.memOf(dev.id);
  const traceId = opts.traceId ?? k.newTraceId();
  const base: Ipv4Packet = {
    src: spec.src ?? '0.0.0.0',
    dst: spec.dst,
    ttl: spec.ttl ?? defaultTtl(dev),
    protocol: spec.protocol,
    ident: k.nextIpId(),
    payload: spec.payload,
    originDevice: dev.id,
  };
  if (opts.background) base.background = true;

  if (!opts.outInterface && (isLoopbackIp(spec.dst) || mem.localIps.has(spec.dst))) {
    const packet: Ipv4Packet = { ...base, src: spec.src ?? spec.dst };
    const id = dev.id;
    k.schedule(
      0,
      () => {
        const target = k.state.devices[id];
        if (target?.powered) deliverLocal(k, target, undefined, packet, undefined, false, traceId);
      },
      !opts.background,
    );
    return { ok: true };
  }

  const route = (dst: string): { outIf: L3If; gateway?: string } | SendResult => {
    if (opts.outInterface) {
      const forced = mem.l3.find((i) => i.name === opts.outInterface);
      if (!forced?.up) return { ok: false, error: 'interface-down' };
      return { outIf: forced };
    }
    const n = parseIpv4(dst);
    const hit = n === null ? undefined : fibLookup(mem.fib, n);
    const found = hit ? mem.l3.find((i) => i.name === hit.iface) : undefined;
    if (!hit || !found) return { ok: false, error: 'no-route' };
    return { outIf: found, gateway: hit.gateway };
  };

  let path = route(spec.dst);
  if ('ok' in path) return path;
  let packet: Ipv4Packet | null = { ...base, src: spec.src ?? path.outIf.ip ?? '0.0.0.0' };
  packet = runHooks(k, { stage: 'local-out', device: dev, packet, origin: 'local', traceId }, undefined);
  if (!packet) return { ok: false, error: 'filtered' };
  if (packet.dst !== spec.dst) {
    path = route(packet.dst);
    if ('ok' in path) return path;
  }
  const nextHop = path.gateway ?? packet.dst;
  packet = runHooks(k, { stage: 'egress', device: dev, packet, outInterface: path.outIf.name, nextHop, origin: 'local', traceId }, undefined);
  if (!packet) return { ok: false, error: 'filtered' };
  l3Transmit(k, dev, path.outIf, path.gateway ?? packet.dst, { packet, origin: 'local', traceId }, opts.dstMac);
  return { ok: true };
}

function deliverLocal(k: Kernel, dev: Device, iface: L3If | undefined, packet: Ipv4Packet, frame: EthFrame | undefined, broadcast: boolean, traceId: number): void {
  switch (packet.protocol) {
    case 'icmp':
      if (packet.payload.kind === 'icmp') icmpInput(k, dev, iface, packet, packet.payload, broadcast, traceId);
      return;
    case 'udp':
      udpInput(k, dev, iface, packet, frame, broadcast, traceId);
      return;
    case 'tcp':
      tcpInput(k, dev, iface, packet, frame, traceId);
      return;
    default: {
      const handler = k.memOf(dev.id).ipHandlers.get(packet.protocol);
      if (handler) handler.handler({ device: dev, packet, inInterface: iface?.name ?? 'lo', srcMac: frame?.srcMac, traceId });
    }
  }
}

// ───────────────────────── ICMP ─────────────────────────

function icmpInput(k: Kernel, dev: Device, iface: L3If | undefined, packet: Ipv4Packet, msg: IcmpMessage, broadcast: boolean, traceId: number): void {
  const mem = k.memOf(dev.id);
  switch (msg.type) {
    case 'echo-request': {
      const reply: IcmpMessage = { kind: 'icmp', type: 'echo-reply', id: msg.id, seq: msg.seq, dataBytes: msg.dataBytes };
      const src = broadcast || isMulticastIp(packet.dst) ? iface?.ip : packet.dst;
      ipSend(k, dev, { src, dst: packet.src, protocol: 'icmp', payload: reply }, { traceId, background: packet.background });
      return;
    }
    case 'echo-reply':
      if (msg.id !== undefined) mem.icmpWaiters.get(msg.id)?.onReply(msg.seq ?? 0, packet.src, packet.ttl);
      return;
    default:
      if (msg.original) socketError(k, dev, msg.original, msg.type, msg.code, packet.src);
  }
}

/** Routes an ICMP error (or a local failure that looks like one) to the socket that sent the offending packet. */
export function socketError(k: Kernel, dev: Device, original: IcmpOriginal, type: IcmpType, code: IcmpUnreachableCode | undefined, from: string): void {
  const mem = k.memOf(dev.id);
  const err = { type, code, from, original };
  if (original.protocol === 'icmp') {
    if (original.icmpId !== undefined) mem.icmpWaiters.get(original.icmpId)?.onError(original.icmpSeq ?? 0, err);
  } else if (original.protocol === 'udp') {
    if (original.srcPort !== undefined) mem.udp.get(original.srcPort)?.onError?.(err);
  } else if (original.protocol === 'tcp') {
    if (original.srcPort !== undefined) mem.tcpClients.get(original.srcPort)?.onError(err);
  }
}

/** Sends an ICMP error about `offending` back to its source (through normal routing: no route back, no error). */
export function sendIcmpError(
  k: Kernel,
  dev: Device,
  inIf: L3If | undefined,
  offending: Ipv4Packet,
  type: 'dest-unreachable' | 'time-exceeded',
  code: IcmpUnreachableCode | undefined,
  traceId: number,
): void {
  if (isIcmpError(offending)) return;
  if (offending.src === '0.0.0.0' || offending.src === '255.255.255.255' || isMulticastIp(offending.src)) return;
  if (isMulticastIp(offending.dst) || isBroadcastFor(inIf, offending.dst)) return;
  const payload: IcmpMessage = { kind: 'icmp', type, original: quoteOriginal(offending) };
  if (code) payload.code = code;
  ipSend(k, dev, { src: inIf?.ip, dst: offending.src, protocol: 'icmp', payload }, { traceId, background: offending.background });
}
