/** Read-only views of a Linux host's network state, shared by ip, ifconfig, route, ss… */
import { inSubnet, isValidIpv4, networkAddress, parseIpv4, prefixToMask, compareIpv4 } from '@/lib/ipv4';
import type { RouteEntry } from '../types';
import { broadcastOf, linkLocalFromMac, prefixOf } from './fmt';
import type { HostAdapter } from './types';

export interface IfaceView {
  name: string;
  /** `ip link` index (lo = 1). */
  index: number;
  /** `eth0.10@eth0` style parent for VLAN subinterfaces. */
  parent?: string;
  loopback: boolean;
  mac: string;
  adminUp: boolean;
  carrier: boolean;
  address?: string;
  mask?: string;
  prefix?: number;
  dynamic: boolean;
  leaseSeconds?: number;
  mtu: number;
  linkLocal6: string;
  counters: { rxFrames: number; txFrames: number; rxBytes: number; txBytes: number; drops: number; errors: number };
}

const ZERO_COUNTERS = { rxFrames: 0, txFrames: 0, rxBytes: 0, txBytes: 0, drops: 0, errors: 0 };

export function listIfaces(host: HostAdapter): IfaceView[] {
  const dev = host.device();
  const out: IfaceView[] = [
    {
      name: 'lo',
      index: 1,
      loopback: true,
      mac: '00:00:00:00:00:00',
      adminUp: true,
      carrier: true,
      address: '127.0.0.1',
      mask: '255.0.0.0',
      prefix: 8,
      dynamic: false,
      mtu: 65536,
      linkLocal6: '::1',
      counters: { ...ZERO_COUNTERS },
    },
  ];
  let index = 2;
  for (const cfg of dev.config.interfaces) {
    if (cfg.kind === 'loopback') continue;
    const rt = dev.runtime.interfaces[cfg.name];
    const port = dev.runtime.ports[cfg.name] ?? dev.runtime.ports[cfg.name.split('.')[0]];
    const ip = rt ? rt.ipv4 : cfg.ipv4;
    const mac = rt?.mac ?? port?.mac ?? dev.baseMac;
    const adminUp = rt ? !rt.adminDown : !cfg.shutdown;
    const dhcp = dev.runtime.dhcpClients[cfg.name];
    const dynamic = rt?.ipv4Source === 'dhcp';
    const view: IfaceView = {
      name: cfg.name,
      index: index++,
      loopback: false,
      mac,
      adminUp,
      carrier: rt ? rt.linkUp : false,
      dynamic,
      mtu: 1500,
      linkLocal6: linkLocalFromMac(mac),
      counters: port?.counters ?? { ...ZERO_COUNTERS },
    };
    if (cfg.name.includes('.')) view.parent = cfg.name.slice(0, cfg.name.indexOf('.'));
    if (ip) {
      view.address = ip.address;
      view.mask = ip.mask;
      view.prefix = prefixOf(ip.mask);
    }
    if (dynamic && dhcp?.leaseExpiresAt !== undefined) view.leaseSeconds = Math.max(0, Math.round((dhcp.leaseExpiresAt - host.now()) / 1000));
    out.push(view);
  }
  return out;
}

export function findIface(host: HostAdapter, name: string): IfaceView | undefined {
  return listIfaces(host).find((i) => i.name === name);
}

/** Interface names a user may type (for completion). */
export function ifaceNames(host: HostAdapter): string[] {
  return listIfaces(host).map((i) => i.name);
}

export function flagsOf(i: IfaceView): string {
  if (i.loopback) return 'LOOPBACK,UP,LOWER_UP';
  if (!i.adminUp) return 'BROADCAST,MULTICAST';
  return i.carrier ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'NO-CARRIER,BROADCAST,MULTICAST,UP';
}

export function stateOf(i: IfaceView): 'UP' | 'DOWN' | 'UNKNOWN' {
  if (i.loopback) return 'UNKNOWN';
  return i.adminUp && i.carrier ? 'UP' : 'DOWN';
}

export function broadcastAddress(i: IfaceView): string | undefined {
  return !i.loopback && i.address && i.mask && (i.prefix ?? 32) < 31 ? broadcastOf(i.address, i.mask) : undefined;
}

/** Routes the way `ip route` lists them: no `local` routes, sorted, default first. */
export function mainRoutes(host: HostAdapter): RouteEntry[] {
  const routes = host.device().runtime.routes.filter((r) => r.source !== 'local');
  return routes.sort((a, b) => {
    if (a.prefixLen === 0 || b.prefixLen === 0) return a.prefixLen === b.prefixLen ? 0 : a.prefixLen === 0 ? -1 : 1;
    const c = compareIpv4(a.network, b.network);
    return c !== 0 ? c : a.prefixLen - b.prefixLen;
  });
}

/** Longest-prefix match among the active routes (local addresses are handled by the caller). */
export function lookupRoute(host: HostAdapter, dst: string): RouteEntry | undefined {
  let best: RouteEntry | undefined;
  for (const r of host.device().runtime.routes) {
    if (r.source === 'local') continue;
    if (!inSubnet(dst, r.network, r.mask)) continue;
    if (!best || r.prefixLen > best.prefixLen || (r.prefixLen === best.prefixLen && r.distance < best.distance)) best = r;
  }
  return best;
}

/** Address of the interface that would be the source for `iface`, or the first configured address. */
export function sourceAddressFor(host: HostAdapter, iface: string | undefined): string | undefined {
  const ifs = listIfaces(host).filter((i) => !i.loopback && i.address);
  return (iface ? ifs.find((i) => i.name === iface) : ifs[0])?.address;
}

/** Every address of the host (lo first). */
export function localAddresses(host: HostAdapter): string[] {
  return listIfaces(host)
    .filter((i) => i.address && i.adminUp)
    .map((i) => i.address!);
}

export function routeLine(r: RouteEntry, src: string | undefined): string {
  const dst = r.prefixLen === 0 ? 'default' : r.prefixLen === 32 ? r.network : `${r.network}/${r.prefixLen}`;
  const parts: string[] = [dst];
  if (r.nextHop) parts.push('via', r.nextHop);
  if (r.interface) parts.push('dev', r.interface);
  if (r.source === 'connected') parts.push('proto', 'kernel', 'scope', 'link', 'src', src ?? '');
  else if (r.source === 'dhcp') parts.push('proto', 'dhcp', 'src', src ?? '', 'metric', '100');
  return `${parts.join(' ')} `;
}

export { isValidIpv4, networkAddress, parseIpv4, prefixToMask };
