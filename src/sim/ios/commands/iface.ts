/** Interface configuration mode (single interface, `interface range` and subinterfaces share this tree). */
import { broadcastAddress, isValidMask, maskToPrefix, networkAddress, parseIpv4 } from '@/lib/ipv4';
import { parentInterfaceName } from '../../core/names';
import type { DeviceConfig, InterfaceConfig, PortSecurityConfig, SwitchportConfig } from '../../types';
import { int, ipv4, mac, text, vlanList, word } from '../argtypes';
import { arg, kw, type Node } from '../grammar';
import { defaultVlanName } from '../show/config';
import type { Cli, Handler } from '../types';
import { filler, HIDDEN, ON_L2_PORT, ON_L3_PHYSICAL, ON_PHYSICAL, ON_ROUTED, ON_SUBIF, ON_SWITCH_PORT, ROUTER, selected } from './common';
import { commonConfigNodes, syncStp } from './config';

const noop: Handler = () => undefined;
const NO = { set: { no: true } };

/** Applies `fn` to every selected interface inside one `configure` call. */
function each(c: Cli, fn: (ifc: InterfaceConfig, cfg: DeviceConfig) => void): void {
  c.configure((cfg) => {
    for (const ifc of c.targets(cfg)) fn(ifc, cfg);
  });
}

const eachPort = (c: Cli, fn: (sp: SwitchportConfig, ifc: InterfaceConfig, cfg: DeviceConfig) => void): void =>
  each(c, (ifc, cfg) => {
    if (ifc.switchport) fn(ifc.switchport, ifc, cfg);
  });

function security(sp: SwitchportConfig): PortSecurityConfig {
  if (!sp.portSecurity) sp.portSecurity = { enabled: false, maximum: 1, violation: 'shutdown', sticky: false, macs: [] };
  return sp.portSecurity;
}

// ───────────────────────── general ─────────────────────────

const description: Handler = (c, a) =>
  each(c, (ifc) => {
    if (a.has('no')) delete ifc.description;
    else ifc.description = a.str('text').slice(0, 240);
  });

const shutdown: Handler = (c, a) => each(c, (ifc) => void (ifc.shutdown = !a.has('no')));

const speed: Handler = (c, a) => {
  const value = a.has('no') || a.str('speed') === 'auto' ? 'auto' : (Number(a.str('speed')) as 10 | 100 | 1000 | 10000);
  each(c, (ifc) => void (ifc.speed = value));
};

const duplex: Handler = (c, a) => each(c, (ifc) => void (ifc.duplex = a.has('no') ? 'auto' : a.get<'auto' | 'full' | 'half'>('duplex')!));

// ───────────────────────── IP ─────────────────────────

const ipAddress: Handler = (c, a) => {
  if (a.has('no')) {
    each(c, (ifc) => {
      delete ifc.ipv4;
      delete ifc.dhcpClient;
    });
    return;
  }
  const address = a.str('address');
  const mask = a.str('mask');
  const prefix = maskToPrefix(mask);
  if (!isValidMask(mask) || prefix === null || prefix === 0) {
    c.error(`Bad mask 0x${(parseIpv4(mask) ?? 0).toString(16).toUpperCase().padStart(8, '0')} for address ${address}`);
    return;
  }
  const first = parseIpv4(address)! >>> 24;
  if (first === 0 || first === 127 || first >= 224) {
    c.error('Not a valid host address - ' + address);
    return;
  }
  if (prefix < 31 && (address === networkAddress(address, mask) || address === broadcastAddress(address, mask))) {
    c.error(`Bad mask /${prefix} for address ${address}`);
    return;
  }
  const targets = selected(c);
  const pending = targets.find((i) => i.kind === 'subinterface' && !i.dot1q);
  if (pending) {
    c.error('\n% Configuring IP routing on a LAN subinterface is only allowed if that\nsubinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,\nor ISL vLAN.\n');
    return;
  }
  const net = networkAddress(address, mask);
  const clash = c.device.config.interfaces.find((i) => !targets.includes(i) && i.ipv4 && isValidMask(i.ipv4.mask) && overlap(net, mask, i.ipv4.address, i.ipv4.mask));
  if (clash || targets.length > 1) {
    c.error(`% ${net} overlaps with ${clash?.name ?? targets[0]!.name}`);
    return;
  }
  each(c, (ifc) => {
    ifc.ipv4 = { address, mask };
    delete ifc.dhcpClient;
  });
};

function overlap(netA: string, maskA: string, addrB: string, maskB: string): boolean {
  const shorter = (maskToPrefix(maskA) ?? 0) <= (maskToPrefix(maskB) ?? 0) ? maskA : maskB;
  return networkAddress(netA, shorter) === networkAddress(addrB, shorter);
}

const ipDhcp: Handler = (c) =>
  each(c, (ifc) => {
    delete ifc.ipv4;
    ifc.dhcpClient = true;
  });

const helper: Handler = (c, a) =>
  each(c, (ifc) => {
    const list = (ifc.helperAddresses ?? []).filter((h) => h !== a.str('address'));
    if (!a.has('no')) list.push(a.str('address'));
    else if (!a.has('address')) list.length = 0;
    if (list.length) ifc.helperAddresses = list;
    else delete ifc.helperAddresses;
  });

const accessGroup: Handler = (c, a) => {
  const dir = a.get<'in' | 'out'>('dir')!;
  each(c, (ifc) => {
    const key = dir === 'in' ? 'aclIn' : 'aclOut';
    if (a.has('no')) delete ifc[key];
    else ifc[key] = a.str('acl');
  });
};

const natRole: Handler = (c, a) =>
  each(c, (ifc) => {
    if (a.has('no')) delete ifc.natRole;
    else ifc.natRole = a.get<'inside' | 'outside'>('role')!;
  });

const ospfSetting: Handler = (c, a) => {
  const key = a.get<'cost' | 'priority' | 'helloInterval' | 'deadInterval'>('key')!;
  each(c, (ifc) => {
    const ospf = { ...(ifc.ospf ?? {}) };
    if (a.has('no')) delete ospf[key];
    else ospf[key] = a.num('value');
    if (Object.keys(ospf).length) ifc.ospf = ospf;
    else delete ifc.ospf;
  });
};

const encapsulation: Handler = (c, a) => {
  const targets = selected(c);
  if (a.has('no')) {
    each(c, (ifc) => {
      delete ifc.dot1q;
      delete ifc.ipv4;
    });
    return;
  }
  const vlan = a.num('vlan');
  for (const t of targets) {
    const parent = parentInterfaceName(t.name);
    const other = c.device.config.interfaces.find((i) => i.name !== t.name && parentInterfaceName(i.name) === parent && i.dot1q?.vlan === vlan);
    if (other) {
      c.error(`\n%Configuration of multiple subinterfaces of the same main\ninterface with the same VID (${vlan}) is not permitted.\nThis VID is already configured on ${other.name}.\n`);
      return;
    }
  }
  each(c, (ifc) => void (ifc.dot1q = a.has('native') ? { vlan, native: true } : { vlan }));
};

// ───────────────────────── switching ─────────────────────────

const switchportOn: Handler = (c, a) => {
  // Only multilayer switches can turn a port into a routed one.
  if (a.has('no') && c.cls !== 'l3switch') {
    c.error('% Incomplete command.');
    return;
  }
  each(c, (ifc) => {
    if (ifc.kind !== 'physical') return;
    if (a.has('no')) {
      delete ifc.switchport;
      delete ifc.stp;
    } else if (!ifc.switchport) {
      ifc.switchport = { mode: 'access', accessVlan: 1, trunkNativeVlan: 1, trunkAllowedVlans: 'all' };
      delete ifc.ipv4;
      delete ifc.dhcpClient;
    }
  });
};

const switchportMode: Handler = (c, a) => {
  const mode = a.get<'access' | 'trunk' | 'dynamic'>('mode');
  if (!a.has('no') && mode === 'trunk' && c.cls === 'l3switch') {
    const auto = selected(c).find((i) => i.switchport && i.switchport.trunkEncapsulation !== 'dot1q');
    if (auto) {
      c.error('Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.');
      return;
    }
  }
  eachPort(c, (sp) => {
    if (a.has('no') || mode === 'dynamic') {
      sp.mode = 'access';
      delete sp.modeExplicit;
    } else {
      sp.mode = mode!;
      sp.modeExplicit = true;
    }
  });
};

const accessVlan: Handler = (c, a) => {
  const vlan = a.has('no') ? 1 : a.num('vlan');
  if (!c.device.config.vlans.some((v) => v.id === vlan)) c.print(`% Access VLAN does not exist. Creating vlan ${vlan}`);
  eachPort(c, (sp, _ifc, cfg) => {
    sp.accessVlan = vlan;
    if (!cfg.vlans.some((v) => v.id === vlan)) {
      cfg.vlans.push({ id: vlan, name: defaultVlanName(vlan) });
      cfg.vlans.sort((x, y) => x.id - y.id);
      syncStp(cfg);
    }
  });
};

const nativeVlan: Handler = (c, a) => eachPort(c, (sp) => void (sp.trunkNativeVlan = a.has('no') ? 1 : a.num('vlan')));

const allowedVlans: Handler = (c, a) => {
  const op = a.has('no') ? 'all' : (a.get<string>('op') ?? 'set');
  const list = a.get<number[]>('vlans') ?? [];
  eachPort(c, (sp) => {
    const current = sp.trunkAllowedVlans;
    const everything = (): number[] => Array.from({ length: 4094 }, (_, i) => i + 1);
    let next: 'all' | number[];
    if (op === 'all') next = 'all';
    else if (op === 'none') next = [];
    else if (op === 'set') next = list;
    else if (op === 'add') next = current === 'all' ? 'all' : [...new Set([...current, ...list])].sort((x, y) => x - y);
    else if (op === 'remove') next = (current === 'all' ? everything() : current).filter((v) => !list.includes(v));
    else next = everything().filter((v) => !list.includes(v));
    sp.trunkAllowedVlans = next !== 'all' && next.length === 4094 ? 'all' : next;
  });
};

const trunkEncapsulation: Handler = (c, a) =>
  eachPort(c, (sp) => {
    if (a.has('no')) delete sp.trunkEncapsulation;
    else sp.trunkEncapsulation = 'dot1q';
  });

function dynamicPort(c: Cli): InterfaceConfig | undefined {
  return selected(c).find((i) => i.switchport && i.switchport.mode === 'access' && !i.switchport.modeExplicit && !i.switchport.portSecurity);
}

const portSecurity: Handler = (c, a) => {
  if (!a.has('no')) {
    const dynamic = dynamicPort(c);
    if (dynamic) {
      c.error(`Command rejected: ${dynamic.name} is a dynamic port.`);
      return;
    }
  }
  eachPort(c, (sp) => {
    if (a.has('no') && !sp.portSecurity) return;
    const ps = security(sp);
    if (a.has('maximum')) ps.maximum = a.has('no') ? 1 : a.num('max');
    else if (a.has('violation')) ps.violation = a.has('no') ? 'shutdown' : a.get<PortSecurityConfig['violation']>('action')!;
    else if (a.has('mac-address')) {
      const address = a.get<string>('mac');
      if (a.has('sticky') && address === undefined) {
        ps.sticky = !a.has('no');
        if (a.has('no')) ps.macs = [];
      } else if (address !== undefined) {
        ps.macs = ps.macs.filter((m) => m.toLowerCase() !== address);
        if (!a.has('no')) {
          if (a.has('sticky')) ps.sticky = true;
          ps.macs.push(address);
        }
      }
    } else ps.enabled = !a.has('no');
    if (!ps.enabled && ps.maximum === 1 && ps.violation === 'shutdown' && !ps.sticky && ps.macs.length === 0) delete sp.portSecurity;
  });
  const over = selected(c).find((i) => i.switchport?.portSecurity && i.switchport.portSecurity.macs.length > i.switchport.portSecurity.maximum);
  if (over) c.print(`Total secure mac-addresses on interface ${over.name} has reached maximum limit.`);
};

const PORTFAST_WARNING = [
  '%Warning: portfast should only be enabled on ports connected to a single',
  ' host. Connecting hubs, concentrators, switches, bridges, etc... to this',
  ' interface  when portfast is enabled, can cause temporary bridging loops.',
  ' Use with CAUTION',
  '',
];

const stpFlag =
  (key: 'portfast' | 'bpduGuard'): Handler =>
  (c, a) => {
    const on = !a.has('no') && !a.has('disable');
    if (key === 'portfast' && on && c.interactive) {
      c.print(PORTFAST_WARNING.join('\n'));
      const names = selected(c).map((i) => i.name);
      if (names.length === 1) c.print(`%Portfast has been configured on ${names[0]} but will only\n have effect when the interface is in a non-trunking mode.`);
      else c.print(`%Portfast will be configured in ${names.length} interfaces due to the range command\n but will only have effect when the interfaces are in a non-trunking mode.`);
    }
    each(c, (ifc) => {
      const stp = { ...(ifc.stp ?? {}) };
      if (on) stp[key] = true;
      else delete stp[key];
      if (Object.keys(stp).length) ifc.stp = stp;
      else delete ifc.stp;
    });
  };

const stpNumber =
  (key: 'cost' | 'portPriority'): Handler =>
  (c, a) => {
    if (key === 'portPriority' && !a.has('no') && a.num('value') % 16 !== 0) {
      c.error('% Port Priority in increments of 16 is required');
      return;
    }
    each(c, (ifc) => {
      const stp = { ...(ifc.stp ?? {}) };
      if (a.has('no')) delete stp[key];
      else stp[key] = a.num('value');
      if (Object.keys(stp).length) ifc.stp = stp;
      else delete ifc.stp;
    });
  };

// ───────────────────────── tree ─────────────────────────

function nodes(no: boolean): Node[] {
  const opt = (run: Handler): Handler | undefined => (no ? run : undefined);
  const speeds = (e: { model: Cli['model']; mode: Cli['mode'] }, value: number): boolean => {
    if (e.mode.id !== 'if') return false;
    const names = e.mode.names;
    return e.model.ports.filter((p) => names.includes(p.name)).every((p) => p.speedMbps >= value && (p.media !== 'fiber' || p.speedMbps === value));
  };
  const ospfKey = (word_: string, key: string, help: string, min: number, max: number): Node =>
    kw(word_, help, { set: { key } }, opt(ospfSetting), arg('value', int(min, max), help, ospfSetting));
  const macTail = (): Node[] => [
    arg('mac', mac, '48 bit mac address', portSecurity),
    kw('sticky', 'Configure dynamic secure addresses as sticky', portSecurity, arg('mac', mac, '48 bit mac address', portSecurity)),
  ];
  return [
    kw('description', 'Interface specific description', opt(description), arg('text', text('LINE'), 'Up to 240 characters describing this interface', description)),
    kw('shutdown', 'Shutdown the selected interface', shutdown),
    kw(
      'speed',
      'Configure speed operation.',
      ON_PHYSICAL,
      opt(speed),
      ...[10, 100, 1000, 10000].map((s) => kw(String(s), `Force ${s} Mbps operation`, { set: { speed: String(s) }, when: (e) => speeds(e, s) }, speed)),
      kw('auto', 'Enable AUTO speed configuration', { set: { speed: 'auto' } }, speed),
    ),
    kw(
      'duplex',
      'Configure duplex operation.',
      ON_PHYSICAL,
      opt(duplex),
      kw('auto', 'Enable AUTO duplex configuration', { set: { duplex: 'auto' } }, duplex),
      kw('full', 'Force full duplex operation', { set: { duplex: 'full' } }, duplex),
      kw('half', 'Force half-duplex operation', { set: { duplex: 'half' } }, duplex),
    ),
    kw('encapsulation', 'Set encapsulation type for an interface', ON_SUBIF, opt(encapsulation), kw('dot1Q', 'IEEE 802.1Q Virtual LAN', arg('vlan', int(1, 4094), 'IEEE 802.1Q VLAN ID', encapsulation, kw('native', 'Make this as native vlan', encapsulation)))),
    kw(
      'ip',
      'Interface Internet Protocol config commands',
      ON_ROUTED,
      kw('address', 'Set the IP address of an interface', opt(ipAddress), arg('address', ipv4, 'IP address', opt(ipAddress), arg('mask', ipv4, 'IP subnet mask', ipAddress)), no ? kw('dhcp', 'IP Address negotiated via DHCP', ipAddress) : kw('dhcp', 'IP Address negotiated via DHCP', ipDhcp)),
      kw('helper-address', 'Specify a destination address for UDP broadcasts', opt(helper), arg('address', ipv4, 'IP destination address', helper)),
      kw(
        'access-group',
        'Specify access control for packets',
        arg('acl', word('WORD'), 'Access-list name or number', kw('in', 'inbound packets', { set: { dir: 'in' } }, accessGroup), kw('out', 'outbound packets', { set: { dir: 'out' } }, accessGroup)),
        no ? kw('in', 'inbound packets', { set: { dir: 'in' } }, accessGroup) : undefined,
        no ? kw('out', 'outbound packets', { set: { dir: 'out' } }, accessGroup) : undefined,
      ),
      kw('nat', 'NAT interface commands', ROUTER, kw('inside', 'Inside interface for address translation', { set: { role: 'inside' } }, natRole), kw('outside', 'Outside interface for address translation', { set: { role: 'outside' } }, natRole)),
      kw(
        'ospf',
        'OSPF interface commands',
        ospfKey('cost', 'cost', 'Interface cost', 1, 65535),
        ospfKey('priority', 'priority', 'Router priority', 0, 255),
        ospfKey('hello-interval', 'helloInterval', 'Time between HELLO packets', 1, 65535),
        ospfKey('dead-interval', 'deadInterval', 'Interval after which a neighbor is declared dead', 1, 65535),
      ),
      kw('proxy-arp', 'Enable proxy ARP', HIDDEN, noop),
      ...filler(['redirects', 'unreachables', 'virtual-reassembly', 'route-cache', 'directed-broadcast', 'mroute-cache', 'flow', 'mask-reply', 'igmp', 'pim', 'mtu', 'tcp']),
    ),
    kw(
      'switchport',
      'Set switching mode characteristics',
      ON_SWITCH_PORT,
      switchportOn,
      kw(
        'mode',
        'Set trunking mode of the interface',
        ON_L2_PORT,
        opt(switchportMode),
        kw('access', 'Set trunking mode to ACCESS unconditionally', { set: { mode: 'access' } }, switchportMode),
        kw('trunk', 'Set trunking mode to TRUNK unconditionally', { set: { mode: 'trunk' } }, switchportMode),
        kw('dynamic', 'Set trunking mode to dynamically negotiate access or trunk mode', { set: { mode: 'dynamic' } }, kw('auto', 'Set trunking mode dynamic negotiation parameter to AUTO', switchportMode), kw('desirable', 'Set trunking mode dynamic negotiation parameter to DESIRABLE', switchportMode)),
      ),
      kw('access', 'Set access mode characteristics of the interface', ON_L2_PORT, kw('vlan', 'Set VLAN when interface is in access mode', opt(accessVlan), arg('vlan', int(1, 4094), 'VLAN ID of the VLAN when this port is in access mode', accessVlan))),
      kw(
        'trunk',
        'Set trunking characteristics of the interface',
        ON_L2_PORT,
        kw('native', 'Set trunking native characteristics when interface is in trunking mode', kw('vlan', 'Set native VLAN when interface is in trunking mode', opt(nativeVlan), arg('vlan', int(1, 4094), 'VLAN ID of the native VLAN when this port is in trunking mode', nativeVlan))),
        kw(
          'allowed',
          'Set allowed VLAN characteristics when interface is in trunking mode',
          kw(
            'vlan',
            'Set allowed VLANs when interface is in trunking mode',
            opt(allowedVlans),
            arg('vlans', vlanList('WORD'), 'VLAN IDs of the allowed VLANs when this port is in trunking mode', allowedVlans),
            kw('add', 'add VLANs to the current list', { set: { op: 'add' } }, arg('vlans', vlanList('WORD'), 'VLAN IDs of the allowed VLANs when this port is in trunking mode', allowedVlans)),
            kw('remove', 'remove VLANs from the current list', { set: { op: 'remove' } }, arg('vlans', vlanList('WORD'), 'VLAN IDs of disallowed VLANS when this port is in trunking mode', allowedVlans)),
            kw('except', 'all VLANs except the following', { set: { op: 'except' } }, arg('vlans', vlanList('WORD'), 'VLAN IDs of disallowed VLANS when this port is in trunking mode', allowedVlans)),
            kw('all', 'all VLANs', { set: { op: 'all' } }, allowedVlans),
            kw('none', 'no VLANs', { set: { op: 'none' } }, allowedVlans),
          ),
        ),
        kw('encapsulation', 'Set trunking encapsulation when interface is in trunking mode', ON_L3_PHYSICAL, opt(trunkEncapsulation), kw('dot1q', 'Interface uses only 802.1q trunking encapsulation when trunking', trunkEncapsulation)),
      ),
      kw('nonegotiate', 'Device will not engage in negotiation protocol on this interface', ON_L2_PORT, noop),
      kw(
        'port-security',
        'Security related command',
        ON_L2_PORT,
        portSecurity,
        kw('maximum', 'Max secure addresses', opt(portSecurity), arg('max', int(1, 132), 'Maximum addresses', portSecurity)),
        kw(
          'violation',
          'Security violation mode',
          opt(portSecurity),
          kw('shutdown', 'Security violation shutdown mode', { set: { action: 'shutdown' } }, portSecurity),
          kw('restrict', 'Security violation restrict mode', { set: { action: 'restrict' } }, portSecurity),
          kw('protect', 'Security violation protect mode', { set: { action: 'protect' } }, portSecurity),
        ),
        kw('mac-address', 'Secure mac address', macTail()),
      ),
    ),
    kw(
      'spanning-tree',
      'Spanning Tree Subsystem',
      ON_SWITCH_PORT,
      ON_L2_PORT,
      kw('portfast', 'Enable an interface to move directly to forwarding on link up', stpFlag('portfast'), kw('disable', 'Disable portfast for this interface', { set: { disable: true } }, stpFlag('portfast')), kw('trunk', 'Enable portfast on the interface even in trunk mode', stpFlag('portfast'))),
      kw('bpduguard', "Don't accept BPDUs on this interface", opt(stpFlag('bpduGuard')), kw('enable', 'Enable BPDU guard for this interface', stpFlag('bpduGuard')), kw('disable', 'Disable BPDU guard for this interface', { set: { disable: true } }, stpFlag('bpduGuard'))),
      kw('cost', "Change an interface's spanning tree port path cost", opt(stpNumber('cost')), arg('value', int(1, 200000000), 'port path cost', stpNumber('cost'))),
      kw('port-priority', 'Change an interface\'s spanning tree port priority', opt(stpNumber('portPriority')), arg('value', int(0, 240), 'port priority in increments of 16', stpNumber('portPriority'))),
    ),
    kw('cdp', 'CDP interface subcommands', HIDDEN, kw('enable', 'Enable CDP on interface', noop)),
    ...filler(['media-type', 'negotiation', 'mop', 'mdix', 'keepalive', 'load-interval', 'bandwidth', 'mtu', 'carrier-delay', 'logging', 'snmp', 'storm-control', 'power', 'lldp', 'ipv6', 'delay', 'hold-queue', 'arp', 'flowcontrol', 'macro', 'auto', 'srr-queue', 'priority-queue', 'mls']),
  ];
}

let cached: Node[] | undefined;

export function interfaceTree(): Node[] {
  if (cached) return cached;
  cached = [...nodes(false), kw('no', 'Negate a command or set its defaults', NO, nodes(true)), kw('default', 'Set a command to its defaults', NO, nodes(true)), ...commonConfigNodes('Exit from interface configuration mode')];
  return cached;
}
