/** ss and netstat: listeners come from the device's services configuration (`sim.listeningPorts`). */
import { padR } from '../fmt';
import { mainRoutes } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { badOption, parseOpts } from './util';

interface Listener {
  proto: 'tcp' | 'udp';
  local: string;
  port: number;
  proc: string;
  pid: number;
  backlog: number;
}

const SERVICE_NAMES: Record<number, string> = { 22: 'ssh', 23: 'telnet', 25: 'smtp', 53: 'domain', 67: 'bootps', 68: 'bootpc', 80: 'http', 123: 'ntp', 443: 'https', 3306: 'mysql', 5432: 'postgresql' };

export function collectListeners(ctx: CommandContext): Listener[] {
  const cfg = ctx.host.device().config;
  const daemon = ctx.os.get().httpDaemon;
  const out: Listener[] = [
    { proto: 'udp', local: '127.0.0.53%lo', port: 53, proc: 'systemd-resolve', pid: 555, backlog: 0 },
    { proto: 'tcp', local: '127.0.0.53%lo', port: 53, proc: 'systemd-resolve', pid: 555, backlog: 4096 },
  ];
  for (const l of ctx.host.listeningPorts()) {
    let proc = l.name;
    let pid = 1000 + l.port;
    let backlog = 128;
    if (l.name === 'ssh') {
      proc = 'sshd';
      pid = 812;
    } else if (l.name === 'http' || l.port === cfg.services.http.port) {
      proc = daemon === 'apache2' ? 'apache2' : 'nginx';
      pid = 901;
      backlog = daemon === 'apache2' ? 511 : 511;
    } else if (l.name === 'dns' || l.port === 53) {
      proc = 'named';
      pid = 733;
      backlog = 10;
    } else if (l.name === 'dhcp' || l.port === 67) {
      proc = 'dhcpd';
      pid = 655;
    } else if (l.name === 'telnet') {
      proc = 'inetd';
      pid = 640;
    }
    out.push({ proto: l.protocol, local: '0.0.0.0', port: l.port, proc, pid, backlog: l.protocol === 'udp' ? 0 : backlog });
  }
  return out;
}

function ssCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'tulnpa46s', values: '' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const f = parsed.flags;
  const wantTcp = f.has('t') || !f.has('u');
  const wantUdp = f.has('u') || !f.has('t');
  const listening = f.has('l') || f.has('a');
  const numeric = f.has('n');
  const withProc = f.has('p');
  const rows: string[][] = [['Netid', 'State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', ...(withProc ? ['Process'] : [])]];
  if (listening) {
    const list = collectListeners(ctx).filter((l) => (l.proto === 'tcp' ? wantTcp : wantUdp));
    list.sort((a, b) => (a.proto === b.proto ? 0 : a.proto === 'udp' ? -1 : 1));
    for (const l of list) {
      const port = numeric ? String(l.port) : (SERVICE_NAMES[l.port] ?? String(l.port));
      const row = [l.proto, l.proto === 'tcp' ? 'LISTEN' : 'UNCONN', '0', String(l.backlog), `${l.local}:${port}`, '0.0.0.0:*'];
      if (withProc) row.push(ctx.isRoot ? `users:(("${l.proc}",pid=${l.pid},fd=${l.proto === 'tcp' ? 3 : 5}))` : '');
      rows.push(row);
    }
  }
  const minimum = [5, 6, 6, 6];
  const widths = rows[0].map((_, c) => Math.max(minimum[c] ?? 0, ...rows.map((r) => (r[c] ?? '').length)));
  for (const r of rows) {
    const cells = r.map((c, i) => (i === 4 || i === 5 ? c.padStart(widths[i]) : i === r.length - 1 ? c : padR(c, widths[i])));
    ctx.stdout.print(cells.join(' ').trimEnd());
  }
  return 0;
}

registerCommand({
  name: 'ss',
  summary: 'lista sockets: puertos en escucha (LISTEN) y conexiones TCP/UDP',
  usage: 'ss [-t] [-u] [-l] [-n] [-p] [-a]',
  category: 'network',
  path: '/usr/sbin',
  help: `OPCIONES
  -t TCP    -u UDP    -l solo en escucha (listening)    -a todos
  -n números de puerto en vez de nombres    -p proceso dueño (requiere root)

Los puertos en escucha salen de los servicios del equipo (ssh, web, DNS, DHCP…). Si el servicio está
detenido, su puerto no aparece.

EJEMPLOS
  ss -tuln
  sudo ss -tulpn
  ss -tln | grep 22`,
  run: ssCmd,
});

// ───────────── netstat
function netstatCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'tulnpaersiWv', values: '' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const f = parsed.flags;
  if (f.has('r')) {
    ctx.stdout.print('Kernel IP routing table');
    ctx.stdout.print('Destination     Gateway         Genmask         Flags   MSS Window  irtt Iface');
    for (const r of mainRoutes(ctx.host)) {
      ctx.stdout.print(`${padR(r.network, 16)}${padR(r.nextHop ?? '0.0.0.0', 16)}${padR(r.mask, 16)}${padR(r.nextHop ? 'UG' : 'U', 6)}${'0'.padStart(5)} ${padR('0', 6)}  ${'0'.padStart(4)} ${r.interface ?? ''}`);
    }
    return 0;
  }
  const wantTcp = f.has('t') || !f.has('u');
  const wantUdp = f.has('u') || !f.has('t');
  const onlyServers = !f.has('a');
  ctx.stdout.print(f.has('a') ? 'Active Internet connections (servers and established)' : 'Active Internet connections (only servers)');
  if (f.has('p') && !ctx.isRoot) {
    ctx.stderr.print('(Not all processes could be identified, non-owned process info');
    ctx.stderr.print(' will not be shown, you would have to be root to see it all.)');
  }
  ctx.stdout.print('Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name    ');
  const list = collectListeners(ctx).filter((l) => (l.proto === 'tcp' ? wantTcp : wantUdp) && (f.has('l') || f.has('a') || onlyServers));
  list.sort((a, b) => (a.proto === b.proto ? 0 : a.proto === 'tcp' ? -1 : 1));
  for (const l of list) {
    const local = `${l.local.replace('%lo', '')}:${l.port}`;
    const prog = f.has('p') ? (ctx.isRoot ? `${l.pid}/${l.proc}` : '-') : '';
    ctx.stdout.print(`${padR(l.proto, 5)} ${'0'.padStart(6)} ${'0'.padStart(6)} ${padR(local, 23)} ${padR('0.0.0.0:*', 23)} ${padR(l.proto === 'tcp' ? 'LISTEN' : '', 11)} ${padR(prog, 20)}`);
  }
  return 0;
}

registerCommand({
  name: 'netstat',
  summary: 'muestra conexiones, puertos en escucha y la tabla de rutas (herramienta clásica)',
  usage: 'netstat [-t] [-u] [-l] [-n] [-p] [-a] [-r]',
  category: 'network',
  help: `OPCIONES
  -t TCP   -u UDP   -l en escucha   -a todos   -n numérico   -p proceso (root)   -r tabla de rutas

EJEMPLOS
  netstat -tulpn
  netstat -rn

Hoy se prefiere "ss" y "ip route".`,
  run: netstatCmd,
});
