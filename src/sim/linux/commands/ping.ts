/** ping, traceroute, tracepath. */
import { isValidIpv4 } from '@/lib/ipv4';
import type { PingProbe } from '../../api';
import { rtt3, secondsToMs } from '../fmt';
import { listIfaces, sourceAddressFor } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { badOption, isInt, knownHostNames, parseOpts } from './util';

/** Resolves `target` the way applications do. Prints nothing; returns the address or the resolver's message. */
export async function resolveTarget(ctx: CommandContext, target: string): Promise<{ address?: string; message?: string }> {
  if (isValidIpv4(target)) return { address: target };
  const res = await ctx.host.resolveName(target).promise;
  if (res.address) return { address: res.address };
  const cfg = ctx.host.device().config;
  return { message: cfg.nameServers.length === 0 ? 'Temporary failure in name resolution' : 'Name or service not known' };
}

const UNREACH_TEXT: Record<string, string> = {
  'host-unreachable': 'Destination Host Unreachable',
  'net-unreachable': 'Destination Net Unreachable',
  'port-unreachable': 'Destination Port Unreachable',
  'protocol-unreachable': 'Destination Protocol Unreachable',
  'admin-prohibited': 'Packet filtered',
};

async function pingCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'nqvDAfaRU4b', values: 'cWiwtsIlpMSTQ' });
  if (parsed.error) return badOption(ctx, parsed.error, "Usage: ping [-aAbBdDfhLnOqrRUvV46] [-c count] [-i interval] [-I interface]\n            [-m mark] [-M pmtudisc_option] [-l preload] [-p pattern] [-Q tos]\n            [-s packetsize] [-S sndbuf] [-t ttl] [-T timestamp_option]\n            [-w deadline] [-W timeout] [hop1 ...] destination");
  const target = parsed.rest[0];
  if (target === undefined) {
    ctx.stderr.print('ping: usage error: Destination address required');
    return 2;
  }
  const v = parsed.values;
  let count = Infinity;
  if (v.has('c')) {
    if (!isInt(v.get('c')!) || Number(v.get('c')) < 1) {
      ctx.stderr.print(`ping: invalid argument: '${v.get('c')}'`);
      return 2;
    }
    count = Number(v.get('c'));
  }
  let intervalMs = 1000;
  if (v.has('i')) {
    const ms = secondsToMs(v.get('i')!);
    if (ms === undefined) {
      ctx.stderr.print(`ping: invalid argument: '${v.get('i')}'`);
      return 2;
    }
    if (ms < 200 && !ctx.isRoot) {
      ctx.stderr.print('ping: cannot flood; minimal interval allowed for user is 200ms');
      return 2;
    }
    intervalMs = Math.max(ms, 1);
  }
  let timeoutMs = 2000;
  if (v.has('W')) {
    const ms = secondsToMs(v.get('W')!);
    if (ms === undefined || ms < 1) {
      ctx.stderr.print(`ping: bad linger time: ${v.get('W')}`);
      return 2;
    }
    timeoutMs = ms;
  }
  let ttl: number | undefined;
  if (v.has('t')) {
    const n = Number(v.get('t'));
    if (!isInt(v.get('t')!) || n < 1 || n > 255) {
      ctx.stderr.print(`ping: invalid argument: '${v.get('t')}': out of range: 0 <= value <= 255`);
      return 2;
    }
    ttl = n;
  }
  let size = 56;
  if (v.has('s')) {
    const n = Number(v.get('s'));
    if (!isInt(v.get('s')!) || n > 65507) {
      ctx.stderr.print(`ping: invalid argument: '${v.get('s')}': out of range: 0 <= value <= 2147483647`);
      return 2;
    }
    size = n;
  }
  if (v.has('w')) {
    const deadline = secondsToMs(v.get('w')!);
    if (deadline === undefined || deadline < 1) {
      ctx.stderr.print(`ping: invalid argument: '${v.get('w')}'`);
      return 2;
    }
    count = Math.min(count, Math.max(1, Math.ceil(deadline / intervalMs)));
  }
  let source: string | undefined;
  if (v.has('I')) {
    const i = v.get('I')!;
    const iface = listIfaces(ctx.host).find((x) => x.name === i);
    if (iface) source = iface.name;
    else if (isValidIpv4(i)) source = i;
    else {
      ctx.stderr.print(`ping: Warning: source address might be selected on device other than: ${i}`);
    }
  }
  const quiet = parsed.flags.has('q');

  const resolved = await resolveTarget(ctx, target);
  if (!resolved.address) {
    ctx.stderr.print(`ping: ${target}: ${resolved.message}`);
    return 2;
  }
  const address = resolved.address;
  const label = isValidIpv4(target) ? address : `${target} (${address})`;
  const shown = isValidIpv4(target) ? address : `${target} (${address})`;
  ctx.stdout.print(`PING ${isValidIpv4(target) ? `${address} (${address})` : `${target} (${address})`} ${size}(${size + 28}) bytes of data.`);
  void label;

  const t0 = ctx.host.now();
  let aborted = false;
  let fatal = false;
  let errors = 0;
  const rtts: number[] = [];
  let lastReplied = false;
  let lastRtt = 0;
  const task = ctx.host.ping(address, {
    count: Number.isFinite(count) ? count : 10_000,
    intervalMs,
    timeoutMs,
    ttl,
    sizeBytes: size,
    source,
    onProbe: (p: PingProbe) => {
      lastReplied = p.status === 'reply';
      switch (p.status) {
        case 'reply':
          rtts.push(p.rttMs ?? 0);
          lastRtt = p.rttMs ?? 0;
          if (!quiet) ctx.stdout.print(`${size + 8} bytes from ${shown}: icmp_seq=${p.seq} ttl=${p.ttl ?? 64} time=${rtt3(p.rttMs ?? 0)} ms`);
          break;
        case 'unreachable':
          errors++;
          if (!quiet) ctx.stdout.print(`From ${p.from ?? address} icmp_seq=${p.seq} ${UNREACH_TEXT[p.detail ?? ''] ?? 'Destination Host Unreachable'}`);
          break;
        case 'ttl-exceeded':
          errors++;
          if (!quiet) ctx.stdout.print(`From ${p.from ?? address} icmp_seq=${p.seq} Time to live exceeded`);
          break;
        case 'no-route':
          if (p.seq === 1) {
            fatal = true;
            ctx.stderr.print('ping: connect: Network is unreachable');
            task.cancel();
          } else {
            errors++;
            ctx.stdout.print(`From ${sourceAddressFor(ctx.host, undefined) ?? address} icmp_seq=${p.seq} Destination Net Unreachable`);
          }
          break;
        case 'send-failed':
          errors++;
          ctx.stderr.print('ping: sendmsg: Operation not permitted');
          break;
        default:
          break;
      }
    },
  });
  const onAbort = (): void => {
    aborted = true;
    task.cancel();
  };
  ctx.signal.addEventListener('abort', onAbort);
  const unregister = ctx.shell.onInterrupt(onAbort);
  const result = await task.promise;
  unregister();
  ctx.signal.removeEventListener('abort', onAbort);
  if (fatal) return 2;
  if (aborted) ctx.stdout.write('\n');

  const sent = result.sent;
  const received = result.received;
  const loss = sent === 0 ? 0 : Math.floor(((sent - received) * 100) / sent);
  const time = aborted || !Number.isFinite(count) ? ctx.host.now() - t0 : Math.round((sent - 1) * intervalMs + (lastReplied ? lastRtt : 0));
  ctx.stdout.print('');
  ctx.stdout.print(`--- ${target} ping statistics ---`);
  ctx.stdout.print(`${sent} packets transmitted, ${received} received,${errors > 0 ? ` +${errors} errors,` : ''} ${loss}% packet loss, time ${time}ms`);
  if (rtts.length > 0) {
    const min = Math.min(...rtts);
    const max = Math.max(...rtts);
    const avg = rtts.reduce((a, b) => a + b, 0) / rtts.length;
    const mdev = Math.sqrt(rtts.reduce((a, b) => a + (b - avg) ** 2, 0) / rtts.length);
    ctx.stdout.print(`rtt min/avg/max/mdev = ${min.toFixed(3)}/${avg.toFixed(3)}/${max.toFixed(3)}/${mdev.toFixed(3)} ms`);
  } else if (errors > 0) ctx.stdout.print(`pipe ${Math.min(errors, 4)}`);
  return received > 0 ? 0 : errors > 0 && received === 0 ? 1 : 1;
}

registerCommand({
  name: 'ping',
  summary: 'comprueba la conectividad enviando ICMP echo request y mide el tiempo de ida y vuelta',
  usage: 'ping [-c cuenta] [-i intervalo] [-W espera] [-t ttl] [-s tamaño] [-I interfaz] destino',
  category: 'network',
  help: `Envía paquetes ICMP echo request a un host y muestra cada echo reply con su tiempo (time). Sin -c sigue
enviando hasta que pulses Ctrl+C y entonces imprime las estadísticas.

OPCIONES
  -c N      envía N paquetes y termina
  -i S      segundos entre paquetes (mínimo 0.2 para usuarios normales)
  -W S      segundos de espera por respuesta (en el simulador, 2 por defecto)
  -w S      termina tras S segundos
  -t N      TTL del paquete (útil para ver "Time to live exceeded")
  -s N      bytes de datos (por defecto 56)
  -I X      interfaz o dirección de origen
  -q        solo estadísticas

LECTURA DE RESULTADOS
  "Destination Host Unreachable"   un router (o tu propio equipo) no pudo llegar al destino
  "Time to live exceeded"          el paquete murió en el camino (¿bucle de ruteo?)
  "Network is unreachable"         no tienes ruta hacia esa red (revisa default gateway)
  sin respuesta ni error           el destino o un firewall descarta el tráfico

EJEMPLOS
  ping -c 4 192.168.1.1
  ping -c 3 -t 1 10.0.0.5
  ping servidor`,
  run: pingCmd,
  complete: ({ argv, current, host }) => (current.startsWith('-') ? [] : [...host.device().config.hosts.map((h) => h.name), ...(argv.length ? [] : [])]),
});

// ───────────── traceroute
async function tracerouteCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'nIdFTU4eAV', values: 'mwqfNsipgztP' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const target = parsed.rest[0];
  if (target === undefined) {
    ctx.stderr.print('Usage:');
    ctx.stderr.print('  traceroute [ -46dFITnreAUDV ] [ -f first_ttl ] [ -g gate,... ] [ -i device ] [ -m max_ttl ] [ -N squeries ] [ -p port ] [ -t tos ] [ -l flow_label ] [ -w MAX,HERE,NEAR ] [ -q nqueries ] [ -s src_addr ] [ -z sendwait ] [ --fwmark=num ] host [ packetlen ]');
    return 2;
  }
  const maxHops = parsed.values.has('m') ? Number(parsed.values.get('m')) : 30;
  if (!Number.isInteger(maxHops) || maxHops < 1 || maxHops > 255) {
    ctx.stderr.print(`traceroute: invalid hops value \`${parsed.values.get('m')}' (argc 1)`);
    return 2;
  }
  const queries = parsed.values.has('q') ? Math.max(1, Math.min(10, Number(parsed.values.get('q')) || 3)) : 3;
  const waitMs = parsed.values.has('w') ? (secondsToMs(parsed.values.get('w')!.split(',')[0]) ?? 1000) : 1000;
  const numeric = parsed.flags.has('n');
  const resolved = await resolveTarget(ctx, target);
  if (!resolved.address) {
    ctx.stderr.print(`${target}: ${resolved.message}`);
    ctx.stderr.print(`Cannot handle "host" cmdline arg \`${target}' on position 1 (argc ${ctx.argv.length - parsed.rest.length + 0 || 1})`);
    return 2;
  }
  const address = resolved.address;
  const hostsTable = ctx.host.device().config.hosts;
  const nameOf = (ip: string): string => (numeric ? ip : (hostsTable.find((h) => h.address === ip)?.name ?? ip));
  ctx.stdout.print(`traceroute to ${isValidIpv4(target) ? address : target} (${address}), ${maxHops} hops max, 60 byte packets`);
  let failed: string | undefined;
  const task = ctx.host.traceroute(address, {
    maxHops,
    timeoutMs: waitMs,
    source: parsed.values.get('s'),
    onError: (e) => {
      failed = e;
    },
    onHop: (h) => {
      const num = String(h.ttl).padStart(2, ' ');
      if (!h.address) {
        ctx.stdout.print(`${num}  ${Array(queries).fill('*').join(' ')}`);
        return;
      }
      const flag = h.error === 'host-unreachable' ? ' !H' : h.error === 'net-unreachable' ? ' !N' : h.error === 'admin-prohibited' ? ' !X' : '';
      const times = Array(queries).fill(`${rtt3(h.rttMs ?? 0)} ms${flag}`).join('  ');
      ctx.stdout.print(`${num}  ${numeric ? h.address : `${nameOf(h.address)} (${h.address})`}  ${times}`);
    },
  });
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  const unregister = ctx.shell.onInterrupt(onAbort);
  await task.promise;
  unregister();
  ctx.signal.removeEventListener('abort', onAbort);
  if (failed) {
    ctx.stderr.print(failed === 'no-route' || failed === 'bad-source' ? 'connect: Network is unreachable' : `traceroute: ${failed}`);
    return 1;
  }
  return 0;
}

registerCommand({
  name: 'traceroute',
  summary: 'muestra cada router (hop) por el que pasa un paquete hasta llegar al destino',
  usage: 'traceroute [-n] [-m saltos_max] [-q consultas] [-w espera] destino',
  category: 'network',
  path: '/usr/sbin',
  help: `Envía paquetes con TTL creciente; cada router que descarta el paquete responde y revela su dirección.
Una fila "* * *" significa que ese hop no respondió (firewall, ruta de vuelta rota o el camino termina ahí).
"!H" = host unreachable, "!N" = net unreachable, "!X" = prohibido por filtro.

OPCIONES
  -n   no resuelve nombres
  -m N máximo de hops (30 por defecto)
  -q N consultas por hop (3)
  -w S segundos de espera por hop (1 en el simulador)

EJEMPLOS
  traceroute 8.8.8.8
  traceroute -n -m 5 10.0.2.10`,
  run: tracerouteCmd,
  complete: ({ host }) => host.device().config.hosts.map((h) => h.name),
});

async function tracepathCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'n46bc', values: 'mlp' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const target = parsed.rest[0];
  if (!target) {
    ctx.stderr.print('Usage');
    ctx.stderr.print('  tracepath [options] <destination>');
    return 255;
  }
  const maxHops = parsed.values.has('m') ? Number(parsed.values.get('m')) : 30;
  const resolved = await resolveTarget(ctx, target);
  if (!resolved.address) {
    ctx.stderr.print(`tracepath: ${target}: ${resolved.message}`);
    return 1;
  }
  ctx.stdout.print(` 1?: [LOCALHOST]                      pmtu 1500`);
  let last = 0;
  let reached = false;
  const task = ctx.host.traceroute(resolved.address, {
    maxHops,
    timeoutMs: 1000,
    onHop: (h) => {
      last = h.ttl;
      if (!h.address) {
        ctx.stdout.print(`${String(h.ttl).padStart(2)}:  no reply`);
        return;
      }
      const ms = `${rtt3(h.rttMs ?? 0)}ms`;
      const tag = h.reached ? ' reached' : '';
      const line = `${String(h.ttl).padStart(2)}:  ${h.address.padEnd(40)}${ms.padStart(9)} ${tag}`.trimEnd();
      ctx.stdout.print(`${line}${tag ? '' : ' '}`);
      if (h.reached) reached = true;
    },
  });
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  await task.promise;
  ctx.signal.removeEventListener('abort', onAbort);
  if (reached) ctx.stdout.print(`     Resume: pmtu 1500 hops ${last} back ${last} `);
  else ctx.stdout.print('     Too many hops: pmtu 1500');
  return reached ? 0 : 1;
}

registerCommand({
  name: 'tracepath',
  summary: 'como traceroute, pero sin requerir root y mostrando la MTU del camino (pmtu)',
  usage: 'tracepath [-n] [-m saltos_max] destino',
  category: 'network',
  help: `Descubre la ruta hacia el destino hop por hop. "no reply" indica un hop que no contestó.

EJEMPLOS
  tracepath 10.0.2.10
  tracepath -m 8 servidor`,
  run: tracepathCmd,
  complete: ({ host }) => knownHostNames({ host }),
});
