/** Layer-3 show commands: routes, ARP, routing protocols, DHCP, access lists, NAT. */
import { compareIpv4, inSubnet, matchesWildcard, parseIpv4 } from '@/lib/ipv4';
import { formatMacCisco } from '@/lib/mac';
import { shortInterfaceName } from '../../core/names';
import type { AclConfig, DhcpPool, RouteEntry } from '../../types';
import { deviceClock } from '../registry';
import { classfulNetwork, formatHms, formatLeaseDate, padEnd, padStart, prefixOf } from '../util';
import { aclEntryText, sortedInterfaces } from './config';
import type { View } from './interfaces';

const ROUTE_CODES = [
  'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP',
  '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area',
  '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2',
  '       E1 - OSPF external type 1, E2 - OSPF external type 2',
  '       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2',
  '       ia - IS-IS inter area, * - candidate default, U - per-user static route',
  '       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP',
  '       + - replicated route, % - next hop override',
];

function routeCode(r: RouteEntry): string {
  const base = r.source === 'connected' ? 'C' : r.source === 'local' ? 'L' : r.source === 'ospf' ? 'O' : 'S';
  return r.prefixLen === 0 && base !== 'C' && base !== 'L' ? `${base}*` : base;
}

function routeDescriptor(v: View, r: RouteEntry): string {
  if (r.source === 'connected' || r.source === 'local') return `is directly connected, ${r.interface}`;
  if (r.source === 'ospf') return `[${r.distance}/${r.metric}] via ${r.nextHop}, 00:00:00, ${r.interface}`;
  const configured = v.device.config.staticRoutes.find((s) => s.network === r.network && s.mask === r.mask && (s.nextHop ?? undefined) === r.nextHop && (s.distance ?? 1) === r.distance);
  if (!r.nextHop) return `is directly connected, ${r.interface}`;
  return `[${r.distance}/${r.metric}] via ${r.nextHop}${configured?.exitInterface ? `, ${configured.exitInterface}` : ''}`;
}

function sortRoutes(routes: RouteEntry[]): RouteEntry[] {
  return [...routes].sort((a, b) => compareIpv4(a.network, b.network) || a.prefixLen - b.prefixLen);
}

export function ipRoute(v: View): string {
  const dev = v.device;
  if (!dev.config.ipRouting) {
    const out = [dev.config.defaultGateway ? `Default gateway is ${dev.config.defaultGateway}` : 'Default gateway is not set', '', 'Host               Gateway           Last Use    Total Uses  Interface', 'ICMP redirect cache is empty'];
    return out.join('\n');
  }
  // A /32 address (loopbacks) is listed once, as connected: its local route would be the same line.
  const all = dev.runtime.routes;
  const routes = sortRoutes(all.filter((r) => !(r.source === 'local' && all.some((c) => c.source === 'connected' && c.network === r.network && c.prefixLen === r.prefixLen))));
  const out = [...ROUTE_CODES, ''];
  const def = routes.find((r) => r.prefixLen === 0);
  out.push(def ? `Gateway of last resort is ${def.nextHop ?? '0.0.0.0'} to network 0.0.0.0` : 'Gateway of last resort is not set', '');

  const groups = new Map<string, { major: { network: string; prefix: number }; routes: RouteEntry[] }>();
  const order: (RouteEntry | string)[] = [];
  for (const r of routes) {
    const major = classfulNetwork(r.network);
    if (r.prefixLen < major.prefix) {
      order.push(r);
      continue;
    }
    const key = major.network;
    let g = groups.get(key);
    if (!g) {
      groups.set(key, (g = { major, routes: [] }));
      order.push(key);
    }
    g.routes.push(r);
  }
  for (const item of order) {
    if (typeof item !== 'string') {
      out.push(`${padEnd(routeCode(item), 6)}${item.network}/${item.prefixLen} ${routeDescriptor(v, item)}`);
      continue;
    }
    const g = groups.get(item)!;
    if (g.routes.length === 1 && g.routes[0]!.prefixLen === g.major.prefix) {
      const r = g.routes[0]!;
      out.push(`${padEnd(routeCode(r), 6)}${r.network}/${r.prefixLen} ${routeDescriptor(v, r)}`);
      continue;
    }
    const masks = new Set(g.routes.map((r) => r.prefixLen));
    const n = g.routes.length;
    if (masks.size > 1) {
      out.push(`      ${g.major.network}/${g.major.prefix} is variably subnetted, ${n} subnets, ${masks.size} masks`);
      for (const r of g.routes) out.push(`${padEnd(routeCode(r), 9)}${r.network}/${r.prefixLen} ${routeDescriptor(v, r)}`);
    } else {
      out.push(`      ${g.major.network}/${[...masks][0]} is subnetted, ${n} subnets`);
      for (const r of g.routes) out.push(`${padEnd(routeCode(r), 9)}${r.network} ${routeDescriptor(v, r)}`);
    }
  }
  return out.join('\n');
}

export function ipRouteLookup(v: View, address: string): string {
  const dev = v.device;
  if (!dev.config.ipRouting) return ipRoute(v);
  const candidates = dev.runtime.routes.filter((r) => inSubnet(address, r.network, r.mask) && (r.prefixLen > 0 || address === '0.0.0.0'));
  if (candidates.length === 0) {
    const major = classfulNetwork(address);
    const known = dev.runtime.routes.some((r) => r.prefixLen >= major.prefix && classfulNetwork(r.network).network === major.network);
    return known ? '% Subnet not in table' : '% Network not in table';
  }
  const best = candidates.reduce((a, b) => (b.prefixLen > a.prefixLen ? b : a));
  const supernet = best.prefixLen < classfulNetwork(best.network).prefix;
  const out = [`Routing entry for ${best.network}/${best.prefixLen}${supernet ? ', supernet' : ''}`];
  if (best.source === 'connected' || best.source === 'local') {
    out.push('  Known via "connected", distance 0, metric 0 (connected, via interface)', '  Routing Descriptor Blocks:', `  * directly connected, via ${best.interface}`);
  } else {
    const proto = best.source === 'ospf' ? `ospf ${dev.config.ospf?.processId ?? 1}` : 'static';
    const tail = best.prefixLen === 0 ? ', candidate default path' : best.source === 'static' && !best.nextHop ? ' (connected)' : '';
    out.push(`  Known via "${proto}", distance ${best.distance}, metric ${best.metric}${tail}`, '  Routing Descriptor Blocks:');
    out.push(best.nextHop ? `  * ${best.nextHop}${best.source === 'ospf' ? `, from ${best.nextHop}, via ${best.interface}` : ''}` : `  * directly connected, via ${best.interface}`);
  }
  out.push(`      Route metric is ${best.metric}, traffic share count is 1`);
  return out.join('\n');
}

export function showArp(v: View): string {
  const dev = v.device;
  const rows: { ip: string; age: string; mac: string; iface: string }[] = [];
  for (const rt of Object.values(dev.runtime.interfaces)) {
    if (rt.ipv4 && rt.mac && rt.protocolUp) rows.push({ ip: rt.ipv4.address, age: '-', mac: rt.mac, iface: rt.name });
  }
  for (const e of dev.runtime.arpTable) rows.push({ ip: e.ip, age: String(Math.floor((v.sim.now - e.learnedAt) / 60000)), mac: e.mac, iface: e.interface });
  rows.sort((a, b) => compareIpv4(a.ip, b.ip));
  const out = ['Protocol  Address          Age (min)  Hardware Addr   Type   Interface'];
  for (const r of rows) out.push(`Internet  ${padEnd(r.ip, 17)}${padStart(r.age, 8)}   ${formatMacCisco(r.mac)}  ARPA   ${r.iface}`);
  return out.join('\n');
}

// ───────────────────────── OSPF ─────────────────────────

function ospfInterfaces(v: View): { name: string; area: number; address: string; mask: string }[] {
  const ospf = v.device.config.ospf;
  if (!ospf) return [];
  const out: { name: string; area: number; address: string; mask: string }[] = [];
  for (const ifc of sortedInterfaces(v.model, v.device.config)) {
    const ip = v.device.runtime.interfaces[ifc.name]?.ipv4;
    if (!ip) continue;
    const net = ospf.networks.find((n) => parseIpv4(n.address) !== null && parseIpv4(n.wildcard) !== null && matchesWildcard(ip.address, n.address, n.wildcard));
    if (net) out.push({ name: ifc.name, area: net.area, address: ip.address, mask: ip.mask });
  }
  return out;
}

export function ospfRouterId(v: View): string | undefined {
  const dev = v.device;
  if (dev.runtime.ospfRouterId) return dev.runtime.ospfRouterId;
  if (dev.config.ospf?.routerId) return dev.config.ospf.routerId;
  const addresses = (kind: string): string[] => Object.values(dev.runtime.interfaces).filter((i) => i.kind === kind && i.ipv4 && i.protocolUp).map((i) => i.ipv4!.address);
  const pick = (list: string[]): string | undefined => (list.length ? list.reduce((a, b) => (compareIpv4(b, a) > 0 ? b : a)) : undefined);
  return pick(addresses('loopback')) ?? pick(Object.values(dev.runtime.interfaces).filter((i) => i.kind !== 'loopback' && i.ipv4 && i.protocolUp).map((i) => i.ipv4!.address));
}

export function ipProtocols(v: View): string {
  const ospf = v.device.config.ospf;
  if (!ospf || !v.device.config.ipRouting) return '*** IP Routing is NSF aware ***';
  const areas = new Set(ospf.networks.map((n) => n.area));
  const out = [
    '*** IP Routing is NSF aware ***',
    '',
    `Routing Protocol is "ospf ${ospf.processId}"`,
    '  Outgoing update filter list for all interfaces is not set',
    '  Incoming update filter list for all interfaces is not set',
    `  Router ID ${ospfRouterId(v) ?? '0.0.0.0'}`,
  ];
  if (ospf.redistributeStatic || ospf.defaultInformationOriginate) out.push('  It is an autonomous system boundary router');
  if (ospf.redistributeStatic) out.push('  Redistributing External Routes from,', '    static, includes subnets in redistribution');
  out.push(`  Number of areas in this router is ${areas.size}. ${areas.size} normal 0 stub 0 nssa`, '  Maximum path: 4', '  Routing for Networks:');
  for (const n of ospf.networks) out.push(`    ${n.address} ${n.wildcard} area ${n.area}`);
  const passive = ospf.passiveDefault
    ? sortedInterfaces(v.model, v.device.config).map((i) => i.name).filter((n) => !(ospf.nonPassiveInterfaces ?? []).includes(n) && ospfInterfaces(v).some((o) => o.name === n))
    : ospf.passiveInterfaces;
  if (passive.length > 0) {
    out.push('  Passive Interface(s):');
    for (const p of passive) out.push(`    ${p}`);
  }
  out.push('  Routing Information Sources:', '    Gateway         Distance      Last Update');
  const seen = new Set<string>();
  for (const n of v.device.runtime.ospfNeighbors) {
    if (n.state !== 'FULL' || seen.has(n.routerId)) continue;
    seen.add(n.routerId);
    out.push(`    ${padEnd(n.routerId, 15)}${padStart(110, 9)}      ${formatHms(v.sim.now - n.lastHelloAt)}`);
  }
  out.push('  Distance: (default is 110)');
  return out.join('\n');
}

export function ospfNeighbors(v: View): string {
  const dev = v.device;
  if (dev.runtime.ospfNeighbors.length === 0) return '';
  const out = ['', 'Neighbor ID     Pri   State           Dead Time   Address         Interface'];
  for (const n of dev.runtime.ospfNeighbors) {
    const dead = (dev.config.interfaces.find((i) => i.name === n.interface)?.ospf?.deadInterval ?? 40) * 1000;
    const state = `${n.state}/${n.role ?? '  -'}`;
    out.push(`${padEnd(n.routerId, 16)}${padStart(1, 3)}   ${padEnd(state, 16)}${padEnd(formatHms(Math.max(0, dead - (v.sim.now - n.lastHelloAt))), 12)}${padEnd(n.address, 16)}${n.interface}`);
  }
  return out.join('\n');
}

export function ospfInterfaceBrief(v: View): string {
  const dev = v.device;
  const ospf = dev.config.ospf;
  const list = ospfInterfaces(v);
  if (!ospf || list.length === 0) return '';
  const out = ['Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C'];
  for (const o of list) {
    const ifc = dev.config.interfaces.find((i) => i.name === o.name)!;
    const rt = dev.runtime.interfaces[o.name];
    const port = dev.runtime.ports[o.name];
    const mbps = port?.negotiatedSpeedMbps ?? v.model.ports.find((p) => p.name === o.name)?.speedMbps ?? 1000;
    const cost = ifc.ospf?.cost ?? Math.max(1, Math.floor(100 / mbps));
    const neighbors = dev.runtime.ospfNeighbors.filter((n) => n.interface === o.name);
    let state = 'DR';
    if (!rt?.protocolUp) state = 'DOWN';
    else if (ifc.kind === 'loopback') state = 'LOOP';
    else if (neighbors.some((n) => n.role === 'DR')) state = neighbors.some((n) => n.role === 'BDR') ? 'DROTH' : 'BDR';
    const full = neighbors.filter((n) => n.state === 'FULL').length;
    out.push(`${padEnd(shortInterfaceName(o.name), 13)}${padEnd(ospf.processId, 6)}${padEnd(o.area, 16)}${padEnd(`${o.address}/${prefixOf(o.mask)}`, 19)}${padEnd(cost, 6)}${padEnd(state, 6)}${full}/${neighbors.length}`);
  }
  return out.join('\n');
}

// ───────────────────────── DHCP ─────────────────────────

export function dhcpBinding(v: View): string {
  const out = ['Bindings from all pools not associated with VRF:', 'IP address          Client-ID/              Lease expiration        Type', '                    Hardware address/', '                    User name'];
  const clock = deviceClock(v.sim, v.device.id);
  for (const l of [...v.device.runtime.dhcpLeases].sort((a, b) => compareIpv4(a.ip, b.ip))) {
    const hex = `01${l.mac.replace(/:/g, '')}`;
    const id = hex.match(/.{1,4}/g)!.join('.');
    const expires = Number.isFinite(l.expiresAt) ? formatLeaseDate(clock.epochMs - v.sim.now + l.expiresAt) : 'Infinite';
    out.push(`${padEnd(l.ip, 20)}${padEnd(id, 24)}${padEnd(expires, 24)}Automatic`);
  }
  return out.join('\n');
}

function poolRange(pool: DhcpPool): { first: string; last: string; total: number } | undefined {
  const net = parseIpv4(pool.network);
  const mask = parseIpv4(pool.mask);
  if (net === null || mask === null) return undefined;
  const size = (~mask >>> 0) + 1;
  const fmt = (n: number): string => `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
  if (size <= 2) return { first: fmt(net), last: fmt((net + size - 1) >>> 0), total: size };
  return { first: fmt((net + 1) >>> 0), last: fmt((net + size - 2) >>> 0), total: size - 2 };
}

export function dhcpPools(v: View): string {
  const out: string[] = [];
  for (const pool of v.device.config.dhcpServer.pools) {
    const range = poolRange(pool);
    const leased = v.device.runtime.dhcpLeases.filter((l) => l.pool === pool.name);
    out.push(
      `Pool ${pool.name} :`,
      ' Utilization mark (high/low)    : 100 / 0',
      ' Subnet size (first/next)       : 0 / 0 ',
      ` Total addresses                : ${range?.total ?? 0}`,
      ` Leased addresses               : ${leased.length}`,
      ' Pending event                  : none',
    );
    if (range) {
      out.push(' 1 subnet is currently in the pool :', ' Current index        IP address range                    Leased addresses');
      const next = leased.length > 0 ? leased.reduce((a, b) => (compareIpv4(b.ip, a.ip) > 0 ? b : a)).ip : range.first;
      out.push(` ${padEnd(next, 20)} ${padEnd(range.first, 16)} - ${padEnd(range.last, 16)} ${leased.length}`);
    } else out.push(' 0 subnet is currently in the pool :');
  }
  return out.join('\n');
}

// ───────────────────────── access lists ─────────────────────────

function aclBlock(v: View, acl: AclConfig): string[] {
  const hits = v.device.runtime.aclHits[acl.name] ?? {};
  const out = [`${acl.type === 'standard' ? 'Standard' : 'Extended'} IP access list ${acl.name}`];
  for (const e of [...acl.entries].sort((a, b) => a.seq - b.seq)) {
    let text = aclEntryText(acl, e);
    if (acl.type === 'standard') {
      // IOS aligns the action column and prints "address, wildcard bits mask" for networks.
      const src = 'any' in e.src ? 'any' : e.src.wildcard === '0.0.0.0' ? e.src.address : `${e.src.address}, wildcard bits ${e.src.wildcard}`;
      text = `${padEnd(e.action, 6)} ${src}`;
    }
    const count = hits[e.seq] ?? 0;
    out.push(`    ${e.seq} ${text}${count > 0 ? ` (${count} match${count === 1 ? '' : 'es'})` : ''}`);
  }
  return out;
}

export function accessLists(v: View, name?: string): string {
  const acls = v.device.config.acls.filter((a) => !name || a.name === name);
  const numbered = acls.filter((a) => /^\d+$/.test(a.name)).sort((a, b) => Number(a.name) - Number(b.name));
  const named = acls.filter((a) => !/^\d+$/.test(a.name));
  return [...numbered, ...named].flatMap((a) => aclBlock(v, a)).join('\n');
}

// ───────────────────────── NAT ─────────────────────────

interface NatRow {
  pro: string;
  insideGlobal: string;
  insideLocal: string;
  outsideLocal: string;
  outsideGlobal: string;
  type: 'static' | 'dynamic';
  extended: boolean;
}

function natRows(v: View): NatRow[] {
  const dev = v.device;
  const rows: NatRow[] = [];
  const withPort = (ip: string, p: number | undefined): string => (p === undefined ? ip : `${ip}:${p}`);
  for (const t of dev.runtime.natTable) {
    const outside = t.outsideGlobal ? withPort(t.outsideGlobal, t.outsideGlobalPort) : '---';
    rows.push({
      pro: t.protocol === 'ip' ? '---' : t.protocol,
      insideGlobal: withPort(t.insideGlobal, t.insideGlobalPort),
      insideLocal: withPort(t.insideLocal, t.insideLocalPort),
      outsideLocal: outside,
      outsideGlobal: outside,
      type: t.type,
      extended: t.outsideGlobal !== undefined,
    });
  }
  const has = (global: string, local: string): boolean => rows.some((r) => r.type === 'static' && r.insideGlobal === global && r.insideLocal === local && r.outsideGlobal === '---');
  for (const s of dev.config.nat.staticEntries) {
    if (!has(s.insideGlobal, s.insideLocal)) rows.push({ pro: '---', insideGlobal: s.insideGlobal, insideLocal: s.insideLocal, outsideLocal: '---', outsideGlobal: '---', type: 'static', extended: false });
  }
  for (const f of dev.config.nat.portForwards) {
    const g = `${f.insideGlobal}:${f.globalPort}`;
    const l = `${f.insideLocal}:${f.localPort}`;
    if (!has(g, l)) rows.push({ pro: f.protocol, insideGlobal: g, insideLocal: l, outsideLocal: '---', outsideGlobal: '---', type: 'static', extended: false });
  }
  return rows;
}

export function natTranslations(v: View): string {
  const rows = natRows(v);
  if (rows.length === 0) return '';
  const out = ['Pro Inside global      Inside local       Outside local      Outside global'];
  for (const r of rows) out.push(`${padEnd(r.pro, 3)} ${padEnd(r.insideGlobal, 18)} ${padEnd(r.insideLocal, 18)} ${padEnd(r.outsideLocal, 18)} ${r.outsideGlobal}`);
  return out.join('\n');
}

export function natStatistics(v: View): string {
  const dev = v.device;
  const rows = natRows(v);
  const statics = rows.filter((r) => r.type === 'static').length;
  const names = (role: 'inside' | 'outside'): string[] => sortedInterfaces(v.model, dev.config).filter((i) => i.natRole === role).map((i) => i.name);
  const out = [
    `Total active translations: ${rows.length} (${statics} static, ${rows.length - statics} dynamic; ${rows.filter((r) => r.extended).length} extended)`,
    'Outside interfaces:',
    ...(names('outside').length ? [`  ${names('outside').join(', ')}`] : []),
    'Inside interfaces:',
    ...(names('inside').length ? [`  ${names('inside').join(', ')}`] : []),
    'Hits: 0  Misses: 0',
    'CEF Translated packets: 0, CEF Punted packets: 0',
    'Expired translations: 0',
    'Dynamic mappings:',
  ];
  if (dev.config.nat.dynamicRules.length > 0) out.push('-- Inside Source');
  dev.config.nat.dynamicRules.forEach((rule, i) => {
    const target = rule.pool !== undefined ? `pool ${rule.pool}` : `interface ${rule.interface}`;
    out.push(`[Id: ${i + 1}] access-list ${rule.acl} ${target} refcount ${dev.runtime.natTable.filter((t) => t.type === 'dynamic').length}`);
    const pool = dev.config.nat.pools.find((p) => p.name === rule.pool);
    if (pool) out.push(` pool ${pool.name}: netmask ${pool.mask}`, `	start ${pool.start} end ${pool.end}`, `	type generic, total addresses ${(parseIpv4(pool.end) ?? 0) - (parseIpv4(pool.start) ?? 0) + 1}, allocated 0 (0%), misses 0`);
  });
  return out.join('\n');
}
