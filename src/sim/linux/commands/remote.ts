/** Remote access: nc, telnet, ssh, screen/minicom (serial console). */
import { ShellInterrupt, type ShellSession } from '@/shell/types';
import { isValidIpv4 } from '@/lib/ipv4';
import type { TcpProbeResult } from '../../api';
import { fingerprint } from '../fmt';
import { sourceAddressFor } from '../netutil';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { resolveTarget } from './ping';
import { badOption, isInt, knownHostNames, parseOpts } from './util';

const PORT_NAMES: Record<number, string> = { 21: 'ftp', 22: 'ssh', 23: 'telnet', 25: 'smtp', 53: 'domain', 67: 'bootps', 80: 'http', 110: 'pop3', 123: 'ntp', 143: 'imap', 443: 'https', 3306: 'mysql', 5432: 'postgresql' };

type Failure = Exclude<TcpProbeResult['status'], 'open'>;
const ERRNO: Record<string, string> = {
  refused: 'Connection refused',
  timeout: 'Connection timed out',
  filtered: 'Connection timed out',
  unreachable: 'No route to host',
  'no-route': 'Network is unreachable',
};

interface Closable {
  isClosed?: () => boolean;
}
const isClosed = (s: ShellSession): boolean => !!(s as ShellSession & Closable).isClosed?.();
const TOP_PROMPT = /^[^\s()]+[>#]\s*$/;
const EXIT_WORDS = new Set(['exit', 'logout', 'quit']);

/**
 * Proxies the terminal to another session until it closes: prompt by prompt, line by line.
 * `mode` decides how the end of the remote session is detected and how passwords are prompted.
 */
export async function proxySession(
  ctx: CommandContext,
  session: ShellSession,
  opts: { mode: 'ssh' | 'telnet' | 'console'; user?: string; hostLabel?: string; command?: string },
): Promise<'closed' | 'detached' | 'aborted'> {
  const banner = session.getBanner?.();
  if (banner) ctx.stdout.print(banner);
  const off = ctx.shell.onInterrupt(() => session.interrupt?.());
  let pendingCommand = opts.command;
  try {
    while (!isClosed(session)) {
      const raw = session.getPrompt();
      const asksPassword = /password\s*:?\s*$/i.test(raw);
      const prompt = opts.mode === 'ssh' && asksPassword && !/'s password/.test(raw) ? `${opts.user ?? ''}@${opts.hostLabel ?? ''}'s password: ` : raw;
      const wasTop = TOP_PROMPT.test(raw.trim());
      let line: string;
      try {
        line = await ctx.io.readLine({ prompt, mask: asksPassword });
      } catch (e) {
        if (e instanceof ShellInterrupt) {
          if (asksPassword) return 'aborted';
          continue;
        }
        throw e;
      }
      if (opts.mode === 'console' && line.trim() === '~.') return 'detached';
      await session.execute(line, ctx.io);
      if (isClosed(session)) break;
      if (opts.mode !== 'console' && wasTop && EXIT_WORDS.has(line.trim().toLowerCase()) && TOP_PROMPT.test(session.getPrompt().trim()) && !(session as ShellSession & Closable).isClosed) return 'closed';
      if (pendingCommand !== undefined && !/(password|login)\s*:?\s*$/i.test(session.getPrompt())) {
        const cmd = pendingCommand;
        pendingCommand = undefined;
        await session.execute(cmd, ctx.io);
        return 'closed';
      }
    }
    return 'closed';
  } finally {
    off();
    session.dispose?.();
  }
}

function describeFailure(status: Failure): string {
  return ERRNO[status] ?? 'Connection timed out';
}

// ───────────── nc
async function ncCmd(ctx: CommandContext): Promise<number> {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'zvuln46kdC', values: 'wpsiqT' });
  if (parsed.error) return badOption(ctx, parsed.error, 'usage: nc [-46CDdFhklNnrStUuvZz] [-I length] [-i interval] [-M ttl]\n\t  [-m minttl] [-O length] [-P proxy_username] [-p source_port]\n\t  [-q seconds] [-s sourceaddr] [-T keyword] [-V rtable] [-W recvlimit]\n\t  [-w timeout] [-X proxy_protocol] [-x proxy_address[:port]]\n\t  [destination] [port]');
  if (parsed.flags.has('l')) {
    ctx.stderr.print('Aviso (simulador): nc -l (escuchar) no está disponible; levanta un servicio desde la configuración del equipo.');
    return 1;
  }
  if (parsed.flags.has('u')) {
    ctx.stderr.print('Aviso (simulador): las pruebas UDP con nc no están disponibles; usa TCP.');
    return 1;
  }
  const [target, portText] = parsed.rest;
  if (!target || !portText) {
    ctx.stderr.print('usage: nc [-46CDdFhklNnrStUuvZz] [destination] [port]');
    return 1;
  }
  const m = /^(\d+)(?:-(\d+))?$/.exec(portText);
  if (!m) {
    ctx.stderr.print(`nc: port number invalid: ${portText}`);
    return 1;
  }
  const first = Number(m[1]);
  const last = m[2] ? Number(m[2]) : first;
  if (first > 65535 || last > 65535 || last < first) {
    ctx.stderr.print(`nc: port number too large: ${portText}`);
    return 1;
  }
  const verbose = parsed.flags.has('v');
  const timeoutMs = parsed.values.has('w') ? Number(parsed.values.get('w')) * 1000 : undefined;
  const resolved = await resolveTarget(ctx, target);
  if (!resolved.address) {
    ctx.stderr.print(`nc: getaddrinfo for host "${target}" port ${first}: ${resolved.message}`);
    return 1;
  }
  let anyOk = false;
  const ports: number[] = [];
  for (let p = last; p >= first; p--) ports.push(p);
  for (const port of ports) {
    if (ctx.signal.aborted) break;
    const task = ctx.host.tcpProbe(resolved.address, port, timeoutMs !== undefined ? { timeoutMs } : undefined);
    const onAbort = (): void => task.cancel();
    ctx.signal.addEventListener('abort', onAbort);
    const res = await task.promise;
    ctx.signal.removeEventListener('abort', onAbort);
    if (res.status === 'open') {
      anyOk = true;
      const svc = PORT_NAMES[port] ?? '*';
      if (verbose || parsed.flags.has('z')) {
        if (verbose) ctx.stdout.print(`Connection to ${target} ${port} port [tcp/${svc}] succeeded!`);
      }
      if (!parsed.flags.has('z') && res.banner) ctx.stdout.print(res.banner);
    } else if (verbose) {
      const status = res.status === 'unknown-host' ? 'timeout' : (res.status as Failure);
      if (status === 'timeout' || status === 'filtered') ctx.stderr.print(`nc: connect to ${target} port ${port} (tcp) timed out: Operation now in progress`);
      else ctx.stderr.print(`nc: connect to ${target} port ${port} (tcp) failed: ${describeFailure(status)}`);
    }
  }
  return anyOk ? 0 : 1;
}

registerCommand({
  name: 'nc',
  aliases: ['netcat'],
  summary: 'prueba si un puerto TCP está abierto en otro equipo (netcat)',
  usage: 'nc [-z] [-v] [-w segundos] destino puerto[-puerto]',
  category: 'network',
  help: `Con -z solo comprueba la conexión (sin enviar datos); con -v muestra el resultado.

RESULTADOS (con -v)
  "succeeded!"           el puerto está abierto y alcanzable
  "Connection refused"   el equipo responde pero no hay servicio en ese puerto
  "timed out"            nadie responde: firewall o equipo/ruta caído

EJEMPLOS
  nc -zv 192.168.1.20 22
  nc -zv -w 2 servidor 20-25`,
  run: ncCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── telnet
async function telnetCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1).filter((a) => !a.startsWith('-'));
  const target = args[0];
  if (!target) {
    ctx.stdout.print('telnet> ');
    ctx.stdout.print('?Invalid command');
    return 1;
  }
  const portText = args[1] ?? '23';
  if (!isInt(portText) || Number(portText) > 65535) {
    ctx.stderr.print(`${portText}: bad port number`);
    return 1;
  }
  const port = Number(portText);
  const resolved = await resolveTarget(ctx, target);
  if (!resolved.address) {
    ctx.stderr.print(`telnet: could not resolve ${target}: ${resolved.message}`);
    return 1;
  }
  const address = resolved.address;
  ctx.stdout.print(`Trying ${address}...`);
  const task = ctx.host.tcpProbe(address, port);
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  const res = await task.promise;
  ctx.signal.removeEventListener('abort', onAbort);
  if (res.status !== 'open') {
    const status = res.status === 'unknown-host' ? 'timeout' : (res.status as Failure);
    ctx.stderr.print(`telnet: Unable to connect to remote host: ${describeFailure(status)}`);
    return 1;
  }
  ctx.stdout.print(`Connected to ${target === address ? address : target}.`);
  ctx.stdout.print("Escape character is '^]'.");
  const remoteId = res.deviceId ?? ctx.host.findDeviceByAddress(address)?.id;
  if (port === 23 && remoteId) {
    const session = ctx.host.openSession(remoteId, { via: 'vty', from: sourceAddressFor(ctx.host, undefined) });
    if (session) {
      await proxySession(ctx, session, { mode: 'telnet' });
      ctx.stdout.print('Connection closed by foreign host.');
      return 0;
    }
  }
  if (res.banner) ctx.stdout.print(res.banner);
  if (res.banner?.startsWith('SSH-')) ctx.stdout.print('Protocol mismatch.');
  ctx.stdout.print('Connection closed by foreign host.');
  return 0;
}

registerCommand({
  name: 'telnet',
  summary: 'abre una sesión remota sin cifrar o prueba conectividad TCP a un puerto',
  usage: 'telnet destino [puerto]',
  category: 'network',
  help: `Conecta al puerto 23 (telnet) por defecto y abre la sesión remota. Con otro puerto sirve para ver si
hay un servicio escuchando: "Connection refused" = sin servicio; sin respuesta = firewall o ruta.
Las contraseñas viajan sin cifrar: en equipos reales usa ssh. Para salir, escribe exit.

EJEMPLOS
  telnet 10.0.0.1
  telnet 192.168.1.20 80`,
  run: telnetCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── ssh
async function sshCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1);
  let port = 22;
  let login: string | undefined;
  let strict = true;
  let dest: string | undefined;
  let command: string[] = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (dest !== undefined) {
      command = args.slice(k);
      break;
    }
    if (a === '-p') {
      const v = args[++k];
      if (!v || !isInt(v) || Number(v) > 65535) {
        ctx.stderr.print(`Bad port '${v ?? ''}'`);
        return 255;
      }
      port = Number(v);
    } else if (a.startsWith('-p') && isInt(a.slice(2))) port = Number(a.slice(2));
    else if (a === '-l') login = args[++k];
    else if (a === '-o') {
      const opt = args[++k] ?? '';
      if (/^StrictHostKeyChecking[= ](no|off)$/i.test(opt)) strict = false;
    } else if (a === '-i' || a === '-F' || a === '-J' || a === '-E' || a === '-b' || a === '-c' || a === '-m') k++;
    else if (a.startsWith('-')) continue;
    else dest = a;
  }
  if (!dest) {
    ctx.stderr.print('usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] [-B bind_interface]');
    ctx.stderr.print('           [-b bind_address] [-c cipher_spec] [-D [bind_address:]port]');
    ctx.stderr.print('           [-L address] [-l login_name] [-p port] [-o option] destination [command]');
    return 255;
  }
  let user = login ?? ctx.user.name;
  let hostText = dest;
  const at = dest.lastIndexOf('@');
  if (at > 0) {
    user = dest.slice(0, at);
    hostText = dest.slice(at + 1);
  }
  const resolved = await resolveTarget(ctx, hostText);
  if (!resolved.address) {
    ctx.stderr.print(`ssh: Could not resolve hostname ${hostText}: ${resolved.message}`);
    return 255;
  }
  const address = resolved.address;
  const task = ctx.host.tcpProbe(address, port);
  const onAbort = (): void => task.cancel();
  ctx.signal.addEventListener('abort', onAbort);
  const res = await task.promise;
  ctx.signal.removeEventListener('abort', onAbort);
  if (res.status !== 'open') {
    const status = res.status === 'unknown-host' ? 'timeout' : (res.status as Failure);
    ctx.stderr.print(`ssh: connect to host ${address} port ${port}: ${describeFailure(status)}`);
    return 255;
  }
  const remoteId = res.deviceId ?? ctx.host.findDeviceByAddress(address)?.id;
  const remote = remoteId ? ctx.host.findDevice(remoteId) : undefined;
  if (!remote) {
    ctx.stderr.print(`kex_exchange_identification: Connection closed by remote host`);
    return 255;
  }
  // known_hosts
  const known = ctx.os.get().knownHosts[ctx.user.name] ?? [];
  const keyName = port === 22 ? address : `[${address}]:${port}`;
  if (!known.includes(keyName)) {
    if (strict) {
      const label = hostText === address ? address : `${hostText},${address}`;
      ctx.stdout.print(`The authenticity of host '${hostText === address ? `${address} (${address})` : `${hostText} (${address})`}' can't be established.`);
      ctx.stdout.print(`ED25519 key fingerprint is ${fingerprint(remote.baseMac)}.`);
      ctx.stdout.print('This key is not known by any other names');
      void label;
      let answer = '';
      for (;;) {
        answer = (await ctx.io.readLine({ prompt: 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ' })).trim();
        if (answer === 'yes' || answer === 'no' || answer === fingerprint(remote.baseMac)) break;
        ctx.stdout.print('Please type \'yes\', \'no\' or the fingerprint: ');
      }
      if (answer === 'no') {
        ctx.stderr.print('Host key verification failed.');
        return 255;
      }
    }
    ctx.stderr.print(`Warning: Permanently added '${keyName === address ? address : keyName}' (ED25519) to the list of known hosts.`);
    ctx.os.update((s) => {
      const list = (s.knownHosts[ctx.user.name] ??= []);
      if (!list.includes(keyName)) list.push(keyName);
    });
  }
  const session = ctx.host.openSession(remote.id, { via: 'vty', user, from: sourceAddressFor(ctx.host, undefined) });
  if (!session) {
    ctx.stderr.print('ssh: connection closed by remote host');
    return 255;
  }
  const outcome = await proxySession(ctx, session, { mode: 'ssh', user, hostLabel: hostText, command: command.length ? command.join(' ') : undefined });
  if (outcome === 'aborted') return 255;
  if (isClosed(session) && !command.length) {
    // distinguish "Permission denied" (never authenticated) from a normal logout by the closed state text already printed
  }
  ctx.stdout.print(`Connection to ${hostText} closed.`);
  return 0;
}

registerCommand({
  name: 'ssh',
  summary: 'inicia una sesión remota cifrada en otro equipo (Secure Shell)',
  usage: 'ssh [-p puerto] [-l usuario] [usuario@]destino [comando]',
  category: 'network',
  help: `Conecta al puerto 22 (o el de -p), valida la huella del servidor la primera vez (known_hosts) y pide la
contraseña. Dentro, "exit" vuelve a tu shell. Funciona hacia otros Linux y hacia routers/switches con SSH
habilitado.

ERRORES COMUNES
  "Connection refused"   el equipo no tiene el servicio ssh activo (¿systemctl start ssh?)
  "Connection timed out" no hay ruta o un firewall bloquea el puerto
  "Permission denied"    usuario o contraseña incorrectos

EJEMPLOS
  ssh admin@192.168.1.20
  ssh -p 2222 admin@servidor
  ssh admin@10.0.0.1 hostname`,
  run: sshCmd,
  complete: ({ host }) => knownHostNames({ host }),
});

// ───────────── serial console
async function screenCmd(ctx: CommandContext): Promise<number> {
  const name = ctx.argv[0];
  const args = ctx.argv.slice(1);
  let device: string | undefined;
  if (name === 'minicom') {
    for (let k = 0; k < args.length; k++) if (args[k] === '-D') device = args[++k];
    device ??= '/dev/ttyS0';
  } else {
    device = args.find((a) => a.startsWith('/dev/'));
    if (!device) {
      ctx.stdout.print('Usage: screen /dev/ttyUSB0 [baud]   (sesión de consola serie)');
      return 1;
    }
  }
  const missing = (): number => {
    if (name === 'minicom') ctx.stderr.print(`minicom: cannot open ${device}: No such file or directory`);
    else ctx.stderr.print(`Cannot open line '${device}' for R/W: No such file or directory`);
    return 1;
  };
  if (!/^\/dev\/(ttyUSB\d+|ttyS\d+|ttyACM\d+)$/.test(device)) return missing();
  const peer = ctx.host.peer('serial0');
  if (!peer) return missing();
  const remote = ctx.host.findDevice(peer.deviceId);
  if (!remote || !remote.powered) {
    ctx.stdout.print('(Consola sin respuesta: el equipo del otro extremo está apagado. Escribe ~. para salir.)');
    for (;;) {
      let line = '';
      try {
        line = await ctx.io.readLine({ prompt: '' });
      } catch {
        return 0;
      }
      if (line.trim() === '~.') return 0;
    }
  }
  const session = ctx.host.openSession(remote.id, { via: 'console' });
  if (!session) return missing();
  ctx.stdout.print(`(Consola serie abierta: ${remote.config.hostname}. Para salir escribe ~. y Enter.)`);
  await proxySession(ctx, session, { mode: 'console' });
  ctx.stdout.print(name === 'minicom' ? '' : '[screen is terminating]');
  return 0;
}

for (const cmd of ['screen', 'minicom']) {
  registerCommand({
    name: cmd,
    summary: 'abre la consola serie de otro equipo a través del cable de consola (serial0)',
    usage: cmd === 'screen' ? 'screen /dev/ttyUSB0 [baudios]' : 'minicom -D /dev/ttyUSB0',
    category: 'network',
    help: `Necesita un cable de consola conectado desde el puerto serial0 de este equipo al puerto console de otro.
Sin cable: "No such file or directory". Para cerrar la sesión escribe ~. y pulsa Enter.

EJEMPLOS
  screen /dev/ttyUSB0 9600
  minicom -D /dev/ttyUSB0`,
    run: screenCmd,
  });
}
