/**
 * running-config / startup-config text, generated from `DeviceConfig` in canonical IOS order.
 * Pure: the same function renders the live configuration and the NVRAM copy.
 */
import { formatMacCisco } from '@/lib/mac';
import { parentInterfaceName, sviVlanId } from '../../core/names';
import type { AclConfig, AclAddress, AclEntry, AclPortMatch, DeviceConfig, DeviceModel, InterfaceConfig, LineConfig } from '../../types';
import { encodeSecret5, encodeType7, formatVlanList, portName } from '../util';

export const IOS_VERSION = '15.4';

export function deviceClass(model: DeviceModel): 'router' | 'l2switch' | 'l3switch' {
  if (model.kind === 'router') return 'router';
  return model.layer3 ? 'l3switch' : 'l2switch';
}

export function defaultVlanName(id: number): string {
  return id === 1 ? 'default' : `VLAN${String(id).padStart(4, '0')}`;
}

/** Interfaces in the order IOS lists them in the configuration. */
export function sortedInterfaces(model: DeviceModel, config: DeviceConfig): InterfaceConfig[] {
  const portOrder = new Map(model.ports.map((p, i) => [p.name, i]));
  const key = (ifc: InterfaceConfig): [number, number, number] => {
    if (ifc.kind === 'loopback') return [0, Number(/\d+/.exec(ifc.name)?.[0] ?? 0), 0];
    if (ifc.kind === 'physical') return [1, portOrder.get(ifc.name) ?? 999, -1];
    if (ifc.kind === 'subinterface') {
      const parent = parentInterfaceName(ifc.name) ?? '';
      return [1, portOrder.get(parent) ?? 999, Number(ifc.name.slice(ifc.name.lastIndexOf('.') + 1))];
    }
    return [2, sviVlanId(ifc.name) ?? 0, 0];
  };
  return [...config.interfaces].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  });
}

function passwordText(plain: string, encrypt: boolean): string {
  return encrypt ? `7 ${encodeType7(plain)}` : plain;
}

// ───────────────────────── ACL lines ─────────────────────────

function aclAddress(a: AclAddress, extended: boolean): string {
  if ('any' in a) return 'any';
  if (a.wildcard === '0.0.0.0') return extended ? `host ${a.address}` : a.address;
  return `${a.address} ${a.wildcard}`;
}

function aclPorts(protocol: AclEntry['protocol'], match: AclPortMatch | undefined): string {
  if (!match || (protocol !== 'tcp' && protocol !== 'udp')) return '';
  return ` ${match.op} ${match.ports.map((p) => portName(protocol, p)).join(' ')}`;
}

/** "permit tcp any host 10.0.0.5 eq www" (no sequence number, no remark). */
export function aclEntryText(acl: AclConfig, e: AclEntry): string {
  if (acl.type === 'standard') return `${e.action} ${aclAddress(e.src, false)}`;
  return `${e.action} ${e.protocol} ${aclAddress(e.src, true)}${aclPorts(e.protocol, e.srcPort)} ${aclAddress(e.dst, true)}${aclPorts(e.protocol, e.dstPort)}${e.established ? ' established' : ''}`;
}

export function isNumberedAcl(name: string): boolean {
  return /^\d+$/.test(name);
}

// ───────────────────────── blocks ─────────────────────────

function interfaceBlock(model: DeviceModel, ifc: InterfaceConfig): string[] {
  const cls = deviceClass(model);
  const out: string[] = [`interface ${ifc.name}`];
  if (ifc.description) out.push(` description ${ifc.description}`);
  if (ifc.dot1q) out.push(` encapsulation dot1Q ${ifc.dot1q.vlan}${ifc.dot1q.native ? ' native' : ''}`);
  const sp = ifc.switchport;
  if (ifc.kind === 'physical' && cls === 'l3switch' && !sp) out.push(' no switchport');
  if (sp) {
    const ps = sp.portSecurity;
    if (sp.accessVlan !== 1) out.push(` switchport access vlan ${sp.accessVlan}`);
    if (cls === 'l3switch' && (sp.trunkEncapsulation === 'dot1q' || sp.mode === 'trunk')) out.push(' switchport trunk encapsulation dot1q');
    if (sp.trunkNativeVlan !== 1) out.push(` switchport trunk native vlan ${sp.trunkNativeVlan}`);
    if (sp.trunkAllowedVlans !== 'all') out.push(` switchport trunk allowed vlan ${sp.trunkAllowedVlans.length ? formatVlanList(sp.trunkAllowedVlans) : 'none'}`);
    if (sp.mode === 'trunk') out.push(' switchport mode trunk');
    else if (sp.modeExplicit || ps?.enabled) out.push(' switchport mode access');
    if (ps) {
      if (ps.maximum !== 1) out.push(` switchport port-security maximum ${ps.maximum}`);
      if (ps.enabled) out.push(' switchport port-security');
      if (ps.violation !== 'shutdown') out.push(` switchport port-security violation ${ps.violation}`);
      if (ps.sticky) out.push(' switchport port-security mac-address sticky');
      for (const mac of ps.macs) out.push(` switchport port-security mac-address ${ps.sticky ? 'sticky ' : ''}${formatMacCisco(mac)}`);
    }
  } else {
    if (ifc.dhcpClient) out.push(' ip address dhcp');
    else if (ifc.ipv4) out.push(` ip address ${ifc.ipv4.address} ${ifc.ipv4.mask}`);
    else out.push(' no ip address');
  }
  for (const helper of ifc.helperAddresses ?? []) out.push(` ip helper-address ${helper}`);
  if (ifc.aclIn) out.push(` ip access-group ${ifc.aclIn} in`);
  if (ifc.aclOut) out.push(` ip access-group ${ifc.aclOut} out`);
  if (ifc.natRole) out.push(` ip nat ${ifc.natRole}`);
  if (ifc.ospf?.cost !== undefined) out.push(` ip ospf cost ${ifc.ospf.cost}`);
  if (ifc.ospf?.priority !== undefined) out.push(` ip ospf priority ${ifc.ospf.priority}`);
  if (ifc.ospf?.helloInterval !== undefined) out.push(` ip ospf hello-interval ${ifc.ospf.helloInterval}`);
  if (ifc.ospf?.deadInterval !== undefined) out.push(` ip ospf dead-interval ${ifc.ospf.deadInterval}`);
  if (ifc.shutdown) out.push(' shutdown');
  if (ifc.kind === 'physical') {
    if (cls === 'router') {
      out.push(` duplex ${ifc.duplex}`);
      out.push(` speed ${ifc.speed}`);
    } else {
      if (ifc.speed !== 'auto') out.push(` speed ${ifc.speed}`);
      if (ifc.duplex !== 'auto') out.push(` duplex ${ifc.duplex}`);
    }
  }
  if (ifc.stp?.portfast) out.push(' spanning-tree portfast');
  if (ifc.stp?.bpduGuard) out.push(' spanning-tree bpduguard enable');
  if (ifc.stp?.cost !== undefined) out.push(` spanning-tree cost ${ifc.stp.cost}`);
  if (ifc.stp?.portPriority !== undefined) out.push(` spanning-tree port-priority ${ifc.stp.portPriority}`);
  return out;
}

function lineBlock(line: LineConfig, vty: boolean, encrypt: boolean): string[] {
  const out: string[] = [];
  if (line.execTimeout) out.push(` exec-timeout ${line.execTimeout.minutes} ${line.execTimeout.seconds}`);
  if (line.password !== undefined) out.push(` password ${passwordText(line.password, encrypt)}`);
  if (line.loggingSynchronous) out.push(' logging synchronous');
  if (line.login === 'local') out.push(' login local');
  else if (line.login === 'password') out.push(' login');
  else if (vty) out.push(' no login');
  if (vty) {
    const input = line.transportInput;
    const text = input.length === 0 ? 'none' : input.includes('ssh') && input.includes('telnet') ? 'all' : input[0]!;
    out.push(` transport input ${text}`);
  }
  return out;
}

function leaseText(seconds: number): string {
  if (seconds <= 0) return 'infinite';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (minutes > 0) return `${days} ${hours} ${minutes}`;
  if (hours > 0) return `${days} ${hours}`;
  return String(days);
}

/** The lines of one interface block, for `show running-config interface X`. */
export function renderInterface(model: DeviceModel, config: DeviceConfig, name: string): string[] {
  const ifc = config.interfaces.find((i) => i.name === name);
  return ifc ? interfaceBlock(model, ifc) : [];
}

/** Full configuration listing, from the first "!" to "end". */
export function renderConfig(model: DeviceModel, config: DeviceConfig): string {
  const cls = deviceClass(model);
  const ios = config.ios;
  const encrypt = ios?.servicePasswordEncryption ?? false;
  const out: string[] = [];
  const gap = (): void => {
    if (out[out.length - 1] !== '!') out.push('!');
  };

  out.push('!', `version ${IOS_VERSION}`, 'service timestamps debug datetime msec', 'service timestamps log datetime msec');
  out.push(`${encrypt ? '' : 'no '}service password-encryption`);
  if (!config.dhcpServer.enabled) out.push('no service dhcp');
  out.push('!', `hostname ${config.hostname}`, '!', 'boot-start-marker', 'boot-end-marker', '!');
  if (ios?.enableSecret !== undefined) out.push(`enable secret 5 ${encodeSecret5(ios.enableSecret)}`);
  if (ios?.enablePassword !== undefined) out.push(`enable password ${passwordText(ios.enablePassword, encrypt)}`);
  gap();

  for (const ex of config.dhcpServer.excluded) out.push(`ip dhcp excluded-address ${ex.start}${ex.end !== ex.start ? ` ${ex.end}` : ''}`);
  gap();
  for (const pool of config.dhcpServer.pools) {
    out.push(`ip dhcp pool ${pool.name}`);
    if (pool.network && pool.mask) out.push(` network ${pool.network} ${pool.mask}`);
    if (pool.defaultRouter) out.push(` default-router ${pool.defaultRouter}`);
    if (pool.dnsServers.length > 0) out.push(` dns-server ${pool.dnsServers.join(' ')}`);
    if (pool.domainName) out.push(` domain-name ${pool.domainName}`);
    if (pool.leaseSeconds !== 86400) out.push(` lease ${leaseText(pool.leaseSeconds)}`);
    out.push('!');
  }
  gap();

  if (cls === 'router' && !config.ipRouting) out.push('no ip routing');
  if (cls === 'l3switch' && config.ipRouting) out.push('ip routing');
  if (ios && !ios.domainLookup) out.push('no ip domain-lookup');
  if (ios?.domainName) out.push(`ip domain-name ${ios.domainName}`);
  for (const ns of config.nameServers) out.push(`ip name-server ${ns}`);
  for (const h of config.hosts) out.push(`ip host ${h.name} ${h.address}`);
  if (ios && !ios.cdpEnabled) out.push('no cdp run');
  gap();

  for (const u of ios?.users ?? []) {
    const priv = u.privilege !== 1 ? ` privilege ${u.privilege}` : '';
    if (u.passwordType === 'password') out.push(`username ${u.username}${priv} password ${encrypt ? `7 ${encodeType7(u.secret)}` : `0 ${u.secret}`}`);
    else out.push(`username ${u.username}${priv} secret 5 ${encodeSecret5(u.secret)}`);
  }
  gap();

  if (model.kind === 'switch') {
    out.push(`spanning-tree mode ${config.stp.mode}`, 'spanning-tree extend system-id');
    const disabled = config.stp.disabledVlans ?? (config.stp.enabled ? undefined : '1-4094');
    if (disabled) out.push(`no spanning-tree vlan ${disabled}`);
    const byPriority = new Map<number, number[]>();
    for (const [vlan, priority] of Object.entries(config.stp.priority)) {
      const list = byPriority.get(priority) ?? [];
      list.push(Number(vlan));
      byPriority.set(priority, list);
    }
    const groups = [...byPriority.entries()].sort((a, b) => Math.min(...a[1]) - Math.min(...b[1]));
    for (const [priority, vlans] of groups) out.push(`spanning-tree vlan ${formatVlanList(vlans)} priority ${priority}`);
    out.push('!');
    for (const vlan of [...config.vlans].sort((a, b) => a.id - b.id)) {
      if (vlan.id === 1) continue;
      out.push(`vlan ${vlan.id}`);
      if (vlan.name !== defaultVlanName(vlan.id)) out.push(` name ${vlan.name}`);
      out.push('!');
    }
  }
  if (ios?.sshVersion === 2) out.push('ip ssh version 2');
  gap();

  for (const ifc of sortedInterfaces(model, config)) {
    out.push(...interfaceBlock(model, ifc), '!');
  }

  const ospf = config.ospf;
  if (ospf) {
    out.push(`router ospf ${ospf.processId}`);
    if (ospf.routerId) out.push(` router-id ${ospf.routerId}`);
    if (ospf.passiveDefault) {
      out.push(' passive-interface default');
      for (const name of ospf.nonPassiveInterfaces ?? []) out.push(` no passive-interface ${name}`);
    } else {
      for (const name of ospf.passiveInterfaces) out.push(` passive-interface ${name}`);
    }
    if (ospf.redistributeStatic) out.push(' redistribute static subnets');
    for (const n of ospf.networks) out.push(` network ${n.address} ${n.wildcard} area ${n.area}`);
    if (ospf.defaultInformationOriginate) out.push(' default-information originate');
    out.push('!');
  }

  if (config.defaultGateway && cls !== 'router') out.push(`ip default-gateway ${config.defaultGateway}`);
  else if (config.defaultGateway && !config.ipRouting) out.push(`ip default-gateway ${config.defaultGateway}`);
  for (const pool of config.nat.pools) out.push(`ip nat pool ${pool.name} ${pool.start} ${pool.end} netmask ${pool.mask}`);
  for (const rule of config.nat.dynamicRules) {
    out.push(`ip nat inside source list ${rule.acl} ${rule.pool !== undefined ? `pool ${rule.pool}` : `interface ${rule.interface}`}${rule.overload ? ' overload' : ''}`);
  }
  for (const s of config.nat.staticEntries) out.push(`ip nat inside source static ${s.insideLocal} ${s.insideGlobal}`);
  for (const f of config.nat.portForwards) out.push(`ip nat inside source static ${f.protocol} ${f.insideLocal} ${f.localPort} ${f.insideGlobal} ${f.globalPort}`);
  for (const r of config.staticRoutes) {
    out.push(`ip route ${r.network} ${r.mask}${r.exitInterface ? ` ${r.exitInterface}` : ''}${r.nextHop ? ` ${r.nextHop}` : ''}${r.distance !== undefined && r.distance !== 1 ? ` ${r.distance}` : ''}`);
  }
  gap();

  const named = config.acls.filter((a) => !isNumberedAcl(a.name));
  const numbered = config.acls.filter((a) => isNumberedAcl(a.name)).sort((a, b) => Number(a.name) - Number(b.name));
  for (const acl of named) {
    out.push(`ip access-list ${acl.type} ${acl.name}`);
    for (const e of [...acl.entries].sort((a, b) => a.seq - b.seq)) {
      for (const remark of e.remark?.split('\n') ?? []) out.push(` remark ${remark}`);
      out.push(` ${aclEntryText(acl, e)}`);
    }
  }
  for (const acl of numbered) {
    for (const e of [...acl.entries].sort((a, b) => a.seq - b.seq)) {
      for (const remark of e.remark?.split('\n') ?? []) out.push(`access-list ${acl.name} remark ${remark}`);
      out.push(`access-list ${acl.name} ${aclEntryText(acl, e)}`);
    }
  }
  gap();

  if (ios?.bannerMotd !== undefined) out.push(`banner motd ^C${ios.bannerMotd}^C`, '!');
  if (ios) {
    out.push('line con 0', ...lineBlock(ios.lineConsole, false, encrypt));
    out.push('line vty 0 4', ...lineBlock(ios.lineVty, true, encrypt));
    if ((ios.vtyLast ?? 4) > 4) out.push(`line vty 5 ${ios.vtyLast}`, ...lineBlock(ios.lineVty, true, encrypt));
  }
  out.push('!', 'end');
  return out.join('\n');
}
