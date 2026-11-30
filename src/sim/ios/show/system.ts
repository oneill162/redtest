/** System-level show commands: version, clock, logging, ssh, hosts, CDP neighbours, users. */
import { parentInterfaceName } from '../../core/names';
import type { Device, DeviceModel } from '../../types';
import { activeLines, deviceClock, type LineSession } from '../registry';
import { formatClock, formatHms, formatLogStamp, formatUptime, padEnd, padStart } from '../util';
import { deviceClass, IOS_VERSION, sortedInterfaces } from './config';
import type { View } from './interfaces';

/** Generic (vendor-neutral) software banner shared by `show version`, CDP and the boot text. */
export function softwareBanner(model: DeviceModel): string {
  const image = model.id.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `RedLab Network OS Software, ${model.label} Software (${image}-UNIVERSAL-M), Version ${IOS_VERSION}(3), RELEASE SOFTWARE (fc1)`;
}

function interfaceCounts(model: DeviceModel): string[] {
  const count = (speed: number): number => model.ports.filter((p) => p.media !== 'console' && p.speedMbps === speed).length;
  const out: string[] = [];
  if (count(100) > 0) out.push(`${count(100)} FastEthernet interfaces`);
  if (count(1000) > 0) out.push(`${count(1000)} Gigabit Ethernet interfaces`);
  if (count(10000) > 0) out.push(`${count(10000)} Ten Gigabit Ethernet interfaces`);
  return out;
}

function serial(dev: Device): string {
  return `RL${dev.baseMac.replace(/:/g, '').slice(-8).toUpperCase()}`;
}

export function showVersion(v: View): string {
  const dev = v.device;
  const image = `flash:${v.model.id}-universal.${IOS_VERSION.replace('.', '')}-3.bin`;
  return [
    softwareBanner(v.model),
    'Technical Support: ask your lab instructor',
    'Compiled for the RedLab simulator',
    '',
    `ROM: System Bootstrap, Version ${IOS_VERSION}(1r), RELEASE SOFTWARE (fc1)`,
    '',
    `${dev.config.hostname} uptime is ${formatUptime(v.sim.now - dev.runtime.bootedAt)}`,
    'System returned to ROM by power-on',
    `System image file is "${image}"`,
    'Last reload type: Normal Reload',
    '',
    `RedLab ${v.model.label} (revision 1.0) with 491520K/32768K bytes of memory.`,
    `Processor board ID ${serial(dev)}`,
    ...interfaceCounts(v.model),
    '255K bytes of non-volatile configuration memory.',
    '250880K bytes of ATA System CompactFlash 0 (Read/Write)',
    '',
    `Base ethernet MAC Address       : ${dev.baseMac.toUpperCase()}`,
    `Model number                    : ${v.model.id}`,
    `System serial number            : ${serial(dev)}`,
    '',
    'Configuration register is 0x2102',
  ].join('\n');
}

export function bootText(model: DeviceModel): string {
  return [
    '',
    `System Bootstrap, Version ${IOS_VERSION}(1r), RELEASE SOFTWARE (fc1)`,
    'Initializing memory... done',
    `Loading "flash:${model.id}-universal.${IOS_VERSION.replace('.', '')}-3.bin"...`,
    '######################################################################## [OK]',
    '',
    softwareBanner(model),
    '',
    `RedLab ${model.label} (revision 1.0) with 491520K/32768K bytes of memory.`,
    ...interfaceCounts(model),
    '255K bytes of non-volatile configuration memory.',
    '',
    '',
    'Press RETURN to get started!',
    '',
  ].join('\n');
}

export function showClock(v: View): string {
  const clock = deviceClock(v.sim, v.device.id);
  return formatClock(clock.epochMs, clock.authoritative);
}

/** One syslog line as the console prints it: "*Mar  1 00:00:42.123: %LINK-3-UPDOWN: …". */
export function logLine(v: Pick<View, 'sim' | 'device'>, time: number, text: string): string {
  const clock = deviceClock(v.sim, v.device.id);
  return `${formatLogStamp(clock.epochMs - v.sim.now + time, clock.authoritative)}: ${text}`;
}

export function showLogging(v: View): string {
  const logs = v.device.runtime.logs;
  const n = logs.length;
  const out = [
    'Syslog logging: enabled (0 messages dropped, 0 messages rate-limited, 0 flushes, 0 overruns, xml disabled, filtering disabled)',
    '',
    'No Active Message Discriminator.',
    '',
    'No Inactive Message Discriminator.',
    '',
    `    Console logging: level debugging, ${n} messages logged, xml disabled,`,
    '                     filtering disabled',
    '    Monitor logging: level debugging, 0 messages logged, xml disabled,',
    '                     filtering disabled',
    `    Buffer logging:  level debugging, ${n} messages logged, xml disabled,`,
    '                    filtering disabled',
    '    Exception Logging: size (4096 bytes)',
    '    Count and timestamp logging messages: disabled',
    '    Persistent logging: disabled',
    '',
    'No active filter modules.',
    '',
    '    Trap logging: level informational, 0 message lines logged',
    '        Logging Source-Interface:       VRF Name:',
    '',
    'Log Buffer (8192 bytes):',
    '',
  ];
  for (const e of logs) out.push(logLine(v, e.time, `%${e.facility}-${e.severity}-${e.mnemonic}: ${e.message}`));
  return out.join('\n');
}

export function showIpSsh(v: View): string {
  const ios = v.device.config.ios;
  const ready = !!ios?.cryptoKeyBits && !!ios.domainName;
  const version = ios?.sshVersion === 2 ? '2.0' : '1.99';
  if (!ready) return [`SSH Disabled - version ${version}`, '%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).', 'Authentication timeout: 120 secs; Authentication retries: 3'].join('\n');
  return [`SSH Enabled - version ${version}`, 'Authentication timeout: 120 secs; Authentication retries: 3', 'Minimum expected Diffie Hellman key size : 1024 bits', `IOS Keys in SECSH format(ssh-rsa, base64 encoded): ${v.device.config.hostname}.${ios!.domainName}`].join('\n');
}

export function showHosts(v: View): string {
  const cfg = v.device.config;
  const ios = cfg.ios;
  const out = [ios?.domainName ? `Default domain is ${ios.domainName}` : 'Default domain is not set'];
  out.push(ios?.domainLookup === false ? 'Name/address lookup is disabled' : 'Name/address lookup uses domain service');
  out.push(cfg.nameServers.length ? `Name servers are ${cfg.nameServers.join(', ')}` : 'Name servers are 255.255.255.255');
  out.push('', 'Codes: UN - unknown, EX - expired, OK - OK, ?? - revalidate', '       temp - temporary, perm - permanent', '       NA - Not Applicable None - Not defined', '');
  out.push('Host                      Port  Flags      Age Type   Address(es)');
  for (const h of cfg.hosts) out.push(`${padEnd(h.name, 25)} None  (perm, OK)  0   IP    ${h.address}`);
  return out.join('\n');
}

// ───────────────────────── CDP ─────────────────────────

export interface CdpNeighbor {
  local: string;
  device: Device;
  model: DeviceModel;
  port: string;
}

/** Neighbours derived from the cabling: both ends speak CDP (IOS devices with `cdp run`) and the link is up. */
export function cdpNeighbors(v: View): CdpNeighbor[] {
  const dev = v.device;
  if (!dev.config.ios?.cdpEnabled) return [];
  const out: CdpNeighbor[] = [];
  for (const ifc of sortedInterfaces(v.model, dev.config)) {
    if (ifc.kind !== 'physical') continue;
    if (!dev.runtime.ports[ifc.name]?.linkUp) continue;
    const at = v.sim.getLinkAt({ deviceId: dev.id, port: ifc.name });
    if (!at || v.sim.linkStatus(at.link.id)?.up === false) continue;
    const peer = v.sim.getDevice(at.peer.deviceId);
    const model = peer ? v.sim.getModel(peer.modelId) : undefined;
    if (!peer || !model || !peer.powered || !peer.config.ios?.cdpEnabled) continue;
    out.push({ local: ifc.name, device: peer, model, port: at.peer.port });
  }
  return out;
}

function cdpPort(name: string): string {
  const m = /^([A-Za-z]+)(.*)$/.exec(name);
  return m ? `${m[1]!.slice(0, 3)} ${m[2]}` : name;
}

function capabilities(model: DeviceModel, long: boolean): string {
  const cls = deviceClass(model);
  if (cls === 'router') return long ? 'Router' : 'R';
  if (cls === 'l3switch') return long ? 'Router Switch IGMP' : 'R S I';
  return long ? 'Switch IGMP' : 'S I';
}

function holdtime(v: View): number {
  return 180 - (Math.floor(v.sim.now / 1000) % 60);
}

export function showCdpNeighbors(v: View): string {
  if (!v.device.config.ios?.cdpEnabled) return '% CDP is not enabled';
  const out = [
    'Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge',
    '                  S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone,',
    '                  D - Remote, C - CVTA, M - Two-port Mac Relay',
    '',
    'Device ID        Local Intrfce     Holdtme    Capability  Platform  Port ID',
  ];
  for (const n of cdpNeighbors(v)) {
    out.push(`${padEnd(n.device.config.hostname.slice(0, 16), 17)}${padEnd(cdpPort(n.local), 18)}${padEnd(holdtime(v), 11)}${padStart(capabilities(n.model, false), 9)}   ${padEnd(n.model.id.slice(0, 9), 10)}${cdpPort(n.port)}`);
  }
  return out.join('\n');
}

export function showCdpNeighborsDetail(v: View): string {
  if (!v.device.config.ios?.cdpEnabled) return '% CDP is not enabled';
  const out: string[] = [];
  for (const n of cdpNeighbors(v)) {
    const addresses = sortedInterfaces(n.model, n.device.config)
      .filter((i) => i.name === n.port || parentInterfaceName(i.name) === n.port || i.kind === 'svi')
      .map((i) => n.device.runtime.interfaces[i.name])
      .filter((rt) => rt?.ipv4 && rt.protocolUp)
      .map((rt) => rt!.ipv4!.address);
    const peerPort = n.device.runtime.ports[n.port];
    const native = n.device.config.interfaces.find((i) => i.name === n.port)?.switchport?.trunkNativeVlan;
    out.push('-------------------------', `Device ID: ${n.device.config.hostname}`, 'Entry address(es): ');
    if (addresses[0]) out.push(`  IP address: ${addresses[0]}`);
    out.push(
      `Platform: RedLab ${n.model.label},  Capabilities: ${capabilities(n.model, true)}`,
      `Interface: ${n.local},  Port ID (outgoing port): ${n.port}`,
      `Holdtime : ${holdtime(v)} sec`,
      '',
      'Version :',
      softwareBanner(n.model),
      '',
      'advertisement version: 2',
    );
    if (native !== undefined) out.push(`Native VLAN: ${native}`);
    out.push(`Duplex: ${peerPort?.negotiatedDuplex ?? 'full'}`, '');
  }
  return out.join('\n');
}

// ───────────────────────── users ─────────────────────────

export function showUsers(v: View, own: Pick<LineSession, 'type' | 'index'>): string {
  const offset = v.cls === 'router' ? 2 : 1;
  const out = ['    Line       User       Host(s)              Idle       Location'];
  const lines = activeLines(v.sim, v.device.id);
  if (!lines.some((l) => l.type === own.type && l.index === own.index)) lines.unshift({ type: own.type, index: own.index, lastInputAt: v.sim.now });
  for (const l of lines) {
    const mine = l.type === own.type && l.index === own.index;
    const tty = l.type === 'con' ? 0 : offset + l.index;
    out.push(`${mine ? '*' : ' '}${padStart(tty, 3)} ${padEnd(`${l.type} ${l.index}`, 10)}${padEnd(l.user ?? '', 11)}${padEnd('idle', 21)}${padEnd(formatHms(v.sim.now - l.lastInputAt), 11)}${l.from ?? ''}`.trimEnd());
  }
  out.push('', '  Interface    User               Mode         Idle     Peer Address');
  return out.join('\n');
}
