/** Global configuration mode. */
import { compareIpv4, isValidMask, parseIpv4, prefixToMask } from '@/lib/ipv4';
import { ensureInterface } from '../../core/builder';
import { defaultConfig } from '../../core/catalog';
import type { DeviceConfig, StaticRoute } from '../../types';
import { iface, ifaceRange, int, ipv4, text, vlanList, word, wordExcept, port } from '../argtypes';
import { arg, kw, type Node } from '../grammar';
import { defaultVlanName } from '../show/config';
import type { Args, Cli, Handler } from '../types';
import { decodeSecret5, decodeType7, formatVlanList, OPAQUE_SECRET, parseVlanList } from '../util';
import { namedAclNode, numberedAclNode } from './acl';
import { filler, HIDDEN, L3, leaveConfig, ROUTER, SWITCH } from './common';
import { execTree } from './exec';

const noop: Handler = () => undefined;
const NO = { set: { no: true } };

// ───────────────────────── passwords ─────────────────────────

/** `[0|5] LINE` after `secret`. */
export function secretTail(run: Handler): Node[] {
  return [
    kw('0', 'Specifies an UNENCRYPTED secret will follow', { set: { enc: 0 } }, arg('value', text('LINE'), 'The UNENCRYPTED (cleartext) secret', run)),
    kw('5', 'Specifies an ENCRYPTED secret will follow', { set: { enc: 5 } }, arg('value', text('LINE'), 'The ENCRYPTED secret string', run)),
    arg('value', text('LINE'), 'The UNENCRYPTED (cleartext) secret', run),
  ];
}

/** `[0|7] LINE` after `password`. */
export function passwordTail(run: Handler): Node[] {
  return [
    kw('0', 'Specifies an UNENCRYPTED password will follow', { set: { enc: 0 } }, arg('value', text('LINE'), 'The UNENCRYPTED (cleartext) password', run)),
    kw('7', 'Specifies a HIDDEN password will follow', { set: { enc: 7 } }, arg('value', text('LINE'), 'The HIDDEN password string', run)),
    arg('value', text('LINE'), 'The UNENCRYPTED (cleartext) password', run),
  ];
}

/** Clear text of a password argument, or null (with the IOS error printed) when a type-7 string is malformed. */
export function passwordValue(c: Cli, a: Args): string | null {
  const value = a.str('value');
  const enc = a.get<number>('enc');
  if (enc === 5) return decodeSecret5(value) ?? `${OPAQUE_SECRET}${value}`;
  if (enc === 7) {
    const plain = decodeType7(value);
    if (plain === null) c.error('Invalid encrypted password: ' + value);
    return plain;
  }
  return value;
}

const ios = (cfg: DeviceConfig): NonNullable<DeviceConfig['ios']> => cfg.ios!;

// ───────────────────────── basic settings ─────────────────────────

const hostname: Handler = (c, a) => {
  if (a.has('no')) {
    c.configure((cfg) => void (cfg.hostname = defaultConfig(c.device.modelId).hostname));
    return;
  }
  const name = a.str('name');
  if (!/^[A-Za-z]/.test(name)) {
    c.error('% Hostname contains one or more illegal characters.');
    return;
  }
  if (!/^[A-Za-z0-9_-]*$/.test(name) || name.length > 63) {
    c.error('% Hostname contains one or more illegal characters.');
    return;
  }
  c.configure((cfg) => void (cfg.hostname = name));
};

const enableSecret: Handler = (c, a) => {
  const value = a.has('no') ? undefined : passwordValue(c, a);
  if (value === null) return;
  c.configure((cfg) => {
    if (value === undefined) delete ios(cfg).enableSecret;
    else ios(cfg).enableSecret = value;
  });
};

const enablePassword: Handler = (c, a) => {
  const value = a.has('no') ? undefined : passwordValue(c, a);
  if (value === null) return;
  c.configure((cfg) => {
    if (value === undefined) delete ios(cfg).enablePassword;
    else ios(cfg).enablePassword = value;
  });
};

const username: Handler = (c, a) => {
  const name = a.str('name');
  if (a.has('no')) {
    c.configure((cfg) => void (ios(cfg).users = ios(cfg).users.filter((u) => u.username !== name)));
    return;
  }
  const value = passwordValue(c, a);
  if (value === null) return;
  c.configure((cfg) => {
    const users = ios(cfg).users;
    const existing = users.find((u) => u.username === name);
    const user = existing ?? { username: name, secret: value, privilege: 1 };
    user.secret = value;
    if (a.has('priv')) user.privilege = a.num('priv');
    if (a.str('kind') === 'password') user.passwordType = 'password';
    else delete user.passwordType;
    if (!existing) users.push(user);
  });
};

const banner: Handler = async (c, a) => {
  if (a.has('no')) {
    c.configure((cfg) => void delete ios(cfg).bannerMotd);
    return;
  }
  const raw = a.str('text');
  const delimiter = raw.startsWith('^C') ? '^C' : raw[0]!;
  const first = raw.slice(delimiter.length);
  const lines: string[] = [];
  const end = first.indexOf(delimiter);
  if (end >= 0) lines.push(first.slice(0, end));
  else {
    lines.push(first);
    if (c.interactive) {
      c.print(`Enter TEXT message.  End with the character '${delimiter[0]}'.`);
      for (;;) {
        const line = await c.ask('');
        const at = line.indexOf(delimiter);
        if (at >= 0) {
          lines.push(line.slice(0, at));
          break;
        }
        lines.push(line);
      }
    }
  }
  const body = lines.join('\n').replace(/^\n/, '').replace(/\n$/, '');
  if (a.str('which') !== 'motd') return;
  c.configure((cfg) => void (ios(cfg).bannerMotd = body));
};

const cryptoKey: Handler = async (c, a) => {
  const cfg = c.device.config;
  const factory = defaultConfig(c.device.modelId).hostname;
  if (cfg.hostname === factory) {
    c.error(`% Please define a hostname other than ${factory}.`);
    return;
  }
  if (!cfg.ios?.domainName) {
    c.error('% Please define a domain-name first.');
    return;
  }
  const name = `${cfg.hostname}.${cfg.ios.domainName}`;
  if (cfg.ios.cryptoKeyBits && c.interactive) {
    c.print(`% You already have RSA keys defined named ${name}.`);
    const answer = (await c.ask('% Do you really want to replace them? [yes/no]: ')).trim().toLowerCase();
    if (!answer.startsWith('y')) return;
  }
  c.print(`The name for the keys will be: ${name}`);
  let bits = a.has('bits') ? a.num('bits') : 512;
  if (!a.has('bits')) {
    c.print('Choose the size of the key modulus in the range of 360 to 4096 for your');
    c.print('  General Purpose Keys. Choosing a key modulus greater than 512 may take');
    c.print('  a few minutes.');
    c.print('');
    if (c.interactive) {
      for (;;) {
        const typed = (await c.ask('How many bits in the modulus [512]: ')).trim();
        const n = typed === '' ? 512 : Number(typed);
        if (Number.isInteger(n) && n >= 360 && n <= 4096) {
          bits = n;
          break;
        }
        c.print('% A decimal number between 360 and 4096.');
      }
    }
  } else {
    c.print('');
    c.print(`% The key modulus size is ${bits} bits`);
  }
  c.print(`% Generating ${bits} bit RSA keys, keys will be non-exportable...`);
  c.print('[OK] (elapsed time was 1 seconds)');
  c.print('');
  c.configure((x) => void (ios(x).cryptoKeyBits = bits));
  c.sim.log(c.deviceId, { severity: 5, facility: 'SSH', mnemonic: 'ENABLED', message: `SSH ${cfg.ios.sshVersion === 2 ? '2.0' : '1.99'} has been enabled` });
};

const cryptoZeroize: Handler = async (c) => {
  if (!c.device.config.ios?.cryptoKeyBits) {
    c.error('% No Signature RSA Keys found in configuration.');
    return;
  }
  if (c.interactive) {
    c.print('% All keys will be removed.');
    c.print('% All router certs issued using these keys will also be removed.');
    const answer = (await c.ask('Do you really want to remove these keys? [yes/no]: ')).trim().toLowerCase();
    if (!answer.startsWith('y')) return;
  }
  c.configure((cfg) => void delete ios(cfg).cryptoKeyBits);
  c.sim.log(c.deviceId, { severity: 5, facility: 'SSH', mnemonic: 'DISABLED', message: 'SSH 1.99 has been disabled' });
};

// ───────────────────────── interfaces, VLANs, spanning tree ─────────────────────────

const enterInterface: Handler = (c, a) => {
  const name = a.str('iface');
  if (!c.device.config.interfaces.some((i) => i.name === name)) c.configure((cfg) => void ensureInterface(cfg, name));
  c.setMode({ id: 'if', names: [name], range: false });
};

const enterRange: Handler = (c, a) => {
  const names = a.get<string[]>('names')!;
  const missing = names.filter((n) => !c.device.config.interfaces.some((i) => i.name === n));
  if (missing.length > 0) c.configure((cfg) => missing.forEach((n) => void ensureInterface(cfg, n)));
  c.setMode({ id: 'if', names, range: true });
};

const removeInterface: Handler = (c, a) => {
  const name = a.str('iface');
  const ifc = c.device.config.interfaces.find((i) => i.name === name);
  if (!ifc) return;
  if (ifc.kind === 'physical') {
    c.error('% Removal of physical interfaces is not permitted');
    return;
  }
  c.configure((cfg) => void (cfg.interfaces = cfg.interfaces.filter((i) => i.name !== name)));
};

const defaultInterface: Handler = (c, a) => {
  const name = a.str('iface');
  const factory = defaultConfig(c.device.modelId).interfaces.find((i) => i.name === name);
  c.configure((cfg) => {
    const at = cfg.interfaces.findIndex((i) => i.name === name);
    if (at < 0) return;
    const kind = cfg.interfaces[at]!.kind;
    cfg.interfaces[at] = factory ? { ...factory, shutdown: false } : { name, kind, shutdown: false, speed: 'auto', duplex: 'auto' };
  });
  c.print(`Interface ${name} set to default configuration`);
};

/** Keeps `stp.enabled` (what the kernel reads) consistent with `no spanning-tree vlan LIST`. */
export function syncStp(cfg: DeviceConfig): void {
  const text = cfg.stp.disabledVlans;
  if (text === undefined) return;
  const disabled = new Set(parseVlanList(text) ?? []);
  cfg.stp.enabled = !cfg.vlans.every((v) => disabled.has(v.id));
}

const enterVlan: Handler = (c, a) => {
  const ids = a.get<number[]>('ids')!;
  const reserved = ids.find((id) => id >= 1002 && id <= 1005);
  if (a.has('no')) {
    if (ids.includes(1)) {
      c.error('Default VLAN 1 may not be deleted.');
      return;
    }
    if (reserved !== undefined) {
      c.error(`Default VLAN ${reserved} may not be deleted.`);
      return;
    }
    c.configure((cfg) => {
      cfg.vlans = cfg.vlans.filter((v) => !ids.includes(v.id));
      syncStp(cfg);
    });
    return;
  }
  if (reserved !== undefined) {
    c.error(`Default VLAN ${reserved} may not be modified.`);
    return;
  }
  const missing = ids.filter((id) => !c.device.config.vlans.some((v) => v.id === id));
  if (missing.length > 0) {
    c.configure((cfg) => {
      for (const id of missing) cfg.vlans.push({ id, name: defaultVlanName(id) });
      cfg.vlans.sort((x, y) => x.id - y.id);
      syncStp(cfg);
    });
  }
  c.setMode({ id: 'vlan', ids });
};

const stpMode: Handler = (c, a) => c.configure((cfg) => void (cfg.stp.mode = a.has('no') ? 'pvst' : a.get<'pvst' | 'rapid-pvst'>('mode')!));

const stpVlan: Handler = (c, a) => {
  const ids = a.get<number[]>('vlans')!;
  if (a.has('priority') && !a.has('no') && a.num('priority') % 4096 !== 0) {
    c.error('% Bridge Priority must be in increments of 4096.\n% Allowed values are:\n  0     4096  8192  12288 16384 20480 24576 28672\n  32768 36864 40960 45056 49152 53248 57344 61440');
    return;
  }
  const rootPriority = (id: number): number => {
    if (a.str('root') === 'secondary') return 28672;
    const view = c.device.runtime.stp[id];
    const current = view?.rootPriority !== undefined ? view.rootPriority - id : 32768;
    const mine = c.device.config.stp.priority[id] ?? 32768;
    if (view && view.rootId === view.bridgeId) return Math.min(mine, 24576);
    return current > 24576 ? 24576 : Math.max(0, current - 4096);
  };
  c.configure((cfg) => {
    const stp = cfg.stp;
    const disabled = new Set(parseVlanList(stp.disabledVlans ?? (stp.enabled ? '' : '1-4094')) ?? []);
    if (a.has('no') && (a.has('priority') || a.has('root'))) {
      for (const id of ids) delete stp.priority[id];
    } else if (a.has('no')) {
      for (const id of ids) disabled.add(id);
    } else {
      // Only the bare `spanning-tree vlan LIST` brings an instance back; a priority is just stored.
      for (const id of ids) {
        if (a.has('priority')) stp.priority[id] = a.num('priority');
        else if (a.has('root')) stp.priority[id] = rootPriority(id);
        else disabled.delete(id);
      }
    }
    if (disabled.size > 0) stp.disabledVlans = formatVlanList([...disabled]);
    else {
      delete stp.disabledVlans;
      stp.enabled = true;
    }
    syncStp(cfg);
  });
};

// ───────────────────────── layer 3 ─────────────────────────

const ipRouting: Handler = (c, a) => c.configure((cfg) => void (cfg.ipRouting = !a.has('no')));

const ipRoute: Handler = (c, a) => {
  const mask = a.str('mask');
  const net = parseIpv4(a.str('network'))!;
  const m = parseIpv4(mask)!;
  if (!isValidMask(mask) || (net & ~m) >>> 0 !== 0) {
    c.error('%Inconsistent address and mask');
    return;
  }
  const nextHop = a.has('nexthop') ? a.str('nexthop') : undefined;
  const exit = a.has('iface') ? a.str('iface') : undefined;
  const same = (r: StaticRoute): boolean => r.network === a.str('network') && r.mask === mask;
  if (a.has('no')) {
    const matches = c.device.config.staticRoutes.filter((r) => same(r) && (!nextHop || r.nextHop === nextHop) && (!exit || r.exitInterface === exit));
    if (matches.length === 0) {
      c.error('%No matching route to delete');
      return;
    }
    c.configure((cfg) => void (cfg.staticRoutes = cfg.staticRoutes.filter((r) => !(same(r) && (!nextHop || r.nextHop === nextHop) && (!exit || r.exitInterface === exit)))));
    return;
  }
  if (nextHop && Object.values(c.device.runtime.interfaces).some((i) => i.ipv4?.address === nextHop)) {
    c.error("%Invalid next hop address (it's this router)");
    return;
  }
  c.configure((cfg) => {
    const route: StaticRoute = { network: a.str('network'), mask };
    if (exit) route.exitInterface = exit;
    if (nextHop) route.nextHop = nextHop;
    if (a.has('distance') && a.num('distance') !== 1) route.distance = a.num('distance');
    const at = cfg.staticRoutes.findIndex((r) => same(r) && r.nextHop === nextHop && r.exitInterface === exit);
    if (at >= 0) cfg.staticRoutes[at] = route;
    else cfg.staticRoutes.push(route);
  });
};

const defaultGateway: Handler = (c, a) =>
  c.configure((cfg) => {
    if (a.has('no')) delete cfg.defaultGateway;
    else cfg.defaultGateway = a.str('address');
  });

const routerOspf: Handler = (c, a) => {
  const pid = a.num('pid');
  const current = c.device.config.ospf;
  if (a.has('no')) {
    if (current?.processId === pid) c.configure((cfg) => void delete cfg.ospf);
    return;
  }
  if (!c.device.config.ipRouting) {
    c.error('% IP routing not enabled');
    return;
  }
  if (current && current.processId !== pid) {
    c.error(`% OSPF process ${current.processId} is already running; only one OSPF process is supported on this platform`);
    return;
  }
  if (!current) c.configure((cfg) => void (cfg.ospf = { processId: pid, networks: [], passiveInterfaces: [] }));
  c.setMode({ id: 'router', processId: pid });
};

// ───────────────────────── names, DHCP, NAT ─────────────────────────

const domainLookup: Handler = (c, a) => c.configure((cfg) => void (ios(cfg).domainLookup = !a.has('no')));

const domainName: Handler = (c, a) =>
  c.configure((cfg) => {
    if (a.has('no')) delete ios(cfg).domainName;
    else ios(cfg).domainName = a.str('domain');
  });

const nameServer: Handler = (c, a) => {
  const servers = ['ns1', 'ns2', 'ns3', 'ns4', 'ns5', 'ns6'].filter((k) => a.has(k)).map((k) => a.str(k));
  c.configure((cfg) => {
    if (a.has('no')) cfg.nameServers = servers.length ? cfg.nameServers.filter((s) => !servers.includes(s)) : [];
    else for (const s of servers) if (!cfg.nameServers.includes(s)) cfg.nameServers.push(s);
  });
};

const ipHost: Handler = (c, a) => {
  const name = a.str('name');
  c.configure((cfg) => {
    cfg.hosts = cfg.hosts.filter((h) => h.name.toLowerCase() !== name.toLowerCase());
    if (!a.has('no')) cfg.hosts.push({ name, address: a.str('address') });
  });
};

const dhcpExcluded: Handler = (c, a) => {
  const start = a.str('low');
  const end = a.has('high') ? a.str('high') : start;
  if (compareIpv4(start, end) > 0) {
    c.error(`% Range [${start}, ${end}] is illegal - bad range`);
    return;
  }
  c.configure((cfg) => {
    const list = cfg.dhcpServer.excluded.filter((e) => !(e.start === start && e.end === end));
    if (!a.has('no')) list.push({ start, end });
    cfg.dhcpServer.excluded = list;
  });
};

const dhcpPool: Handler = (c, a) => {
  const name = a.str('name');
  if (a.has('no')) {
    c.configure((cfg) => void (cfg.dhcpServer.pools = cfg.dhcpServer.pools.filter((p) => p.name !== name)));
    return;
  }
  if (!c.device.config.dhcpServer.pools.some((p) => p.name === name)) {
    c.configure((cfg) => void cfg.dhcpServer.pools.push({ name, network: '', mask: '', dnsServers: [], leaseSeconds: 86400 }));
  }
  c.setMode({ id: 'dhcp', pool: name });
};

const natStatic: Handler = (c, a) => {
  const local = a.str('local');
  const global = a.str('global');
  c.configure((cfg) => {
    if (a.has('proto')) {
      const entry = { protocol: a.get<'tcp' | 'udp'>('proto')!, insideLocal: local, localPort: a.num('lport'), insideGlobal: global, globalPort: a.num('gport') };
      cfg.nat.portForwards = cfg.nat.portForwards.filter((f) => !(f.protocol === entry.protocol && f.insideGlobal === global && f.globalPort === entry.globalPort));
      if (!a.has('no')) cfg.nat.portForwards.push(entry);
    } else {
      cfg.nat.staticEntries = cfg.nat.staticEntries.filter((s) => s.insideLocal !== local && s.insideGlobal !== global);
      if (!a.has('no')) cfg.nat.staticEntries.push({ insideLocal: local, insideGlobal: global });
    }
  });
};

const natList: Handler = (c, a) => {
  const acl = a.str('acl');
  if (a.has('no')) {
    c.configure((cfg) => void (cfg.nat.dynamicRules = cfg.nat.dynamicRules.filter((r) => r.acl !== acl)));
    return;
  }
  if (a.has('pool') && !c.device.config.nat.pools.some((p) => p.name === a.str('pool'))) {
    c.error(`%Pool ${a.str('pool')} not found`);
    return;
  }
  c.configure((cfg) => {
    const rule = { acl, overload: a.has('overload'), ...(a.has('pool') ? { pool: a.str('pool') } : { interface: a.str('iface') }) };
    cfg.nat.dynamicRules = cfg.nat.dynamicRules.filter((r) => r.acl !== acl);
    cfg.nat.dynamicRules.push(rule);
  });
};

const natPool: Handler = (c, a) => {
  const name = a.str('name');
  if (a.has('no')) {
    if (c.device.config.nat.dynamicRules.some((r) => r.pool === name)) {
      c.error(`%Pool ${name} in use, cannot destroy`);
      return;
    }
    c.configure((cfg) => void (cfg.nat.pools = cfg.nat.pools.filter((p) => p.name !== name)));
    return;
  }
  const mask = a.has('prefix') ? prefixToMask(a.num('prefix')) : a.str('mask');
  if (!isValidMask(mask)) {
    c.error('%Invalid netmask');
    return;
  }
  if (compareIpv4(a.str('start'), a.str('end')) > 0) {
    c.error('%End address less than start address');
    return;
  }
  c.configure((cfg) => {
    cfg.nat.pools = cfg.nat.pools.filter((p) => p.name !== name);
    cfg.nat.pools.push({ name, start: a.str('start'), end: a.str('end'), mask });
  });
};

// ───────────────────────── tree ─────────────────────────

function ipNode(no: boolean): Node {
  const opt = (run: Handler): Handler | undefined => (no ? run : undefined);
  const routeTail = arg('distance', int(1, 255), 'Distance metric for this route', ipRoute);
  const nat = kw(
    'nat',
    'NAT configuration commands',
    ROUTER,
    kw(
      'inside',
      'Inside address translation',
      kw(
        'source',
        'Source address translation',
        kw(
          'static',
          'Specify static local->global mapping',
          arg('local', ipv4, 'Inside local IP address', arg('global', ipv4, 'Inside global IP address', natStatic)),
          ...(['tcp', 'udp'] as const).map((p) =>
            kw(
              p,
              p === 'tcp' ? 'Transmission Control Protocol' : 'User Datagram Protocol',
              { set: { proto: p } },
              arg('local', ipv4, 'Inside local IP address', arg('lport', port(p), 'Local UDP/TCP port', arg('global', ipv4, 'Inside global IP address', arg('gport', port(p), 'Global UDP/TCP port', natStatic)))),
            ),
          ),
        ),
        kw(
          'list',
          'Specify access list describing local addresses',
          arg(
            'acl',
            word('WORD'),
            'Access list name or number for local addresses',
            opt(natList),
            kw('pool', 'Name pool of global addresses', arg('pool', word('WORD'), 'Name pool of global addresses', natList, kw('overload', 'Overload an address translation', natList))),
            kw('interface', 'Specify interface for global address', arg('iface', iface({ existing: true }), 'Interface', natList, kw('overload', 'Overload an address translation', natList))),
          ),
        ),
      ),
    ),
    kw(
      'pool',
      'Define pool of addresses',
      arg(
        'name',
        word('WORD'),
        'Pool name',
        opt(natPool),
        arg(
          'start',
          ipv4,
          'Start IP address',
          arg(
            'end',
            ipv4,
            'End IP address',
            kw('netmask', 'Specify the network mask', arg('mask', ipv4, 'Network mask', natPool)),
            kw('prefix-length', 'Specify the prefix length', arg('prefix', int(1, 32), 'Prefix length', natPool)),
          ),
        ),
      ),
    ),
  );
  const servers = (index: number): Node => arg(`ns${index}`, ipv4, 'Domain server IP address', nameServer, index < 6 ? { lazy: () => [servers(index + 1)] } : undefined);
  const nodes: Node[] = [
    kw('routing', 'Enable IP routing', L3, ipRouting),
    kw(
      'route',
      'Establish static routes',
      L3,
      arg(
        'network',
        ipv4,
        'Destination prefix',
        arg(
          'mask',
          ipv4,
          'Destination prefix mask',
          opt(ipRoute),
          arg('nexthop', ipv4, "Forwarding router's address", ipRoute, routeTail),
          arg('iface', iface({ existing: true }), 'Exit interface', ipRoute, routeTail, arg('nexthop', ipv4, "Forwarding router's address", ipRoute, routeTail)),
        ),
      ),
    ),
    kw('default-gateway', 'Specify default gateway (if not routing IP)', opt(defaultGateway), arg('address', ipv4, 'IP address of default gateway', defaultGateway)),
    kw('domain-lookup', 'Enable IP Domain Name System hostname translation', domainLookup),
    kw('domain-name', 'Define the default domain name', opt(domainName), arg('domain', word('WORD'), 'Default domain name', domainName)),
    kw(
      'domain',
      'IP DNS Resolver',
      kw('lookup', 'Enable IP Domain Name System hostname translation', domainLookup),
      kw('name', 'Define the default domain name', opt(domainName), arg('domain', word('WORD'), 'Default domain name', domainName)),
    ),
    kw('name-server', 'Specify address of name server to use', opt(nameServer), servers(1)),
    kw('host', 'Add an entry to the ip hostname table', arg('name', word('WORD'), 'Name of host', opt(ipHost), arg('address', ipv4, 'Host IP address', ipHost))),
    kw(
      'dhcp',
      'Configure DHCP server and relay parameters',
      kw('excluded-address', 'Prevent DHCP from assigning certain addresses', arg('low', ipv4, 'Low IP address', dhcpExcluded, arg('high', ipv4, 'High IP address', dhcpExcluded))),
      kw('pool', 'Configure DHCP address pools', arg('name', word('WORD'), 'Pool name', dhcpPool)),
    ),
    kw(
      'ssh',
      'Configure ssh options',
      kw(
        'version',
        'Specify protocol version to be supported',
        opt((c) => c.configure((cfg) => void delete ios(cfg).sshVersion)),
        arg('version', int(1, 2), 'Protocol version', (c, a) => {
          if (a.has('no')) {
            c.configure((cfg) => void delete ios(cfg).sshVersion);
            return;
          }
          const bits = c.device.config.ios?.cryptoKeyBits;
          if (a.num('version') === 2 && bits !== undefined && bits < 768) c.print('Please create RSA keys (of at least 768 bits size) to enable SSH v2.');
          c.configure((cfg) => void (ios(cfg).sshVersion = a.num('version') as 1 | 2));
        }),
      ),
    ),
    namedAclNode(no),
    nat,
    // Lines of real configurations that have no effect here: accepted so that pasted files load cleanly.
    kw('classless', 'Follow classless routing forwarding rules', HIDDEN, noop),
    kw('subnet-zero', 'Allow subnet zero subnets', HIDDEN, noop),
    kw('cef', 'Cisco Express Forwarding', HIDDEN, noop),
    kw('forward-protocol', 'Controls forwarding of physical and directed IP broadcasts', HIDDEN, arg('rest', text(), 'Protocol', noop)),
    kw('http', 'HTTP server configuration', HIDDEN, arg('rest', text(), 'Options', noop)),
    ...filler(['source-route', 'bootp', 'finger', 'tcp', 'multicast-routing', 'igmp', 'flow-export', 'flow-cache', 'sla', 'scp', 'ftp', 'tftp']),
  ];
  return kw('ip', 'Global IP configuration subcommands', nodes);
}

function topLevel(no: boolean): Node[] {
  const opt = (run: Handler): Handler | undefined => (no ? run : undefined);
  const userTail = (): Node[] => [
    kw('secret', 'Specify the secret for the user', { set: { kind: 'secret' } }, secretTail(username)),
    kw('password', 'Specify the password for the user', { set: { kind: 'password' } }, passwordTail(username)),
  ];
  const modulus = (): Node => kw('modulus', 'Provide number of modulus bits on the command line', arg('bits', int(360, 4096), 'size of the key modulus [360-4096]', cryptoKey));
  const stpVlanTail: Node[] = [
    kw('priority', 'Set the bridge priority for the spanning tree', { set: { priority: true } }, opt(stpVlan), arg('priority', int(0, 61440), 'bridge priority in increments of 4096', stpVlan)),
    kw(
      'root',
      'Configure switch as root',
      opt(stpVlan),
      kw('primary', 'Configure this switch as primary root for this spanning tree', { set: { root: 'primary' } }, stpVlan),
      kw('secondary', 'Configure switch as secondary root', { set: { root: 'secondary' } }, stpVlan),
    ),
  ];
  return [
    kw('hostname', "Set system's network name", opt(hostname), arg('name', word('WORD'), "This system's network name", hostname)),
    kw(
      'enable',
      'Modify enable password parameters',
      kw('secret', 'Assign the privileged level secret', opt(enableSecret), no ? undefined : secretTail(enableSecret)),
      kw('password', 'Assign the privileged level password', opt(enablePassword), no ? undefined : passwordTail(enablePassword)),
    ),
    kw(
      'service',
      'Modify use of network based services',
      kw('password-encryption', 'Encrypt system passwords', (c, a) => c.configure((cfg) => void (ios(cfg).servicePasswordEncryption = !a.has('no')))),
      kw('dhcp', 'Enable DHCP server and relay agent', (c, a) => c.configure((cfg) => void (cfg.dhcpServer.enabled = !a.has('no')))),
      kw('timestamps', 'Timestamp debug/log messages', noop, arg('rest', text(), 'Options', noop)),
      ...filler(['pad', 'tcp-keepalives-in', 'tcp-keepalives-out', 'sequence-numbers', 'nagle', 'config', 'call-home', 'internal', 'unsupported-transceiver', 'udp-small-servers', 'tcp-small-servers', 'finger']),
    ),
    kw(
      'banner',
      'Define a login banner',
      ...(['motd', 'login', 'exec'] as const).map((which) =>
        kw(which, which === 'motd' ? 'Set Message of the Day banner' : `Set ${which} banner`, { set: { which } }, opt(banner), arg('text', text('LINE'), "c banner-text c, where 'c' is a delimiting character", banner)),
      ),
    ),
    ipNode(no),
    numberedAclNode(no),
    kw('username', 'Establish User Name Authentication', arg('name', word('WORD'), 'User name', opt(username), kw('privilege', 'Set user privilege level', arg('priv', int(0, 15), 'User privilege level', userTail())), userTail())),
    kw(
      'crypto',
      'Encryption module',
      kw(
        'key',
        'Long term key operations',
        kw('generate', 'Generate new keys', kw('rsa', 'Generate RSA keys', cryptoKey, modulus(), kw('general-keys', 'Generate a general purpose RSA key pair for signing and encryption', cryptoKey, modulus()))),
        kw('zeroize', 'Remove keys', kw('rsa', 'Remove RSA keys', cryptoZeroize)),
      ),
    ),
    kw(
      'interface',
      'Select an interface to configure',
      arg('iface', iface(no ? { existing: true } : {}), 'Interface', no ? removeInterface : enterInterface),
      no ? undefined : kw('range', 'interface range command', arg('names', ifaceRange, 'Interface range', enterRange)),
    ),
    kw('vlan', 'VLAN commands', SWITCH, arg('ids', vlanList('WORD'), 'ISL VLAN IDs 1-4094', enterVlan), ...filler(['internal'])),
    kw(
      'spanning-tree',
      'Spanning Tree Subsystem',
      SWITCH,
      kw('mode', 'Spanning tree operating mode', opt(stpMode), kw('pvst', 'Per-Vlan spanning tree mode', { set: { mode: 'pvst' } }, stpMode), kw('rapid-pvst', 'Per-Vlan rapid spanning tree mode', { set: { mode: 'rapid-pvst' } }, stpMode)),
      kw('vlan', 'VLAN Switch Spanning Tree', arg('vlans', vlanList('WORD'), 'vlan range, example: 1,3-5,7,9-11', stpVlan, stpVlanTail)),
      kw('extend', 'Spanning Tree 802.1t extensions', kw('system-id', 'Extend system-id into priority portion of the bridge id', noop)),
    ),
    kw('router', 'Enable a routing process', L3, kw('ospf', 'Open Shortest Path First (OSPF)', arg('pid', int(1, 65535), 'Process ID', routerOspf))),
    kw(
      'line',
      'Configure a terminal line',
      { when: () => !no },
      kw('console', 'Primary terminal line', arg('first', int(0, 0), 'First Line number', (c) => c.setMode({ id: 'line', line: 'console', first: 0, last: 0 }))),
      kw(
        'vty',
        'Virtual terminal',
        arg(
          'first',
          int(0, 15),
          'First Line number',
          (c, a) => enterVty(c, a.num('first'), a.num('first')),
          arg('last', int(0, 15), 'Last Line number', (c, a) => enterVty(c, a.num('first'), a.num('last'))),
        ),
      ),
      kw('aux', 'Auxiliary line', HIDDEN, arg('first', int(0, 0), 'First Line number', (c) => c.setMode({ id: 'line', line: 'aux', first: 0, last: 0 }))),
    ),
    kw('cdp', 'Global CDP configuration subcommands', kw('run', 'Enable CDP', (c, a) => c.configure((cfg) => void (ios(cfg).cdpEnabled = !a.has('no'))))),
    // Filler lines of a configuration listing.
    kw('version', 'Software version of the configuration', HIDDEN, arg('rest', text(), 'Version', noop)),
    kw('boot-start-marker', 'Start of boot section', HIDDEN, noop),
    kw('boot-end-marker', 'End of boot section', HIDDEN, noop),
    kw('aaa', 'Authentication, Authorization and Accounting', HIDDEN, { when: () => no }, kw('new-model', 'Enable NEW access control commands and functions', noop)),
    kw('ipv6', 'Global IPv6 configuration commands', HIDDEN, arg('rest', text(), 'Options', noop)),
    ...filler(['system', 'multilink', 'license', 'redundancy', 'control-plane', 'scheduler', 'memory-size', 'logging', 'ntp', 'snmp-server', 'errdisable', 'mls', 'vtp', 'lldp', 'archive', 'voice-card', 'mmi', 'security', 'platform', 'diagnostic', 'transceiver', 'subscriber', 'clock', 'file', 'login', 'alias']),
  ];
}

function enterVty(c: Cli, first: number, last: number): void {
  if (last < first) {
    c.error('% Bad line number range');
    return;
  }
  if (last > (c.device.config.ios?.vtyLast ?? 4)) c.configure((cfg) => void (ios(cfg).vtyLast = 15));
  c.setMode({ id: 'line', line: 'vty', first, last });
}

/** Commands every configuration (sub)mode offers. */
export function commonConfigNodes(exitHelp: string): Node[] {
  return [
    kw('exit', exitHelp, (c) => {
      if (c.mode.id === 'config') leaveConfig(c);
      else c.setMode({ id: 'config' });
    }),
    kw('end', 'Exit from configure mode', leaveConfig),
    kw('do', 'To run exec commands in config mode', { lazy: () => execTree() }),
  ];
}

let cached: Node[] | undefined;

export function configTree(): Node[] {
  if (cached) return cached;
  cached = [
    ...topLevel(false),
    kw('no', 'Negate a command or set its defaults', NO, topLevel(true)),
    kw('default', 'Set a command to its defaults', kw('interface', 'Select an interface to configure', arg('iface', iface({ existing: true }), 'Interface', defaultInterface))),
    ...commonConfigNodes('Exit from configure mode'),
  ];
  return cached;
}

export { wordExcept };
