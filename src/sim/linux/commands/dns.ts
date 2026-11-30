/** Name resolution tools: dig, nslookup, host, getent, resolvectl. */
import { isValidIpv4 } from '@/lib/ipv4';
import { padR } from '../fmt';
import { dateDefault, wallClock } from '../identity';
import { ifaceNames, listIfaces } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext, DnsQueryResult } from '../types';
import { badOption, knownHostNames, parseOpts } from './util';

interface Outcome {
  kind: 'ok' | 'nxdomain' | 'noserver' | 'timeout';
  address?: string;
  server: string;
  elapsedMs: number;
}

function hashId(text: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0;
  return h % 65536;
}

/** One DNS-only lookup (never the hosts table), optionally aimed at a specific server. */
async function lookup(ctx: CommandContext, name: string, server?: string): Promise<Outcome> {
  const cfg = ctx.host.device().config;
  const servers = server ? [server] : cfg.nameServers;
  if (servers.length === 0) return { kind: 'noserver', server: '', elapsedMs: 0 };
  if (isValidIpv4(name)) return { kind: 'nxdomain', server: servers[0], elapsedMs: 1 };
  const task = ctx.host.dnsQuery(name, { server, skipHosts: true });
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  const res: DnsQueryResult = await task.promise;
  ctx.signal.removeEventListener('abort', onAbort);
  const used = res.server ?? servers[0];
  if (res.address) return { kind: 'ok', address: res.address, server: used, elapsedMs: res.elapsedMs ?? 0 };
  if (res.error === 'timeout' || res.error === 'no-server' || res.error === 'unreachable') return { kind: 'timeout', server: used, elapsedMs: res.elapsedMs ?? 0 };
  return { kind: 'nxdomain', server: used, elapsedMs: res.elapsedMs ?? 0 };
}

const fqdn = (n: string): string => (n.endsWith('.') ? n : `${n}.`).toLowerCase();

// ───────────── dig
async function digCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1);
  let server: string | undefined;
  let name: string | undefined;
  let type = 'A';
  const plus = new Set<string>();
  let reverse = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.startsWith('@')) server = a.slice(1);
    else if (a.startsWith('+')) plus.add(a.slice(1));
    else if (a === '-x') reverse = true;
    else if (a === '-t') type = (args[++k] ?? 'A').toUpperCase();
    else if (a === '-q') name = args[++k];
    else if (a.startsWith('-')) continue;
    else if (name === undefined) name = a;
    else if (/^[A-Za-z]+$/.test(a) && ['A', 'AAAA', 'MX', 'NS', 'TXT', 'PTR', 'CNAME', 'SOA', 'ANY'].includes(a.toUpperCase())) type = a.toUpperCase();
  }
  if (name === undefined) {
    name = '.';
    type = 'NS';
  }
  if (reverse) {
    const host = ctx.host.device().config.hosts.find((h) => h.address === name);
    const arpa = `${name.split('.').reverse().join('.')}.in-addr.arpa`;
    return printDig(ctx, arpa, 'PTR', plus, host ? { kind: 'ok', address: host.name, server: server ?? ctx.host.device().config.nameServers[0] ?? '', elapsedMs: 1 } : await lookup(ctx, arpa, server), server);
  }
  const found = await lookup(ctx, name, server);
  const out: Outcome = type === 'A' ? found : { ...found, address: undefined };
  return printDig(ctx, name, type, plus, out, server);
}

function printDig(ctx: CommandContext, name: string, type: string, plus: Set<string>, out: Outcome, atServer?: string): number {
  const o = ctx.stdout;
  const short = plus.has('short');
  const answerOnly = plus.has('noall') && plus.has('answer');
  if (out.kind === 'noserver' || out.kind === 'timeout') {
    if (short) return 9;
    if (out.kind === 'timeout' || atServer) {
      if (!plus.has('nocmd')) {
        o.print('');
        o.print(`; <<>> DiG 9.18.18-0ubuntu0.22.04.2-Ubuntu <<>> ${[atServer ? `@${atServer}` : '', name].filter(Boolean).join(' ')}`);
        o.print(';; global options: +cmd');
      }
      for (let i = 0; i < 3; i++) ctx.stderr.print(`;; communications error to ${out.server || atServer}#53: timed out`);
      ctx.stderr.print(';; no servers could be reached');
    } else {
      ctx.stderr.print(';; connection timed out; no servers could be reached');
    }
    return 9;
  }
  const answer = out.kind === 'ok' && out.address !== undefined && (type === 'A' || type === 'PTR');
  if (short) {
    if (answer) o.print(type === 'PTR' ? `${out.address}.` : out.address!);
    return 0;
  }
  const qname = fqdn(name);
  if (!plus.has('nocmd') && !answerOnly) {
    o.print('');
    o.print(`; <<>> DiG 9.18.18-0ubuntu0.22.04.2-Ubuntu <<>> ${[atServer ? `@${atServer}` : '', name, type !== 'A' ? type : ''].filter(Boolean).join(' ')}`);
    o.print(';; global options: +cmd');
  }
  if (!answerOnly) {
    o.print(';; Got answer:');
    o.print(`;; ->>HEADER<<- opcode: QUERY, status: ${out.kind === 'nxdomain' ? 'NXDOMAIN' : 'NOERROR'}, id: ${hashId(qname, ctx.host.now())}`);
    o.print(`;; flags: qr rd ra; QUERY: 1, ANSWER: ${answer ? 1 : 0}, AUTHORITY: 0, ADDITIONAL: 1`);
    o.print('');
    o.print(';; OPT PSEUDOSECTION:');
    o.print('; EDNS: version: 0, flags:; udp: 65494');
    o.print(';; QUESTION SECTION:');
    o.print(`;${qname.padEnd(Math.max(qname.length, 0))}\t\tIN\t${type}`);
    o.print('');
  }
  if (answer) {
    o.print(';; ANSWER SECTION:');
    o.print(`${qname}\t\t300\tIN\t${type}\t${type === 'PTR' ? `${out.address}.` : out.address}`);
    o.print('');
  } else if (out.kind === 'ok' && !answerOnly) {
    // NOERROR with an empty answer (record type not modelled)
  }
  if (!answerOnly) {
    o.print(`;; Query time: ${out.elapsedMs} msec`);
    o.print(`;; SERVER: ${out.server}#53(${out.server}) (UDP)`);
    o.print(`;; WHEN: ${dateDefault(wallClock(ctx.host.now()))}`);
    o.print(`;; MSG SIZE  rcvd: ${answer ? 56 + name.length : 40 + name.length}`);
    o.print('');
  }
  return 0;
}

registerCommand({
  name: 'dig',
  summary: 'consulta un servidor DNS y muestra la respuesta completa (secciones QUESTION y ANSWER)',
  usage: 'dig [@servidor] nombre [tipo] [+short]',
  category: 'network',
  help: `Consulta DNS sin usar el archivo /etc/hosts. Estado de la respuesta (status):
  NOERROR    el nombre existe     NXDOMAIN   el nombre no existe en ese servidor
  "no servers could be reached": no hay servidor DNS configurado o no responde

Solo se modelan registros A (los demás tipos devuelven respuesta vacía). Con @servidor la consulta va a ese servidor.

EJEMPLOS
  dig intranet.local
  dig @10.0.0.53 intranet.local +short`,
  run: digCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── nslookup
async function nslookupCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1).filter((a) => !a.startsWith('-'));
  const name = args[0];
  if (!name) {
    ctx.stderr.print('Aviso (simulador): el modo interactivo de nslookup no está disponible; usa nslookup nombre [servidor].');
    return 1;
  }
  const out = await lookup(ctx, name, args[1]);
  if (out.kind === 'noserver' || out.kind === 'timeout') {
    ctx.stderr.print(';; connection timed out; no servers could be reached');
    return 1;
  }
  ctx.stdout.print(`Server:\t\t${out.server}`);
  ctx.stdout.print(`Address:\t${out.server}#53`);
  ctx.stdout.print('');
  if (out.kind === 'nxdomain') {
    ctx.stdout.print(`** server can't find ${name}: NXDOMAIN`);
    ctx.stdout.print('');
    return 1;
  }
  ctx.stdout.print('Non-authoritative answer:');
  ctx.stdout.print(`Name:\t${name}`);
  ctx.stdout.print(`Address: ${out.address}`);
  ctx.stdout.print('');
  return 0;
}

registerCommand({
  name: 'nslookup',
  summary: 'consulta DNS sencilla: traduce un nombre a dirección IP usando el servidor DNS',
  usage: 'nslookup nombre [servidor]',
  category: 'network',
  help: `Muestra qué servidor DNS respondió y la dirección obtenida. "NXDOMAIN" = el nombre no existe.
No usa /etc/hosts: solo DNS.

EJEMPLOS
  nslookup intranet.local
  nslookup intranet.local 10.0.0.53`,
  run: nslookupCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── host
async function hostCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1);
  const pos: string[] = [];
  for (let k = 0; k < args.length; k++) {
    if (args[k] === '-t' || args[k] === '-W' || args[k] === '-R') k++;
    else if (!args[k].startsWith('-')) pos.push(args[k]);
  }
  const name = pos[0];
  if (!name) {
    ctx.stderr.print('Usage: host [-aCdilrTvVw] [-c class] [-N ndots] [-t type] [-W time]');
    ctx.stderr.print('            [-R number] [-m flag] [-p port] hostname [server]');
    return 1;
  }
  if (isValidIpv4(name)) {
    const arpa = `${name.split('.').reverse().join('.')}.in-addr.arpa`;
    const hit = ctx.host.device().config.hosts.find((h) => h.address === name);
    if (hit) ctx.stdout.print(`${arpa} domain name pointer ${hit.name}.`);
    else {
      ctx.stdout.print(`Host ${arpa} not found: 3(NXDOMAIN)`);
      return 1;
    }
    return 0;
  }
  const out = await lookup(ctx, name, pos[1]);
  if (out.kind === 'noserver' || out.kind === 'timeout') {
    ctx.stderr.print(';; connection timed out; no servers could be reached');
    return 1;
  }
  if (out.kind === 'nxdomain') {
    ctx.stdout.print(`Host ${name} not found: 3(NXDOMAIN)`);
    return 1;
  }
  ctx.stdout.print(`${name} has address ${out.address}`);
  return 0;
}

registerCommand({
  name: 'host',
  summary: 'traduce un nombre a IP (y al revés) con una salida de una sola línea',
  usage: 'host nombre|IP [servidor]',
  category: 'network',
  help: `Consulta DNS (no /etc/hosts). "not found: 3(NXDOMAIN)" = el nombre no existe.

EJEMPLOS
  host intranet.local
  host 10.0.0.20`,
  run: hostCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── getent
async function getentCmd(ctx: CommandContext): Promise<number> {
  const [db, ...keys] = ctx.argv.slice(1);
  const os = ctx.os.get();
  if (db === 'hosts' || db === 'ahosts' || db === 'ahostsv4') {
    if (keys.length === 0) {
      for (const h of ctx.host.device().config.hosts) ctx.stdout.print(`${padR(h.address, 15)} ${h.name}`);
      return 0;
    }
    let code = 0;
    for (const key of keys) {
      if (isValidIpv4(key)) {
        const hit = ctx.host.device().config.hosts.find((h) => h.address === key);
        if (hit) ctx.stdout.print(`${padR(key, 15)} ${hit.name}`);
        else code = 2;
        continue;
      }
      const res = await ctx.host.resolveName(key).promise;
      if (res.address) ctx.stdout.print(`${padR(res.address, 15)} ${key}`);
      else code = 2;
    }
    return code;
  }
  if (db === 'passwd') {
    for (const u of os.users.filter((x) => keys.length === 0 || keys.includes(x.name) || keys.includes(String(x.uid)))) ctx.stdout.print(`${u.name}:x:${u.uid}:${u.gid}:${u.gecos}:${u.home}:${u.shell}`);
    return 0;
  }
  if (db === 'group') {
    for (const g of os.groups.filter((x) => keys.length === 0 || keys.includes(x.name) || keys.includes(String(x.gid)))) {
      ctx.stdout.print(`${g.name}:x:${g.gid}:${os.users.filter((u) => u.groups.includes(g.name)).map((u) => u.name).join(',')}`);
    }
    return 0;
  }
  if (!db) {
    ctx.stderr.print('Usage: getent [OPTION...] database [key ...]');
    return 1;
  }
  ctx.stderr.print(`Unknown database: ${db}`);
  ctx.stderr.print('Try `getent --help\' or `getent --usage\' for more information.');
  return 1;
}

registerCommand({
  name: 'getent',
  summary: 'consulta las bases del sistema (hosts, passwd, group) como lo hacen las aplicaciones',
  usage: 'getent hosts [nombre]',
  category: 'network',
  help: `"getent hosts nombre" resuelve igual que una aplicación: primero /etc/hosts y luego DNS.
Sin resultado no imprime nada y devuelve código 2.

EJEMPLOS
  getent hosts servidor
  getent passwd admin`,
  run: getentCmd,
  complete: ({ argv, host }) => (argv.length === 1 ? ['hosts', 'passwd', 'group'] : knownHostNames({ host })),
});

// ───────────── resolvectl
function dnsList(ctx: CommandContext): string[] {
  const cfg = ctx.host.device().config;
  const learned = Object.values(ctx.host.device().runtime.dhcpClients).flatMap((c) => c.dnsServers ?? []);
  return [...new Set([...cfg.nameServers, ...learned])];
}

async function resolvectlCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'ph4', longFlags: ['no-pager'] });
  if (parsed.error) return badOption(ctx, parsed.error);
  const [sub = 'status', ...rest] = parsed.rest;
  const ifaces = listIfaces(ctx.host).filter((i) => !i.loopback && !i.parent);
  const servers = dnsList(ctx);
  if (sub === 'status') {
    ctx.stdout.print('Global');
    ctx.stdout.print('       Protocols: -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported');
    ctx.stdout.print('resolv.conf mode: stub');
    const shown = rest[0] ? ifaces.filter((i) => i.name === rest[0]) : ifaces;
    if (rest[0] && shown.length === 0) {
      ctx.stderr.print(`Failed to resolve interface "${rest[0]}": No such device`);
      return 1;
    }
    for (const i of shown) {
      ctx.stdout.print('');
      ctx.stdout.print(`Link ${i.index} (${i.name})`);
      ctx.stdout.print(`    Current Scopes: ${servers.length ? 'DNS' : 'none'}`);
      ctx.stdout.print(`         Protocols: ${servers.length ? '+DefaultRoute' : '-DefaultRoute'} +LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported`);
      if (servers.length) {
        ctx.stdout.print(`Current DNS Server: ${servers[0]}`);
        ctx.stdout.print(`       DNS Servers: ${servers.join(' ')}`);
      }
    }
    return 0;
  }
  if (sub === 'dns') {
    const [ifName, ...addrs] = rest;
    if (!ifName) {
      ctx.stdout.print('Global:');
      for (const i of ifaces) ctx.stdout.print(`Link ${i.index} (${i.name}): ${servers.join(' ')}`.trimEnd());
      return 0;
    }
    const iface = ifaces.find((i) => i.name === ifName);
    if (!iface) {
      ctx.stderr.print(`Failed to resolve interface "${ifName}": No such device`);
      return 1;
    }
    if (addrs.length === 0) {
      ctx.stdout.print(`Link ${iface.index} (${iface.name}): ${servers.join(' ')}`.trimEnd());
      return 0;
    }
    if (!ctx.isRoot) {
      ctx.stderr.print('Failed to set DNS configuration: Interactive authentication required.');
      return 1;
    }
    for (const a of addrs) {
      if (!isValidIpv4(a)) {
        ctx.stderr.print(`Failed to parse DNS server address: ${a}`);
        return 1;
      }
    }
    ctx.host.configure((cfg) => {
      cfg.nameServers = [...addrs];
    });
    return 0;
  }
  if (sub === 'revert') {
    if (!ctx.isRoot) {
      ctx.stderr.print('Failed to revert interface configuration: Interactive authentication required.');
      return 1;
    }
    ctx.host.configure((cfg) => {
      cfg.nameServers = [];
    });
    return 0;
  }
  if (sub === 'flush-caches') {
    if (!ctx.isRoot) {
      ctx.stderr.print('Failed to flush caches: Interactive authentication required.');
      return 1;
    }
    return 0;
  }
  if (sub === 'query') {
    const name = rest[0];
    if (!name) {
      ctx.stderr.print('Failed to parse DNS query: no name given');
      return 1;
    }
    const t0 = ctx.host.now();
    const res = await ctx.host.resolveName(name).promise;
    const iface = ifaces[0]?.name ?? 'eth0';
    if (!res.address) {
      ctx.stderr.print(`${name}: resolve call failed: '${name}' not found`);
      return 1;
    }
    ctx.stdout.print(`${name}: ${res.address}`.padEnd(48) + `-- link: ${iface}`);
    ctx.stdout.print('');
    ctx.stdout.print(`-- Information acquired via protocol DNS in ${ctx.host.now() - t0}ms.`);
    ctx.stdout.print('-- Data is authenticated: no; Data was acquired via local or encrypted transport: no');
    return 0;
  }
  ctx.stderr.print(`Unknown command verb ${sub}.`);
  return 1;
}

registerCommand({
  name: 'resolvectl',
  aliases: ['systemd-resolve'],
  summary: 'muestra y configura los servidores DNS (systemd-resolved)',
  usage: 'resolvectl [status | dns INTERFAZ [servidores…] | revert INTERFAZ | flush-caches]',
  category: 'network',
  path: '/usr/bin',
  help: `"status" muestra los DNS Servers en uso. "dns eth0 10.0.0.53 8.8.8.8" fija los servidores (requiere root).
Estos servidores son los que usan ping, curl, ssh… para resolver nombres.

EJEMPLOS
  resolvectl status
  sudo resolvectl dns eth0 10.0.0.53`,
  run: resolvectlCmd,
  complete: ({ argv, host }) => (argv.length === 1 ? ['status', 'dns', 'revert', 'flush-caches', 'query'] : ifaceNames(host).filter((n) => n !== 'lo')),
});
