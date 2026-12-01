/** `show ip interface brief`, `show interfaces …`, `show protocols`: generated from config + runtime. */
import { formatMacCisco } from '@/lib/mac';
import { parentInterfaceName, shortInterfaceName, sviVlanId } from '../../core/names';
import type { Device, InterfaceConfig, PortSpec } from '../../types';
import type { Env } from '../types';
import { formatHms, formatVlanList, padEnd, padStart, prefixOf } from '../util';
import { defaultVlanName, sortedInterfaces } from './config';

export type View = Pick<Env, 'sim' | 'device' | 'model' | 'cls'>;

export interface IfState {
  status: 'up' | 'down' | 'administratively down';
  protocol: 'up' | 'down';
  errDisabled: boolean;
}

export function ifState(dev: Device, ifc: InterfaceConfig): IfState {
  const rt = dev.runtime.interfaces[ifc.name];
  const port = dev.runtime.ports[ifc.kind === 'subinterface' ? (parentInterfaceName(ifc.name) ?? '') : ifc.name];
  const errDisabled = !!port?.errDisabled && !ifc.shutdown;
  const status = errDisabled ? 'down' : !rt || rt.adminDown ? 'administratively down' : rt.linkUp ? 'up' : 'down';
  return { status: rt ? status : ifc.shutdown ? 'administratively down' : 'down', protocol: rt?.protocolUp ? 'up' : 'down', errDisabled };
}

/** Listing order of `show ip interface brief` / `show interfaces`: SVIs first on switches, loopbacks last. */
export function listedInterfaces(v: View): InterfaceConfig[] {
  const sorted = sortedInterfaces(v.model, v.device.config);
  const svi = sorted.filter((i) => i.kind === 'svi');
  const phys = sorted.filter((i) => i.kind === 'physical' || i.kind === 'subinterface');
  const loop = sorted.filter((i) => i.kind === 'loopback');
  return [...svi, ...phys, ...loop];
}

export function ipInterfaceBrief(v: View): string {
  const dev = v.device;
  const lines = ['Interface                  IP-Address      OK? Method Status                Protocol'];
  for (const ifc of listedInterfaces(v)) {
    const rt = dev.runtime.interfaces[ifc.name];
    const st = ifState(dev, ifc);
    const address = rt?.ipv4?.address ?? 'unassigned';
    let method = 'unset';
    if (rt?.ipv4) {
      const saved = dev.startupConfig?.interfaces.find((i) => i.name === ifc.name)?.ipv4;
      method = rt.ipv4Source === 'dhcp' ? 'DHCP' : saved && saved.address === rt.ipv4.address && saved.mask === rt.ipv4.mask ? 'NVRAM' : 'manual';
    } else if (ifc.dhcpClient) method = 'DHCP';
    lines.push(`${padEnd(ifc.name, 26)} ${padEnd(address, 15)} YES ${padEnd(method, 6)} ${padEnd(st.status, 21)} ${st.protocol}`);
  }
  return lines.join('\n');
}

function hardware(spec: PortSpec | undefined): string {
  if (!spec) return 'Ethernet';
  return spec.speedMbps >= 10000 ? 'Ten Gigabit Ethernet' : spec.speedMbps >= 1000 ? 'Gigabit Ethernet' : 'Fast Ethernet';
}

export function mediaType(spec: PortSpec | undefined): string {
  if (!spec) return 'unknown';
  if (spec.media === 'fiber') return spec.speedMbps >= 10000 ? '10GBase-SR' : '1000BaseSX';
  return spec.speedMbps >= 1000 ? '10/100/1000BaseTX' : '10/100BaseTX';
}

function ago(now: number, at: number): string {
  return at > 0 ? formatHms(now - at) : 'never';
}

function interfaceDetail(v: View, ifc: InterfaceConfig): string[] {
  const dev = v.device;
  const now = v.sim.now;
  const st = ifState(dev, ifc);
  const rt = dev.runtime.interfaces[ifc.name];
  const parent = ifc.kind === 'subinterface' ? parentInterfaceName(ifc.name) : undefined;
  const portName = parent ?? ifc.name;
  const port = dev.runtime.ports[portName];
  const spec = v.model.ports.find((p) => p.name === portName);
  const out: string[] = [];

  let suffix = '';
  if (ifc.switchport) suffix = st.errDisabled ? ' (err-disabled)' : st.status === 'administratively down' ? ' (disabled)' : st.status === 'up' ? ' (connected)' : ' (notconnect)';
  out.push(`${ifc.name} is ${st.status}, line protocol is ${st.protocol}${suffix}`);

  const mac = rt?.mac ?? port?.mac;
  if (ifc.kind === 'loopback') out.push('  Hardware is Loopback');
  else if (ifc.kind === 'svi') out.push(`  Hardware is EtherSVI, address is ${mac ? formatMacCisco(mac) : '0000.0000.0000'} (bia ${mac ? formatMacCisco(mac) : '0000.0000.0000'})`);
  else out.push(`  Hardware is ${hardware(spec)}, address is ${mac ? formatMacCisco(mac) : '0000.0000.0000'} (bia ${mac ? formatMacCisco(mac) : '0000.0000.0000'})`);
  if (ifc.description) out.push(`  Description: ${ifc.description}`);
  if (rt?.ipv4) out.push(`  Internet address is ${rt.ipv4.address}/${prefixOf(rt.ipv4.mask)}`);

  const speed = port?.negotiatedSpeedMbps ?? spec?.speedMbps ?? 1000;
  if (ifc.kind === 'loopback') out.push('  MTU 1514 bytes, BW 8000000 Kbit/sec, DLY 5000 usec,');
  else out.push(`  MTU 1500 bytes, BW ${speed * 1000} Kbit/sec, DLY ${speed >= 1000 ? 10 : speed >= 100 ? 100 : 1000} usec,`);
  out.push('     reliability 255/255, txload 1/255, rxload 1/255');
  if (ifc.kind === 'loopback') out.push('  Encapsulation LOOPBACK, loopback not set');
  else if (ifc.kind === 'subinterface') out.push(ifc.dot1q ? `  Encapsulation 802.1Q Virtual LAN, Vlan ID  ${ifc.dot1q.vlan}.` : '  Encapsulation ARPA, loopback not set');
  else out.push('  Encapsulation ARPA, loopback not set');
  // Subinterfaces list the ARP line before the keepalive and have no counters of their own.
  if (ifc.kind === 'subinterface') {
    out.push('  ARP type: ARPA, ARP Timeout 04:00:00', '  Keepalive set (10 sec)', '  Last clearing of "show interface" counters never');
    return out;
  }
  if (ifc.kind !== 'svi') out.push('  Keepalive set (10 sec)');

  if (ifc.kind === 'physical') {
    const up = !!port?.linkUp;
    const duplex = up ? (port?.negotiatedDuplex === 'half' ? 'Half' : 'Full') : ifc.duplex === 'auto' ? 'Auto' : ifc.duplex === 'half' ? 'Half' : 'Full';
    const rate = up ? `${speed}` : ifc.speed === 'auto' ? 'Auto' : `${ifc.speed}`;
    if (v.cls === 'router') out.push(`  ${duplex} Duplex, ${rate === 'Auto' ? 'Auto Speed' : `${rate}Mbps`}, media type is ${spec?.media === 'fiber' ? 'SFP' : 'RJ45'}`);
    else out.push(`  ${duplex}-duplex, ${rate === 'Auto' ? 'Auto-speed' : `${rate}Mb/s`}, media type is ${mediaType(spec)}`);
  }
  if (ifc.kind !== 'loopback') out.push('  ARP type: ARPA, ARP Timeout 04:00:00');
  const c = port?.counters ?? { rxFrames: 0, txFrames: 0, rxBytes: 0, txBytes: 0, drops: 0, errors: 0 };
  out.push(`  Last input ${ago(now, port?.lastRxAt ?? 0)}, output ${ago(now, port?.lastTxAt ?? 0)}, output hang never`);
  out.push('  Last clearing of "show interface" counters never');
  out.push(`  Input queue: 0/75/${c.drops}/0 (size/max/drops/flushes); Total output drops: 0`);
  out.push('  Queueing strategy: fifo');
  out.push('  Output queue: 0/40 (size/max)');
  out.push('  5 minute input rate 0 bits/sec, 0 packets/sec');
  out.push('  5 minute output rate 0 bits/sec, 0 packets/sec');
  out.push(`     ${c.rxFrames} packets input, ${c.rxBytes} bytes, 0 no buffer`);
  out.push('     Received 0 broadcasts (0 IP multicasts)');
  out.push('     0 runts, 0 giants, 0 throttles');
  out.push(`     ${c.errors} input errors, ${c.errors} CRC, 0 frame, 0 overrun, 0 ignored`);
  out.push('     0 watchdog, 0 multicast, 0 pause input');
  out.push(`     ${c.txFrames} packets output, ${c.txBytes} bytes, 0 underruns`);
  out.push(`     0 output errors, ${port?.duplexMismatch ? c.errors : 0} collisions, 1 interface resets`);
  out.push('     0 unknown protocol drops');
  out.push(`     0 babbles, ${port?.duplexMismatch ? c.errors : 0} late collision, 0 deferred`);
  out.push('     0 lost carrier, 0 no carrier, 0 pause output');
  out.push('     0 output buffer failures, 0 output buffers swapped out');
  return out;
}

export function showInterfaces(v: View, name?: string): string {
  const list = listedInterfaces(v).filter((i) => !name || i.name === name);
  return list.flatMap((i) => interfaceDetail(v, i)).join('\n');
}

function physicalSwitchports(v: View): InterfaceConfig[] {
  return sortedInterfaces(v.model, v.device.config).filter((i) => i.kind === 'physical');
}

/** True when the port is carrying a trunk right now. */
export function isTrunking(dev: Device, ifc: InterfaceConfig): boolean {
  return ifc.switchport?.mode === 'trunk' && !!dev.runtime.ports[ifc.name]?.linkUp;
}

export function interfacesStatus(v: View): string {
  const dev = v.device;
  const lines = ['Port      Name               Status       Vlan       Duplex  Speed Type'];
  for (const ifc of physicalSwitchports(v)) {
    const port = dev.runtime.ports[ifc.name];
    const spec = v.model.ports.find((p) => p.name === ifc.name);
    const up = !!port?.linkUp;
    const status = port?.errDisabled && !ifc.shutdown ? 'err-disabled' : ifc.shutdown ? 'disabled' : up ? 'connected' : 'notconnect';
    const vlan = !ifc.switchport ? 'routed' : isTrunking(dev, ifc) ? 'trunk' : String(ifc.switchport.accessVlan);
    const duplex = up ? `${ifc.duplex === 'auto' ? 'a-' : ''}${port?.negotiatedDuplex ?? 'full'}` : ifc.duplex;
    const speed = up ? `${ifc.speed === 'auto' ? 'a-' : ''}${port?.negotiatedSpeedMbps ?? spec?.speedMbps ?? ''}` : String(ifc.speed);
    lines.push(
      `${padEnd(shortInterfaceName(ifc.name), 9)} ${padEnd((ifc.description ?? '').slice(0, 18), 18)} ${padEnd(status, 12)} ${padEnd(vlan, 10)} ${padStart(duplex, 6)} ${padStart(speed, 6)} ${mediaType(spec)}`,
    );
  }
  return lines.join('\n');
}

export function interfacesDescription(v: View): string {
  const lines = ['Interface                      Status         Protocol Description'];
  for (const ifc of listedInterfaces(v)) {
    const st = ifState(v.device, ifc);
    const status = st.status === 'administratively down' ? 'admin down' : st.status;
    lines.push(`${padEnd(shortInterfaceName(ifc.name), 30)} ${padEnd(status, 14)} ${padEnd(st.protocol, 8)} ${ifc.description ?? ''}`.trimEnd());
  }
  return lines.join('\n');
}

function existingVlans(dev: Device): number[] {
  return dev.config.vlans.map((x) => x.id).sort((a, b) => a - b);
}

export function interfacesTrunk(v: View): string {
  const dev = v.device;
  const trunks = physicalSwitchports(v).filter((i) => isTrunking(dev, i));
  if (trunks.length === 0) return '';
  const short = (i: InterfaceConfig): string => padEnd(shortInterfaceName(i.name), 11);
  const allowed = (i: InterfaceConfig): number[] | 'all' => i.switchport!.trunkAllowedVlans;
  const active = (i: InterfaceConfig): number[] => {
    const a = allowed(i);
    return existingVlans(dev).filter((id) => a === 'all' || a.includes(id));
  };
  const forwarding = (i: InterfaceConfig): number[] => {
    const stp = dev.runtime.ports[i.name]?.stp;
    return active(i).filter((id) => !dev.config.stp.enabled || stp?.[id]?.state === 'forwarding');
  };
  const list = (ids: number[]): string => (ids.length ? formatVlanList(ids) : 'none');
  const out: string[] = ['Port        Mode             Encapsulation  Status        Native vlan'];
  for (const i of trunks) out.push(`${short(i)} ${padEnd('on', 16)} ${padEnd('802.1q', 14)} ${padEnd('trunking', 13)} ${i.switchport!.trunkNativeVlan}`);
  out.push('', 'Port        Vlans allowed on trunk');
  for (const i of trunks) {
    const a = allowed(i);
    out.push(`${short(i)} ${a === 'all' ? '1-4094' : list(a)}`);
  }
  out.push('', 'Port        Vlans allowed and active in management domain');
  for (const i of trunks) out.push(`${short(i)} ${list(active(i))}`);
  out.push('', 'Port        Vlans in spanning tree forwarding state and not pruned');
  for (const i of trunks) out.push(`${short(i)} ${list(forwarding(i))}`);
  return out.join('\n');
}

function vlanLabel(dev: Device, id: number): string {
  const vlan = dev.config.vlans.find((x) => x.id === id);
  return vlan ? `${id} (${vlan.name})` : `${id} (Inactive)`;
}

function switchportDetail(v: View, ifc: InterfaceConfig): string[] {
  const dev = v.device;
  const sp = ifc.switchport;
  const out = [`Name: ${shortInterfaceName(ifc.name)}`];
  if (!sp) {
    out.push('Switchport: Disabled');
    return out;
  }
  const up = !!dev.runtime.ports[ifc.name]?.linkUp;
  const admin = sp.mode === 'trunk' ? 'trunk' : sp.modeExplicit || sp.portSecurity ? 'static access' : 'dynamic auto';
  const oper = !up ? 'down' : sp.mode === 'trunk' ? 'trunk' : 'static access';
  const allowed = sp.trunkAllowedVlans;
  out.push(
    'Switchport: Enabled',
    `Administrative Mode: ${admin}`,
    `Operational Mode: ${oper}`,
    `Administrative Trunking Encapsulation: ${v.cls === 'l3switch' && sp.trunkEncapsulation !== 'dot1q' && sp.mode !== 'trunk' ? 'negotiate' : 'dot1q'}`,
    `Operational Trunking Encapsulation: ${up && sp.mode === 'trunk' ? 'dot1q' : 'native'}`,
    `Negotiation of Trunking: ${admin === 'dynamic auto' ? 'On' : 'Off'}`,
    `Access Mode VLAN: ${vlanLabel(dev, sp.accessVlan)}`,
    `Trunking Native Mode VLAN: ${vlanLabel(dev, sp.trunkNativeVlan)}`,
    'Administrative Native VLAN tagging: enabled',
    'Voice VLAN: none',
    'Administrative private-vlan host-association: none',
    'Administrative private-vlan mapping: none',
    'Administrative private-vlan trunk native VLAN: none',
    'Administrative private-vlan trunk Native VLAN tagging: enabled',
    'Administrative private-vlan trunk encapsulation: dot1q',
    'Administrative private-vlan trunk normal VLANs: none',
    'Administrative private-vlan trunk associations: none',
    'Administrative private-vlan trunk mappings: none',
    'Operational private-vlan: none',
    `Trunking VLANs Enabled: ${allowed === 'all' ? 'ALL' : allowed.length ? formatVlanList(allowed) : 'NONE'}`,
    'Pruning VLANs Enabled: 2-1001',
    'Capture Mode Disabled',
    'Capture VLANs Allowed: ALL',
    '',
    'Protected: false',
    'Unknown unicast blocked: disabled',
    'Unknown multicast blocked: disabled',
    'Appliance trust: none',
  );
  return out;
}

export function interfacesSwitchport(v: View, name?: string): string {
  const list = physicalSwitchports(v).filter((i) => !name || i.name === name);
  return list.map((i) => switchportDetail(v, i).join('\n')).join('\n\n');
}

export function showProtocols(v: View): string {
  const out = ['Global values:', `  Internet Protocol routing is ${v.device.config.ipRouting ? 'enabled' : 'disabled'}`];
  for (const ifc of listedInterfaces(v)) {
    const st = ifState(v.device, ifc);
    out.push(`${ifc.name} is ${st.status}, line protocol is ${st.protocol}`);
    const ip = v.device.runtime.interfaces[ifc.name]?.ipv4;
    if (ip) out.push(`  Internet address is ${ip.address}/${prefixOf(ip.mask)}`);
  }
  return out.join('\n');
}

// ───────────────────────── VLANs ─────────────────────────

export function showVlan(v: View, brief: boolean): string {
  const dev = v.device;
  const ports = physicalSwitchports(v).filter((i) => i.switchport && !isTrunking(dev, i));
  const out = ['', 'VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
  const vlans = [...dev.config.vlans].sort((a, b) => a.id - b.id);
  for (const vlan of vlans) {
    const members = ports.filter((i) => i.switchport!.accessVlan === vlan.id).map((i) => shortInterfaceName(i.name));
    const head = `${padEnd(vlan.id, 4)} ${padEnd(vlan.name.slice(0, 32), 32)} ${padEnd('active', 9)} `;
    if (members.length === 0) out.push(head.trimEnd());
    for (let i = 0; i < members.length; i += 4) out.push(`${i === 0 ? head : ' '.repeat(48)}${members.slice(i, i + 4).join(', ')}`);
  }
  out.push('1002 fddi-default                     act/unsup', '1003 token-ring-default               act/unsup', '1004 fddinet-default                  act/unsup', '1005 trnet-default                    act/unsup');
  if (brief) return out.join('\n');
  out.push('', 'VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2', '---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------');
  for (const vlan of vlans) out.push(`${padEnd(vlan.id, 4)} enet  ${padEnd(100000 + vlan.id, 10)} 1500  -      -      -        -    -        0      0`);
  out.push(
    '1002 fddi  101002     1500  -      -      -        -    -        0      0',
    '1003 tr    101003     1500  -      -      -        -    -        0      0',
    '1004 fdnet 101004     1500  -      -      -        ieee -        0      0',
    '1005 trnet 101005     1500  -      -      -        ibm  -        0      0',
    '',
    'Remote SPAN VLANs',
    '------------------------------------------------------------------------------',
    '',
    '',
    'Primary Secondary Type              Ports',
    '------- --------- ----------------- ------------------------------------------',
  );
  return out.join('\n');
}

export { defaultVlanName, sviVlanId };
