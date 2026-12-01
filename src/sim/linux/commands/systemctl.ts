/** systemctl and service, with the backend for the network services the simulator models. */
import { strftime, wallClock } from '../identity';
import { getUnitBackends, registerCommand, registerUnitBackend } from '../registry';
import type { CommandContext, UnitBackend, UnitInfo } from '../types';

interface NetUnit {
  name: string;
  names: string[];
  description: string;
  docs: string[];
  proc: string;
  cmdline: string;
  pid: number;
  http?: 'nginx' | 'apache2';
  isActive(ctx: CommandContext): boolean;
  setActive(cfg: import('../../types').DeviceConfig, on: boolean): void;
}

const NET_UNITS: NetUnit[] = [
  {
    name: 'ssh',
    names: ['ssh', 'sshd'],
    description: 'OpenBSD Secure Shell server',
    docs: ['man:sshd(8)', 'man:sshd_config(5)'],
    proc: 'sshd',
    cmdline: '"sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups"',
    pid: 813,
    isActive: (ctx) => ctx.host.device().config.services.ssh.enabled,
    setActive: (cfg, on) => {
      cfg.services.ssh.enabled = on;
    },
  },
  {
    name: 'nginx',
    names: ['nginx'],
    description: 'A high performance web server and a reverse proxy server',
    docs: ['man:nginx(8)'],
    proc: 'nginx',
    cmdline: 'nginx: master process /usr/sbin/nginx -g daemon on; master_process on;',
    pid: 901,
    http: 'nginx',
    isActive: (ctx) => ctx.host.device().config.services.http.enabled && ctx.os.get().httpDaemon === 'nginx',
    setActive: (cfg, on) => {
      cfg.services.http.enabled = on;
    },
  },
  {
    name: 'apache2',
    names: ['apache2', 'httpd'],
    description: 'The Apache HTTP Server',
    docs: ['https://httpd.apache.org/docs/2.4/'],
    proc: 'apache2',
    cmdline: '/usr/sbin/apache2 -k start',
    pid: 902,
    http: 'apache2',
    isActive: (ctx) => ctx.host.device().config.services.http.enabled && ctx.os.get().httpDaemon === 'apache2',
    setActive: (cfg, on) => {
      cfg.services.http.enabled = on;
    },
  },
  {
    name: 'bind9',
    names: ['bind9', 'named'],
    description: 'BIND Domain Name Server',
    docs: ['man:named(8)'],
    proc: 'named',
    cmdline: '/usr/sbin/named -f -u bind',
    pid: 733,
    isActive: (ctx) => ctx.host.device().config.services.dns.enabled,
    setActive: (cfg, on) => {
      cfg.services.dns.enabled = on;
    },
  },
  {
    name: 'isc-dhcp-server',
    names: ['isc-dhcp-server', 'dhcpd'],
    description: 'ISC DHCP IPv4 server',
    docs: ['man:dhcpd(8)'],
    proc: 'dhcpd',
    cmdline: 'dhcpd -user dhcpd -group dhcpd -f -4 -pf /run/dhcp-server/dhcpd.pid -cf /etc/dhcp/dhcpd.conf',
    pid: 655,
    isActive: (ctx) => ctx.host.device().config.dhcpServer.enabled,
    setActive: (cfg, on) => {
      cfg.dhcpServer.enabled = on;
    },
  },
];

function unitOf(name: string): NetUnit | undefined {
  const bare = name.replace(/\.service$/, '').toLowerCase();
  return NET_UNITS.find((u) => u.names.includes(bare));
}

const networkBackend: UnitBackend = {
  find(ctx, name) {
    const u = unitOf(name);
    if (!u) return undefined;
    const rec = ctx.os.get().units[u.name];
    const active = u.isActive(ctx);
    const info: UnitInfo = {
      name: u.name,
      description: u.description,
      active,
      enabled: rec?.enabled ?? true,
      docs: u.docs,
      process: { name: u.proc, pid: u.pid, cmdline: u.cmdline },
    };
    if (rec?.activeSince !== undefined) info.activeSince = rec.activeSince;
    else if (active) info.activeSince = ctx.host.device().runtime.bootedAt;
    return info;
  },
  apply(ctx, unit, action) {
    const u = unitOf(unit.name)!;
    const now = ctx.host.now();
    if (action === 'enable' || action === 'disable') {
      ctx.os.update((s) => {
        s.units[u.name] = { ...s.units[u.name], enabled: action === 'enable' };
      });
      return undefined;
    }
    if (action === 'reload') {
      return unit.active ? undefined : `Job type reload is not applicable for inactive unit.`;
    }
    if (action === 'stop') {
      if (u.http && !unit.active) return undefined;
      ctx.host.configure((cfg) => u.setActive(cfg, false));
      ctx.os.update((s) => {
        s.units[u.name] = { ...s.units[u.name], activeSince: now };
      });
      return undefined;
    }
    // start / restart
    ctx.host.configure((cfg) => u.setActive(cfg, true));
    ctx.os.update((s) => {
      if (u.http) s.httpDaemon = u.http;
      s.units[u.name] = { ...s.units[u.name], activeSince: now };
    });
    return undefined;
  },
  list(ctx) {
    return NET_UNITS.map((u) => networkBackend.find(ctx, u.name)!);
  },
};
registerUnitBackend(networkBackend);

function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}min ago`;
  return `${Math.floor(h / 24)} days ago`;
}

function findUnit(ctx: CommandContext, name: string): { backend: UnitBackend; unit: UnitInfo } | undefined {
  for (const backend of getUnitBackends()) {
    const unit = backend.find(ctx, name);
    if (unit) return { backend, unit };
  }
  return undefined;
}

const full = (name: string): string => (name.includes('.') ? name : `${name}.service`);

function printStatus(ctx: CommandContext, unit: UnitInfo): number {
  const o = ctx.stdout;
  const file = unit.unitFile ?? `${unit.name}.service`;
  const since = unit.activeSince !== undefined ? strftime('%a %F %T UTC', wallClock(unit.activeSince)) : undefined;
  const age = unit.activeSince !== undefined ? ago(ctx.host.now() - unit.activeSince) : '';
  o.print(`${unit.active ? '●' : '○'} ${unit.name}.service - ${unit.description}`);
  o.print(`     Loaded: loaded (/lib/systemd/system/${file}; ${unit.enabled ? 'enabled' : 'disabled'}; vendor preset: enabled)`);
  if (unit.active) o.print(`     Active: active (running) since ${since}; ${age}`);
  else o.print(`     Active: inactive (dead)${since ? ` since ${since}; ${age}` : ''}`);
  (unit.docs ?? []).forEach((d, i) => o.print(`${i === 0 ? '       Docs: ' : '             '}${d}`));
  if (unit.active && unit.process) {
    o.print(`   Main PID: ${unit.process.pid} (${unit.process.name})`);
    o.print('      Tasks: 1 (limit: 4538)');
    o.print('     Memory: 2.1M');
    o.print('        CPU: 18ms');
    o.print(`     CGroup: /system.slice/${unit.name}.service`);
    o.print(`             └─${unit.process.pid} ${unit.process.cmdline}`);
    o.print('');
    const stamp = strftime('%b %d %T', wallClock(unit.activeSince ?? 0));
    const host = ctx.host.device().config.hostname;
    o.print(`${stamp} ${host} systemd[1]: Starting ${unit.description}...`);
    o.print(`${stamp} ${host} systemd[1]: Started ${unit.description}.`);
  }
  return unit.active ? 0 : 3;
}

const ROOT_VERBS = ['start', 'stop', 'restart', 'reload', 'try-restart', 'reload-or-restart', 'enable', 'disable'];

async function systemctlCmd(ctx: CommandContext): Promise<number> {
  const flags = new Set<string>();
  const pos: string[] = [];
  for (const a of ctx.argv.slice(1)) {
    if (a.startsWith('-')) flags.add(a);
    else pos.push(a);
  }
  const verb = pos[0] ?? 'list-units';
  const names = pos.slice(1);
  if (verb === 'daemon-reload' || verb === 'daemon-reexec') {
    if (!ctx.isRoot) {
      ctx.stderr.print('Failed to reload daemon: Interactive authentication required.');
      return 1;
    }
    return 0;
  }
  if (verb === 'list-units' || verb === 'list-unit-files') {
    const rows: UnitInfo[] = getUnitBackends().flatMap((b) => b.list?.(ctx) ?? []);
    if (verb === 'list-unit-files') {
      ctx.stdout.print('UNIT FILE                              STATE           VENDOR PRESET');
      for (const u of rows) ctx.stdout.print(`${`${u.name}.service`.padEnd(38)} ${(u.enabled ? 'enabled' : 'disabled').padEnd(15)} enabled`);
      ctx.stdout.print('');
      ctx.stdout.print(`${rows.length} unit files listed.`);
      return 0;
    }
    ctx.stdout.print('  UNIT                       LOAD   ACTIVE SUB     DESCRIPTION');
    for (const u of rows.filter((x) => x.active || flags.has('--all') || flags.has('-a'))) {
      ctx.stdout.print(`  ${`${u.name}.service`.padEnd(26)} loaded ${u.active ? 'active ' : 'inactive'} ${u.active ? 'running' : 'dead   '} ${u.description}`);
    }
    ctx.stdout.print('');
    ctx.stdout.print('LOAD   = Reflects whether the unit definition was properly loaded.');
    ctx.stdout.print('ACTIVE = The high-level unit activation state, i.e. generalization of SUB.');
    ctx.stdout.print('SUB    = The low-level unit activation state, values depend on unit type.');
    return 0;
  }
  if (names.length === 0 && !['is-system-running'].includes(verb)) {
    if (verb === 'status') {
      ctx.stdout.print(`● ${ctx.host.device().config.hostname}`);
      ctx.stdout.print('    State: running');
      return 0;
    }
    ctx.stderr.print('Too few arguments.');
    return 1;
  }
  let code = 0;
  for (const raw of names) {
    const hit = findUnit(ctx, raw);
    const fname = full(raw);
    switch (verb) {
      case 'status':
        if (!hit) {
          ctx.stderr.print(`Unit ${fname} could not be found.`);
          code = 4;
        } else code = Math.max(code, printStatus(ctx, hit.unit));
        break;
      case 'is-active':
        ctx.stdout.print(hit?.unit.active ? 'active' : 'inactive');
        if (!hit?.unit.active) code = 3;
        break;
      case 'is-enabled':
        if (!hit) {
          ctx.stderr.print(`Failed to get unit file state for ${fname}: No such file or directory`);
          code = 1;
        } else {
          ctx.stdout.print(hit.unit.enabled ? 'enabled' : 'disabled');
          if (!hit.unit.enabled) code = 1;
        }
        break;
      case 'is-failed':
        ctx.stdout.print('inactive');
        code = 1;
        break;
      default: {
        if (!ROOT_VERBS.includes(verb)) {
          ctx.stderr.print(`Unknown command verb ${verb}.`);
          return 1;
        }
        const isBoot = verb === 'enable' || verb === 'disable';
        if (!ctx.isRoot) {
          ctx.stderr.print(isBoot ? `Failed to ${verb} unit: Interactive authentication required.` : `Failed to ${verb === 'try-restart' || verb === 'reload-or-restart' ? 'restart' : verb} ${fname}: Interactive authentication required.`);
          if (!isBoot) ctx.stderr.print(`See system logs and 'systemctl status ${fname}' for details.`);
          return 1;
        }
        if (!hit) {
          ctx.stderr.print(isBoot ? `Failed to ${verb} unit: Unit file ${fname} does not exist.` : `Failed to ${verb} ${fname}: Unit ${fname} not found.`);
          code = 5;
          break;
        }
        const action = verb === 'try-restart' || verb === 'reload-or-restart' ? 'restart' : (verb as 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'disable');
        if (action === 'restart' && verb === 'try-restart' && !hit.unit.active) break;
        const err = hit.backend.apply(ctx, hit.unit, action);
        if (err) {
          ctx.stderr.print(`Failed to ${action} ${fname}: ${err}`);
          code = 1;
          break;
        }
        if (isBoot) {
          const target = `/etc/systemd/system/multi-user.target.wants/${fname}`;
          if (verb === 'enable') ctx.stdout.print(`Created symlink ${target} → /lib/systemd/system/${fname}.`);
          else ctx.stdout.print(`Removed ${target}.`);
          if (flags.has('--now')) hit.backend.apply(ctx, hit.unit, verb === 'enable' ? 'start' : 'stop');
        }
      }
    }
  }
  return code;
}

registerCommand({
  name: 'systemctl',
  summary: 'controla servicios (units) de systemd: iniciar, detener, reiniciar, habilitar y ver su estado',
  usage: 'systemctl start|stop|restart|reload|status|enable|disable|is-active|is-enabled SERVICIO',
  category: 'admin',
  help: `Servicios de red que el simulador modela: ssh, nginx o apache2 (servidor web), bind9 (DNS), isc-dhcp-server.
Iniciar, detener y habilitar requieren root (sudo); status e is-active no.

  start / stop / restart   cambia el estado ahora (un servicio detenido deja de escuchar su puerto)
  enable / disable         si arranca solo al encender el equipo (--now lo aplica también ahora)
  status                   estado, PID y últimas líneas del registro
  is-active                imprime active o inactive (código de salida 0 o 3)

EJEMPLOS
  sudo systemctl start ssh
  systemctl status nginx
  sudo systemctl enable --now bind9`,
  run: systemctlCmd,
  complete: ({ argv }) => (argv.length === 1 ? ['start', 'stop', 'restart', 'reload', 'status', 'enable', 'disable', 'is-active', 'is-enabled', 'list-units', 'daemon-reload'] : NET_UNITS.map((u) => u.name)),
});

async function serviceCmd(ctx: CommandContext): Promise<number> {
  const [name, action, ...rest] = ctx.argv.slice(1);
  if (name === '--status-all') {
    for (const u of NET_UNITS) {
      const info = networkBackend.find(ctx, u.name)!;
      ctx.stdout.print(` [ ${info.active ? '+' : '-'} ]  ${u.name}`);
    }
    return 0;
  }
  if (!name || !action) {
    ctx.stdout.print('Usage: service < option > | --status-all | [ service_name [ command | --full-restart ] ]');
    return 1;
  }
  if (!ctx.isRoot && action !== 'status') {
    ctx.stderr.print(`Failed to ${action} ${full(name)}: Interactive authentication required.`);
    ctx.stderr.print(`See system logs and 'systemctl status ${full(name)}' for details.`);
    return 1;
  }
  if (!findUnit(ctx, name)) {
    ctx.stderr.print(`${name}: unrecognized service`);
    return 1;
  }
  return systemctlCmd({ ...ctx, argv: ['systemctl', action === '--full-restart' ? 'restart' : action, name, ...rest] });
}

registerCommand({
  name: 'service',
  summary: 'forma clásica de controlar un servicio: service NOMBRE start|stop|restart|status',
  usage: 'service NOMBRE start|stop|restart|status | service --status-all',
  category: 'admin',
  path: '/usr/sbin',
  help: `Equivale a systemctl. "service --status-all" lista los servicios ([ + ] activo, [ - ] detenido).

EJEMPLOS
  sudo service ssh restart
  service nginx status`,
  run: serviceCmd,
  complete: ({ argv }) => (argv.length === 1 ? NET_UNITS.map((u) => u.name) : ['start', 'stop', 'restart', 'status']),
});

