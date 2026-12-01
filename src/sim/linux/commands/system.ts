/** Identity and time commands: uname, whoami, id, groups, hostname, hostnamectl, date, uptime, reboot… */
import { KERNEL_RELEASE, KERNEL_VERSION, MACHINE, OS_PRETTY, dateDefault, strftime, wallClock } from '../identity';
import { listIfaces } from '../netutil';
import { registerCommand } from '../registry';
import { findUser, groupName } from '../state';
import type { CommandContext, LinuxUser } from '../types';
import { badOption, parseOpts } from './util';

function uname(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'asnrvmpio', longFlags: ['kernel-name', 'nodename', 'kernel-release', 'kernel-version', 'machine', 'operating-system', 'all'] });
  if (parsed.error) return badOption(ctx, parsed.error, "Try 'uname --help' for more information.");
  const f = parsed.flags;
  const parts: string[] = [];
  const all = f.has('a') || f.has('all');
  const host = ctx.host.device().config.hostname;
  if (all || f.has('s') || f.has('kernel-name') || f.size === 0) parts.push('Linux');
  if (all || f.has('n') || f.has('nodename')) parts.push(host);
  if (all || f.has('r') || f.has('kernel-release')) parts.push(KERNEL_RELEASE);
  if (all || f.has('v') || f.has('kernel-version')) parts.push(KERNEL_VERSION);
  if (all || f.has('m') || f.has('machine')) parts.push(MACHINE);
  if (all || f.has('p')) parts.push(MACHINE);
  if (all || f.has('i')) parts.push(MACHINE);
  if (all || f.has('o') || f.has('operating-system')) parts.push('GNU/Linux');
  ctx.stdout.print(parts.join(' '));
  return 0;
}
registerCommand({
  name: 'uname',
  summary: 'muestra información del sistema: kernel, nombre del equipo y arquitectura',
  usage: 'uname [-a] [-s] [-n] [-r] [-m]',
  category: 'system',
  help: `-a todo     -s nombre del kernel   -n hostname   -r versión del kernel   -m arquitectura   -o sistema operativo

EJEMPLOS
  uname -a
  uname -r`,
  run: uname,
});

registerCommand({
  name: 'whoami',
  summary: 'muestra el nombre del usuario actual',
  usage: 'whoami',
  category: 'system',
  help: `Útil para comprobar si estás como root tras usar sudo o su.

EJEMPLOS
  whoami
  sudo whoami`,
  run: (ctx) => {
    ctx.stdout.print(ctx.user.name);
  },
});

function groupsOf(ctx: CommandContext, user: LinuxUser): { gid: number; name: string }[] {
  const os = ctx.os.get();
  const primary = { gid: user.gid, name: groupName(os, user.gid) };
  const rest = user.groups.map((n) => ({ gid: os.groups.find((g) => g.name === n)?.gid ?? 0, name: n }));
  return [primary, ...rest];
}

function idCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'ugGnr', longFlags: ['user', 'group', 'groups', 'name'] });
  if (parsed.error) return badOption(ctx, parsed.error, "Try 'id --help' for more information.");
  let user: LinuxUser | undefined = ctx.user;
  if (parsed.rest[0]) {
    user = findUser(ctx.os.get(), parsed.rest[0]);
    if (!user) {
      ctx.stderr.print(`id: ‘${parsed.rest[0]}’: no such user`);
      return 1;
    }
  }
  const groups = groupsOf(ctx, user);
  const names = parsed.flags.has('n') || parsed.flags.has('name');
  if (parsed.flags.has('u') || parsed.flags.has('user')) ctx.stdout.print(names ? user.name : String(user.uid));
  else if (parsed.flags.has('g') || parsed.flags.has('group')) ctx.stdout.print(names ? groups[0].name : String(groups[0].gid));
  else if (parsed.flags.has('G') || parsed.flags.has('groups')) ctx.stdout.print(groups.map((g) => (names ? g.name : String(g.gid))).join(' '));
  else ctx.stdout.print(`uid=${user.uid}(${user.name}) gid=${groups[0].gid}(${groups[0].name}) groups=${groups.map((g) => `${g.gid}(${g.name})`).join(',')}`);
  return 0;
}
registerCommand({
  name: 'id',
  summary: 'muestra el UID, el GID y los grupos de un usuario',
  usage: 'id [-u] [-g] [-G] [-n] [usuario]',
  category: 'system',
  help: `Pertenecer al grupo "sudo" permite usar sudo para actuar como root.

EJEMPLOS
  id
  id -nG admin`,
  run: idCmd,
});

registerCommand({
  name: 'groups',
  summary: 'lista los grupos a los que pertenece un usuario',
  usage: 'groups [usuario]',
  category: 'system',
  help: `EJEMPLOS
  groups
  groups admin`,
  run: (ctx) => {
    const target = ctx.argv[1];
    const user = target ? findUser(ctx.os.get(), target) : ctx.user;
    if (!user) {
      ctx.stderr.print(`groups: ‘${target}’: no such user`);
      return 1;
    }
    const list = groupsOf(ctx, user).map((g) => g.name).join(' ');
    ctx.stdout.print(target ? `${user.name} : ${list}` : list);
    return 0;
  },
});

// ───────────── hostname
function validHostname(name: string): boolean {
  return /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(name) && name.length <= 64;
}

function hostnameCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'fsiIadyv', longFlags: ['fqdn', 'short', 'ip-address', 'all-ip-addresses'] });
  if (parsed.error) return badOption(ctx, parsed.error);
  const cfg = ctx.host.device().config;
  const f = parsed.flags;
  const addrs = listIfaces(ctx.host).filter((i) => !i.loopback && i.address && i.adminUp).map((i) => i.address!);
  if (f.has('I') || f.has('all-ip-addresses')) {
    ctx.stdout.print(addrs.length ? `${addrs.join(' ')} ` : '');
    return 0;
  }
  if (f.has('i') || f.has('ip-address')) {
    ctx.stdout.print(addrs[0] ?? '127.0.1.1');
    return 0;
  }
  if (parsed.rest.length > 0) {
    if (!ctx.isRoot) {
      ctx.stderr.print('hostname: you must be root to change the host name');
      return 1;
    }
    const name = parsed.rest[0];
    if (!validHostname(name)) {
      ctx.stderr.print('hostname: the specified hostname is invalid');
      return 1;
    }
    ctx.host.configure((c) => {
      c.hostname = name;
    });
    return 0;
  }
  ctx.stdout.print(f.has('s') || f.has('short') ? cfg.hostname.split('.')[0] : cfg.hostname);
  return 0;
}
registerCommand({
  name: 'hostname',
  summary: 'muestra o cambia el nombre del equipo (hostname)',
  usage: 'hostname [-s] [-I] [nuevo-nombre]',
  category: 'network',
  path: '/usr/bin',
  help: `Sin argumentos muestra el hostname. Cambiarlo requiere root y el cambio se refleja en el prompt.
-I lista las direcciones IP del equipo.

EJEMPLOS
  hostname
  sudo hostname web01
  hostname -I`,
  run: hostnameCmd,
});

function hash32(text: string, salt: number): string {
  let out = '';
  let h = salt;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < text.length; j++) h = (Math.imul(h, 31) + text.charCodeAt(j) + i) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

function hostnamectlCmd(ctx: CommandContext): number {
  const args = ctx.argv.slice(1).filter((a) => !a.startsWith('--no-'));
  const sub = args[0] ?? 'status';
  const dev = ctx.host.device();
  if (sub === 'hostname') {
    ctx.stdout.print(dev.config.hostname);
    return 0;
  }
  if (sub === 'set-hostname') {
    const name = args[1];
    if (!name) {
      ctx.stderr.print('Too few arguments.');
      return 1;
    }
    if (!ctx.isRoot) {
      ctx.stderr.print('Could not set property: Interactive authentication required.');
      return 1;
    }
    if (!validHostname(name)) {
      ctx.stderr.print(`Could not set property: Invalid hostname '${name}'`);
      return 1;
    }
    ctx.host.configure((c) => {
      c.hostname = name;
    });
    return 0;
  }
  if (sub !== 'status') {
    ctx.stderr.print(`Unknown command verb ${sub}.`);
    return 1;
  }
  const model = ctx.host.model();
  const chassis = model?.kind === 'server' ? 'server' : 'desktop';
  const o = ctx.stdout;
  o.print(` Static hostname: ${dev.config.hostname}`);
  o.print(`       Icon name: computer-${chassis === 'server' ? 'server' : 'desktop'}`);
  o.print(`         Chassis: ${chassis}`);
  o.print(`      Machine ID: ${hash32(dev.baseMac, 7)}`);
  o.print(`         Boot ID: ${hash32(dev.baseMac, 9 + dev.runtime.bootedAt)}`);
  o.print(`Operating System: ${OS_PRETTY}`);
  o.print(`          Kernel: Linux ${KERNEL_RELEASE}`);
  o.print(`    Architecture: x86-64`);
  return 0;
}
registerCommand({
  name: 'hostnamectl',
  summary: 'muestra o cambia el hostname y los datos del sistema (systemd)',
  usage: 'hostnamectl [status | set-hostname NOMBRE | hostname]',
  category: 'network',
  help: `Cambiar el nombre requiere root.

EJEMPLOS
  hostnamectl
  sudo hostnamectl set-hostname web01`,
  run: hostnamectlCmd,
  complete: ({ argv }) => (argv.length === 1 ? ['status', 'set-hostname', 'hostname'] : []),
});

// ───────────── date, uptime
function dateCmd(ctx: CommandContext): number {
  const args = ctx.argv.slice(1);
  const d = wallClock(ctx.host.now());
  const fmt = args.find((a) => a.startsWith('+'));
  if (args.includes('-R') || args.includes('--rfc-email')) ctx.stdout.print(strftime('%a, %d %b %Y %H:%M:%S %z', d));
  else if (args.some((a) => a === '-I' || a.startsWith('--iso-8601'))) ctx.stdout.print(strftime('%F', d));
  else if (fmt) ctx.stdout.print(strftime(fmt.slice(1), d));
  else if (args.some((a) => a === '-s' || a === '--set' || a.startsWith('--set='))) {
    if (!ctx.isRoot) {
      ctx.stderr.print('date: cannot set date: Operation not permitted');
      ctx.stdout.print(dateDefault(d));
      return 1;
    }
    ctx.stderr.print('Aviso (simulador): la hora la marca el reloj virtual del simulador y no se puede cambiar.');
    return 1;
  } else ctx.stdout.print(dateDefault(d));
  return 0;
}
registerCommand({
  name: 'date',
  summary: 'muestra la fecha y hora del sistema (reloj virtual del simulador)',
  usage: 'date [+FORMATO] [-u] [-R]',
  category: 'system',
  help: `Formatos útiles: %F fecha ISO, %T hora, %s segundos desde 1970.
El reloj avanza con el tiempo virtual del simulador.

EJEMPLOS
  date
  date +%F
  date "+%Y-%m-%d %H:%M:%S"`,
  run: dateCmd,
});

function uptimeCmd(ctx: CommandContext): number {
  const dev = ctx.host.device();
  const up = Math.max(0, ctx.host.now() - dev.runtime.bootedAt);
  const mins = Math.floor(up / 60_000);
  const days = Math.floor(mins / 1440);
  const hrs = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const f = ctx.argv.slice(1);
  if (f.includes('-s') || f.includes('--since')) {
    ctx.stdout.print(strftime('%F %T', wallClock(dev.runtime.bootedAt)));
    return 0;
  }
  if (f.includes('-p') || f.includes('--pretty')) {
    const parts: string[] = [];
    if (days) parts.push(`${days} day${days === 1 ? '' : 's'}`);
    if (hrs) parts.push(`${hrs} hour${hrs === 1 ? '' : 's'}`);
    if (m || parts.length === 0) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
    ctx.stdout.print(`up ${parts.join(', ')}`);
    return 0;
  }
  let span: string;
  if (days > 0) span = `${days} day${days === 1 ? '' : 's'}, ${hrs}:${String(m).padStart(2, '0')}`;
  else if (hrs > 0) span = `${hrs}:${String(m).padStart(2, '0')}`;
  else span = `${m} min`;
  ctx.stdout.print(` ${strftime('%T', wallClock(ctx.host.now()))} up ${span},  1 user,  load average: 0.00, 0.00, 0.00`);
  return 0;
}
registerCommand({
  name: 'uptime',
  summary: 'muestra cuánto tiempo lleva encendido el equipo (reloj virtual) y la carga',
  usage: 'uptime [-p] [-s]',
  category: 'system',
  help: `-p formato legible    -s momento en que arrancó

EJEMPLOS
  uptime
  uptime -p`,
  run: uptimeCmd,
});

// ───────────── power
function powerCmd(ctx: CommandContext): number {
  const name = ctx.argv[0];
  const args = ctx.argv.slice(1);
  let action: 'reboot' | 'poweroff' = name === 'reboot' ? 'reboot' : 'poweroff';
  if (name === 'shutdown') {
    if (args.includes('-r')) action = 'reboot';
    if (args.includes('-c')) return 0;
  }
  if (!ctx.isRoot) {
    ctx.stderr.print(`Failed to ${action === 'reboot' ? 'reboot' : 'power off'} system via logind: Interactive authentication required.`);
    ctx.stderr.print(`Failed to start ${action === 'reboot' ? 'reboot' : 'poweroff'}.target: Interactive authentication required.`);
    ctx.stderr.print(`See system logs and 'systemctl status ${action === 'reboot' ? 'reboot' : 'poweroff'}.target' for details.`);
    return 1;
  }
  const host = ctx.host.device().config.hostname;
  ctx.stdout.print(`Broadcast message from root@${host} (${strftime('%a %F %T UTC', wallClock(ctx.host.now()))}):`);
  ctx.stdout.print('');
  ctx.stdout.print(`The system is going down for ${action === 'reboot' ? 'reboot' : 'poweroff'} NOW!`);
  ctx.host.power(action);
  return 0;
}
for (const n of ['reboot', 'poweroff', 'shutdown', 'halt']) {
  registerCommand({
    name: n,
    summary: n === 'reboot' ? 'reinicia el equipo (apaga y vuelve a encender, conserva la configuración)' : 'apaga el equipo',
    usage: n === 'shutdown' ? 'shutdown [-h|-r] now' : n,
    category: 'system',
    path: '/usr/sbin',
    help: `Requiere root. Al reiniciar se pierden los datos temporales (tabla ARP, concesiones DHCP) pero se
conserva la configuración.${n === 'shutdown' ? '\n\nEJEMPLOS\n  sudo shutdown -r now\n  sudo shutdown -h now' : `\n\nEJEMPLOS\n  sudo ${n}`}`,
    run: powerCmd,
  });
}

