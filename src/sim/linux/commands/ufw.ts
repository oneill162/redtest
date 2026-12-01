/** ufw: the "Uncomplicated Firewall", mapped onto `DeviceConfig.firewall`. */
import { isValidIpv4, parseCidr } from '@/lib/ipv4';
import type { HostFirewallConfig, HostFirewallRule } from '../../types';
import { registerCommand } from '../registry';
import type { CommandContext } from '../types';

const SERVICES: Record<string, [number, HostFirewallRule['protocol']]> = {
  ssh: [22, 'tcp'], http: [80, 'tcp'], https: [443, 'tcp'], www: [80, 'tcp'], domain: [53, 'any'], dns: [53, 'any'], smtp: [25, 'tcp'], ftp: [21, 'tcp'],
  telnet: [23, 'tcp'], ntp: [123, 'udp'], mysql: [3306, 'tcp'], postgresql: [5432, 'tcp'], imap: [143, 'tcp'], pop3: [110, 'tcp'], bootps: [67, 'udp'], bootpc: [68, 'udp'], snmp: [161, 'udp'],
};
const PROFILES: Record<string, [number, HostFirewallRule['protocol']][]> = {
  OpenSSH: [[22, 'tcp']],
  Apache: [[80, 'tcp']],
  'Apache Secure': [[443, 'tcp']],
  'Apache Full': [[80, 'tcp'], [443, 'tcp']],
  'Nginx HTTP': [[80, 'tcp']],
  'Nginx HTTPS': [[443, 'tcp']],
  'Nginx Full': [[80, 'tcp'], [443, 'tcp']],
  Bind9: [[53, 'any']],
};

const NOT_ROOT = 'ERROR: You need to be root to run this script';

function parsePortSpec(text: string): { port: number | [number, number]; protocol: HostFirewallRule['protocol'] } | { rules: { port: number | [number, number]; protocol: HostFirewallRule['protocol'] }[] } | { error: string } {
  const profile = PROFILES[text];
  if (profile) return { rules: profile.map(([port, protocol]) => ({ port, protocol })) };
  const m = /^(\d+)(?::(\d+))?(?:\/(tcp|udp))?$/.exec(text);
  if (m) {
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : undefined;
    if (a < 1 || a > 65535 || (b !== undefined && (b > 65535 || b <= a))) return { error: `ERROR: Bad port '${text.split('/')[0]}'` };
    if (b !== undefined && !m[3]) return { error: "ERROR: Port ranges must specify a protocol" };
    return { port: b !== undefined ? [a, b] : a, protocol: (m[3] as 'tcp' | 'udp' | undefined) ?? 'any' };
  }
  const svc = /^([A-Za-z0-9_-]+)(?:\/(tcp|udp))?$/.exec(text);
  const hit = svc ? SERVICES[svc[1].toLowerCase()] : undefined;
  if (hit) return { port: hit[0], protocol: (svc![2] as 'tcp' | 'udp' | undefined) ?? hit[1] };
  return { error: `ERROR: Could not find a profile matching '${text}'` };
}

function validFrom(text: string): boolean {
  if (text === 'any' || text === 'anywhere') return true;
  if (text.includes('/')) return parseCidr(text) !== null;
  return isValidIpv4(text);
}

/** `allow 22/tcp`, `deny from 10.0.0.5 to any port 22 proto tcp`… → rules, or an error text. */
function parseRule(action: HostFirewallRule['action'], args: string[]): { rules: HostFirewallRule[] } | { error: string } {
  let direction: 'in' | 'out' = 'in';
  let rest = [...args];
  if (rest[0] === 'in' || rest[0] === 'out') {
    direction = rest[0];
    rest = rest.slice(1);
  }
  let comment: string | undefined;
  const ci = rest.indexOf('comment');
  if (ci >= 0) {
    comment = rest.slice(ci + 1).join(' ');
    rest = rest.slice(0, ci);
  }
  if (rest[0] === 'on') return { error: 'ERROR: Aviso (simulador): las reglas por interfaz (on <interfaz>) no están disponibles' };
  if (rest.length === 0) return { error: 'ERROR: Wrong number of arguments' };
  const base = { action, direction } as const;
  const withComment = (r: HostFirewallRule): HostFirewallRule => (comment ? { ...r, comment } : r);

  if (rest[0] !== 'from' && rest[0] !== 'to') {
    // `allow 22/tcp [proto tcp]`
    let spec = rest[0];
    let protoWord: string | undefined;
    if (rest[1] === 'proto' || rest[1] === 'protocol') protoWord = rest[2];
    else if (rest.length > 1) {
      // service names with spaces ("Nginx Full") arrive as one quoted argv entry; anything else is an error
      return { error: 'ERROR: Invalid syntax' };
    }
    if (protoWord && !spec.includes('/') && /^\d/.test(spec)) spec = `${spec}/${protoWord}`;
    const p = parsePortSpec(spec);
    if ('error' in p) return p;
    const list = 'rules' in p ? p.rules : [p];
    return { rules: list.map((x) => withComment({ ...base, protocol: x.protocol, port: x.port, from: 'any' })) };
  }

  let from = 'any';
  let port: number | [number, number] | undefined;
  let protocol: HostFirewallRule['protocol'] = 'any';
  let seenTo = false;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (w === 'from') {
      from = rest[++k] ?? '';
      if (!validFrom(from)) return { error: `ERROR: Bad source address` };
      if (from === 'anywhere') from = 'any';
    } else if (w === 'to') {
      seenTo = true;
      const dst = rest[++k] ?? '';
      if (dst !== 'any' && dst !== 'anywhere' && !validFrom(dst)) return { error: 'ERROR: Bad destination address' };
      if (dst !== 'any' && dst !== 'anywhere') return { error: 'ERROR: Aviso (simulador): solo se admite "to any"; limita por puerto con "port N"' };
    } else if (w === 'port') {
      const spec = parsePortSpec(rest[++k] ?? '');
      if ('error' in spec) return { error: spec.error.replace('ERROR: Could not find a profile matching', "ERROR: Bad port") };
      if ('rules' in spec) return { error: 'ERROR: Bad port' };
      if (!seenTo) return { error: 'ERROR: Aviso (simulador): los puertos de origen no están disponibles; usa "to any port N"' };
      port = spec.port;
      if (spec.protocol !== 'any') protocol = spec.protocol;
    } else if (w === 'proto' || w === 'protocol') {
      const v = rest[++k];
      if (v !== 'tcp' && v !== 'udp' && v !== 'any') return { error: `ERROR: Unsupported protocol '${v ?? ''}'` };
      protocol = v;
    } else return { error: `ERROR: Invalid syntax` };
  }
  const rule: HostFirewallRule = { ...base, protocol, from };
  if (port !== undefined) rule.port = port;
  return { rules: [withComment(rule)] };
}

const sameRule = (a: HostFirewallRule, b: HostFirewallRule): boolean =>
  a.action === b.action && a.direction === b.direction && a.protocol === b.protocol && a.from === b.from && JSON.stringify(a.port) === JSON.stringify(b.port);

function portText(r: HostFirewallRule): string {
  if (r.port === undefined) return '';
  const p = Array.isArray(r.port) ? `${r.port[0]}:${r.port[1]}` : String(r.port);
  return r.protocol === 'any' ? p : `${p}/${r.protocol}`;
}

/** Rule as `ufw delete N` shows it: "allow 22/tcp", "deny from 10.0.0.5". */
function ruleCommandText(r: HostFirewallRule): string {
  const parts: string[] = [r.action + (r.direction === 'out' ? ' out' : '')];
  if (r.from !== 'any') {
    parts.push(`from ${r.from}`);
    if (r.port !== undefined) parts.push(`to any port ${Array.isArray(r.port) ? `${r.port[0]}:${r.port[1]}` : r.port}`, ...(r.protocol !== 'any' ? [`proto ${r.protocol}`] : []));
  } else if (r.port !== undefined) parts.push(portText(r));
  return parts.join(' ');
}

function statusRows(fw: HostFirewallConfig, extended: boolean): { to: string; action: string; from: string; comment?: string }[] {
  return fw.rules.map((r) => {
    const to = r.port !== undefined ? portText(r) : 'Anywhere';
    const verb = r.action.toUpperCase();
    const action = r.direction === 'out' ? `${verb} OUT` : extended ? `${verb} IN` : verb;
    const from = (r.from === 'any' ? 'Anywhere' : r.from) + (r.direction === 'out' ? ' (out)' : '');
    return { to, action, from, comment: r.comment };
  });
}

function printStatus(ctx: CommandContext, mode: 'normal' | 'verbose' | 'numbered'): void {
  const fw = ctx.host.device().config.firewall;
  const o = ctx.stdout;
  if (!fw.enabled) {
    o.print('Status: inactive');
    return;
  }
  o.print('Status: active');
  if (mode === 'verbose') {
    const logging = ((ctx.os.get().extensions ?? {}).ufwLogging as string | undefined) ?? 'on (low)';
    o.print(`Logging: ${logging}`);
    o.print(`Default: ${fw.defaultIncoming} (incoming), ${fw.defaultOutgoing} (outgoing), disabled (routed)`);
    o.print('New profiles: skip');
  }
  if (fw.rules.length === 0) return;
  o.print('');
  const extended = mode !== 'normal';
  const rows = statusRows(fw, extended);
  const numbered = mode === 'numbered';
  const pre = numbered ? '     ' : '';
  o.print(`${pre}${'To'.padEnd(27)}${'Action'.padEnd(12)}From`);
  o.print(`${pre}${'--'.padEnd(27)}${'------'.padEnd(12)}----`);
  rows.forEach((r, i) => {
    const num = numbered ? `[${String(i + 1).padStart(2)}] ` : '';
    const text = `${num}${r.to.padEnd(27)}${r.action.padEnd(12)}${r.from}${r.comment ? `   # ${r.comment}` : ''}`;
    o.print(text.trimEnd() === text ? text : text.trimEnd());
  });
}

async function confirm(ctx: CommandContext, prompt: string, force: boolean): Promise<boolean> {
  if (force) return true;
  const answer = (await ctx.io.readLine({ prompt })).trim().toLowerCase();
  return answer === 'y' || answer === 'yes';
}

async function ufwCmd(ctx: CommandContext): Promise<number> {
  let args = ctx.argv.slice(1);
  let force = false;
  args = args.filter((a) => {
    if (a === '--force') {
      force = true;
      return false;
    }
    return !(a === '--dry-run' || a === '-q' || a === '--quiet');
  });
  const sub = args[0];
  if (sub === 'version' || sub === '--version') {
    ctx.stdout.print('ufw 0.36.1');
    ctx.stdout.print('Copyright 2008-2021 Canonical Ltd.');
    return 0;
  }
  if (!ctx.isRoot) {
    ctx.stderr.print(NOT_ROOT);
    return 1;
  }
  if (!sub) {
    ctx.stderr.print('ERROR: not enough args');
    ctx.stdout.print('Usage: ufw COMMAND');
    return 1;
  }
  const initKey = 'ufwInit';
  if (!(ctx.os.get().extensions ?? {})[initKey]) {
    // First use: ufw's factory defaults are "deny incoming, allow outgoing" (the simulator's blank config says allow).
    const blank = ctx.host.device().config.firewall;
    if (!blank.enabled && blank.rules.length === 0) {
      ctx.host.configure((cfg) => {
        cfg.firewall.defaultIncoming = 'deny';
        cfg.firewall.defaultOutgoing = 'allow';
      });
    }
    ctx.os.update((s) => {
      (s.extensions ??= {})[initKey] = true;
    });
  }
  const fw0 = ctx.host.device().config.firewall;
  const update = (m: (fw: HostFirewallConfig) => void): void => ctx.host.configure((cfg) => m(cfg.firewall));
  switch (sub) {
    case 'status': {
      const mode = args[1] === 'verbose' ? 'verbose' : args[1] === 'numbered' ? 'numbered' : 'normal';
      if (args[1] && args[1] !== 'verbose' && args[1] !== 'numbered') {
        ctx.stderr.print('ERROR: Invalid syntax');
        return 1;
      }
      printStatus(ctx, mode);
      return 0;
    }
    case 'enable':
      if (!force && !(await confirm(ctx, 'Command may disrupt existing ssh connections. Proceed with operation (y|n)? ', false))) {
        ctx.stdout.print('Aborted');
        return 0;
      }
      update((fw) => {
        fw.enabled = true;
      });
      ctx.stdout.print('Firewall is active and enabled on system startup');
      return 0;
    case 'disable':
      update((fw) => {
        fw.enabled = false;
      });
      ctx.stdout.print('Firewall stopped and disabled on system startup');
      return 0;
    case 'reload':
      ctx.stdout.print(fw0.enabled ? 'Firewall reloaded' : 'Firewall not enabled (skipping reload)');
      return 0;
    case 'reset':
      if (!(await confirm(ctx, 'Resetting all rules to installed defaults. Proceed with operation (y|n)? ', force))) {
        ctx.stdout.print('Aborted');
        return 0;
      }
      update((fw) => {
        fw.enabled = false;
        fw.defaultIncoming = 'deny';
        fw.defaultOutgoing = 'allow';
        fw.rules = [];
      });
      ctx.stdout.print('Resetting all rules to installed defaults.');
      return 0;
    case 'logging': {
      const v = args[1];
      if (!['on', 'off', 'low', 'medium', 'high', 'full'].includes(v ?? '')) {
        ctx.stderr.print('ERROR: Invalid syntax');
        return 1;
      }
      ctx.os.update((s) => {
        (s.extensions ??= {}).ufwLogging = v === 'off' ? 'off' : v === 'on' ? 'on (low)' : `on (${v})`;
      });
      ctx.stdout.print(v === 'off' ? 'Logging disabled' : 'Logging enabled');
      return 0;
    }
    case 'default': {
      const policy = args[1];
      const dir = args[2] ?? 'incoming';
      if (!['allow', 'deny', 'reject'].includes(policy ?? '') || !['incoming', 'outgoing', 'routed'].includes(dir)) {
        ctx.stderr.print('ERROR: Invalid syntax');
        return 1;
      }
      if (dir === 'routed') {
        ctx.stdout.print(`Default routed policy changed to '${policy}'`);
        ctx.stdout.print('(be sure to update your rules accordingly)');
        return 0;
      }
      update((fw) => {
        if (dir === 'incoming') fw.defaultIncoming = policy as 'allow' | 'deny' | 'reject';
        else fw.defaultOutgoing = policy as 'allow' | 'deny' | 'reject';
      });
      ctx.stdout.print(`Default ${dir} policy changed to '${policy}'`);
      ctx.stdout.print('(be sure to update your rules accordingly)');
      return 0;
    }
    case 'allow':
    case 'deny':
    case 'reject':
    case 'limit':
    case 'insert': {
      let position: number | undefined;
      let rest = args.slice(1);
      let action = sub as string;
      if (sub === 'insert') {
        position = Number(rest[0]);
        if (!Number.isInteger(position) || position < 1) {
          ctx.stderr.print(`ERROR: Invalid position '${rest[0] ?? ''}'`);
          return 1;
        }
        action = rest[1];
        rest = rest.slice(2);
        if (!['allow', 'deny', 'reject'].includes(action ?? '')) {
          ctx.stderr.print('ERROR: Invalid syntax');
          return 1;
        }
        if (position > fw0.rules.length + 1) {
          ctx.stderr.print('ERROR: Invalid position \'' + position + "'");
          return 1;
        }
      }
      if (action === 'limit') action = 'allow';
      const parsed = parseRule(action as HostFirewallRule['action'], rest);
      if ('error' in parsed) {
        ctx.stderr.print(parsed.error);
        return 1;
      }
      const verb = fw0.enabled ? 'Rule added' : 'Rules updated';
      let added = 0;
      for (const rule of parsed.rules) {
        const exists = ctx.host.device().config.firewall.rules.some((r) => sameRule(r, rule));
        if (exists) {
          ctx.stdout.print('Skipping adding existing rule');
          if (rule.from === 'any') ctx.stdout.print('Skipping adding existing rule (v6)');
          continue;
        }
        update((fw) => {
          if (position !== undefined) fw.rules.splice(position - 1 + added, 0, rule);
          else fw.rules.push(rule);
        });
        added++;
        ctx.stdout.print(verb);
        if (rule.from === 'any') ctx.stdout.print(`${verb} (v6)`);
      }
      return 0;
    }
    case 'delete': {
      const rest = args.slice(1);
      if (rest.length === 0) {
        ctx.stderr.print('ERROR: Invalid syntax');
        return 1;
      }
      let index: number;
      if (/^\d+$/.test(rest[0]) && rest.length === 1) {
        index = Number(rest[0]) - 1;
        const rule = fw0.rules[index];
        if (!rule) {
          ctx.stderr.print(`ERROR: Could not find rule '${rest[0]}'`);
          return 1;
        }
        ctx.stdout.print('Deleting:');
        ctx.stdout.print(` ${ruleCommandText(rule)}`);
        if (!(await confirm(ctx, 'Proceed with operation (y|n)? ', force))) {
          ctx.stdout.print('Aborted');
          return 0;
        }
      } else {
        const action = rest[0];
        const parsed = parseRule(action as HostFirewallRule['action'], rest.slice(1));
        if (!['allow', 'deny', 'reject', 'limit'].includes(action) || 'error' in parsed) {
          ctx.stderr.print('error' in (parsed as object) ? (parsed as { error: string }).error : 'ERROR: Invalid syntax');
          return 1;
        }
        index = fw0.rules.findIndex((r) => sameRule(r, parsed.rules[0]));
        if (index < 0) {
          ctx.stdout.print('Could not delete non-existent rule');
          if (parsed.rules[0].from === 'any') ctx.stdout.print('Could not delete non-existent rule (v6)');
          return 0;
        }
      }
      const isAny = fw0.rules[index].from === 'any';
      update((fw) => {
        fw.rules.splice(index, 1);
      });
      ctx.stdout.print('Rule deleted');
      if (isAny) ctx.stdout.print('Rule deleted (v6)');
      return 0;
    }
    default:
      ctx.stderr.print('ERROR: Invalid syntax');
      return 1;
  }
}

registerCommand({
  name: 'ufw',
  summary: 'firewall del equipo (Uncomplicated Firewall): permite o bloquea tráfico por puerto y origen',
  usage: 'ufw [--force] enable|disable|status [verbose|numbered]|default allow|deny incoming|outgoing|allow|deny|reject REGLA|delete N',
  category: 'network',
  path: '/usr/sbin',
  needsRoot: false,
  help: `Requiere root (sudo). Las reglas se evalúan en orden y la primera que coincide gana; si ninguna coincide se
aplica la política por defecto (default). Con "deny incoming" por defecto, hay que permitir (allow) cada servicio.
IMPORTANTE: activa ufw (enable) DESPUÉS de permitir ssh si administras por red, o te quedas sin acceso.

REGLAS
  ufw allow 22/tcp            ufw allow ssh           ufw deny 23
  ufw allow from 10.0.0.0/24 to any port 22 proto tcp
  ufw reject 25/tcp           ufw allow out 53        ufw delete 2   |   ufw delete allow 22/tcp

EJEMPLOS
  sudo ufw default deny incoming
  sudo ufw allow ssh
  sudo ufw enable
  sudo ufw status numbered`,
  run: ufwCmd,
  complete: ({ argv }) => {
    if (argv.length === 1) return ['status', 'enable', 'disable', 'default', 'allow', 'deny', 'reject', 'delete', 'insert', 'reset', 'reload', 'logging', 'version'];
    if (argv[1] === 'status') return ['verbose', 'numbered'];
    if (argv[1] === 'default') return argv.length === 2 ? ['allow', 'deny', 'reject'] : ['incoming', 'outgoing'];
    if (['allow', 'deny', 'reject'].includes(argv[1])) return ['ssh', 'http', 'https', 'from', 'in', 'out', 'OpenSSH'];
    return [];
  },
});
