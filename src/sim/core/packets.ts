/**
 * Wire formats used inside the kernel (plain JSON-like data, treated as immutable: "rewriting" means copying)
 * and the builder of the human-oriented `FrameSummary` that events carry.
 */
import { parseIpv4 } from '@/lib/ipv4';
import type { FrameSummary, ProtocolLabel } from '../api';
import type { DeviceId } from '../types';

export const ZERO_MAC = '00:00:00:00:00:00';

export interface ArpPacket {
  op: 'request' | 'reply';
  senderMac: string;
  senderIp: string;
  targetMac: string;
  targetIp: string;
}

export type IcmpType = 'echo-request' | 'echo-reply' | 'dest-unreachable' | 'time-exceeded';
export type IcmpUnreachableCode = 'net' | 'host' | 'protocol' | 'port' | 'admin-prohibited';

/** What an ICMP error quotes from the offending packet: enough to find the socket that sent it. */
export interface IcmpOriginal {
  src: string;
  dst: string;
  protocol: IpProtocol;
  ident: number;
  icmpId?: number;
  icmpSeq?: number;
  srcPort?: number;
  dstPort?: number;
}

export interface IcmpMessage {
  kind: 'icmp';
  type: IcmpType;
  /** Only for 'dest-unreachable'. */
  code?: IcmpUnreachableCode;
  id?: number;
  seq?: number;
  /** Echo payload length. */
  dataBytes?: number;
  /** Only for errors. */
  original?: IcmpOriginal;
}

/** Application payload riding on UDP/TCP (or directly on IP for protocols such as OSPF). */
export interface AppPayload {
  /** Label for analyzers and animations: 'DHCP', 'DNS', 'HTTP'… Defaults to the transport name. */
  app?: ProtocolLabel;
  /** One-line summary: "DHCP Discover", "GET / HTTP/1.1". */
  info?: string;
  /** Structured content; modules define its shape. Must be JSON-like. */
  data?: unknown;
  /** Payload length in bytes (for sizes and counters). */
  sizeBytes?: number;
  /** Extra fields shown in the layer-7 section of the PDU inspector. */
  fields?: Record<string, string>;
}

export interface UdpDatagram extends AppPayload {
  kind: 'udp';
  srcPort: number;
  dstPort: number;
}

export interface TcpFlags {
  syn?: boolean;
  ack?: boolean;
  fin?: boolean;
  rst?: boolean;
  psh?: boolean;
}

export interface TcpSegment extends AppPayload {
  kind: 'tcp';
  srcPort: number;
  dstPort: number;
  flags: TcpFlags;
  seq: number;
  ack: number;
}

/** Payload of IP protocols the kernel does not interpret itself (e.g. OSPF, protocol 89). */
export interface RawPayload extends AppPayload {
  kind: 'raw';
}

export type IpProtocol = 'icmp' | 'tcp' | 'udp' | 'ospf';
export type IpPayload = IcmpMessage | UdpDatagram | TcpSegment | RawPayload;

export interface Ipv4Packet {
  src: string;
  dst: string;
  ttl: number;
  protocol: IpProtocol;
  /** IP identification field. */
  ident: number;
  payload: IpPayload;
  /** Simulation metadata (not on the wire): device that generated the packet. Survives NAT rewrites. */
  originDevice?: DeviceId;
  /** Simulation metadata: periodic control-plane chatter, ignored by `hasPendingTraffic()`. */
  background?: boolean;
}

export interface EthFrame {
  /** Unique per transmitted copy (assigned when the frame is put on a wire). */
  id: number;
  traceId: number;
  srcMac: string;
  dstMac: string;
  /** 802.1Q tag on the wire, if any. */
  vlan?: number;
  ethertype: 'arp' | 'ipv4';
  arp?: ArpPacket;
  ip?: Ipv4Packet;
  /** Switches crossed since a host/router emitted this frame (loop containment budget). */
  hops: number;
  background?: boolean;
}

const PROTOCOL_NUMBER: Record<IpProtocol, number> = { icmp: 1, tcp: 6, udp: 17, ospf: 89 };
const WELL_KNOWN_TCP: Record<number, ProtocolLabel> = { 22: 'SSH', 23: 'TELNET', 80: 'HTTP', 8080: 'HTTP' };

export function ipPayloadSize(p: IpPayload): number {
  switch (p.kind) {
    case 'icmp':
      return p.type === 'echo-request' || p.type === 'echo-reply' ? 8 + (p.dataBytes ?? 56) : 8 + 28;
    case 'udp':
      return 8 + (p.sizeBytes ?? 0);
    case 'tcp':
      return 20 + (p.sizeBytes ?? 0);
    case 'raw':
      return p.sizeBytes ?? 0;
  }
}

export function ipPacketSize(pkt: Ipv4Packet): number {
  return 20 + ipPayloadSize(pkt.payload);
}

/** Frame length as an analyzer shows it (no FCS), padded to the Ethernet minimum. */
export function frameSize(frame: EthFrame): number {
  const payload = frame.ethertype === 'arp' ? 28 : frame.ip ? ipPacketSize(frame.ip) : 0;
  return Math.max(60, 14 + (frame.vlan !== undefined ? 4 : 0) + payload);
}

export function tcpFlagsText(f: TcpFlags): string {
  const out: string[] = [];
  if (f.syn) out.push('SYN');
  if (f.fin) out.push('FIN');
  if (f.rst) out.push('RST');
  if (f.psh) out.push('PSH');
  if (f.ack) out.push('ACK');
  return out.join(', ');
}

const UNREACHABLE_TEXT: Record<IcmpUnreachableCode, string> = {
  net: 'Destination unreachable (Network unreachable)',
  host: 'Destination unreachable (Host unreachable)',
  protocol: 'Destination unreachable (Protocol unreachable)',
  port: 'Destination unreachable (Port unreachable)',
  'admin-prohibited': 'Destination unreachable (Communication administratively filtered)',
};
const UNREACHABLE_CODE: Record<IcmpUnreachableCode, number> = { net: 0, host: 1, protocol: 2, port: 3, 'admin-prohibited': 13 };

function icmpInfo(m: IcmpMessage): string {
  switch (m.type) {
    case 'echo-request':
      return `Echo (ping) request id=${m.id ?? 0} seq=${m.seq ?? 0}`;
    case 'echo-reply':
      return `Echo (ping) reply id=${m.id ?? 0} seq=${m.seq ?? 0}`;
    case 'dest-unreachable':
      return UNREACHABLE_TEXT[m.code ?? 'host'];
    case 'time-exceeded':
      return 'Time-to-live exceeded (Time to live exceeded in transit)';
  }
}

/** Protocol label an analyzer would put in its "Protocol" column. */
export function frameProtocol(frame: EthFrame): ProtocolLabel {
  if (frame.ethertype === 'arp') return 'ARP';
  const p = frame.ip?.payload;
  if (!p) return 'UDP';
  if (p.kind === 'icmp') return 'ICMP';
  if (p.kind === 'udp') return p.app ?? 'UDP';
  if (p.kind === 'tcp') {
    if (p.app) return p.app;
    const carriesData = (p.sizeBytes ?? 0) > 0 || p.data !== undefined;
    if (!carriesData) return 'TCP';
    return WELL_KNOWN_TCP[p.dstPort] ?? WELL_KNOWN_TCP[p.srcPort] ?? 'TCP';
  }
  return p.app ?? (frame.ip?.protocol === 'ospf' ? 'OSPF' : 'UDP');
}

export function frameInfo(frame: EthFrame): string {
  if (frame.ethertype === 'arp' && frame.arp) {
    const a = frame.arp;
    return a.op === 'request' ? `Who has ${a.targetIp}? Tell ${a.senderIp}` : `${a.senderIp} is at ${a.senderMac}`;
  }
  const p = frame.ip?.payload;
  if (!p) return '';
  switch (p.kind) {
    case 'icmp':
      return icmpInfo(p);
    case 'udp':
      return p.info ?? `${p.srcPort} → ${p.dstPort} Len=${p.sizeBytes ?? 0}`;
    case 'tcp':
      return p.info ?? `${p.srcPort} → ${p.dstPort} [${tcpFlagsText(p.flags)}] Seq=${p.seq} Ack=${p.ack} Len=${p.sizeBytes ?? 0}`;
    case 'raw':
      return p.info ?? `IP protocol ${PROTOCOL_NUMBER[frame.ip!.protocol]}`;
  }
}

function stringifyData(data: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (data === undefined || data === null) return out;
  if (typeof data !== 'object') {
    out.Data = String(data);
    return out;
  }
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (value === undefined) continue;
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    out[key] = text.length > 200 ? `${text.slice(0, 197)}...` : text;
  }
  return out;
}

/** Builds the event payload for a frame: flat fields for drawing plus the per-layer breakdown for the inspector. */
export function summarizeFrame(frame: EthFrame): FrameSummary {
  const layers: FrameSummary['layers'] = [];
  const eth: Record<string, string> = {
    Destination: frame.dstMac,
    Source: frame.srcMac,
    Type: frame.ethertype === 'arp' ? 'ARP (0x0806)' : 'IPv4 (0x0800)',
  };
  if (frame.vlan !== undefined) eth['802.1Q VLAN ID'] = String(frame.vlan);
  layers.push({ layer: 2, title: frame.vlan !== undefined ? 'Ethernet II + 802.1Q' : 'Ethernet II', fields: eth });

  const summary: FrameSummary = {
    id: frame.id,
    traceId: frame.traceId,
    protocol: frameProtocol(frame),
    info: frameInfo(frame),
    srcMac: frame.srcMac,
    dstMac: frame.dstMac,
    sizeBytes: frameSize(frame),
    layers,
  };
  if (frame.vlan !== undefined) summary.vlan = frame.vlan;

  if (frame.ethertype === 'arp' && frame.arp) {
    const a = frame.arp;
    summary.srcIp = a.senderIp;
    summary.dstIp = a.targetIp;
    layers.push({
      layer: 2,
      title: 'ARP',
      fields: {
        Opcode: a.op === 'request' ? 'request (1)' : 'reply (2)',
        'Sender MAC': a.senderMac,
        'Sender IP': a.senderIp,
        'Target MAC': a.targetMac,
        'Target IP': a.targetIp,
      },
    });
    return summary;
  }

  const ip = frame.ip;
  if (!ip) return summary;
  summary.srcIp = ip.src;
  summary.dstIp = ip.dst;
  summary.ttl = ip.ttl;
  layers.push({
    layer: 3,
    title: 'IPv4',
    fields: {
      Source: ip.src,
      Destination: ip.dst,
      TTL: String(ip.ttl),
      Protocol: `${ip.protocol.toUpperCase()} (${PROTOCOL_NUMBER[ip.protocol]})`,
      Identification: String(ip.ident),
      'Total Length': String(ipPacketSize(ip)),
    },
  });
  const p = ip.payload;
  if (p.kind === 'icmp') {
    const fields: Record<string, string> = { Type: icmpInfo(p) };
    if (p.type === 'echo-request' || p.type === 'echo-reply') {
      fields.Identifier = String(p.id ?? 0);
      fields.Sequence = String(p.seq ?? 0);
      fields['Data length'] = String(p.dataBytes ?? 56);
    } else {
      if (p.type === 'dest-unreachable') fields.Code = String(UNREACHABLE_CODE[p.code ?? 'host']);
      if (p.original) fields['Original packet'] = `${p.original.src} → ${p.original.dst} (${p.original.protocol.toUpperCase()})`;
    }
    layers.push({ layer: 3, title: 'ICMP', fields });
    return summary;
  }
  if (p.kind === 'udp' || p.kind === 'tcp') {
    summary.srcPort = p.srcPort;
    summary.dstPort = p.dstPort;
    if (p.kind === 'udp') {
      layers.push({ layer: 4, title: 'UDP', fields: { 'Source Port': String(p.srcPort), 'Destination Port': String(p.dstPort), Length: String(8 + (p.sizeBytes ?? 0)) } });
    } else {
      layers.push({
        layer: 4,
        title: 'TCP',
        fields: {
          'Source Port': String(p.srcPort),
          'Destination Port': String(p.dstPort),
          Flags: tcpFlagsText(p.flags) || '(none)',
          Sequence: String(p.seq),
          Acknowledgment: String(p.ack),
          Length: String(p.sizeBytes ?? 0),
        },
      });
    }
  }
  if (p.app || p.data !== undefined || p.fields) {
    const label = p.kind === 'tcp' || p.kind === 'udp' || p.kind === 'raw' ? p.app : undefined;
    const carries = p.data !== undefined || p.fields !== undefined || (p.sizeBytes ?? 0) > 0;
    if (carries) {
      layers.push({
        layer: 7,
        title: label ?? 'Data',
        fields: { ...(p.info ? { Summary: p.info } : {}), ...stringifyData(p.data), ...(p.fields ?? {}) },
      });
    }
  }
  return summary;
}

/** Fields an ICMP error quotes from the packet that caused it. */
export function quoteOriginal(pkt: Ipv4Packet): IcmpOriginal {
  const o: IcmpOriginal = { src: pkt.src, dst: pkt.dst, protocol: pkt.protocol, ident: pkt.ident };
  const p = pkt.payload;
  if (p.kind === 'icmp') {
    if (p.id !== undefined) o.icmpId = p.id;
    if (p.seq !== undefined) o.icmpSeq = p.seq;
  } else if (p.kind === 'udp' || p.kind === 'tcp') {
    o.srcPort = p.srcPort;
    o.dstPort = p.dstPort;
  }
  return o;
}

export function isIcmpError(pkt: Ipv4Packet): boolean {
  return pkt.payload.kind === 'icmp' && (pkt.payload.type === 'dest-unreachable' || pkt.payload.type === 'time-exceeded');
}

export function isMulticastIp(ip: string): boolean {
  const n = parseIpv4(ip);
  return n !== null && n >>> 28 === 0xe;
}

export function isLoopbackIp(ip: string): boolean {
  const n = parseIpv4(ip);
  return n !== null && n >>> 24 === 127;
}

/** Ethernet group address for an IPv4 multicast group (01:00:5e + low 23 bits). */
export function multicastMac(ip: string): string {
  const n = parseIpv4(ip) ?? 0;
  const low = n & 0x7fffff;
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return `01:00:5e:${hex((low >>> 16) & 0x7f)}:${hex((low >>> 8) & 0xff)}:${hex(low & 0xff)}`;
}
