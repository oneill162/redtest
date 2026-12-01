/** Configuration submodes: vlan, line, router ospf, dhcp pool. */
import { isValidMask, networkAddress, prefixToMask } from '@/lib/ipv4';
import type { DeviceConfig, DhcpPool, LineConfig, OspfConfig } from '../../types';
import { iface, int, ipv4, text, word } from '../argtypes';
import { arg, kw, type ArgType, type Node } from '../grammar';
import { defaultVlanName } from '../show/config';
import type { Cli, Handler } from '../types';
import { filler, HIDDEN, maskedByWildcard } from './common';
import { commonConfigNodes, passwordTail, passwordValue } from './config';

const noop: Handler = () => undefined;
const NO = { set: { no: true } };

// ───────────────────────── vlan ─────────────────────────

const vlanName: Handler = (c, a) => {
  if (c.mode.id !== 'vlan') return;
  const ids = c.mode.ids;
  if (!a.has('no') && ids.length > 1) {
    c.error('%Command is only allowed on a single VLAN.');
    return;
  }
  const name = a.str('name');
  if (!a.has('no') && c.device.config.vlans.some((v) => v.name === name && !ids.includes(v.id))) {
    c.error(`%VLAN #${ids[0]} and #${c.device.config.vlans.find((v) => v.name === name)!.id} have an identical name: ${name}`);
    return;
  }
  c.configure((cfg) => {
    for (const vlan of cfg.vlans) if (ids.includes(vlan.id)) vlan.name = a.has('no') ? defaultVlanName(vlan.id) : name.slice(0, 32);
  });
};

let vlanCache: Node[] | undefined;
export function vlanTree(): Node[] {
  vlanCache ??= [
    kw('name', 'Ascii name of the VLAN', arg('name', word('WORD'), 'The ascii name for the VLAN', vlanName)),
    kw('state', 'Operational state of the VLAN', HIDDEN, arg('rest', text(), 'State', noop)),
    kw('no', 'Negate a command or set its defaults', NO, kw('name', 'Ascii name of the VLAN', vlanName)),
    ...commonConfigNodes('Apply changes, bump revision number, and exit mode'),
  ];
  return vlanCache;
}

// ───────────────────────── line ─────────────────────────

function line(c: Cli, cfg: DeviceConfig): LineConfig {
  return c.mode.id === 'line' && c.mode.line === 'vty' ? cfg.ios!.lineVty : cfg.ios!.lineConsole;
}

function lineLabel(c: Cli): string {
  return c.mode.id === 'line' && c.mode.line === 'vty' ? String(c.mode.first === 0 ? 2 : 2 + c.mode.first) : '0';
}

const linePassword: Handler = (c, a) => {
  const value = a.has('no') ? undefined : passwordValue(c, a);
  if (value === null) return;
  c.configure((cfg) => {
    if (value === undefined) delete line(c, cfg).password;
    else line(c, cfg).password = value;
  });
};

const lineLogin: Handler = (c, a) => {
  const mode: LineConfig['login'] = a.has('no') ? 'none' : a.has('local') ? 'local' : 'password';
  if (mode === 'password' && line(c, c.device.config).password === undefined) c.print(`% Login disabled on line ${lineLabel(c)}, until 'password' is set`);
  c.configure((cfg) => void (line(c, cfg).login = mode));
};

const transportInput: Handler = (c, a) => {
  const set = new Set<'ssh' | 'telnet'>();
  if (a.has('no') || a.has('none')) set.clear();
  else if (a.has('all')) {
    set.add('telnet');
    set.add('ssh');
  } else {
    if (a.has('telnet')) set.add('telnet');
    if (a.has('ssh')) set.add('ssh');
  }
  const list = (['telnet', 'ssh'] as const).filter((p) => set.has(p));
  c.configure((cfg) => void (cfg.ios!.lineVty.transportInput = list));
};

const execTimeout: Handler = (c, a) =>
  c.configure((cfg) => {
    const l = line(c, cfg);
    if (a.has('no')) l.execTimeout = { minutes: 0, seconds: 0 };
    else if (a.num('minutes') === 10 && !(a.has('seconds') && a.num('seconds') !== 0)) delete l.execTimeout;
    else l.execTimeout = { minutes: a.num('minutes'), seconds: a.has('seconds') ? a.num('seconds') : 0 };
  });

const loggingSync: Handler = (c, a) =>
  c.configure((cfg) => {
    if (a.has('no')) delete line(c, cfg).loggingSynchronous;
    else line(c, cfg).loggingSynchronous = true;
  });

/** There is no auxiliary port: what is typed under `line aux 0` is accepted and dropped. */
const real =
  (run: Handler): Handler =>
  (c, a) =>
    c.mode.id === 'line' && c.mode.line === 'aux' ? undefined : run(c, a);

function lineNodes(no: boolean): Node[] {
  const opt = (run: Handler): Handler | undefined => (no ? real(run) : undefined);
  const second = (name: 'ssh' | 'telnet'): Node => kw(name, name === 'ssh' ? 'TCP/IP SSH protocol' : 'TCP/IP Telnet protocol', real(transportInput));
  return [
    kw('password', 'Set a password', opt(linePassword), no ? undefined : passwordTail(real(linePassword))),
    kw('login', 'Enable password checking', real(lineLogin), kw('local', 'Local password checking', real(lineLogin))),
    kw(
      'transport',
      'Define transport protocols for line',
      { when: (e) => e.mode.id === 'line' && e.mode.line !== 'console' },
      kw(
        'input',
        'Define which protocols to use when connecting to the terminal server',
        opt(transportInput),
        kw('all', 'All protocols', real(transportInput)),
        kw('none', 'No protocols', real(transportInput)),
        kw('ssh', 'TCP/IP SSH protocol', real(transportInput), second('telnet')),
        kw('telnet', 'TCP/IP Telnet protocol', real(transportInput), second('ssh')),
      ),
      kw('output', 'Define which protocols to use for outgoing connections', HIDDEN, arg('rest', text(), 'Protocols', noop)),
    ),
    kw('exec-timeout', 'Set the EXEC timeout', opt(execTimeout), arg('minutes', int(0, 35791), 'Timeout in minutes', real(execTimeout), arg('seconds', int(0, 2147483), 'Timeout in seconds', real(execTimeout)))),
    kw('logging', 'Modify message logging facilities', kw('synchronous', 'Synchronized message output', real(loggingSync))),
    kw('history', 'Enable and control the command history function', HIDDEN, arg('rest', text(), 'Options', noop)),
    kw('privilege', 'Change privilege level for line', HIDDEN, arg('rest', text(), 'Options', noop)),
    kw('stopbits', 'Set async line stop bits', HIDDEN, arg('rest', text(), 'Options', noop)),
    ...filler(['length', 'width', 'session-timeout', 'escape-character', 'speed', 'flowcontrol', 'access-class', 'ipv6', 'autocommand', 'modem', 'rotary', 'databits', 'parity', 'exec', 'motd-banner', 'exec-banner', 'absolute-timeout']),
  ];
}

let lineCache: Node[] | undefined;
export function lineTree(): Node[] {
  lineCache ??= [...lineNodes(false), kw('no', 'Negate a command or set its defaults', NO, lineNodes(true)), ...commonConfigNodes('Exit from line configuration mode')];
  return lineCache;
}

// ───────────────────────── router ospf ─────────────────────────

function ospf(cfg: DeviceConfig): OspfConfig | undefined {
  return cfg.ospf;
}

const routerId: Handler = (c, a) => {
  c.configure((cfg) => {
    const o = ospf(cfg);
    if (!o) return;
    if (a.has('no')) delete o.routerId;
    else o.routerId = a.str('id');
  });
  if (!a.has('no') && c.interactive) c.print('% OSPF: Reload or use "clear ip ospf process" command, for this to take effect');
};

const ospfNetwork: Handler = (c, a) => {
  const wildcard = a.str('wildcard');
  const address = maskedByWildcard(a.str('address'), wildcard);
  const area = a.has('areaIp') ? (a.str('areaIp').split('.').reduce((n, o) => n * 256 + Number(o), 0) >>> 0) : a.num('area');
  c.configure((cfg) => {
    const o = ospf(cfg);
    if (!o) return;
    o.networks = o.networks.filter((n) => !(n.address === address && n.wildcard === wildcard));
    if (!a.has('no')) o.networks.push({ address, wildcard, area });
  });
};

const passive: Handler = (c, a) =>
  c.configure((cfg) => {
    const o = ospf(cfg);
    if (!o) return;
    const drop = (list: string[] | undefined, name: string): string[] => (list ?? []).filter((n) => n !== name);
    if (a.has('default')) {
      if (a.has('no')) delete o.passiveDefault;
      else o.passiveDefault = true;
      o.passiveInterfaces = [];
      delete o.nonPassiveInterfaces;
      return;
    }
    const name = a.str('iface');
    if (o.passiveDefault) {
      const list = drop(o.nonPassiveInterfaces, name);
      if (a.has('no')) list.push(name);
      if (list.length) o.nonPassiveInterfaces = list;
      else delete o.nonPassiveInterfaces;
    } else {
      o.passiveInterfaces = drop(o.passiveInterfaces, name);
      if (!a.has('no')) o.passiveInterfaces.push(name);
    }
  });

const flag =
  (key: 'defaultInformationOriginate' | 'redistributeStatic'): Handler =>
  (c, a) =>
    c.configure((cfg) => {
      const o = ospf(cfg);
      if (!o) return;
      if (a.has('no')) delete o[key];
      else o[key] = true;
    });

function ospfNodes(no: boolean): Node[] {
  const opt = (run: Handler): Handler | undefined => (no ? run : undefined);
  const redistribute = flag('redistributeStatic');
  return [
    kw('router-id', 'router-id for this OSPF process', opt(routerId), arg('id', ipv4, 'OSPF router-id in IP address format', routerId)),
    kw(
      'network',
      'Enable routing on an IP network',
      arg(
        'address',
        ipv4,
        'Network number',
        arg('wildcard', ipv4, 'OSPF wild card bits', kw('area', 'Set the OSPF area ID', arg('area', int(0, 4294967295), 'OSPF area ID as a decimal value', ospfNetwork), arg('areaIp', ipv4, 'OSPF area ID in IP address format', ospfNetwork))),
      ),
    ),
    kw('passive-interface', 'Suppress routing updates on an interface', kw('default', 'Suppress routing updates on all interfaces', passive), arg('iface', iface({ existing: true }), 'Interface', passive)),
    kw('default-information', 'Control distribution of default information', kw('originate', 'Distribute a default route', flag('defaultInformationOriginate'), kw('always', 'Always advertise default route', flag('defaultInformationOriginate')))),
    kw('redistribute', 'Redistribute information from another routing protocol', kw('static', 'Static routes', redistribute, kw('subnets', 'Consider subnets for redistribution into OSPF', redistribute))),
    kw('log-adjacency-changes', 'Log changes in adjacency state', HIDDEN, noop, kw('detail', 'Log all state changes', noop)),
    kw('auto-cost', 'Calculate OSPF interface cost according to bandwidth', HIDDEN, arg('rest', text(), 'Options', noop)),
    ...filler(['maximum-paths', 'timers', 'distance', 'bfd', 'nsf', 'max-metric', 'compatible']),
  ];
}

let ospfCache: Node[] | undefined;
export function ospfTree(): Node[] {
  ospfCache ??= [...ospfNodes(false), kw('no', 'Negate a command or set its defaults', NO, ospfNodes(true)), ...commonConfigNodes('Exit from routing protocol configuration mode')];
  return ospfCache;
}

// ───────────────────────── dhcp pool ─────────────────────────

function pool(c: Cli, cfg: DeviceConfig): DhcpPool | undefined {
  return c.mode.id === 'dhcp' ? cfg.dhcpServer.pools.find((p) => p.name === (c.mode as { pool: string }).pool) : undefined;
}

const poolNetwork: Handler = (c, a) => {
  if (a.has('no')) {
    c.configure((cfg) => {
      const p = pool(c, cfg);
      if (p) {
        p.network = '';
        p.mask = '';
      }
    });
    return;
  }
  const mask = a.has('prefix') ? prefixToMask(Number(a.str('prefix').replace('/', ''))) : a.has('mask') ? a.str('mask') : undefined;
  const address = a.str('address');
  const classful = Number(address.split('.')[0]) < 128 ? '255.0.0.0' : Number(address.split('.')[0]) < 192 ? '255.255.0.0' : '255.255.255.0';
  const effective = mask ?? classful;
  if (!isValidMask(effective)) {
    c.error(`% ${address} / ${effective} is an invalid network.`);
    return;
  }
  c.configure((cfg) => {
    const p = pool(c, cfg);
    if (!p) return;
    p.network = networkAddress(address, effective);
    p.mask = effective;
  });
};

const poolRouter: Handler = (c, a) =>
  c.configure((cfg) => {
    const p = pool(c, cfg);
    if (!p) return;
    if (a.has('no')) delete p.defaultRouter;
    else p.defaultRouter = a.str('r1');
  });

const poolDns: Handler = (c, a) =>
  c.configure((cfg) => {
    const p = pool(c, cfg);
    if (!p) return;
    p.dnsServers = a.has('no') ? [] : ['d1', 'd2', 'd3', 'd4'].filter((k) => a.has(k)).map((k) => a.str(k));
  });

const poolDomain: Handler = (c, a) =>
  c.configure((cfg) => {
    const p = pool(c, cfg);
    if (!p) return;
    if (a.has('no')) delete p.domainName;
    else p.domainName = a.str('domain');
  });

const poolLease: Handler = (c, a) =>
  c.configure((cfg) => {
    const p = pool(c, cfg);
    if (!p) return;
    if (a.has('no')) p.leaseSeconds = 86400;
    else if (a.has('infinite')) p.leaseSeconds = 0;
    else p.leaseSeconds = a.num('days') * 86400 + (a.has('hours') ? a.num('hours') : 0) * 3600 + (a.has('minutes') ? a.num('minutes') : 0) * 60;
  });

const prefixArg: ArgType = {
  label: '/nn',
  match: (tokens, i) => (/^\/([1-9]|[12]\d|3[0-2])$/.test(tokens[i]!.text) ? { ok: true, used: 1, value: tokens[i]!.text } : { ok: false, offset: 0 }),
};

function dhcpNodes(no: boolean): Node[] {
  const opt = (run: Handler): Handler | undefined => (no ? run : undefined);
  const dns = (i: number): Node => arg(`d${i}`, ipv4, 'Server IP address', poolDns, i < 4 ? { lazy: () => [dns(i + 1)] } : undefined);
  const routers = (i: number): Node => arg(`r${i}`, ipv4, 'Router IP address', poolRouter, i < 4 ? { lazy: () => [routers(i + 1)] } : undefined);
  return [
    kw('network', 'Network number and mask', opt(poolNetwork), arg('address', ipv4, 'Network number in dotted-decimal notation', poolNetwork, arg('mask', ipv4, 'Network mask', poolNetwork), arg('prefix', prefixArg, 'Network mask or prefix length', poolNetwork))),
    kw('default-router', 'Default routers', opt(poolRouter), routers(1)),
    kw('dns-server', 'DNS servers', opt(poolDns), dns(1)),
    kw('domain-name', 'Domain name', opt(poolDomain), arg('domain', word('WORD'), 'Domain name', poolDomain)),
    kw(
      'lease',
      'Address lease time',
      opt(poolLease),
      kw('infinite', 'Infinite lease', poolLease),
      arg('days', int(0, 365), 'Days', poolLease, arg('hours', int(0, 23), 'Hours', poolLease, arg('minutes', int(0, 59), 'Minutes', poolLease))),
    ),
  ];
}

let dhcpCache: Node[] | undefined;
export function dhcpTree(): Node[] {
  dhcpCache ??= [...dhcpNodes(false), kw('no', 'Negate a command or set its defaults', NO, dhcpNodes(true)), ...commonConfigNodes('Exit from DHCP pool configuration mode')];
  return dhcpCache;
}
