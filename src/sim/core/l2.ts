/**
 * Layer 2: VLAN classification, MAC learning/aging, flooding, port security, loop containment and the
 * protections that need to look at the neighbour (BPDU guard, CDP-style mismatch warnings).
 *
 * `ingressVlan` / `egressTag` are the ONLY place where access/trunk semantics live: both the forwarding path and
 * the spanning-tree graph use them, so a misconfiguration behaves the same way everywhere.
 */
import { formatMacCisco, isMulticastMac } from '@/lib/mac';
import type { DropReason } from '../api';
import type { Device, InterfaceConfig, MacTableEntry, PortRuntime, StpPortState } from '../types';
import type { Kernel } from './kernel';
import { findInterface, transmit } from './l1';
import { l3Input, routedPortInput } from './l3';
import { shortInterfaceName } from './names';
import type { EthFrame } from './packets';

/** A switch that floods more than this many frames within FLOOD_WINDOW_MS starts discarding (storm containment). */
export const FLOOD_LIMIT = 300;
export const FLOOD_WINDOW_MS = 100;
/** MAC moves between ports within this window count as flapping; the third one is logged. */
export const FLAP_WINDOW_MS = 1000;
export const FLAP_THRESHOLD = 3;
export const CDP_WARN_INTERVAL_MS = 60_000;

// ───────────────────────── VLAN semantics ─────────────────────────

export function vlanExists(dev: Device, vlan: number): boolean {
  return dev.config.vlans.some((v) => v.id === vlan);
}

function trunkAllows(ifc: InterfaceConfig, vlan: number): boolean {
  const allowed = ifc.switchport!.trunkAllowedVlans;
  return allowed === 'all' || allowed.includes(vlan);
}

/** VLAN that untagged frames belong to on this port (access VLAN or trunk native VLAN). */
export function untaggedVlan(ifc: InterfaceConfig): number {
  const sp = ifc.switchport!;
  return sp.mode === 'access' ? sp.accessVlan : sp.trunkNativeVlan;
}

/** VLANs the port is active in (exist in the VLAN database and are carried by the port). */
export function portVlans(dev: Device, ifc: InterfaceConfig): number[] {
  const sp = ifc.switchport;
  if (!sp) return [];
  if (sp.mode === 'access') return vlanExists(dev, sp.accessVlan) ? [sp.accessVlan] : [];
  return dev.config.vlans.map((v) => v.id).filter((id) => trunkAllows(ifc, id));
}

export type IngressResult = { vlan: number } | { reason: DropReason; detail: string };

/** Classifies a received frame into a VLAN, or says why the port refuses it. */
export function ingressVlan(dev: Device, ifc: InterfaceConfig, tag: number | undefined): IngressResult {
  const sp = ifc.switchport!;
  if (sp.mode === 'access') {
    if (tag !== undefined) return { reason: 'vlan-mismatch', detail: `802.1Q-tagged frame (VLAN ${tag}) received on an access port` };
    if (!vlanExists(dev, sp.accessVlan)) return { reason: 'vlan-mismatch', detail: `access VLAN ${sp.accessVlan} does not exist: the port is inactive` };
    return { vlan: sp.accessVlan };
  }
  const vlan = tag ?? sp.trunkNativeVlan;
  if (!trunkAllows(ifc, vlan)) return { reason: 'vlan-not-allowed', detail: `VLAN ${vlan} is not in the allowed list of the trunk` };
  if (!vlanExists(dev, vlan)) return { reason: 'vlan-mismatch', detail: `VLAN ${vlan} does not exist on this switch` };
  return { vlan };
}

/** How a frame of `vlan` leaves the port: `{}` untagged, `{ tag }` tagged, or null when the port does not carry it. */
export function egressTag(dev: Device, ifc: InterfaceConfig, vlan: number): { tag?: number } | null {
  const sp = ifc.switchport!;
  if (!vlanExists(dev, vlan)) return null;
  if (sp.mode === 'access') return sp.accessVlan === vlan ? {} : null;
  if (!trunkAllows(ifc, vlan)) return null;
  return vlan === sp.trunkNativeVlan ? {} : { tag: vlan };
}

export function stpStateOf(dev: Device, rt: PortRuntime, vlan: number): StpPortState {
  if (!dev.config.stp.enabled) return 'forwarding';
  return rt.stp?.[vlan]?.state ?? 'blocking';
}

// ───────────────────────── MAC table ─────────────────────────

function isExpired(k: Kernel, e: MacTableEntry): boolean {
  return e.type === 'dynamic' && k.now - e.learnedAt >= k.state.options.macAgingMs;
}

export function lookupMac(k: Kernel, dev: Device, vlan: number, mac: string): MacTableEntry | undefined {
  const e = dev.runtime.macTable.find((x) => x.vlan === vlan && x.mac === mac);
  return e && !isExpired(k, e) ? e : undefined;
}

function macChanged(k: Kernel, dev: Device): void {
  k.emit({ type: 'table-change', time: k.now, deviceId: dev.id, table: 'mac' });
}

function learn(k: Kernel, dev: Device, vlan: number, mac: string, port: string): void {
  if (isMulticastMac(mac)) return;
  const table = dev.runtime.macTable;
  const existing = table.find((x) => x.vlan === vlan && x.mac === mac);
  if (!existing) {
    table.push({ vlan, mac, port, type: 'dynamic', learnedAt: k.now });
    k.ensureTick('mac', k.now + k.state.options.macAgingMs);
    macChanged(k, dev);
    return;
  }
  if (existing.type !== 'dynamic') return;
  if (existing.port !== port) {
    if (!isExpired(k, existing)) noteFlap(k, dev, vlan, mac, existing.port, port);
    existing.port = port;
    macChanged(k, dev);
  }
  existing.learnedAt = k.now;
}

function noteFlap(k: Kernel, dev: Device, vlan: number, mac: string, from: string, to: string): void {
  const mem = k.memOf(dev.id);
  const key = `${vlan}|${mac}`;
  let rec = mem.flaps.get(key);
  if (!rec || k.now - rec.since > FLAP_WINDOW_MS) {
    rec = { count: 0, since: k.now };
    mem.flaps.set(key, rec);
  }
  rec.count++;
  if (rec.count >= FLAP_THRESHOLD && (rec.loggedAt === undefined || k.now - rec.loggedAt >= FLAP_WINDOW_MS)) {
    rec.loggedAt = k.now;
    k.log(dev, 4, 'SW_MATM', 'MACFLAP_NOTIF', `Host ${formatMacCisco(mac)} in vlan ${vlan} is flapping between port ${shortInterfaceName(from)} and port ${shortInterfaceName(to)}`);
  }
}

/** Removes the dynamic entries that point to a port (carrier lost, port reconfigured). */
export function flushPortMacs(k: Kernel, dev: Device, port: string): void {
  const before = dev.runtime.macTable.length;
  dev.runtime.macTable = dev.runtime.macTable.filter((e) => !(e.port === port && e.type === 'dynamic'));
  if (dev.runtime.macTable.length !== before) macChanged(k, dev);
}

/** Removes dynamic entries, optionally only those of one VLAN (`clear mac address-table dynamic`, STP topology change). */
export function flushDynamicMacs(k: Kernel, dev: Device, vlan?: number): void {
  const before = dev.runtime.macTable.length;
  dev.runtime.macTable = dev.runtime.macTable.filter((e) => e.type !== 'dynamic' || (vlan !== undefined && e.vlan !== vlan));
  if (dev.runtime.macTable.length !== before) macChanged(k, dev);
}

/** Aging sweep. Returns the next instant an entry can expire, if any. */
export function sweepMacs(k: Kernel): number | undefined {
  let next: number | undefined;
  for (const dev of Object.values(k.state.devices)) {
    const table = dev.runtime.macTable;
    if (table.length === 0) continue;
    const kept = table.filter((e) => !isExpired(k, e));
    if (kept.length !== table.length) {
      dev.runtime.macTable = kept;
      macChanged(k, dev);
    }
    for (const e of kept) {
      if (e.type !== 'dynamic') continue;
      const at = e.learnedAt + k.state.options.macAgingMs;
      if (next === undefined || at < next) next = at;
    }
  }
  return next;
}

/**
 * Brings the non-dynamic part of the MAC table in line with configuration (static entries, port-security
 * addresses) and drops dynamic entries that no longer make sense (VLAN deleted, port moved to another VLAN…).
 */
export function syncMacTable(k: Kernel, dev: Device): void {
  if (dev.kind !== 'switch' && dev.runtime.macTable.length === 0) return;
  const wanted: MacTableEntry[] = [];
  const add = (vlan: number, mac: string, port: string, type: 'static' | 'sticky') => {
    if (wanted.some((w) => w.vlan === vlan && w.mac === mac)) return;
    const old = dev.runtime.macTable.find((e) => e.vlan === vlan && e.mac === mac && e.port === port && e.type === type);
    wanted.push({ vlan, mac, port, type, learnedAt: old?.learnedAt ?? k.now });
  };
  for (const s of dev.config.staticMacs ?? []) add(s.vlan, s.mac.toLowerCase(), s.port, 'static');
  for (const ifc of dev.config.interfaces) {
    const sp = ifc.switchport;
    const rt = dev.runtime.ports[ifc.name];
    if (!sp || !rt) continue;
    const ps = sp.portSecurity;
    if (!ps?.enabled) {
      if (rt.secureMacs || rt.securityViolations !== undefined) {
        delete rt.secureMacs;
        delete rt.securityViolations;
        k.touch();
      }
      continue;
    }
    const vlan = untaggedVlan(ifc);
    for (const mac of ps.macs) add(vlan, mac.toLowerCase(), ifc.name, ps.sticky ? 'sticky' : 'static');
    for (const mac of rt.secureMacs ?? []) add(vlan, mac, ifc.name, 'static');
  }
  const dynamic = dev.runtime.macTable.filter((e) => {
    if (e.type !== 'dynamic') return false;
    if (wanted.some((w) => w.vlan === e.vlan && w.mac === e.mac)) return false;
    const ifc = findInterface(dev, e.port);
    const rt = dev.runtime.ports[e.port];
    return !!ifc?.switchport && !!rt?.linkUp && egressTag(dev, ifc, e.vlan) !== null;
  });
  const next = [...wanted, ...dynamic];
  const same =
    next.length === dev.runtime.macTable.length &&
    next.every((e) => dev.runtime.macTable.some((o) => o.vlan === e.vlan && o.mac === e.mac && o.port === e.port && o.type === e.type));
  if (!same) {
    dev.runtime.macTable = next;
    macChanged(k, dev);
  }
}

// ───────────────────────── port security ─────────────────────────

function errDisable(k: Kernel, dev: Device, port: string, cause: string): void {
  const rt = dev.runtime.ports[port];
  if (!rt || rt.errDisabled) return;
  rt.errDisabled = cause;
  const short = shortInterfaceName(port);
  k.log(dev, 4, 'PM', 'ERR_DISABLE', `${cause} error detected on ${short}, putting ${short} in err-disable state`);
  k.emit({ type: 'port-state', time: k.now, at: { deviceId: dev.id, port }, what: 'err-disabled' });
  k.requestReconcile();
}

/** Returns true when the frame may enter; false when port security rejected it (drop already reported). */
function portSecurityAdmits(k: Kernel, dev: Device, ifc: InterfaceConfig, rt: PortRuntime, vlan: number, frame: EthFrame): boolean {
  const ps = ifc.switchport?.portSecurity;
  if (!ps?.enabled) return true;
  const mac = frame.srcMac;
  const configured = ps.macs.map((m) => m.toLowerCase());
  const learned = rt.secureMacs ?? [];
  if (configured.includes(mac) || learned.includes(mac)) return true;

  // An address already secured on another port of the same VLAN is a violation here.
  const securedElsewhere = dev.config.interfaces.some((other) => {
    if (other.name === ifc.name || !other.switchport?.portSecurity?.enabled || untaggedVlan(other) !== vlan) return false;
    const otherRt = dev.runtime.ports[other.name];
    return other.switchport.portSecurity.macs.some((m) => m.toLowerCase() === mac) || !!otherRt?.secureMacs?.includes(mac);
  });
  if (!securedElsewhere && configured.length + learned.length < Math.max(1, ps.maximum)) {
    if (ps.sticky) ps.macs.push(mac);
    else rt.secureMacs = [...learned, mac];
    const table = dev.runtime.macTable.filter((e) => !(e.vlan === vlan && e.mac === mac));
    table.push({ vlan, mac, port: ifc.name, type: ps.sticky ? 'sticky' : 'static', learnedAt: k.now });
    dev.runtime.macTable = table;
    macChanged(k, dev);
    return true;
  }

  const detail = `port security violation: ${formatMacCisco(mac)} is not an allowed address on ${ifc.name} (${ps.violation})`;
  if (ps.violation !== 'protect') {
    rt.securityViolations = (rt.securityViolations ?? 0) + 1;
    k.log(dev, 2, 'PORT_SECURITY', 'PSECURE_VIOLATION', `Security violation occurred, caused by MAC address ${formatMacCisco(mac)} on port ${ifc.name}.`);
  }
  k.drop(dev, ifc.name, 'port-security', detail, frame);
  if (ps.violation === 'shutdown') errDisable(k, dev, ifc.name, 'psecure-violation');
  return false;
}

// ───────────────────────── forwarding ─────────────────────────

/** Entry point for every frame that arrives on a physical port. */
export function portInput(k: Kernel, dev: Device, port: string, frame: EthFrame): void {
  const ifc = findInterface(dev, port);
  if (!ifc) return;
  if (ifc.switchport) switchInput(k, dev, ifc, frame);
  else routedPortInput(k, dev, ifc, frame);
}

function switchInput(k: Kernel, dev: Device, ifc: InterfaceConfig, frame: EthFrame): void {
  const rt = dev.runtime.ports[ifc.name];
  if (!rt) return;
  const cls = ingressVlan(dev, ifc, frame.vlan);
  if ('reason' in cls) {
    k.drop(dev, ifc.name, cls.reason, cls.detail, frame);
    return;
  }
  const vlan = cls.vlan;
  const state = stpStateOf(dev, rt, vlan);
  if (state !== 'forwarding' && state !== 'learning') {
    k.drop(dev, ifc.name, 'port-blocked-stp', `spanning tree keeps ${ifc.name} in ${state} state for VLAN ${vlan}`, frame);
    return;
  }
  if (!portSecurityAdmits(k, dev, ifc, rt, vlan, frame)) return;
  learn(k, dev, vlan, frame.srcMac, ifc.name);
  if (state === 'learning') {
    k.drop(dev, ifc.name, 'port-blocked-stp', `spanning tree keeps ${ifc.name} in learning state for VLAN ${vlan}`, frame);
    return;
  }
  if (frame.hops >= k.state.options.stormHopBudget) {
    k.drop(dev, ifc.name, 'storm-control', `frame crossed ${frame.hops} switches without reaching a destination: bridging loop`, frame);
    noteStorm(k, dev, `bridging loop suspected in VLAN ${vlan}: a frame is circulating between switches`);
    return;
  }
  bridgeForward(k, dev, vlan, frame, ifc.name);
}

function noteStorm(k: Kernel, dev: Device, detail: string): void {
  const mem = k.memOf(dev.id);
  if (mem.flood.notifiedAt >= 0 && k.now - mem.flood.notifiedAt < FLAP_WINDOW_MS) return;
  mem.flood.notifiedAt = k.now;
  k.emit({ type: 'storm', time: k.now, deviceId: dev.id, detail });
}

function floodAllowed(k: Kernel, dev: Device, port: string | null, frame: EthFrame): boolean {
  const flood = k.memOf(dev.id).flood;
  if (k.now - flood.windowStart >= FLOOD_WINDOW_MS) {
    flood.windowStart = k.now;
    flood.count = 0;
  }
  flood.count++;
  if (flood.count <= FLOOD_LIMIT) return true;
  if (flood.count === FLOOD_LIMIT + 1) {
    k.log(dev, 3, 'STORM_CONTROL', 'FILTERED', `A Broadcast storm detected${port ? ` on ${shortInterfaceName(port)}` : ''}. A packet filter action has been applied on the interface.`);
  }
  k.drop(dev, port ?? undefined, 'storm-control', 'broadcast storm: the switch is discarding flooded frames', frame);
  noteStorm(k, dev, 'broadcast storm: flooded frames are being discarded');
  return false;
}

function sendOut(k: Kernel, dev: Device, ifc: InterfaceConfig, vlan: number, frame: EthFrame): void {
  const enc = egressTag(dev, ifc, vlan);
  if (!enc) return;
  const out: EthFrame = { ...frame, hops: frame.hops + 1 };
  if (enc.tag === undefined) delete out.vlan;
  else out.vlan = enc.tag;
  transmit(k, dev, ifc.name, out);
}

/**
 * The bridge itself: decides where a frame of `vlan` goes. `inPort` is null when the switch's own CPU
 * (an SVI) is the source.
 */
export function bridgeForward(k: Kernel, dev: Device, vlan: number, frame: EthFrame, inPort: string | null): void {
  const svi = k.memOf(dev.id).l3.find((i) => i.sviVlan === vlan && i.up);
  const group = isMulticastMac(frame.dstMac);

  if (!group) {
    if (inPort !== null && svi && frame.dstMac === svi.mac) {
      l3Input(k, dev, svi, untagged(frame));
      return;
    }
    const entry = lookupMac(k, dev, vlan, frame.dstMac);
    if (entry) {
      if (entry.port === inPort) return; // destination lives on the segment the frame came from: filter
      const out = findInterface(dev, entry.port);
      const rt = dev.runtime.ports[entry.port];
      if (out?.switchport && rt?.linkUp && stpStateOf(dev, rt, vlan) === 'forwarding' && egressTag(dev, out, vlan)) {
        sendOut(k, dev, out, vlan, frame);
        return;
      }
    }
  }

  // Unknown unicast, broadcast or multicast: flood inside the VLAN.
  if (!floodAllowed(k, dev, inPort, frame)) return;
  for (const out of dev.config.interfaces) {
    if (out.kind !== 'physical' || !out.switchport || out.name === inPort) continue;
    const rt = dev.runtime.ports[out.name];
    if (!rt?.linkUp || stpStateOf(dev, rt, vlan) !== 'forwarding') continue;
    sendOut(k, dev, out, vlan, frame);
  }
  if (group && inPort !== null && svi) l3Input(k, dev, svi, untagged(frame));
}

function untagged(frame: EthFrame): EthFrame {
  if (frame.vlan === undefined) return frame;
  const copy: EthFrame = { ...frame };
  delete copy.vlan;
  return copy;
}

// ───────────────────────── neighbour-aware protections ─────────────────────────

/** Clears err-disable on ports that were shut down by the administrator (the IOS recovery procedure). */
export function recoverErrDisabled(k: Kernel): void {
  for (const dev of Object.values(k.state.devices)) {
    for (const ifc of dev.config.interfaces) {
      const rt = dev.runtime.ports[ifc.name];
      if (rt?.errDisabled && ifc.shutdown) {
        delete rt.errDisabled;
        k.emit({ type: 'port-state', time: k.now, at: { deviceId: dev.id, port: ifc.name }, what: 'err-disabled' });
      }
    }
  }
}

function speaksStp(dev: Device, ifc: InterfaceConfig | undefined): boolean {
  return dev.kind === 'switch' && dev.powered && dev.config.stp.enabled && !!ifc?.switchport;
}

/** BPDU guard: a guarded port that hears a spanning-tree bridge is err-disabled. Returns true if anything tripped. */
export function applyBpduGuard(k: Kernel): boolean {
  const victims: { dev: Device; port: string }[] = [];
  for (const link of Object.values(k.state.links)) {
    if (!k.linkStatus.get(link.id)?.up) continue;
    const devA = k.state.devices[link.a.deviceId];
    const devB = k.state.devices[link.b.deviceId];
    if (!devA || !devB) continue;
    const ifA = findInterface(devA, link.a.port);
    const ifB = findInterface(devB, link.b.port);
    if (speaksStp(devA, ifA) && speaksStp(devB, ifB)) {
      if (ifA!.stp?.bpduGuard) victims.push({ dev: devA, port: link.a.port });
      if (ifB!.stp?.bpduGuard) victims.push({ dev: devB, port: link.b.port });
    }
  }
  for (const v of victims) {
    const short = shortInterfaceName(v.port);
    k.log(v.dev, 2, 'SPANTREE', 'BLOCK_BPDUGUARD', `Received BPDU on port ${short} with BPDU Guard enabled. Disabling port.`);
    errDisable(k, v.dev, v.port, 'bpduguard');
  }
  return victims.length > 0;
}

/**
 * CDP-style warnings between neighbouring IOS devices: native VLAN mismatch and duplex mismatch.
 * Logged when first seen and then once a minute while the condition lasts.
 */
export function cdpCheck(k: Kernel): void {
  const warned = k.engine.cdpWarnedAt;
  const live = new Set<string>();
  let pending = false;
  const due = (key: string): boolean => {
    live.add(key);
    pending = true;
    const last = warned[key];
    if (last !== undefined && k.now - last < CDP_WARN_INTERVAL_MS) return false;
    warned[key] = k.now;
    return true;
  };
  for (const link of Object.values(k.state.links)) {
    const status = k.linkStatus.get(link.id);
    if (!status?.up || link.cable === 'console') continue;
    const devA = k.state.devices[link.a.deviceId];
    const devB = k.state.devices[link.b.deviceId];
    if (!devA?.config.ios?.cdpEnabled || !devB?.config.ios?.cdpEnabled) continue;
    const ifA = findInterface(devA, link.a.port);
    const ifB = findInterface(devB, link.b.port);
    if (!ifA || !ifB) continue;
    if (ifA.switchport && ifB.switchport) {
      const nativeA = untaggedVlan(ifA);
      const nativeB = untaggedVlan(ifB);
      if (nativeA !== nativeB && due(`${link.id}|native`)) {
        k.log(devA, 4, 'CDP', 'NATIVE_VLAN_MISMATCH', `Native VLAN mismatch discovered on ${ifA.name} (${nativeA}), with ${devB.config.hostname} ${ifB.name} (${nativeB}).`);
        k.log(devB, 4, 'CDP', 'NATIVE_VLAN_MISMATCH', `Native VLAN mismatch discovered on ${ifB.name} (${nativeB}), with ${devA.config.hostname} ${ifA.name} (${nativeA}).`);
      }
    }
    if (status.duplexMismatch && due(`${link.id}|duplex`)) {
      const text = (d: 'full' | 'half' | undefined) => (d === 'full' ? 'full duplex' : 'not full duplex');
      k.log(devA, 4, 'CDP', 'DUPLEX_MISMATCH', `duplex mismatch discovered on ${ifA.name} (${text(status.duplexA)}), with ${devB.config.hostname} ${ifB.name} (${text(status.duplexB)}).`);
      k.log(devB, 4, 'CDP', 'DUPLEX_MISMATCH', `duplex mismatch discovered on ${ifB.name} (${text(status.duplexB)}), with ${devA.config.hostname} ${ifA.name} (${text(status.duplexA)}).`);
    }
  }
  for (const key of Object.keys(warned)) if (!live.has(key)) delete warned[key];
  if (pending) {
    let next = Infinity;
    for (const key of live) next = Math.min(next, warned[key] + CDP_WARN_INTERVAL_MS);
    if (Number.isFinite(next)) k.ensureTick('cdp', next);
  }
}
