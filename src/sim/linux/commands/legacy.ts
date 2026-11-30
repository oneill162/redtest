/** net-tools era commands: ifconfig, route, arp. */
import { inSubnet, isValidIpv4, isValidMask, networkAddress, parseCidr } from '@/lib/ipv4';
import { ensureInterface } from '../../core/builder';
import { humanBytes, padR } from '../fmt';
import { broadcastAddress, ifaceNames, listIfaces, mainRoutes, type IfaceView } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { parseOpts, badOption } from './util';

function ifconfigBlock(i: IfaceView): string[] {
  const c = i.counters;
  if (i.loopback) {
    return [
      'lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536',
      '        inet 127.0.0.1  netmask 255.0.0.0',
      '        inet6 ::1  prefixlen 128  scopeid 0x10<host>',
      '        loop  txqueuelen 1000  (Local Loopback)',
      `        RX packets ${c.rxFrames}  bytes ${c.rxBytes} (${humanBytes(c.rxBytes)})`,
      '        RX errors 0  dropped 0  overruns 0  frame 0',
      `        TX packets ${c.txFrames}  bytes ${c.txBytes} (${humanBytes(c.txBytes)})`,
      '        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0',
    ];
  }
  const running = i.adminUp && i.carrier;
  const flags = [i.adminUp ? 'UP' : '', 'BROADCAST', running ? 'RUNNING' : '', 'MULTICAST'].filter(Boolean);
  const num = (i.adminUp ? 1 : 0) + 2 + (running ? 64 : 0) + 4096; // UP | BROADCAST | RUNNING | MULTICAST
  const lines = [`${i.name}: flags=${num}<${flags.join(',')}>  mtu ${i.mtu}`];
  if (i.address && i.mask) {
    const brd = broadcastAddress(i);
    lines.push(`        inet ${i.address}  netmask ${i.mask}${brd ? `  broadcast ${brd}` : ''}`);
  }
  if (i.adminUp && i.carrier) lines.push(`        inet6 ${i.linkLocal6}  prefixlen 64  scopeid 0x20<link>`);
  lines.push(`        ether ${i.mac}  txqueuelen 1000  (Ethernet)`);
  lines.push(`        RX packets ${c.rxFrames}  bytes ${c.rxBytes} (${humanBytes(c.rxBytes)})`);
  lines.push(`        RX errors ${c.errors}  dropped ${c.drops}  overruns 0  frame 0`);
  lines.push(`        TX packets ${c.txFrames}  bytes ${c.txBytes} (${humanBytes(c.txBytes)})`);
  lines.push('        TX errors 0  dropped 0 overruns 0  carrier 0  collisions 0');
  return lines;
}

function ifconfig(ctx: CommandContext): number {
  const args = ctx.argv.slice(1);
  const all = args.includes('-a');
  const pos = args.filter((a) => a !== '-a' && a !== '-s' && a !== '-v');
  const list = listIfaces(ctx.host);
  if (pos.length === 0) {
    const shown = list.filter((i) => all || i.loopback || i.adminUp);
    shown.forEach((i, n) => {
      for (const l of ifconfigBlock(i)) ctx.stdout.print(l);
      if (n < shown.length - 1) ctx.stdout.print('');
    });
    return 0;
  }
  const name = pos[0];
  const iface = list.find((i) => i.name === name);
  if (!iface) {
    ctx.stderr.print(`${name}: error fetching interface information: Device not found`);
    return 1;
  }
  const rest = pos.slice(1);
  if (rest.length === 0) {
    for (const l of ifconfigBlock(iface)) ctx.stdout.print(l);
    return 0;
  }
  if (!ctx.isRoot) {
    ctx.stderr.print(rest.includes('up') || rest.includes('down') ? 'SIOCSIFFLAGS: Operation not permitted' : 'SIOCSIFADDR: Operation not permitted');
    return 255;
  }
  let address: string | undefined;
  let mask: string | undefined;
  let up: boolean | undefined;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (w === 'up') up = true;
    else if (w === 'down') up = false;
    else if (w === 'netmask') {
      mask = rest[++k];
      if (!mask || !isValidMask(mask)) {
        ctx.stderr.print(`ifconfig: \`${mask ?? ''}' is not a valid netmask`);
        return 255;
      }
    } else if (w === 'broadcast' || w === 'mtu' || w === 'metric') k++;
    else if (w === 'promisc' || w === '-promisc' || w === 'arp' || w === '-arp') continue;
    else if (w.includes('/')) {
      const c = parseCidr(w);
      if (!c) {
        ctx.stderr.print(`ifconfig: \`${w}' is not a valid address`);
        return 255;
      }
      address = c.address;
      mask = c.mask;
    } else if (isValidIpv4(w)) address = w;
    else {
      ctx.stderr.print(`ifconfig: \`${w}' is not an IPv4 address`);
      return 255;
    }
  }
  if (iface.loopback) return 0;
  ctx.host.configure((cfg) => {
    const ifc = ensureInterface(cfg, name);
    if (address) {
      ifc.ipv4 = { address, mask: mask ?? ifc.ipv4?.mask ?? defaultMask(address) };
      delete ifc.dhcpClient;
      if (up === undefined) ifc.shutdown = false;
    } else if (mask && ifc.ipv4) ifc.ipv4 = { address: ifc.ipv4.address, mask };
    if (up !== undefined) ifc.shutdown = !up;
  });
  return 0;
}

function defaultMask(address: string): string {
  const first = Number(address.split('.')[0]);
  return first < 128 ? '255.0.0.0' : first < 192 ? '255.255.0.0' : '255.255.255.0';
}

registerCommand({
  name: 'ifconfig',
  summary: 'muestra y configura interfaces de red (herramienta clásica de net-tools)',
  usage: 'ifconfig [-a] [interfaz] [dirección [netmask máscara]] [up|down]',
  category: 'network',
  path: '/usr/sbin',
  help: `Sin argumentos lista las interfaces activas; con -a también las apagadas.
Modificar una interfaz requiere root.

EJEMPLOS
  ifconfig
  ifconfig eth0
  sudo ifconfig eth0 192.168.1.50 netmask 255.255.255.0 up
  sudo ifconfig eth0 down

Hoy se prefiere "ip addr" y "ip link".`,
  run: ifconfig,
  complete: ({ argv, host }) => (argv.length === 1 ? ifaceNames(host) : ['up', 'down', 'netmask']),
});

// ───────────── route
function routeCmd(ctx: CommandContext): number {
  const args = ctx.argv.slice(1);
  const numeric = args.includes('-n');
  const rest = args.filter((a) => a !== '-n' && a !== '-e' && a !== '-ee' && a !== '-v');
  if (rest.length === 0) {
    ctx.stdout.print('Kernel IP routing table');
    ctx.stdout.print('Destination     Gateway         Genmask         Flags Metric Ref    Use Iface');
    for (const r of mainRoutes(ctx.host)) {
      const dest = !numeric && r.prefixLen === 0 ? 'default' : r.network;
      const line = `${padR(dest, 16)}${padR(r.nextHop ?? '0.0.0.0', 16)}${padR(r.mask, 16)}${padR(r.nextHop ? 'UG' : 'U', 6)}${padR(String(r.metric), 7)}${padR('0', 7)}${'0'.padStart(3)} ${r.interface ?? ''}`;
      ctx.stdout.print(line);
    }
    return 0;
  }
  const verb = rest.shift();
  if (verb !== 'add' && verb !== 'del') {
    ctx.stderr.print('Usage: route [-nNvee] [-FC] [<AF>]           List kernel routing tables');
    ctx.stderr.print('       route [-v] [-FC] {add|del|flush} ...  Modify routing table for AF.');
    return 1;
  }
  if (!ctx.isRoot) {
    ctx.stderr.print('SIOCADDRT: Operation not permitted');
    return 255;
  }
  let net: string | undefined;
  let mask: string | undefined;
  let gw: string | undefined;
  let dev: string | undefined;
  let isDefault = false;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (w === 'default') isDefault = true;
    else if (w === '-net' || w === '-host') {
      const target = rest[++k];
      if (w === '-host') {
        net = target;
        mask = '255.255.255.255';
      } else if (target?.includes('/')) {
        const c = parseCidr(target);
        if (c) {
          net = c.address;
          mask = c.mask;
        }
      } else net = target;
    } else if (w === 'netmask') mask = rest[++k];
    else if (w === 'gw') gw = rest[++k];
    else if (w === 'dev') dev = rest[++k];
    else if (w === 'metric') k++;
    else if (isValidIpv4(w) && !net) net = w;
    else if (w.includes('/') && !net) {
      const c = parseCidr(w);
      if (c) {
        net = c.address;
        mask = c.mask;
      }
    }
  }
  if (isDefault) {
    net = '0.0.0.0';
    mask = '0.0.0.0';
  }
  if (!net) {
    ctx.stderr.print('Usage: route [-nNvee] [-FC] [<AF>]           List kernel routing tables');
    return 1;
  }
  mask ??= isValidIpv4(net) ? defaultMask(net) : '255.255.255.255';
  if (!isValidMask(mask)) {
    ctx.stderr.print('route: netmask doesn\'t match route address');
    return 255;
  }
  if (networkAddress(net, mask) !== net) {
    ctx.stderr.print("route: netmask doesn't match route address");
    return 255;
  }
  const cfg0 = ctx.host.device().config;
  if (verb === 'del') {
    const found = (isDefault && cfg0.defaultGateway !== undefined && (!gw || cfg0.defaultGateway === gw)) || cfg0.staticRoutes.some((r) => r.network === net && r.mask === mask && (!gw || r.nextHop === gw));
    if (!found) {
      ctx.stderr.print('SIOCDELRT: No such process');
      return 7;
    }
    ctx.host.configure((cfg) => {
      if (isDefault && cfg.defaultGateway !== undefined) delete cfg.defaultGateway;
      else cfg.staticRoutes = cfg.staticRoutes.filter((r) => !(r.network === net && r.mask === mask && (!gw || r.nextHop === gw)));
    });
    return 0;
  }
  if (gw !== undefined && !isValidIpv4(gw)) {
    ctx.stderr.print(`route: resolving ${gw}... Name or service not known`);
    return 255;
  }
  if (gw !== undefined && !listIfaces(ctx.host).some((i) => !i.loopback && i.address && i.mask && i.adminUp && i.carrier && inSubnet(gw!, i.address, i.mask))) {
    ctx.stderr.print('SIOCADDRT: Network is unreachable');
    return 7;
  }
  if (gw === undefined && !dev) {
    ctx.stderr.print('route: gateway or device required');
    return 255;
  }
  if (dev && !listIfaces(ctx.host).some((i) => i.name === dev)) {
    ctx.stderr.print('SIOCADDRT: No such device');
    return 7;
  }
  const exists = isDefault ? cfg0.defaultGateway !== undefined : cfg0.staticRoutes.some((r) => r.network === net && r.mask === mask);
  if (exists) {
    ctx.stderr.print('SIOCADDRT: File exists');
    return 7;
  }
  ctx.host.configure((cfg) => {
    if (isDefault && gw) {
      cfg.defaultGateway = gw;
      return;
    }
    const r: { network: string; mask: string; nextHop?: string; exitInterface?: string } = { network: net!, mask: mask! };
    if (gw) r.nextHop = gw;
    else r.exitInterface = dev;
    cfg.staticRoutes.push(r);
  });
  return 0;
}

registerCommand({
  name: 'route',
  summary: 'muestra o modifica la tabla de rutas (herramienta clásica de net-tools)',
  usage: 'route [-n] | route add|del [-net red netmask máscara | default] [gw puerta] [dev interfaz]',
  category: 'network',
  path: '/usr/sbin',
  help: `Sin argumentos muestra la tabla de rutas; -n evita resolver nombres.
Modificar rutas requiere root.

EJEMPLOS
  route -n
  sudo route add default gw 192.168.1.1
  sudo route add -net 10.0.0.0 netmask 255.255.255.0 gw 192.168.1.254
  sudo route del default

Hoy se prefiere "ip route".`,
  run: routeCmd,
  complete: ({ argv }) => (argv.length === 1 ? ['add', 'del', '-n'] : ['default', '-net', 'gw', 'dev', 'netmask']),
});

// ───────────── arp
function arpCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'anvedsi', values: 'iHt' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const dd = ctx.host.device();
  const entries = [...dd.runtime.arpTable].sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  if (parsed.flags.has('d')) {
    if (!ctx.isRoot) {
      ctx.stderr.print('SIOCDARP(dontpub): Operation not permitted');
      return 255;
    }
    ctx.host.clearArp();
    return 0;
  }
  if (entries.length === 0) return 0;
  if (parsed.flags.has('a')) {
    for (const e of entries) {
      const name = dd.config.hosts.find((h) => h.address === e.ip)?.name ?? (dd.config.defaultGateway === e.ip ? '_gateway' : '?');
      ctx.stdout.print(`${name} (${e.ip}) at ${e.mac} [ether] on ${e.interface}`);
    }
    return 0;
  }
  const w = [25, 8, 20, 16];
  ctx.stdout.print(`${padR('Address', w[0])}${padR('HWtype', w[1])}${padR('HWaddress', w[2])}${padR('Flags Mask', w[3])}Iface`);
  for (const e of entries) ctx.stdout.print(`${padR(e.ip, w[0])}${padR('ether', w[1])}${padR(e.mac, w[2])}${padR('C', w[3])}${e.interface}`);
  return 0;
}

registerCommand({
  name: 'arp',
  summary: 'muestra la tabla ARP: qué MAC corresponde a cada IP vecina',
  usage: 'arp [-n] [-a] [-d]',
  category: 'network',
  path: '/usr/sbin',
  help: `Muestra las entradas aprendidas por ARP. -n no resuelve nombres, -a usa el formato de BSD, -d (root) vacía la tabla.

EJEMPLOS
  arp -n
  arp -a

Hoy se prefiere "ip neigh".`,
  run: arpCmd,
});
