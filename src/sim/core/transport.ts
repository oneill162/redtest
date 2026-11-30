/**
 * Layer 4: UDP sockets and a deliberately small TCP (three-way handshake, one request/response exchange or a
 * server greeting, FIN; RST for closed ports; retransmission of SYN and of the request so lossy links are slow
 * instead of broken).
 */
import type { ListeningPort, ProtocolLabel } from '../api';
import type { Device, DeviceId } from '../types';
import type { TcpListenerSpec, UdpHandler } from './hooks';
import type { Kernel } from './kernel';
import { ipSend, sendIcmpError, type L3If } from './l3';
import { ZERO_MAC, type AppPayload, type EthFrame, type IcmpOriginal, type IcmpType, type IcmpUnreachableCode, type Ipv4Packet, type TcpFlags, type TcpSegment } from './packets';

export const EPHEMERAL_PORT_MIN = 49152;
export const EPHEMERAL_PORT_MAX = 65535;
export const TCP_RETRANSMIT_MS = 1000;
const TCP_SERVER_IDLE_MS = 30_000;

/** An ICMP error (or an equivalent local failure) reported to the socket that sent the offending packet. */
export interface SocketError {
  type: IcmpType;
  code?: IcmpUnreachableCode;
  /** Address that reported the problem. */
  from: string;
  original: IcmpOriginal;
}

export interface IcmpWaiter {
  onReply(seq: number, from: string, ttl: number): void;
  onError(seq: number, err: SocketError): void;
}

export interface UdpSocket {
  port: number;
  name: string;
  /** Set for listeners registered by a module (dropped and re-registered on every reconcile). */
  module?: string;
  handler: UdpHandler;
  onError?: (err: SocketError) => void;
  acceptAny?: boolean;
}

export interface TcpClient {
  remoteIp: string;
  remotePort: number;
  onSegment(packet: Ipv4Packet, seg: TcpSegment): void;
  onError(err: SocketError): void;
}

export interface TcpServerConn {
  state: 'syn-rcvd' | 'established' | 'last-ack';
  greeted: boolean;
  /** Cached answer (null = handler stayed silent) so a retransmitted request gets the same response. */
  response?: AppPayload | null;
  sndNxt: number;
  rcvNxt: number;
  cancelIdle?: () => void;
}

// ───────────────────────── ports ─────────────────────────

export function allocateEphemeralPort(k: Kernel, deviceId: DeviceId): number {
  const mem = k.memOf(deviceId);
  for (let i = 0; i <= EPHEMERAL_PORT_MAX - EPHEMERAL_PORT_MIN; i++) {
    const port = mem.nextEphemeral;
    mem.nextEphemeral = port >= EPHEMERAL_PORT_MAX ? EPHEMERAL_PORT_MIN : port + 1;
    if (!mem.udp.has(port) && !mem.tcpClients.has(port)) return port;
  }
  return EPHEMERAL_PORT_MIN;
}

export interface DerivedListener {
  port: number;
  name: string;
  app?: ProtocolLabel;
  banner?: string;
}

/** TCP ports that are open purely because of configuration (no module needed). */
export function derivedTcpListeners(dev: Device): DerivedListener[] {
  const out: DerivedListener[] = [];
  const add = (l: DerivedListener) => {
    if (l.port > 0 && l.port < 65536 && !out.some((o) => o.port === l.port)) out.push(l);
  };
  const cfg = dev.config;
  if (cfg.ios) {
    const input = cfg.ios.lineVty.transportInput;
    if (input.includes('ssh') && cfg.ios.cryptoKeyBits && cfg.ios.domainName) {
      add({ port: 22, name: 'ssh', app: 'SSH', banner: `SSH-${cfg.ios.sshVersion === 2 ? '2.0' : '1.99'}-RedLab_IOS` });
    }
    if (input.includes('telnet')) add({ port: 23, name: 'telnet', app: 'TELNET' });
  } else if (cfg.services.ssh.enabled) {
    add({ port: cfg.services.ssh.port, name: 'ssh', app: 'SSH', banner: 'SSH-2.0-OpenSSH_9.6' });
  }
  if (cfg.services.http.enabled) add({ port: cfg.services.http.port, name: 'http', app: 'HTTP' });
  for (const l of cfg.services.tcpListeners) {
    if (!l.enabled) continue;
    const d: DerivedListener = { port: l.port, name: l.name };
    if (l.banner !== undefined) d.banner = l.banner;
    add(d);
  }
  return out;
}

type Listener = DerivedListener & Pick<TcpListenerSpec, 'onRequest'>;

function findTcpListener(k: Kernel, dev: Device, port: number): Listener | undefined {
  const derived = derivedTcpListeners(dev).find((l) => l.port === port);
  const handler = k.memOf(dev.id).tcpHandlers.get(port);
  if (!derived && !handler) return undefined;
  const out: Listener = { port, name: handler?.spec.name ?? derived!.name };
  const app = handler?.spec.app ?? derived?.app;
  const banner = handler?.spec.banner ?? derived?.banner;
  if (app) out.app = app;
  if (banner !== undefined) out.banner = banner;
  if (handler?.spec.onRequest) out.onRequest = handler.spec.onRequest;
  return out;
}

export function listeningPorts(k: Kernel, dev: Device): ListeningPort[] {
  if (!dev.powered) return [];
  const out: ListeningPort[] = [];
  const mem = k.memOf(dev.id);
  for (const l of derivedTcpListeners(dev)) out.push({ protocol: 'tcp', port: l.port, name: l.name });
  for (const [port, h] of mem.tcpHandlers) if (!out.some((o) => o.protocol === 'tcp' && o.port === port)) out.push({ protocol: 'tcp', port, name: h.spec.name });
  for (const sock of mem.udp.values()) if (sock.module) out.push({ protocol: 'udp', port: sock.port, name: sock.name });
  for (const mod of k.modules) {
    for (const extra of mod.listeningPorts?.(k.ctx, dev) ?? []) {
      if (!out.some((o) => o.protocol === extra.protocol && o.port === extra.port)) out.push(extra);
    }
  }
  return out.sort((a, b) => (a.protocol === b.protocol ? a.port - b.port : a.protocol < b.protocol ? -1 : 1));
}

function pseudoFrame(packet: Ipv4Packet, traceId: number): EthFrame {
  return { id: 0, traceId, srcMac: ZERO_MAC, dstMac: ZERO_MAC, ethertype: 'ipv4', ip: packet, hops: 0 };
}

// ───────────────────────── UDP ─────────────────────────

export function udpInput(k: Kernel, dev: Device, iface: L3If | undefined, packet: Ipv4Packet, frame: EthFrame | undefined, broadcast: boolean, traceId: number): void {
  const d = packet.payload;
  if (d.kind !== 'udp') return;
  const sock = k.memOf(dev.id).udp.get(d.dstPort);
  if (!sock) {
    if (broadcast) return;
    k.drop(dev, iface?.port, 'port-closed', `UDP port ${d.dstPort} is closed`, frame ?? pseudoFrame(packet, traceId));
    sendIcmpError(k, dev, iface, packet, 'dest-unreachable', 'port', traceId);
    return;
  }
  sock.handler({ device: dev, packet, datagram: d, inInterface: iface?.name ?? 'lo', srcMac: frame?.srcMac, broadcast, traceId });
}

/** Opens a kernel-owned UDP socket on an ephemeral port (used by traceroute). */
export function openUdpSocket(k: Kernel, deviceId: DeviceId, handler: UdpHandler, onError: (err: SocketError) => void): { port: number; close(): void } {
  const mem = k.memOf(deviceId);
  const port = allocateEphemeralPort(k, deviceId);
  const sock: UdpSocket = { port, name: 'ephemeral', handler, onError };
  mem.udp.set(port, sock);
  return {
    port,
    close: () => {
      const current = k.memOf(deviceId).udp;
      if (current.get(port) === sock) current.delete(port);
    },
  };
}

// ───────────────────────── TCP: server side ─────────────────────────

function payloadOf(seg: TcpSegment): AppPayload {
  const p: AppPayload = {};
  if (seg.app) p.app = seg.app;
  if (seg.info !== undefined) p.info = seg.info;
  if (seg.data !== undefined) p.data = seg.data;
  if (seg.sizeBytes !== undefined) p.sizeBytes = seg.sizeBytes;
  if (seg.fields) p.fields = seg.fields;
  return p;
}

function carriesData(seg: TcpSegment): boolean {
  return seg.data !== undefined || (seg.sizeBytes ?? 0) > 0;
}

function tcpSend(k: Kernel, dev: Device, src: string | undefined, dst: string, srcPort: number, dstPort: number, flags: TcpFlags, seq: number, ack: number, payload: AppPayload | undefined, traceId: number) {
  const seg: TcpSegment = { kind: 'tcp', srcPort, dstPort, flags, seq, ack, ...(payload ?? {}) };
  return ipSend(k, dev, { src, dst, protocol: 'tcp', payload: seg }, { traceId });
}

export function tcpInput(k: Kernel, dev: Device, iface: L3If | undefined, packet: Ipv4Packet, frame: EthFrame | undefined, traceId: number): void {
  const seg = packet.payload;
  if (seg.kind !== 'tcp' || packet.dst === '255.255.255.255') return;
  const mem = k.memOf(dev.id);

  const client = mem.tcpClients.get(seg.dstPort);
  if (client && client.remoteIp === packet.src && client.remotePort === seg.srcPort) {
    client.onSegment(packet, seg);
    return;
  }

  const key = `${packet.src}|${seg.srcPort}|${seg.dstPort}`;
  let conn = mem.tcpServer.get(key);
  const reply = (flags: TcpFlags, seq: number, ack: number, payload?: AppPayload) =>
    tcpSend(k, dev, packet.dst, packet.src, seg.dstPort, seg.srcPort, flags, seq, ack, payload, traceId);
  const forget = () => {
    conn?.cancelIdle?.();
    mem.tcpServer.delete(key);
  };

  if (seg.flags.rst) {
    forget();
    return;
  }
  const listener = findTcpListener(k, dev, seg.dstPort);
  if (seg.flags.syn && !seg.flags.ack) {
    if (!listener) {
      k.drop(dev, iface?.port, 'port-closed', `TCP port ${seg.dstPort} is closed: connection refused`, frame ?? pseudoFrame(packet, traceId));
      reply({ rst: true, ack: true }, 0, seg.seq + 1);
      return;
    }
    if (!conn) {
      conn = { state: 'syn-rcvd', greeted: false, sndNxt: 1, rcvNxt: seg.seq + 1 };
      mem.tcpServer.set(key, conn);
      const created = conn;
      const deviceId = dev.id;
      conn.cancelIdle = k.schedule(
        TCP_SERVER_IDLE_MS,
        () => {
          const table = k.memOf(deviceId).tcpServer;
          if (table.get(key) === created) table.delete(key);
        },
        false,
      );
    }
    reply({ syn: true, ack: true }, 0, seg.seq + 1);
    return;
  }
  if (!conn || !listener) {
    forget();
    // A stray pure ACK (e.g. the last ACK of a closed connection) is ignored; anything else gets a reset.
    if (carriesData(seg) || seg.flags.fin) reply({ rst: true }, seg.ack, 0);
    return;
  }
  if (conn.state === 'syn-rcvd' && seg.flags.ack) conn.state = 'established';

  if (carriesData(seg)) {
    conn.rcvNxt = seg.seq + (seg.sizeBytes ?? 0);
    if (conn.response === undefined) {
      const answer = listener.onRequest?.({
        device: dev,
        clientIp: packet.src,
        clientPort: seg.srcPort,
        localIp: packet.dst,
        localPort: seg.dstPort,
        payload: payloadOf(seg),
        traceId,
      });
      conn.response = answer ?? null;
    }
    if (conn.response) {
      const body: AppPayload = { ...conn.response };
      if (!body.app && listener.app) body.app = listener.app;
      reply({ psh: true, ack: true }, conn.sndNxt, conn.rcvNxt, body);
    } else {
      reply({ ack: true }, conn.sndNxt, conn.rcvNxt);
    }
    return;
  }
  if (seg.flags.fin) {
    conn.state = 'last-ack';
    reply({ fin: true, ack: true }, conn.sndNxt, seg.seq + 1);
    return;
  }
  if (conn.state === 'last-ack') {
    forget();
    return;
  }
  if (!conn.greeted && listener.banner !== undefined) {
    conn.greeted = true;
    const greeting: AppPayload = { info: listener.banner, data: listener.banner, sizeBytes: listener.banner.length + 2 };
    if (listener.app) greeting.app = listener.app;
    reply({ psh: true, ack: true }, conn.sndNxt, conn.rcvNxt, greeting);
    conn.sndNxt += greeting.sizeBytes ?? 0;
  }
}

// ───────────────────────── TCP: client side ─────────────────────────

export interface TcpConnectSpec {
  dstIp: string;
  dstPort: number;
  /** Source address to use (defaults to the egress interface address). */
  srcIp?: string;
  /** Sent right after the handshake. */
  request?: AppPayload;
  /** Wait for data from the server (the response to `request`, or a greeting when there is no request). */
  awaitData: boolean;
  timeoutMs: number;
  traceId: number;
}

export interface TcpConnectResult {
  status: 'open' | 'refused' | 'timeout' | 'unreachable' | 'filtered' | 'no-route';
  rttMs?: number;
  /** Data the server sent (response or greeting). */
  data?: AppPayload;
  serverDevice?: DeviceId;
}

/**
 * Opens a TCP connection, optionally exchanges one request/response, closes it and reports through `done`.
 * Returns a cancel function (which does NOT call `done`).
 */
export function tcpConnect(k: Kernel, dev: Device, spec: TcpConnectSpec, done: (r: TcpConnectResult) => void): () => void {
  const deviceId = dev.id;
  const mem = k.memOf(deviceId);
  const localPort = allocateEphemeralPort(k, deviceId);
  const timers = new Set<() => void>();
  let state: 'syn-sent' | 'established' | 'closing' = 'syn-sent';
  let finished = false;
  let lastSynAt = k.now;
  let rttMs: number | undefined;
  let serverDevice: DeviceId | undefined;
  let seq = 0;
  let ack = 0;
  const requestSize = spec.request ? (spec.request.sizeBytes ?? 0) : 0;

  const after = (ms: number, fn: () => void, traffic = true) => {
    const cancel = k.schedule(
      ms,
      () => {
        timers.delete(cancel);
        if (alive()) fn();
      },
      traffic,
    );
    timers.add(cancel);
    return cancel;
  };
  const alive = () => k.memOf(deviceId).tcpClients.get(localPort) === client;
  const send = (flags: TcpFlags, s: number, a: number, payload?: AppPayload) => {
    const d = k.state.devices[deviceId];
    if (!d?.powered) return { ok: false as const, error: 'device-off' as const };
    return tcpSend(k, d, spec.srcIp, spec.dstIp, localPort, spec.dstPort, flags, s, a, payload, spec.traceId);
  };
  const release = () => {
    for (const cancel of timers) cancel();
    timers.clear();
    const table = k.memOf(deviceId).tcpClients;
    if (table.get(localPort) === client) table.delete(localPort);
  };
  const finish = (result: TcpConnectResult, report = true) => {
    if (finished) return;
    finished = true;
    for (const cancel of timers) cancel();
    timers.clear();
    if (state === 'established') {
      // Orderly close; the connection entry lingers briefly to absorb the server's FIN.
      state = 'closing';
      send({ fin: true, ack: true }, seq, ack);
      after(TCP_RETRANSMIT_MS, release, false);
    } else {
      release();
    }
    if (rttMs !== undefined) result.rttMs = rttMs;
    if (serverDevice) result.serverDevice = serverDevice;
    if (report) done(result);
  };
  const sendSyn = () => {
    lastSynAt = k.now;
    const r = send({ syn: true }, 0, 0);
    if (!r.ok) finish({ status: r.error === 'no-route' ? 'no-route' : r.error === 'filtered' ? 'filtered' : 'unreachable' });
  };
  const sendRequest = () => {
    if (spec.request) send({ psh: true, ack: true }, 1, ack, spec.request);
  };

  const client: TcpClient = {
    remoteIp: spec.dstIp,
    remotePort: spec.dstPort,
    onSegment(packet, seg) {
      if (seg.flags.rst) {
        if (!finished) finish({ status: 'refused' });
        else release();
        return;
      }
      if (seg.flags.syn && seg.flags.ack) {
        ack = seg.seq + 1;
        if (state === 'syn-sent') {
          state = 'established';
          rttMs = k.now - lastSynAt;
          serverDevice = packet.originDevice;
          seq = 1;
          send({ ack: true }, seq, ack);
          if (spec.request) {
            sendRequest();
            seq = 1 + requestSize;
            const retry = () => {
              sendRequest();
              after(TCP_RETRANSMIT_MS, retry);
            };
            after(TCP_RETRANSMIT_MS, retry);
          }
          if (!spec.awaitData) finish({ status: 'open' });
          else if (!spec.request) after(rttMs * 2 + 2, () => finish({ status: 'open' }));
        } else if (state === 'established') {
          send({ ack: true }, seq, ack);
        }
        return;
      }
      if (carriesData(seg)) {
        ack = seg.seq + (seg.sizeBytes ?? 0);
        if (state === 'established' && !finished) finish({ status: 'open', data: payloadOf(seg) });
        return;
      }
      if (seg.flags.fin) {
        send({ ack: true }, seq + 1, seg.seq + 1);
        release();
      }
    },
    onError(err) {
      if (finished) return;
      if (err.type === 'dest-unreachable' && err.code === 'admin-prohibited') finish({ status: 'filtered' });
      else if (err.type === 'dest-unreachable') finish({ status: 'unreachable' });
      else finish({ status: 'unreachable' });
    },
  };
  mem.tcpClients.set(localPort, client);

  after(spec.timeoutMs, () => finish({ status: state === 'established' && !spec.awaitData ? 'open' : 'timeout' }));
  if (spec.timeoutMs > 1000) after(1000, () => state === 'syn-sent' && sendSyn());
  if (spec.timeoutMs > 3000) after(3000, () => state === 'syn-sent' && sendSyn());
  sendSyn();

  return () => finish({ status: 'timeout' }, false);
}
