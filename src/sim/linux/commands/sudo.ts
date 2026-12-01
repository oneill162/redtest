/** sudo and su: privilege escalation with a password asked once per sudo timestamp window. */
import { ShellInterrupt } from '@/shell/types';
import { getCommand, registerCommand } from '../registry';
import { findUser, isSudoer } from '../state';
import type { CommandContext, LinuxUser } from '../types';

/** Virtual-clock lifetime of a sudo password (the real default is 15 minutes). */
export const SUDO_TIMEOUT_MS = 15 * 60_000;

async function askPassword(ctx: CommandContext, prompt: string): Promise<string | null> {
  try {
    return await ctx.io.readLine({ prompt, mask: true });
  } catch (e) {
    if (e instanceof ShellInterrupt) return null;
    throw e;
  }
}

async function sudoCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1);
  let login = false;
  let shellMode = false;
  let nonInteractive = false;
  let targetName = 'root';
  let list = false;
  let reset = false;
  let validate = false;
  let i = 0;
  const extraEnv: Record<string, string> = {};
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      i++;
      break;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) {
      const eq = a.indexOf('=');
      extraEnv[a.slice(0, eq)] = a.slice(eq + 1);
    } else if (a === '-i' || a === '--login') login = true;
    else if (a === '-s' || a === '--shell') shellMode = true;
    else if (a === '-n' || a === '--non-interactive') nonInteractive = true;
    else if (a === '-l' || a === '--list') list = true;
    else if (a === '-k' || a === '-K' || a === '--reset-timestamp') reset = true;
    else if (a === '-v' || a === '--validate') validate = true;
    else if (a === '-u' || a === '--user') targetName = args[++i] ?? 'root';
    else if (a === '-H' || a === '-E' || a === '-S' || a === '-b' || a === '-A') continue;
    else if (a.startsWith('-') && a.length > 1) {
      ctx.stderr.print(`sudo: invalid option -- '${a.replace(/^-+/, '')}'`);
      ctx.stderr.print("usage: sudo -h | -K | -k | -V");
      return 1;
    } else break;
  }
  const command = args.slice(i);

  if (reset && command.length === 0) {
    ctx.os.update((s) => {
      delete s.sudoTimestamps[ctx.user.name];
    });
    return 0;
  }
  if (command.length === 0 && !login && !shellMode && !list && !validate) {
    ctx.stderr.print('usage: sudo -h | -K | -k | -V');
    ctx.stderr.print('usage: sudo -v [-ABkNnS] [-g group] [-h host] [-p prompt] [-u user]');
    ctx.stderr.print('usage: sudo -l [-ABkNnS] [-g group] [-h host] [-p prompt] [-U user] [-u user] [command]');
    ctx.stderr.print('usage: sudo [-ABbEHknPS] [-C num] [-D directory] [-g group] [-h host] [-p prompt] [-R directory] [-r role] [-t type] [-T timeout] [-u user] [VAR=value] [-i | -s] [<command>]');
    return 1;
  }
  const hostname = ctx.host.device().config.hostname;
  const os = ctx.os.get();
  if (!isSudoer(os, ctx.user)) {
    ctx.stderr.print(`${ctx.user.name} is not in the sudoers file.  This incident will be reported.`);
    return 1;
  }
  const target = findUser(os, targetName);
  if (!target) {
    ctx.stderr.print(`sudo: unknown user ${targetName}`);
    return 1;
  }
  if (reset) {
    ctx.os.update((s) => {
      delete s.sudoTimestamps[ctx.user.name];
    });
  }
  if (!ctx.isRoot) {
    const stamp = os.sudoTimestamps[ctx.user.name];
    const fresh = !reset && stamp !== undefined && ctx.host.now() - stamp < SUDO_TIMEOUT_MS;
    if (!fresh) {
      if (nonInteractive) {
        ctx.stderr.print('sudo: a password is required');
        return 1;
      }
      let ok = false;
      for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
        const typed = await askPassword(ctx, `[sudo] password for ${ctx.user.name}: `);
        if (typed === null) return 1;
        const me = findUser(ctx.os.get(), ctx.user.name);
        if (me?.password !== undefined && typed === me.password) ok = true;
        else if (attempt < 3) ctx.stderr.print('Sorry, try again.');
      }
      if (!ok) {
        ctx.stderr.print('sudo: 3 incorrect password attempts');
        return 1;
      }
      const now = ctx.host.now();
      ctx.os.update((s) => {
        s.sudoTimestamps[ctx.user.name] = now;
      });
    } else if (validate) {
      const now = ctx.host.now();
      ctx.os.update((s) => {
        s.sudoTimestamps[ctx.user.name] = now;
      });
    }
  }
  if (validate || (reset && command.length === 0)) return 0;
  if (list) {
    ctx.stdout.print(`Matching Defaults entries for ${ctx.user.name} on ${hostname}:`);
    ctx.stdout.print('    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin\\:/snap/bin, use_pty');
    ctx.stdout.print('');
    ctx.stdout.print(`User ${ctx.user.name} may run the following commands on ${hostname}:`);
    ctx.stdout.print('    (ALL : ALL) ALL');
    return 0;
  }
  if (login || shellMode) {
    if (command.length > 0) {
      return runAs(ctx, target, ['bash', '-c', command.join(' ')], extraEnv);
    }
    ctx.shell.pushUser(target, login ? { cwd: target.home } : undefined);
    return 0;
  }
  return runAs(ctx, target, command, extraEnv);
}

async function runAs(ctx: CommandContext, user: LinuxUser, argv: string[], env: Record<string, string>): Promise<number> {
  const name = argv[0].includes('/') ? argv[0].slice(argv[0].lastIndexOf('/') + 1) : argv[0];
  if (!getCommand(name)) {
    ctx.stderr.print(`sudo: ${argv[0]}: command not found`);
    return 1;
  }
  return ctx.shell.execArgv(argv, { user, env });
}

registerCommand({
  name: 'sudo',
  summary: 'ejecuta un comando como root (o como otro usuario) con la contraseña del usuario actual',
  usage: 'sudo [-u usuario] [-i | -s] [-k] [-l] comando',
  category: 'shell',
  path: '/usr/bin',
  help: `Pide la contraseña del usuario actual (no la de root) y la recuerda unos 15 minutos de tiempo virtual.
Solo funciona para usuarios del grupo "sudo". Los comandos de red que cambian la configuración
(ip addr add, ufw, systemctl start…) necesitan sudo.

  -i   shell de login como root (el prompt cambia a #; "exit" vuelve)
  -s   shell como root      -k   olvida la contraseña recordada
  -l   lista lo que puedes ejecutar

EJEMPLOS
  sudo ip addr add 192.168.1.50/24 dev eth0
  sudo systemctl restart ssh
  sudo !!`,
  run: sudoCmd,
  complete: ({ argv }) => (argv.length === 1 ? ['-i', '-s', '-k', '-l', '-u'] : []),
});

async function suCmd(ctx: CommandContext): Promise<number> {
  const args = ctx.argv.slice(1);
  let login = false;
  let name = 'root';
  for (const a of args) {
    if (a === '-' || a === '-l' || a === '--login') login = true;
    else if (!a.startsWith('-')) name = a;
  }
  const os = ctx.os.get();
  const target = findUser(os, name);
  if (!ctx.isRoot) {
    const typed = await askPassword(ctx, 'Password: ');
    if (typed === null) return 1;
    if (!target || target.locked || target.password === undefined || target.password !== typed) {
      ctx.stderr.print('su: Authentication failure');
      return 1;
    }
  } else if (!target) {
    ctx.stderr.print(`su: user ${name} does not exist or the user entry does not contain all the required fields`);
    return 1;
  }
  ctx.shell.pushUser(target!, login ? { cwd: target!.home } : undefined);
  return 0;
}

registerCommand({
  name: 'su',
  summary: 'cambia de usuario dentro de la sesión (pide la contraseña del usuario destino)',
  usage: 'su [-] [usuario]',
  category: 'shell',
  path: '/usr/bin',
  help: `Sin usuario cambia a root. En Ubuntu la cuenta root no tiene contraseña: usa "sudo -i" en su lugar.
"exit" regresa al usuario anterior.

EJEMPLOS
  su - operador
  sudo -i`,
  run: suCmd,
});
