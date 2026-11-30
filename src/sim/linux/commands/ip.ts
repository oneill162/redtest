/** `ip` (iproute2): addr, link, route, neigh. */
import { inSubnet, isValidIpv4, maskToPrefix, networkAddress, parseCidr, prefixToMask } from '@/lib/ipv4';
import { ensureInterface } from '../../core/builder';
import { padR } from '../fmt';
import { broadcastAddress, flagsOf, ifaceNames, listIfaces, lookupRoute, mainRoutes, routeLine, sourceAddressFor, stateOf, type IfaceView } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';

const EPERM = 'RTNETLINK answers: Operation not permitted';

interface Opts {
  family4: boolean;
  brief: boolean;
  oneline: boolean;
  stats: boolean;
}

function abbrev(word: string | undefined, full: string, min = 1): boolean {
  return !!word && word.length >= min && full.startsWith(word);
}

function qdiscOf(i: IfaceView): string {
  if (i.loopback) return 'noqueue';
  return i.adminUp ? 'fq_codel' : 'noop';
}

function addrBlock(i: IfaceView, o: Opts): string[] {
  const lines: string[] = [];
  const brd = broadcastAddress(i);
  if (i.address) {
    if (o.oneline) {
      lines.push(`${i.index}: ${padR(i.name, 8)}inet ${i.address}/${i.prefix}${brd ? ` brd ${brd}` : ''} scope ${i.loopback ? 'host' : 'global'}${i.dynamic ? ' dynamic' : ''} ${i.name}\\       valid_lft ${i.leaseSeconds !== undefined ? `${i.leaseSeconds}sec` : 'forever'} preferred_lft ${i.leaseSeconds !== undefined ? `${i.leaseSeconds}sec` : 'forever'}`);
    } else {
      lines.push(`    inet ${i.address}/${i.prefix}${i.dynamic ? ' metric 100' : ''}${brd ? ` brd ${brd}` : ''} scope ${i.loopback ? 'host' : 'global'}${i.dynamic ? ' dynamic' : ''} ${i.name}`);
      lines.push(i.leaseSeconds !== undefined ? `       valid_lft ${i.leaseSeconds}sec preferred_lft ${i.leaseSeconds}sec` : '       valid_lft forever preferred_lft forever');
    }
  }
  if (!o.family4 && (i.loopback || (i.adminUp && i.carrier))) {
    if (o.oneline) lines.push(`${i.index}: ${padR(i.name, 8)}inet6 ${i.linkLocal6}/${i.loopback ? 128 : 64} scope ${i.loopback ? 'host' : 'link'} \\       valid_lft forever preferred_lft forever`);
    else {
      lines.push(`    inet6 ${i.linkLocal6}/${i.loopback ? 128 : 64} scope ${i.loopback ? 'host' : 'link'} ${i.loopback ? '' : ''}`);
      lines.push('       valid_lft forever preferred_lft forever');
    }
  }
  return lines;
}

function linkHeader(i: IfaceView): string[] {
  const name = i.parent ? `${i.name}@${i.parent}` : i.name;
  return [
    `${i.index}: ${name}: <${flagsOf(i)}> mtu ${i.mtu} qdisc ${qdiscOf(i)} state ${stateOf(i)} mode DEFAULT group default qlen ${i.loopback ? 1000 : 1000}`.replace(' mode DEFAULT', ''),
    i.loopback ? `    link/loopback ${i.mac} brd 00:00:00:00:00:00` : `    link/ether ${i.mac} brd ff:ff:ff:ff:ff:ff`,
  ];
}

function statsBlock(i: IfaceView): string[] {
  const c = i.counters;
  return [
    '    RX:  bytes packets errors dropped  missed   mcast',
    `    ${String(c.rxBytes).padStart(10)} ${String(c.rxFrames).padStart(7)} ${String(c.errors).padStart(6)} ${String(c.drops).padStart(7)} ${'0'.padStart(7)} ${'0'.padStart(7)}`,
    '    TX:  bytes packets errors dropped carrier collsns',
    `    ${String(c.txBytes).padStart(10)} ${String(c.txFrames).padStart(7)} ${'0'.padStart(6)} ${'0'.padStart(7)} ${'0'.padStart(7)} ${'0'.padStart(7)}`,
  ];
}

function briefLine(name: string, state: string, rest: string): string {
  return `${padR(name, 16)} ${padR(state, 14)} ${rest}`;
}

function showAddr(ctx: CommandContext, args: string[], o: Opts): number {
  let dev: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'dev') dev = args[++k];
    else if (args[k] === 'up' || args[k] === 'scope' || args[k] === 'label') {
      if (args[k] !== 'up') k++;
    } else dev = args[k];
  }
  let list = listIfaces(ctx.host);
  if (dev !== undefined) {
    list = list.filter((i) => i.name === dev);
    if (list.length === 0) {
      ctx.stderr.print(`Device "${dev}" does not exist.`);
      return 1;
    }
  }
  if (list.length === 0) return 0;
  for (const i of list) {
    if (o.brief) {
      const addrs: string[] = [];
      if (i.address) addrs.push(`${i.address}/${i.prefix}`);
      if (!o.family4 && (i.loopback || (i.adminUp && i.carrier))) addrs.push(`${i.linkLocal6}/${i.loopback ? 128 : 64}`);
      ctx.stdout.print(briefLine(i.name, stateOf(i), addrs.length ? `${addrs.join(' ')} ` : ''));
      continue;
    }
    if (o.oneline) {
      const head = `${i.index}: ${padR(i.name, 8)}`;
      void head;
      for (const l of addrBlock(i, o)) ctx.stdout.print(l);
      continue;
    }
    for (const l of linkHeader(i)) ctx.stdout.print(l);
    if (o.stats) for (const l of statsBlock(i)) ctx.stdout.print(l);
    for (const l of addrBlock(i, o)) ctx.stdout.print(l);
  }
  return 0;
}

function showLink(ctx: CommandContext, args: string[], o: Opts): number {
  let dev: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'dev') dev = args[++k];
    else if (args[k] !== 'up') dev = args[k];
  }
  let list = listIfaces(ctx.host);
  if (dev !== undefined) {
    list = list.filter((i) => i.name === dev);
    if (list.length === 0) {
      ctx.stderr.print(`Device "${dev}" does not exist.`);
      return 1;
    }
  }
  for (const i of list) {
    if (o.brief) {
      ctx.stdout.print(`${briefLine(i.name, stateOf(i), `${i.mac} <${flagsOf(i)}> `)}`);
      continue;
    }
    for (const l of linkHeader(i)) ctx.stdout.print(l);
    if (o.stats) for (const l of statsBlock(i)) ctx.stdout.print(l);
  }
  return 0;
}

/** "192.168.1.10/24" → parsed address, with the real tool's complaints. */
function parseAddrArg(ctx: CommandContext, text: string): { address: string; mask: string; prefix: number } | undefined {
  if (!text.includes('/')) {
    if (isValidIpv4(text)) return { address: text, mask: '255.255.255.255', prefix: 32 };
    ctx.stderr.print(`Error: inet address is expected rather than "${text}".`);
    return undefined;
  }
  const c = parseCidr(text);
  if (!c) {
    ctx.stderr.print(`Error: inet prefix is expected rather than "${text}".`);
    return undefined;
  }
  return c;
}

function devArg(ctx: CommandContext, args: string[]): { dev?: string; rest: string[] } {
  const rest: string[] = [];
  let dev: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'dev') dev = args[++k];
    else rest.push(args[k]);
  }
  void ctx;
  return { dev, rest };
}

function addrModify(ctx: CommandContext, verb: 'add' | 'del' | 'flush' | 'replace', args: string[]): number {
  const { dev, rest } = devArg(ctx, args);
  if (!ctx.isRoot) {
    ctx.stderr.print(EPERM);
    return 2;
  }
  if (verb === 'flush') {
    const name = dev ?? rest[0];
    if (!name) {
      ctx.stderr.print('Not enough information: "dev" argument is required.');
      return 1;
    }
    if (!listIfaces(ctx.host).some((i) => i.name === name)) {
      ctx.stderr.print(`Device "${name}" does not exist.`);
      return 1;
    }
    ctx.host.configure((cfg) => {
      const ifc = cfg.interfaces.find((i) => i.name === name);
      if (ifc && name !== 'lo') {
        delete ifc.ipv4;
        delete ifc.dhcpClient;
      }
    });
    ctx.host.dhcpRelease(name);
    return 0;
  }
  const addrText = rest[0];
  if (!addrText) {
    ctx.stderr.print('Command line is not complete. Try option "help"');
    return 1;
  }
  if (!dev) {
    ctx.stderr.print('Not enough information: "dev" argument is required.');
    return 1;
  }
  const addr = parseAddrArg(ctx, addrText);
  if (!addr) return 1;
  const iface = listIfaces(ctx.host).find((i) => i.name === dev);
  if (!iface) {
    ctx.stderr.print(`Cannot find device "${dev}"`);
    return 1;
  }
  if (iface.loopback) {
    ctx.stderr.print('Aviso (simulador): la interfaz lo no admite cambios de direcciones.');
    return 0;
  }
  if (verb === 'del') {
    if (iface.address !== addr.address || iface.prefix !== addr.prefix) {
      ctx.stderr.print('RTNETLINK answers: Cannot assign requested address');
      return 2;
    }
    ctx.host.configure((cfg) => {
      const ifc = cfg.interfaces.find((i) => i.name === dev);
      if (ifc) {
        delete ifc.ipv4;
        delete ifc.dhcpClient;
      }
    });
    return 0;
  }
  // add / replace
  if (iface.address === addr.address && iface.prefix === addr.prefix && verb === 'add') {
    ctx.stderr.print('RTNETLINK answers: File exists');
    return 2;
  }
  if (iface.address && verb === 'add' && !(iface.address === addr.address)) {
    ctx.stderr.print('Aviso (simulador): solo se admite una dirección IPv4 por interfaz; se reemplazó la anterior.');
  }
  ctx.host.configure((cfg) => {
    const ifc = ensureInterface(cfg, dev);
    ifc.ipv4 = { address: addr.address, mask: addr.mask };
    delete ifc.dhcpClient;
  });
  return 0;
}

function linkSet(ctx: CommandContext, args: string[]): number {
  const { dev: devKw, rest } = devArg(ctx, args);
  const name = devKw ?? rest.shift();
  if (!name) {
    ctx.stderr.print('Not enough information: "dev" argument is required.');
    return 1;
  }
  if (!listIfaces(ctx.host).some((i) => i.name === name)) {
    ctx.stderr.print(`Cannot find device "${name}"`);
    return 1;
  }
  if (!ctx.isRoot) {
    ctx.stderr.print(EPERM);
    return 2;
  }
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (w === 'up' || w === 'down') {
      if (name === 'lo') continue;
      ctx.host.configure((cfg) => {
        const ifc = cfg.interfaces.find((i) => i.name === name);
        if (ifc) ifc.shutdown = w === 'down';
      });
    } else if (w === 'mtu' || w === 'name' || w === 'address' || w === 'txqueuelen' || w === 'promisc' || w === 'multicast' || w === 'arp') {
      k++;
    } else {
      ctx.stderr.print(`Error: either "dev" is duplicate, or "${w}" is a garbage.`);
      return 1;
    }
  }
  return 0;
}

function linkAddDel(ctx: CommandContext, verb: 'add' | 'del', args: string[]): number {
  if (!ctx.isRoot) {
    ctx.stderr.print(EPERM);
    return 2;
  }
  if (verb === 'del') {
    const { dev, rest } = devArg(ctx, args);
    const name = dev ?? rest[0];
    const ifc = ctx.host.device().config.interfaces.find((i) => i.name === name);
    if (!ifc) {
      ctx.stderr.print(`Cannot find device "${name ?? ''}"`);
      return 1;
    }
    if (ifc.kind !== 'subinterface') {
      ctx.stderr.print('RTNETLINK answers: Operation not supported');
      return 2;
    }
    ctx.host.configure((cfg) => {
      cfg.interfaces = cfg.interfaces.filter((i) => i.name !== name);
    });
    return 0;
  }
  let link: string | undefined;
  let name: string | undefined;
  let type: string | undefined;
  let vlan: number | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'link') link = args[++k];
    else if (args[k] === 'name') name = args[++k];
    else if (args[k] === 'type') type = args[++k];
    else if (args[k] === 'id') vlan = Number(args[++k]);
    else if (name === undefined && !['dev'].includes(args[k])) name = args[k];
  }
  if (type !== 'vlan') {
    ctx.stderr.print('Error: Unknown device type.');
    return 1;
  }
  if (!link || !name || vlan === undefined || !Number.isInteger(vlan) || vlan < 1 || vlan > 4094) {
    ctx.stderr.print('Error: argument "id" is wrong: invalid vlan id');
    return 1;
  }
  const parent = ctx.host.device().config.interfaces.find((i) => i.name === link && i.kind === 'physical');
  if (!parent) {
    ctx.stderr.print(`Cannot find device "${link}"`);
    return 1;
  }
  if (name !== `${link}.${vlan}`) {
    ctx.stderr.print(`Aviso (simulador): las subinterfaces VLAN deben llamarse ${link}.${vlan}.`);
    return 2;
  }
  if (ctx.host.device().config.interfaces.some((i) => i.name === name)) {
    ctx.stderr.print('RTNETLINK answers: File exists');
    return 2;
  }
  ctx.host.configure((cfg) => {
    cfg.interfaces.push({ name: name!, kind: 'subinterface', shutdown: true, speed: 'auto', duplex: 'auto', dot1q: { vlan: vlan! } });
  });
  return 0;
}

// ───────────── route
function parseDest(ctx: CommandContext, text: string): { network: string; mask: string; prefix: number } | undefined {
  if (text === 'default' || text === '0.0.0.0/0') return { network: '0.0.0.0', mask: '0.0.0.0', prefix: 0 };
  const c = text.includes('/') ? parseCidr(text) : isValidIpv4(text) ? { address: text, prefix: 32, mask: '255.255.255.255' } : null;
  if (!c) {
    ctx.stderr.print(`Error: any valid prefix is expected rather than "${text}".`);
    return undefined;
  }
  if (networkAddress(c.address, c.mask) !== c.address) {
    ctx.stderr.print('Error: Invalid prefix for given prefix length.');
    return undefined;
  }
  return { network: c.address, mask: c.mask, prefix: c.prefix };
}

function reachableDirectly(ctx: CommandContext, gw: string): boolean {
  return listIfaces(ctx.host).some((i) => !i.loopback && i.address && i.adminUp && i.carrier && i.mask && inSubnet(gw, i.address, i.mask));
}

function routeModify(ctx: CommandContext, verb: 'add' | 'del' | 'replace' | 'change', args: string[]): number {
  if (!ctx.isRoot) {
    ctx.stderr.print(EPERM);
    return 2;
  }
  const destText = args[0];
  if (!destText) {
    ctx.stderr.print('Command line is not complete. Try option "help"');
    return 1;
  }
  let via: string | undefined;
  let dev: string | undefined;
  for (let k = 1; k < args.length; k++) {
    const w = args[k];
    if (w === 'via') via = args[++k];
    else if (w === 'dev') dev = args[++k];
    else if (['metric', 'proto', 'src', 'table', 'scope', 'weight', 'mtu'].includes(w)) k++;
    else if (w === 'onlink') continue;
    else {
      ctx.stderr.print(`Error: either "to" is duplicate, or "${w}" is a garbage.`);
      return 1;
    }
  }
  const dest = parseDest(ctx, destText);
  if (!dest) return 1;
  if (via !== undefined && !isValidIpv4(via)) {
    ctx.stderr.print(`Error: inet address is expected rather than "${via}".`);
    return 1;
  }
  let devName: string | undefined;
  if (dev !== undefined) {
    devName = ctx.host.device().config.interfaces.find((i) => i.name === dev)?.name;
    if (!devName) {
      ctx.stderr.print(`Cannot find device "${dev}"`);
      return 1;
    }
  }
  const isDefault = dest.prefix === 0;
  const cfg0 = ctx.host.device().config;
  if (verb === 'del') {
    const matchStatic = cfg0.staticRoutes.find((r) => r.network === dest.network && r.mask === dest.mask && (via === undefined || r.nextHop === via));
    const matchDefault = isDefault && cfg0.defaultGateway !== undefined && (via === undefined || cfg0.defaultGateway === via);
    if (!matchStatic && !matchDefault) {
      ctx.stderr.print('RTNETLINK answers: No such process');
      return 2;
    }
    ctx.host.configure((cfg) => {
      if (matchDefault) delete cfg.defaultGateway;
      else cfg.staticRoutes = cfg.staticRoutes.filter((r) => r !== cfg.staticRoutes.find((x) => x.network === dest.network && x.mask === dest.mask && (via === undefined || x.nextHop === via)));
    });
    return 0;
  }
  if (via === undefined && devName === undefined) {
    ctx.stderr.print('Error: either "to" is duplicate, or "via" is a garbage.');
    return 1;
  }
  if (via !== undefined && !reachableDirectly(ctx, via)) {
    ctx.stderr.print('Error: Nexthop has invalid gateway.');
    return 2;
  }
  const exists = isDefault ? cfg0.defaultGateway !== undefined : cfg0.staticRoutes.some((r) => r.network === dest.network && r.mask === dest.mask);
  if (exists && verb === 'add') {
    ctx.stderr.print('RTNETLINK answers: File exists');
    return 2;
  }
  ctx.host.configure((cfg) => {
    if (isDefault && via !== undefined) {
      cfg.defaultGateway = via;
      return;
    }
    cfg.staticRoutes = cfg.staticRoutes.filter((r) => !(r.network === dest.network && r.mask === dest.mask));
    const route: { network: string; mask: string; nextHop?: string; exitInterface?: string } = { network: dest.network, mask: dest.mask };
    if (via !== undefined) route.nextHop = via;
    else route.exitInterface = devName;
    cfg.staticRoutes.push(route);
  });
  return 0;
}

function showRoute(ctx: CommandContext, args: string[]): number {
  let dev: string | undefined;
  let filter: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'dev') dev = args[++k];
    else if (['table', 'proto', 'scope', 'type', 'via', 'src', 'metric'].includes(args[k])) k++;
    else if (args[k] !== 'show' && args[k] !== 'list') filter = args[k];
  }
  let routes = mainRoutes(ctx.host);
  if (dev) routes = routes.filter((r) => r.interface === dev);
  if (filter === 'default') routes = routes.filter((r) => r.prefixLen === 0);
  else if (filter && filter !== 'all') {
    const d = parseDest(ctx, filter);
    if (!d) return 1;
    routes = routes.filter((r) => r.network === d.network && r.prefixLen === d.prefix);
  }
  for (const r of routes) ctx.stdout.print(routeLine(r, sourceAddressFor(ctx.host, r.interface)));
  return 0;
}

function routeGet(ctx: CommandContext, args: string[]): number {
  const target = args.find((a) => a !== 'to' && a !== 'get');
  if (!target || !isValidIpv4(target.split('/')[0])) {
    ctx.stderr.print(`Error: inet address is expected rather than "${target ?? ''}".`);
    return 1;
  }
  const uid = ctx.user.uid;
  const own = listIfaces(ctx.host).find((i) => i.address === target && i.adminUp);
  if (own || target.startsWith('127.')) {
    ctx.stdout.print(`local ${target} dev lo src ${target} uid ${uid} `);
    ctx.stdout.print('    cache <local> ');
    return 0;
  }
  const r = lookupRoute(ctx.host, target);
  if (!r) {
    ctx.stderr.print('RTNETLINK answers: Network is unreachable');
    return 2;
  }
  const src = sourceAddressFor(ctx.host, r.interface);
  ctx.stdout.print(`${target}${r.nextHop ? ` via ${r.nextHop}` : ''} dev ${r.interface} src ${src} uid ${uid} `);
  ctx.stdout.print('    cache ');
  return 0;
}

// ───────────── neigh
function neighState(ageMs: number): string {
  return ageMs < 30_000 ? 'REACHABLE' : 'STALE';
}

function neighShow(ctx: CommandContext, args: string[], o: Opts): number {
  let dev: string | undefined;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === 'dev') dev = args[++k];
  }
  const dd = ctx.host.device();
  const entries = dd.runtime.arpTable.filter((e) => !dev || e.interface === dev).sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  for (const e of entries) {
    const state = neighState(ctx.host.now() - e.learnedAt);
    ctx.stdout.print(o.brief ? `${padR(e.ip, 16)} ${padR(state, 14)}${e.mac} ` : `${e.ip} dev ${e.interface} lladdr ${e.mac} ${state}`);
  }
  return 0;
}

function neighFlush(ctx: CommandContext, args: string[]): number {
  if (!ctx.isRoot) {
    ctx.stderr.print(EPERM);
    return 2;
  }
  void args;
  ctx.host.clearArp();
  return 0;
}

function run(ctx: CommandContext): number {
  const args = ctx.argv.slice(1);
  const o: Opts = { family4: false, brief: false, oneline: false, stats: false };
  while (args[0]?.startsWith('-')) {
    const a = args.shift()!;
    if (a === '-4' || a === '-family' && args[0] === 'inet') o.family4 = true;
    else if (a === '-6') {
      ctx.stderr.print('Aviso (simulador): IPv6 no está modelado; no hay direcciones inet6 configurables.');
    } else if (a === '-br' || a === '-brief' || a === '-b') o.brief = true;
    else if (a === '-o' || a === '-oneline') o.oneline = true;
    else if (a === '-s' || a === '-stats' || a === '-statistics') o.stats = true;
    else if (a === '-c' || a === '-color' || a.startsWith('-color') || a === '-d' || a === '-details' || a === '-h' || a === '-human' || a === '-human-readable' || a === '-j' || a === '-p') continue;
    else {
      ctx.stderr.print(`Option "${a}" is unknown, try "ip -help".`);
      return 1;
    }
  }
  const obj = args.shift();
  if (obj === undefined) {
    ctx.stderr.print('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }');
    ctx.stderr.print('where  OBJECT := { address | link | neighbor | route }');
    return 255;
  }
  const verbOf = (list: string[], def: string): string => {
    const v = args[0];
    if (v === undefined) return def;
    const hit = list.find((x) => abbrev(v, x, v === 'a' || v === 'd' || v === 's' || v === 'l' ? 1 : 2));
    if (hit) {
      args.shift();
      return hit;
    }
    return '';
  };
  const unknownCmd = (o2: string): number => {
    ctx.stderr.print(`Command "${args[0]}" is unknown, try "ip ${o2} help".`);
    return 1;
  };
  if (abbrev(obj, 'address', 1) || obj === 'addr') {
    const verb = verbOf(['show', 'list', 'add', 'delete', 'flush', 'replace'], 'show');
    if (verb === 'show' || verb === 'list') return showAddr(ctx, args, o);
    if (verb === 'add') return addrModify(ctx, 'add', args);
    if (verb === 'delete') return addrModify(ctx, 'del', args);
    if (verb === 'flush') return addrModify(ctx, 'flush', args);
    if (verb === 'replace') return addrModify(ctx, 'replace', args);
    return unknownCmd('addr');
  }
  if (abbrev(obj, 'link', 1) && obj !== 'a') {
    const verb = verbOf(['show', 'list', 'set', 'add', 'delete'], 'show');
    if (verb === 'show' || verb === 'list') return showLink(ctx, args, o);
    if (verb === 'set') return linkSet(ctx, args);
    if (verb === 'add') return linkAddDel(ctx, 'add', args);
    if (verb === 'delete') return linkAddDel(ctx, 'del', args);
    return unknownCmd('link');
  }
  if (abbrev(obj, 'route', 1)) {
    const verb = verbOf(['show', 'list', 'add', 'delete', 'replace', 'change', 'get'], 'show');
    if (verb === 'show' || verb === 'list') return showRoute(ctx, args);
    if (verb === 'add' || verb === 'replace' || verb === 'change') return routeModify(ctx, verb === 'change' ? 'change' : verb, args);
    if (verb === 'delete') return routeModify(ctx, 'del', args);
    if (verb === 'get') return routeGet(ctx, args);
    return unknownCmd('route');
  }
  if (abbrev(obj, 'neighbor', 1) || obj === 'neigh' || obj === 'neighbour') {
    const verb = verbOf(['show', 'list', 'flush', 'add', 'delete', 'replace'], 'show');
    if (verb === 'show' || verb === 'list') return neighShow(ctx, args, o);
    if (verb === 'flush') return neighFlush(ctx, args);
    if (verb === 'add' || verb === 'delete' || verb === 'replace') {
      if (!ctx.isRoot) {
        ctx.stderr.print(EPERM);
        return 2;
      }
      ctx.stderr.print('Aviso (simulador): las entradas ARP estáticas no están modeladas; usa ip neigh flush para vaciar la tabla.');
      return 1;
    }
    return unknownCmd('neigh');
  }
  ctx.stderr.print(`Object "${obj}" is unknown, try "ip help".`);
  return 1;
}

registerCommand({
  name: 'ip',
  summary: 'muestra y configura interfaces, direcciones IP, rutas y la tabla ARP (neighbors)',
  usage: 'ip [-4] [-br] [-s] OBJETO [COMANDO] [argumentos]',
  category: 'network',
  path: '/usr/sbin',
  help: `OBJETOS
  addr   direcciones IP de cada interfaz:  ip addr [show] [dev eth0],  ip -br addr
         ip addr add 192.168.1.10/24 dev eth0   |   ip addr del ...   |   ip addr flush dev eth0
  link   estado de las interfaces:  ip link show,  ip link set eth0 up|down
         ip link add link eth0 name eth0.10 type vlan id 10
  route  tabla de rutas:  ip route,  ip route add default via 192.168.1.1
         ip route add 10.0.0.0/24 via 192.168.1.254 [dev eth0],  ip route del ...,  ip route get 8.8.8.8
  neigh  tabla ARP (vecinos):  ip neigh,  ip neigh flush all

Cambiar direcciones, rutas o el estado de un link requiere root: usa sudo.
Solo se admite una dirección IPv4 por interfaz (limitación del simulador).

EJEMPLOS
  sudo ip addr add 192.168.1.50/24 dev eth0
  sudo ip link set eth0 up
  sudo ip route add default via 192.168.1.1
  ip route get 8.8.8.8`,
  run,
  complete({ argv, current, host }) {
    const objs = ['addr', 'link', 'route', 'neigh'];
    const verbsByObj: Record<string, string[]> = {
      addr: ['show', 'add', 'del', 'flush'],
      link: ['show', 'set', 'add', 'del'],
      route: ['show', 'add', 'del', 'get', 'replace'],
      neigh: ['show', 'flush'],
    };
    const words = argv.slice(1).filter((w) => !w.startsWith('-'));
    if (words.length === 0) return objs;
    const prev = argv[argv.length - 1];
    if (prev === 'dev' || prev === 'link') return ifaceNames(host);
    if (words.length === 1) return verbsByObj[words[0]] ?? [];
    if (words[0] === 'link' && words[1] === 'set' && words.length === 2) return ifaceNames(host);
    if (words[0] === 'link' && words[1] === 'set') return ['up', 'down'];
    if (words[0] === 'route' && words.length >= 3) return ['via', 'dev', 'default'].filter((x) => x.startsWith(current));
    return [];
  },
});

void maskToPrefix;
void prefixToMask;
