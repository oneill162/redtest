/** User and privileged EXEC commands. */
import { isValidIpv4 } from '@/lib/ipv4';
import type { PingProbe, TracerouteHop } from '../../api';
import { createConsoleSession } from '../../console';
import { defaultConfig } from '../../core/catalog';
import { resolveInterfaceName } from '../../core/names';
import type { DeviceConfig, PortSecurityConfig } from '../../types';
import { hhmmss, iface, int, month, text, word, wordExcept } from '../argtypes';
import { arg, kw, type Node } from '../grammar';
import { setDeviceClock } from '../registry';
import { applyText } from '../runner';
import { renderConfig, renderInterface } from '../show/config';
import { interfacesDescription, interfacesStatus, interfacesSwitchport, interfacesTrunk, ipInterfaceBrief, showInterfaces, showProtocols, showVlan } from '../show/interfaces';
import { accessLists, dhcpBinding, dhcpPools, ipProtocols, ipRoute, ipRouteLookup, natStatistics, natTranslations, ospfInterfaceBrief, ospfNeighbors, showArp } from '../show/routing';
import { macAddressTable, portSecurityAddress, portSecurityInterface, portSecuritySummary, spanningTree } from '../show/switching';
import { showCdpNeighbors, showCdpNeighborsDetail, showClock, showHosts, showIpSsh, showLogging, showUsers, showVersion } from '../show/system';
import { sessionEnded, type Args, type Cli, type ClosableSession, type Handler } from '../types';
import { OPAQUE_SECRET, padStart } from '../util';
import { HIDDEN, L3, PRIV, ROUTER, sourceAddressFor, SWITCH } from './common';

/** Virtual time a failed name lookup takes when `ip domain-lookup` is on and nobody answers. */
export const DNS_TIMEOUT_MS = 9000;

// ───────────────────────── session control ─────────────────────────

const enable: Handler = async (c) => {
  if (c.mode.id !== 'user') return;
  const ios = c.device.config.ios;
  const required = ios?.enableSecret ?? ios?.enablePassword;
  if (required === undefined) {
    if (c.host.via === 'vty') {
      c.print('% No password set');
      return;
    }
    c.setMode({ id: 'priv' });
    return;
  }
  if (!c.interactive) {
    c.setMode({ id: 'priv' });
    return;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const typed = await c.ask('Password: ', { mask: true });
    if (typed === required && !required.startsWith(OPAQUE_SECRET)) {
      c.setMode({ id: 'priv' });
      return;
    }
  }
  c.print(ios?.enableSecret !== undefined ? '% Bad secrets' : '% Bad passwords');
  c.print('');
};

const disable: Handler = (c) => {
  if (c.mode.id === 'priv') c.setMode({ id: 'user' });
};

const configureTerminal: Handler = (c) => {
  c.print('Enter configuration commands, one per line.  End with CNTL/Z.');
  c.setMode({ id: 'config' });
};

const configureAsk: Handler = async (c) => {
  const answer = (await c.ask('Configuring from terminal, memory, or network [terminal]? ')).trim().toLowerCase();
  if (answer === '' || 'terminal'.startsWith(answer)) {
    c.print('Enter configuration commands, one per line.  End with CNTL/Z.');
    c.setMode({ id: 'config' });
  } else c.print('?Must be "terminal", "memory" or "network"');
};

// ───────────────────────── name resolution, ping, traceroute ─────────────────────────

/** Resolves a host name the IOS way, printing the "Translating…" line. Undefined ⇒ not found. */
export async function resolveHost(c: Cli, name: string): Promise<string | undefined> {
  if (isValidIpv4(name)) return name;
  const cfg = c.device.config;
  const known = cfg.hosts.find((h) => h.name.toLowerCase() === name.toLowerCase());
  if (known) return known.address;
  if (!cfg.ios?.domainLookup) return undefined;
  c.write(`Translating "${name}"...domain server (${cfg.nameServers[0] ?? '255.255.255.255'})`);
  const started = c.sim.now;
  const res = await c.host.track(c.sim.resolveName(c.deviceId, name)).promise;
  if (res.address) {
    c.print(' [OK]');
    return res.address;
  }
  if (!c.host.interrupted) await c.host.sleep(Math.max(0, DNS_TIMEOUT_MS - (c.sim.now - started)));
  c.print('');
  return undefined;
}

/** Checks `source` (an address of the device or an interface name) and returns the address used. */
function sourceAddress(c: Cli, source: string): string | undefined {
  const interfaces = Object.values(c.device.runtime.interfaces);
  if (isValidIpv4(source)) return interfaces.some((i) => i.protocolUp && i.ipv4?.address === source) ? source : undefined;
  const name = resolveInterfaceName(c.model, source);
  const rt = interfaces.find((i) => i.name === name);
  return rt?.protocolUp ? rt.ipv4?.address : undefined;
}

function probeMark(p: PingProbe): string {
  if (p.status === 'reply') return '!';
  if (p.status === 'unreachable') return 'U';
  if (p.status === 'ttl-exceeded') return '&';
  return '.';
}

interface PingSpec {
  target: string;
  count: number;
  size: number;
  timeout: number;
  source?: string;
}

async function runPing(c: Cli, spec: PingSpec): Promise<void> {
  const address = await resolveHost(c, spec.target);
  if (!address) {
    c.print('% Unrecognized host or address, or protocol not running.');
    c.print('');
    return;
  }
  let from: string | undefined;
  if (spec.source !== undefined) {
    from = sourceAddress(c, spec.source);
    if (!from) {
      c.print('% Invalid source interface - IP not enabled or interface is down');
      return;
    }
  }
  c.print('');
  c.print('Type escape sequence to abort.');
  c.print(`Sending ${spec.count}, ${spec.size}-byte ICMP Echos to ${address}, timeout is ${spec.timeout} seconds:`);
  if (from) c.print(`Packet sent with a source address of ${from}`);
  // One kernel ping per probe: IOS sends the next echo when the previous one was answered or timed out, and a
  // probe that cannot even leave (no route) still costs its timeout before the "." appears.
  const probes: PingProbe[] = [];
  const timeoutMs = spec.timeout * 1000;
  for (let n = 0; n < spec.count && !c.host.interrupted; n++) {
    const started = c.sim.now;
    const res = await c.host.track(
      c.sim.ping(c.deviceId, address, { count: 1, timeoutMs, sizeBytes: Math.max(0, spec.size - 28), ...(from ? { source: from } : {}) }),
    ).promise;
    if (c.host.interrupted) break;
    // No probe at all means the echo could not even be built (no usable address): it counts as a lost one.
    const probe: PingProbe = res.probes[0] ?? { seq: n + 1, status: 'send-failed' };
    if (probe.status === 'no-route' || probe.status === 'send-failed') await c.host.sleep(timeoutMs - (c.sim.now - started));
    if (c.host.interrupted) break;
    probes.push(probe);
    c.write(probeMark(probe));
    if (probes.length % 70 === 0) c.print('');
  }
  if (probes.length % 70 !== 0 || probes.length === 0) c.print('');
  const res = { probes };
  const sent = res.probes.length;
  const replies = res.probes.filter((p) => p.status === 'reply');
  const percent = sent === 0 ? 0 : Math.floor((replies.length * 100) / sent);
  if (replies.length > 0) {
    const times = replies.map((p) => Math.round(p.rttMs ?? 0));
    const avg = Math.floor(times.reduce((a, b) => a + b, 0) / times.length);
    c.print(`Success rate is ${percent} percent (${replies.length}/${sent}), round-trip min/avg/max = ${Math.min(...times)}/${avg}/${Math.max(...times)} ms`);
  } else c.print(`Success rate is ${percent} percent (${replies.length}/${sent})`);
  c.print('');
}

const ping: Handler = (c, a) =>
  runPing(c, {
    target: a.str('host'),
    count: a.has('count') ? a.num('count') : 5,
    size: a.has('size') ? a.num('size') : 100,
    timeout: a.has('timeout') ? a.num('timeout') : 2,
    ...(a.has('source') ? { source: a.str('source') } : {}),
  });

/** `ping` alone: the extended-ping dialogue. */
const pingDialogue: Handler = async (c) => {
  if (!c.privileged || !c.interactive) {
    c.print('% Incomplete command.');
    return;
  }
  const protocol = (await c.ask('Protocol [ip]: ')).trim().toLowerCase();
  if (protocol !== '' && protocol !== 'ip') {
    c.print('% Unknown protocol - "' + protocol + '", type "ping ?" for help');
    return;
  }
  const target = (await c.ask('Target IP address: ')).trim();
  if (target === '') return;
  const number = async (prompt: string, fallback: number, min: number, max: number): Promise<number> => {
    const typed = (await c.ask(`${prompt} [${fallback}]: `)).trim();
    const n = typed === '' ? fallback : Number(typed);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const count = await number('Repeat count', 5, 1, 2147483647);
  const size = await number('Datagram size', 100, 36, 18024);
  const timeout = await number('Timeout in seconds', 2, 1, 3600);
  const extended = (await c.ask('Extended commands [n]: ')).trim().toLowerCase();
  let source: string | undefined;
  if (extended.startsWith('y')) {
    const typed = (await c.ask('Source address or interface: ')).trim();
    if (typed !== '') source = typed;
    for (const prompt of ['Type of service [0]: ', 'Set DF bit in IP header? [no]: ', 'Validate reply data? [no]: ', 'Data pattern [0xABCD]: ', 'Loose, Strict, Record, Timestamp, Verbose[none]: ']) await c.ask(prompt);
  }
  await c.ask('Sweep range of sizes [n]: ');
  await runPing(c, { target, count, size, timeout, ...(source !== undefined ? { source } : {}) });
};

function hopLine(hop: TracerouteHop): string {
  const n = padStart(hop.ttl, 3);
  if (!hop.address) return `${n}  *  *  *`;
  if (hop.error) {
    const mark = hop.error === 'net-unreachable' ? '!N' : hop.error === 'admin-prohibited' ? '!A' : '!H';
    return `${n} ${hop.address} ${mark}  *  ${mark}`;
  }
  const ms = `${Math.round(hop.rttMs ?? 0)} msec`;
  return `${n} ${hop.address} ${ms} ${ms} ${ms}`;
}

const traceroute: Handler = async (c, a) => {
  const address = await resolveHost(c, a.str('host'));
  if (!address) {
    c.print('% Unrecognized host or address.');
    c.print('');
    return;
  }
  c.print('Type escape sequence to abort.');
  c.print(`Tracing the route to ${address}`);
  c.print('VRF info: (vrf in name/id, vrf out name/id)');
  let failed = false;
  const task = c.host.track(
    c.sim.traceroute(c.deviceId, address, {
      maxHops: 30,
      timeoutMs: 3000,
      onHop: (hop) => c.print(hopLine(hop)),
      onError: () => {
        failed = true;
      },
    }),
  );
  const hops = await task.promise;
  if (failed && hops.length === 0) c.print(hopLine({ ttl: 1, reached: false }));
  c.print('');
};

// ───────────────────────── telnet / ssh ─────────────────────────

const CREDENTIAL_PROMPT = /(username|login|password|passphrase)[^\n]*:\s*$/i;

/**
 * Opens a terminal session to `host`: reachability through `tcpProbe`, then the remote shell obtained from
 * `createConsoleSession(…, { via: 'vty' })` takes over the terminal until it closes.
 */
export async function connect(c: Cli, host: string, port: number, user?: string): Promise<void> {
  const address = await resolveHost(c, host);
  if (!address) {
    c.print('% Bad IP address or host name');
    c.print('% Unknown command or computer name, or unable to find computer address');
    return;
  }
  const label = address === host ? address : `${host} (${address})`;
  if (user === undefined) c.write(`Trying ${label}${port !== 23 ? `, ${port}` : ''} ... `);
  const res = await c.host.track(c.sim.tcpProbe(c.deviceId, address, port)).promise;
  if (c.host.interrupted) {
    c.print('');
    return;
  }
  if (res.status !== 'open') {
    if (user === undefined) c.print('');
    if (res.status === 'refused') c.print('% Connection refused by remote host');
    else if (res.status === 'timeout') c.print('% Connection timed out; remote host not responding');
    else c.print('% Destination unreachable; gateway or host down');
    c.print('');
    return;
  }
  if (user === undefined) c.print('Open');
  const closed = (): void => {
    c.print('');
    c.print(`[Connection to ${host} closed by foreign host]`);
  };
  const terminal = (port === 23 && user === undefined) || (port === 22 && user !== undefined);
  const remote: ClosableSession | null =
    terminal && res.deviceId !== undefined
      ? createConsoleSession(c.sim, res.deviceId, { via: 'vty', ...(user !== undefined ? { user } : {}), ...(sourceAddressFor(c, address) ? { from: sourceAddressFor(c, address)! } : {}) })
      : null;
  if (!remote || !c.io) {
    if (res.banner) c.print(res.banner);
    remote?.dispose?.();
    closed();
    return;
  }
  const banner = remote.getBanner?.();
  if (banner) c.print(banner);
  // Drive the remote login here so that passwords are read masked.
  for (let i = 0; i < 6 && !sessionEnded(remote); i++) {
    const prompt = remote.getPrompt();
    if (!CREDENTIAL_PROMPT.test(prompt)) break;
    const answer = await c.io.readLine({ prompt, mask: /pass/i.test(prompt) });
    await remote.execute(answer, c.io);
  }
  if (sessionEnded(remote)) {
    remote.dispose?.();
    closed();
    return;
  }
  c.host.attachRemote(remote, host);
}

const telnet: Handler = (c, a) => connect(c, a.str('host'), a.has('port') ? a.num('port') : 23);

const ssh: Handler = (c, a) => {
  if (!a.has('user')) {
    c.print('% No user specified nor available for SSH client');
    return;
  }
  return connect(c, a.str('host'), 22, a.str('user'));
};

// ───────────────────────── files, reload ─────────────────────────

function configModified(c: Cli): boolean {
  const dev = c.device;
  return renderConfig(c.model, dev.config) !== renderConfig(c.model, dev.startupConfig ?? defaultConfig(dev.modelId));
}

function save(c: Cli): void {
  c.print('Building configuration...');
  c.sim.saveStartupConfig(c.deviceId);
  c.print('[OK]');
}

const copyRunStart: Handler = async (c) => {
  const name = (await c.ask('Destination filename [startup-config]? ')).trim();
  if (name !== '' && name !== 'startup-config') {
    c.print('%Error copying system:/running-config (Invalid argument)');
    return;
  }
  save(c);
};

const eraseStartup: Handler = async (c) => {
  if (!(await c.confirm('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]'))) return;
  c.sim.eraseStartupConfig(c.deviceId);
  c.print('[OK]');
  c.print('Erase of nvram: complete');
  c.sim.log(c.deviceId, { severity: 7, facility: 'SYS', mnemonic: 'NV_BLOCK_INIT', message: 'Initialized the geometry of nvram' });
};

const reload: Handler = async (c) => {
  if (configModified(c)) {
    for (;;) {
      const answer = (await c.ask('System configuration has been modified. Save? [yes/no]: ')).trim().toLowerCase();
      if (answer !== '' && 'yes'.startsWith(answer)) {
        save(c);
        break;
      }
      if ((answer !== '' && 'no'.startsWith(answer)) || !c.interactive) break;
      c.print("% Please answer 'yes' or 'no'.");
    }
  }
  if (!(await c.confirm('Proceed with reload? [confirm]'))) return;
  c.sim.reload(c.deviceId);
};

// ───────────────────────── clear, clock, terminal ─────────────────────────

const clearPortSecurity: Handler = (c, a) => {
  const only = a.get<string>('iface');
  const sticky = a.str('what') !== 'dynamic';
  const dynamic = a.str('what') !== 'sticky';
  const ports = c.device.config.interfaces.filter((i) => i.switchport?.portSecurity?.enabled && (!only || i.name === only)).map((i) => i.name);
  if (ports.length === 0) return;
  const each = (cfg: DeviceConfig, fn: (ps: PortSecurityConfig) => void): void => {
    for (const ifc of cfg.interfaces) if (ports.includes(ifc.name) && ifc.switchport?.portSecurity) fn(ifc.switchport.portSecurity);
  };
  if (sticky) {
    c.configure((cfg) =>
      each(cfg, (ps) => {
        if (ps.sticky) ps.macs = [];
      }),
    );
  }
  if (dynamic) {
    // Dynamic secure addresses live in runtime: the kernel drops them when the feature is off for a moment.
    c.configure((cfg) => each(cfg, (ps) => void (ps.enabled = false)));
    c.configure((cfg) => each(cfg, (ps) => void (ps.enabled = true)));
  }
};

const clockSet: Handler = (c, a) => {
  const t = a.get<{ h: number; m: number; s: number }>('time')!;
  const day = a.num('day');
  const year = a.num('year');
  const mon = a.num('month');
  const epoch = Date.UTC(year, mon, day, t.h, t.m, t.s);
  if (new Date(epoch).getUTCDate() !== day) {
    c.print('% Invalid date specified');
    return;
  }
  setDeviceClock(c.sim, c.deviceId, epoch);
  c.sim.log(c.deviceId, { severity: 6, facility: 'SYS', mnemonic: 'CLOCKUPDATE', message: 'System clock has been updated, configured from console by console.' });
};

// ───────────────────────── show ─────────────────────────

const out =
  (render: (c: Cli, a: Args) => string): Handler =>
  (c, a) => {
    const textOut = render(c, a);
    if (textOut !== '') c.print(textOut);
  };

const showRun: Handler = (c) => {
  const body = renderConfig(c.model, c.device.config);
  c.print('Building configuration...');
  c.print('');
  c.print(`Current configuration : ${body.length + 1} bytes`);
  c.print(body);
  c.print('');
};

const showRunInterface: Handler = (c, a) => {
  const body = ['!', ...renderInterface(c.model, c.device.config, a.str('iface')), 'end'].join('\n');
  c.print('Building configuration...');
  c.print('');
  c.print(`Current configuration : ${body.length + 1} bytes`);
  c.print(body);
  c.print('');
};

const showStart: Handler = (c) => {
  const saved = c.device.startupConfig;
  if (!saved) {
    c.print('startup-config is not present');
    return;
  }
  const body = renderConfig(c.model, saved);
  c.print(`Using ${body.length + 1} out of 262136 bytes`);
  c.print(body);
  c.print('');
};

const showHistory: Handler = (c) => {
  for (const line of c.host.history) c.print(`  ${line}`);
};

function showTree(): Node[] {
  const ifaceArg = (): ReturnType<typeof iface> => iface({ existing: true });
  const macFilters: Node[] = [
    kw('dynamic', 'dynamic entry type', out((c) => macAddressTable(c, { dynamic: true }))),
    kw('interface', 'interface keyword', arg('iface', ifaceArg(), 'Interface', out((c, a) => macAddressTable(c, { interface: a.str('iface') })))),
    kw('vlan', 'VLAN keyword', arg('vlan', int(1, 4094), 'VLAN id', out((c, a) => macAddressTable(c, { vlan: a.num('vlan') })))),
  ];
  const acl = arg('name', word('WORD'), 'ACL name or number', out((c, a) => accessLists(c, a.str('name'))));
  return [
    kw('running-config', 'Current operating configuration', PRIV, showRun, kw('interface', 'Show interface configuration', arg('iface', ifaceArg(), 'Interface', showRunInterface))),
    kw('startup-config', 'Contents of startup configuration', PRIV, showStart),
    kw('version', 'System hardware and software status', out((c) => showVersion(c))),
    kw('clock', 'Display the system clock', out((c) => showClock(c))),
    kw('history', 'Display the session command history', showHistory),
    kw('users', 'Display information about terminal lines', out((c) => showUsers(c, c.host.via === 'vty' ? { type: 'vty', index: c.host.lineIndex } : { type: 'con', index: 0 }))),
    kw('privilege', 'Show current privilege level', out((c) => `Current privilege level is ${c.mode.id === 'user' ? 1 : 15}`)),
    kw('logging', 'Show the contents of logging buffers', PRIV, out((c) => showLogging(c))),
    kw('hosts', 'IP domain-name, lookup style, nameservers, and host table', out((c) => showHosts(c))),
    kw('protocols', 'Active network routing protocols', out((c) => showProtocols(c))),
    kw('arp', 'ARP table', out((c) => showArp(c))),
    kw('access-lists', 'List access lists', out((c) => accessLists(c)), acl),
    kw('sessions', 'Information about Telnet connections', out(() => '% No connections open')),
    kw(
      'interfaces',
      'Interface status and configuration',
      out((c) => showInterfaces(c)),
      kw('status', 'Show interface line status', SWITCH, out((c) => interfacesStatus(c))),
      kw('trunk', 'Show interface trunk information', SWITCH, out((c) => interfacesTrunk(c))),
      kw('switchport', 'Show interface switchport information', SWITCH, out((c) => interfacesSwitchport(c))),
      kw('description', 'Show interface description', out((c) => interfacesDescription(c))),
      arg(
        'iface',
        ifaceArg(),
        'Interface',
        out((c, a) => showInterfaces(c, a.str('iface'))),
        kw('switchport', 'Show interface switchport information', SWITCH, out((c, a) => interfacesSwitchport(c, a.str('iface')))),
        kw('status', 'Show interface line status', SWITCH, out((c) => interfacesStatus(c))),
        kw('trunk', 'Show interface trunk information', SWITCH, out((c) => interfacesTrunk(c))),
      ),
    ),
    kw('vlan', 'VTP VLAN status', SWITCH, out((c) => showVlan(c, false)), kw('brief', 'VTP all VLAN status in brief', out((c) => showVlan(c, true)))),
    kw('mac', 'MAC configuration', SWITCH, kw('address-table', 'MAC forwarding table', out((c) => macAddressTable(c)), macFilters)),
    kw('mac-address-table', 'MAC forwarding table', SWITCH, HIDDEN, out((c) => macAddressTable(c)), macFilters),
    kw(
      'spanning-tree',
      'Spanning tree topology',
      SWITCH,
      out((c) => spanningTree(c)),
      kw('vlan', 'VLAN Switch Spanning Trees', arg('vlan', int(1, 4094), 'VLAN id', out((c, a) => spanningTree(c, a.num('vlan'))))),
    ),
    kw(
      'port-security',
      'Show secure port information',
      SWITCH,
      out((c) => portSecuritySummary(c)),
      kw('address', 'Show secure address', out((c) => portSecurityAddress(c))),
      kw('interface', 'Show secure interface', arg('iface', iface({ existing: true, physical: true }), 'Interface', out((c, a) => portSecurityInterface(c, a.str('iface'))))),
    ),
    kw(
      'cdp',
      'CDP information',
      kw('neighbors', 'CDP neighbor entries', out((c) => showCdpNeighbors(c)), kw('detail', 'Show detailed information', out((c) => showCdpNeighborsDetail(c)))),
    ),
    kw(
      'ip',
      'IP information',
      kw('interface', 'IP interface status and configuration', kw('brief', 'Brief summary of IP status and configuration', out((c) => ipInterfaceBrief(c)))),
      kw('route', 'IP routing table', out((c) => ipRoute(c)), arg('address', wordExcept([]), 'Network to display information about or hostname', out((c, a) => (isValidIpv4(a.str('address')) ? ipRouteLookup(c, a.str('address')) : '% Invalid input')))),
      kw('arp', 'IP ARP table', out((c) => showArp(c))),
      kw('protocols', 'IP routing protocol process parameters and statistics', out((c) => ipProtocols(c))),
      kw(
        'ospf',
        'OSPF information',
        L3,
        kw('neighbor', 'Neighbor list', out((c) => ospfNeighbors(c))),
        kw('interface', 'Interface information', kw('brief', 'Summary of interface information', out((c) => ospfInterfaceBrief(c)))),
      ),
      kw('dhcp', 'Show items in the DHCP database', kw('binding', 'DHCP address bindings', out((c) => dhcpBinding(c))), kw('pool', 'DHCP pools information', out((c) => dhcpPools(c)))),
      kw('access-lists', 'List IP access lists', out((c) => accessLists(c)), acl),
      kw('nat', 'IP NAT information', ROUTER, kw('translations', 'Translation entries', out((c) => natTranslations(c))), kw('statistics', 'Translation statistics', out((c) => natStatistics(c)))),
      kw('ssh', 'Information on SSH', out((c) => showIpSsh(c))),
    ),
  ];
}

// ───────────────────────── tree ─────────────────────────

let cached: Node[] | undefined;

export function execTree(): Node[] {
  if (cached) return cached;
  const pingOptions: Node[] = [];
  const more = { lazy: () => pingOptions };
  pingOptions.push(
    kw('repeat', 'specify repeat count', arg('count', int(1, 2147483647), 'Repeat count', ping, more)),
    kw('size', 'specify datagram size', arg('size', int(36, 18024), 'Datagram size', ping, more)),
    kw('timeout', 'specify timeout interval', arg('timeout', int(0, 3600), 'Timeout in seconds', ping, more)),
    kw('source', 'specify source address or name', arg('source', iface({ existing: true }), 'Source interface', ping, more), arg('source', word('A.B.C.D'), 'Source address', ping, more)),
  );
  const pingHost = arg('host', word('WORD'), 'Ping destination address or hostname', ping, pingOptions);
  const noop: Handler = () => undefined;

  cached = [
    kw('enable', 'Turn on privileged commands', enable),
    kw('disable', 'Turn off privileged commands', disable),
    kw('exit', 'Exit from the EXEC', (c) => c.host.logout()),
    kw('logout', 'Exit from the EXEC', (c) => c.host.logout()),
    kw('show', 'Show running system information', showTree()),
    kw('ping', 'Send echo messages', pingDialogue, pingHost, kw('ip', 'IP echo', pingHost)),
    kw('traceroute', 'Trace route to destination', arg('host', word('WORD'), 'Trace route to destination address or hostname', traceroute)),
    kw('telnet', 'Open a telnet connection', arg('host', word('WORD'), 'IP address or hostname of a remote system', telnet, arg('port', int(0, 65535), 'Port number', telnet))),
    kw(
      'ssh',
      'Open a secure shell client connection',
      kw('-l', 'Log in using this user name', arg('user', word('WORD'), 'Login name', arg('host', word('WORD'), 'IP address or hostname of a remote system', ssh))),
      kw('-v', 'Specify SSH Protocol Version', arg('version', int(1, 2), 'Protocol version', kw('-l', 'Log in using this user name', arg('user', word('WORD'), 'Login name', arg('host', word('WORD'), 'IP address or hostname of a remote system', ssh))))),
      arg('host', wordExcept(['-l', '-v']), 'IP address or hostname of a remote system', ssh),
    ),
    kw(
      'terminal',
      'Set terminal line parameters',
      kw('length', 'Set number of lines on a screen', arg('lines', int(0, 512), 'Number of lines on screen (0 for no pausing)', (c, a) => void (c.host.terminalLength = a.num('lines')))),
      kw('monitor', 'Copy debug output to the current terminal line', PRIV, (c) => void (c.host.monitor = true)),
      kw('no', 'Negate a command or set its defaults', kw('monitor', 'Copy debug output to the current terminal line', PRIV, (c) => void (c.host.monitor = false))),
    ),
    kw('configure', 'Enter configuration mode', PRIV, configureAsk, kw('terminal', 'Configure from the terminal', configureTerminal)),
    kw(
      'copy',
      'Copy from one file to another',
      PRIV,
      kw('running-config', 'Copy from current system configuration', kw('startup-config', 'Copy to startup configuration', copyRunStart)),
      kw('startup-config', 'Copy from startup configuration', kw('running-config', 'Update (merge with) current system configuration', (c) => mergeStartup(c))),
    ),
    kw('write', 'Write running configuration to memory, network, or terminal', PRIV, save, kw('memory', 'Write to NV memory', save), kw('erase', 'Erase NV memory', eraseStartup), kw('terminal', 'Write to terminal', showRun)),
    kw('erase', 'Erase a filesystem', PRIV, kw('startup-config', 'Erase contents of configuration memory', eraseStartup), kw('nvram:', 'Filesystem to be erased', eraseStartup)),
    kw('reload', 'Halt and perform a cold restart', PRIV, reload),
    kw(
      'clear',
      'Reset functions',
      PRIV,
      kw('mac', 'MAC forwarding table', SWITCH, kw('address-table', 'MAC forwarding table', kw('dynamic', 'dynamic entry type', (c) => c.sim.clearTable(c.deviceId, 'mac')))),
      kw('mac-address-table', 'MAC forwarding table', SWITCH, HIDDEN, kw('dynamic', 'dynamic entry type', (c) => c.sim.clearTable(c.deviceId, 'mac'))),
      kw('arp-cache', 'Clear the entire ARP cache', (c) => c.sim.clearTable(c.deviceId, 'arp')),
      kw(
        'ip',
        'IP',
        kw('nat', 'Clear NAT', ROUTER, kw('translation', 'Clear dynamic translation', kw('*', 'Delete all dynamic translations', (c) => c.sim.clearTable(c.deviceId, 'nat')))),
        kw('dhcp', 'Delete items from the DHCP database', kw('binding', 'DHCP address bindings', kw('*', 'Clear all automatic bindings', (c) => c.sim.clearTable(c.deviceId, 'dhcp')))),
      ),
      kw('counters', 'Clear counters on one or all interfaces', async (c) => {
        if (!(await c.confirm('Clear "show interface" counters on all interfaces [confirm]'))) return;
        c.sim.clearTable(c.deviceId, 'counters');
        c.sim.log(c.deviceId, { severity: 5, facility: 'CLEAR', mnemonic: 'COUNTERS', message: 'Clear counter on all interfaces by console' });
      }),
      kw('logging', 'Clear logging buffer', async (c) => {
        if (await c.confirm('Clear logging buffer [confirm]')) c.sim.clearTable(c.deviceId, 'logs');
      }),
      kw(
        'port-security',
        'Clear secure port information',
        SWITCH,
        ...(['all', 'sticky', 'dynamic'] as const).map((what) =>
          kw(what, `Clear ${what === 'all' ? 'all' : what} secure MAC addresses`, { set: { what } }, clearPortSecurity, kw('interface', 'Clear addresses on an interface', arg('iface', iface({ existing: true, physical: true }), 'Interface', clearPortSecurity))),
        ),
      ),
    ),
    kw(
      'clock',
      'Manage the system clock',
      PRIV,
      kw(
        'set',
        'Set the time and date',
        arg(
          'time',
          hhmmss,
          'Current Time',
          arg('day', int(1, 31), 'Day of the month', arg('month', month, 'Month of the year', arg('year', int(1993, 2035), 'Year', clockSet))),
          arg('month', month, 'Month of the year', arg('day', int(1, 31), 'Day of the month', arg('year', int(1993, 2035), 'Year', clockSet))),
        ),
      ),
    ),
    kw('undebug', 'Disable debugging functions', PRIV, kw('all', 'Disable all debugging', (c) => c.print('All possible debugging has been turned off'))),
    kw('send', 'Send a message to other tty lines', PRIV, HIDDEN, arg('rest', text(), 'Message', noop)),
  ];
  return cached;
}

/** `copy startup-config running-config`: merges the saved configuration into the running one. */
function mergeStartup(c: Cli): void | Promise<void> {
  const saved = c.device.startupConfig;
  if (!saved) {
    c.print('%% Non-volatile configuration memory is not present');
    return;
  }
  return c.ask('Destination filename [running-config]? ').then((answer) => {
    const name = answer.trim();
    if (name !== '' && name !== 'running-config') return;
    const body = renderConfig(c.model, saved);
    applyText(c.sim, c.deviceId, body, { file: false });
    c.print(`${body.length + 1} bytes copied in 0.416 secs (${Math.round((body.length + 1) / 0.416)} bytes/sec)`);
  });
}
