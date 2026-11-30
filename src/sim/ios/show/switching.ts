/** `show mac address-table`, `show spanning-tree`, `show port-security`. */
import { formatMacCisco } from '@/lib/mac';
import { shortInterfaceName } from '../../core/names';
import type { InterfaceConfig, MacTableEntry } from '../../types';
import { padEnd, padStart, parseVlanList } from '../util';
import { sortedInterfaces } from './config';
import type { View } from './interfaces';

export interface MacFilter {
  dynamic?: boolean;
  interface?: string;
  vlan?: number;
}

export function macAddressTable(v: View, filter: MacFilter = {}): string {
  const entries = v.device.runtime.macTable
    .filter((e: MacTableEntry) => (!filter.dynamic || e.type === 'dynamic') && (!filter.interface || e.port === filter.interface) && (filter.vlan === undefined || e.vlan === filter.vlan))
    .sort((a, b) => a.vlan - b.vlan || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0));
  const out = ['          Mac Address Table', '-------------------------------------------', '', 'Vlan    Mac Address       Type        Ports', '----    -----------       --------    -----'];
  for (const e of entries) out.push(`${padStart(e.vlan, 4)}    ${formatMacCisco(e.mac)}    ${padEnd(e.type === 'dynamic' ? 'DYNAMIC' : 'STATIC', 12)}${shortInterfaceName(e.port)}`);
  out.push(`Total Mac Addresses for this criterion: ${entries.length}`);
  return out.join('\n');
}

// ───────────────────────── spanning tree ─────────────────────────

const ROLE = { root: 'Root', designated: 'Desg', alternate: 'Altn', disabled: 'Dsbl' } as const;
const STATE = { forwarding: 'FWD', blocking: 'BLK', listening: 'LIS', learning: 'LRN', disabled: 'DIS' } as const;

/** VLANs where `no spanning-tree vlan` took the instance away. */
export function stpDisabledVlans(v: View): Set<number> {
  const stp = v.device.config.stp;
  if (!stp.enabled) return new Set(v.device.config.vlans.map((x) => x.id));
  return new Set(stp.disabledVlans ? (parseVlanList(stp.disabledVlans) ?? []) : []);
}

function stpVlanBlock(v: View, vlan: number): string[] {
  const dev = v.device;
  const bridge = dev.runtime.stp[vlan];
  if (!bridge) return [];
  const rootPriority = bridge.rootPriority ?? Number(bridge.rootId.split('.')[0]);
  const rootMac = bridge.rootMac ?? bridge.rootId.slice(bridge.rootId.indexOf('.') + 1);
  const bridgePriority = bridge.bridgePriority ?? Number(bridge.bridgeId.split('.')[0]);
  const bridgeMac = bridge.bridgeMac ?? bridge.bridgeId.slice(bridge.bridgeId.indexOf('.') + 1);
  const isRoot = bridge.rootId === bridge.bridgeId;
  const timers = '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec';
  const out = [`VLAN${String(vlan).padStart(4, '0')}`, `  Spanning tree enabled protocol ${dev.config.stp.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}`];
  out.push(`  Root ID    Priority    ${rootPriority}`, `             Address     ${formatMacCisco(rootMac)}`);
  if (isRoot) out.push('             This bridge is the root');
  else {
    out.push(`             Cost        ${bridge.rootCost}`);
    if (bridge.rootPort) {
      const number = dev.runtime.ports[bridge.rootPort]?.stp?.[vlan]?.portId?.split('.')[1] ?? '0';
      out.push(`             Port        ${number} (${bridge.rootPort})`);
    }
  }
  out.push(timers, '');
  out.push(`  Bridge ID  Priority    ${bridgePriority}  (priority ${bridgePriority - vlan} sys-id-ext ${vlan})`, `             Address     ${formatMacCisco(bridgeMac)}`, timers);
  out.push(`             Aging Time  ${Math.round(v.sim.state.options.macAgingMs / 1000)} sec`, '');
  out.push('Interface           Role Sts Cost      Prio.Nbr Type', '------------------- ---- --- --------- -------- --------------------------------');
  for (const ifc of sortedInterfaces(v.model, dev.config)) {
    const port = dev.runtime.ports[ifc.name];
    const view = port?.stp?.[vlan];
    if (!port || !view) continue;
    const type = `${port.negotiatedDuplex === 'half' ? 'Shr' : 'P2p'}${ifc.stp?.portfast ? ' Edge' : ''}`;
    out.push(`${padEnd(shortInterfaceName(ifc.name), 19)} ${ROLE[view.role]} ${STATE[view.state]} ${padEnd(view.cost ?? 0, 9)} ${padEnd(view.portId ?? '128.0', 8)} ${type}`);
  }
  return out;
}

export function spanningTree(v: View, vlan?: number): string {
  const instances = Object.keys(v.device.runtime.stp).map(Number).sort((a, b) => a - b);
  if (vlan !== undefined) {
    if (!instances.includes(vlan)) return `Spanning tree instance(s) for vlan ${vlan} does not exist.`;
    return ['', ...stpVlanBlock(v, vlan), ''].join('\n');
  }
  if (instances.length === 0) return 'No spanning tree instance exists.';
  const out: string[] = [];
  for (const id of instances) out.push('', ...stpVlanBlock(v, id), '');
  return out.join('\n');
}

// ───────────────────────── port security ─────────────────────────

const ACTION = { shutdown: 'Shutdown', restrict: 'Restrict', protect: 'Protect' } as const;

function securePorts(v: View): InterfaceConfig[] {
  return sortedInterfaces(v.model, v.device.config).filter((i) => i.switchport?.portSecurity?.enabled);
}

function secureAddresses(v: View, ifc: InterfaceConfig): { mac: string; type: string }[] {
  const ps = ifc.switchport!.portSecurity!;
  const rt = v.device.runtime.ports[ifc.name];
  return [
    ...ps.macs.map((m) => ({ mac: m.toLowerCase(), type: ps.sticky ? 'SecureSticky' : 'SecureConfigured' })),
    ...(rt?.secureMacs ?? []).map((m) => ({ mac: m, type: 'SecureDynamic' })),
  ];
}

const TOTALS = ['Total Addresses in System (excluding one mac per port)     : ', 'Max Addresses limit in System (excluding one mac per port) : 4096'];

function totalExcludingOne(v: View): number {
  return securePorts(v).reduce((sum, i) => sum + Math.max(0, secureAddresses(v, i).length - 1), 0);
}

export function portSecuritySummary(v: View): string {
  const rule = '-'.repeat(75);
  const out = ['Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action', '                (Count)       (Count)          (Count)', rule];
  for (const ifc of securePorts(v)) {
    const ps = ifc.switchport!.portSecurity!;
    const rt = v.device.runtime.ports[ifc.name];
    out.push(`${padStart(shortInterfaceName(ifc.name), 11)} ${padStart(ps.maximum, 14)} ${padStart(secureAddresses(v, ifc).length, 12)} ${padStart(rt?.securityViolations ?? 0, 18)} ${padStart(ACTION[ps.violation], 16)}`);
  }
  out.push(rule, `${TOTALS[0]}${totalExcludingOne(v)}`, TOTALS[1]!);
  return out.join('\n');
}

export function portSecurityInterface(v: View, name: string): string {
  const ifc = v.device.config.interfaces.find((i) => i.name === name);
  const sp = ifc?.switchport;
  const ps = sp?.portSecurity;
  const rt = v.device.runtime.ports[name];
  const addresses = ifc && ps ? secureAddresses(v, ifc) : [];
  const status = !ps?.enabled ? 'Secure-down' : rt?.errDisabled ? 'Secure-shutdown' : rt?.linkUp ? 'Secure-up' : 'Secure-down';
  const last = addresses[addresses.length - 1];
  const vlan = sp ? (sp.mode === 'access' ? sp.accessVlan : sp.trunkNativeVlan) : 0;
  return [
    `Port Security              : ${ps?.enabled ? 'Enabled' : 'Disabled'}`,
    `Port Status                : ${status}`,
    `Violation Mode             : ${ACTION[ps?.violation ?? 'shutdown']}`,
    'Aging Time                 : 0 mins',
    'Aging Type                 : Absolute',
    'SecureStatic Address Aging : Disabled',
    `Maximum MAC Addresses      : ${ps?.maximum ?? 1}`,
    `Total MAC Addresses        : ${addresses.length}`,
    `Configured MAC Addresses   : ${ps && !ps.sticky ? ps.macs.length : 0}`,
    `Sticky MAC Addresses       : ${ps?.sticky ? ps.macs.length : 0}`,
    `Last Source Address:Vlan   : ${last ? `${formatMacCisco(last.mac)}:${vlan}` : '0000.0000.0000:0'}`,
    `Security Violation Count   : ${rt?.securityViolations ?? 0}`,
  ].join('\n');
}

export function portSecurityAddress(v: View): string {
  const rule = '-'.repeat(77);
  const out = [
    '               Secure Mac Address Table',
    rule,
    'Vlan    Mac Address       Type                          Ports   Remaining Age',
    '                                                                   (mins)',
    '----    -----------       ----                          -----   -------------',
  ];
  for (const ifc of securePorts(v)) {
    const sp = ifc.switchport!;
    const vlan = sp.mode === 'access' ? sp.accessVlan : sp.trunkNativeVlan;
    for (const a of secureAddresses(v, ifc)) out.push(`${padStart(vlan, 4)}    ${formatMacCisco(a.mac)}    ${padEnd(a.type, 30)}${padEnd(shortInterfaceName(ifc.name), 8)}     -`);
  }
  out.push(rule, `${TOTALS[0]}${totalExcludingOne(v)}`, TOTALS[1]!);
  return out.join('\n');
}
