/** sysctl: kernel parameters. Network keys map to the simulator configuration; the rest are stored in the OS state. */
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';
import { badOption, parseOpts } from './util';
import { KERNEL_RELEASE } from '../identity';

interface Key {
  get(ctx: CommandContext): string;
  /** Returns an error text or undefined. */
  set?(ctx: CommandContext, value: string): string | undefined;
}

const stored =
  (def: string): Key => {
    return { get: () => def };
  };

function keys(): Record<string, Key> {
  const forwarding: Key = {
    get: (ctx) => (ctx.host.device().config.ipRouting ? '1' : '0'),
    set(ctx, value) {
      if (value !== '0' && value !== '1') return `sysctl: setting key "net.ipv4.ip_forward": Invalid argument`;
      ctx.host.configure((cfg) => {
        cfg.ipRouting = value === '1';
      });
      return undefined;
    },
  };
  return {
    'net.ipv4.ip_forward': forwarding,
    'net.ipv4.conf.all.forwarding': forwarding,
    'kernel.hostname': {
      get: (ctx) => ctx.host.device().config.hostname,
      set(ctx, value) {
        if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(value)) return 'sysctl: setting key "kernel.hostname": Invalid argument';
        ctx.host.configure((cfg) => {
          cfg.hostname = value;
        });
        return undefined;
      },
    },
    'kernel.ostype': stored('Linux'),
    'kernel.osrelease': stored(KERNEL_RELEASE),
    'net.ipv4.icmp_echo_ignore_all': stored('0'),
    'net.ipv4.conf.all.rp_filter': stored('2'),
    'net.ipv4.tcp_syncookies': stored('1'),
    'net.ipv6.conf.all.disable_ipv6': stored('0'),
    'vm.swappiness': stored('60'),
  };
}

function sysctlCmd(ctx: CommandContext): number {
  const parsed = parseOpts(ctx.argv.slice(1), { flags: 'wanNpqe', values: '' });
  if (parsed.error) return badOption(ctx, parsed.error);
  const table = keys();
  const f = parsed.flags;
  const valueOf = (name: string): string => ctx.os.get().sysctl[name] ?? table[name].get(ctx);
  if (f.has('p')) {
    ctx.stderr.print('Aviso (simulador): sysctl -p aún no puede leer /etc/sysctl.conf (llega con el sistema de archivos).');
    return 1;
  }
  if (f.has('a') || (parsed.rest.length === 0 && !f.has('w'))) {
    for (const name of Object.keys(table).sort()) ctx.stdout.print(f.has('n') ? valueOf(name) : `${name} = ${valueOf(name)}`);
    return 0;
  }
  let code = 0;
  for (const arg of parsed.rest) {
    const eq = arg.indexOf('=');
    const name = (eq < 0 ? arg : arg.slice(0, eq)).replace(/\//g, '.');
    const key = table[name];
    if (!key) {
      ctx.stderr.print(`sysctl: cannot stat /proc/sys/${name.replace(/\./g, '/')}: No such file or directory`);
      code = 255;
      continue;
    }
    if (eq < 0 && !f.has('w')) {
      ctx.stdout.print(f.has('n') ? valueOf(name) : `${name} = ${valueOf(name)}`);
      continue;
    }
    if (eq < 0) {
      ctx.stderr.print(`sysctl: "${name}" must be of the form name=value`);
      code = 255;
      continue;
    }
    const value = arg.slice(eq + 1).trim();
    if (!ctx.isRoot) {
      ctx.stderr.print(`sysctl: permission denied on key '${name}'`);
      code = 255;
      continue;
    }
    const err = key.set ? key.set(ctx, value) : undefined;
    if (err) {
      ctx.stderr.print(err);
      code = 255;
      continue;
    }
    if (!key.set) {
      ctx.os.update((s) => {
        s.sysctl[name] = value;
      });
    }
    ctx.stdout.print(f.has('q') ? '' : `${name} = ${value}`);
  }
  return code;
}

registerCommand({
  name: 'sysctl',
  summary: 'lee y cambia parámetros del kernel, p. ej. el reenvío de paquetes (ip_forward)',
  usage: 'sysctl [-a] [-n] [-w] clave[=valor]',
  category: 'network',
  path: '/usr/sbin',
  help: `Para convertir un Linux en router: net.ipv4.ip_forward = 1 (sin eso descarta los paquetes que no son para él).
Cambiar valores requiere root. El cambio es inmediato; en un equipo real, para que sobreviva a un reinicio se
escribe en /etc/sysctl.conf.

EJEMPLOS
  sysctl net.ipv4.ip_forward
  sudo sysctl -w net.ipv4.ip_forward=1`,
  run: sysctlCmd,
  complete: ({ argv }) => (argv.length >= 1 ? ['net.ipv4.ip_forward', 'net.ipv4.icmp_echo_ignore_all', 'net.ipv4.conf.all.rp_filter', 'kernel.hostname', 'vm.swappiness'] : []),
});
