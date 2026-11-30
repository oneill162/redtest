/**
 * Traffic helpers of the public API: name resolution, ping, traceroute, TCP probe, HTTP GET and the DHCP client
 * entry points. Everything here is a thin client of the device's own stack (ipSend / sockets): no shortcut ever
 * looks at another device's state.
 */
import { isValidIpv4 } from '@/lib/ipv4';
import type { HttpResult, PingOptions, PingProbe, PingResult, SimTask, TcpProbeResult, TracerouteHop, TracerouteOptions } from '../api';
import type { Device, DeviceId } from '../types';
import type { DhcpRenewResult, NameResolution } from './hooks';
import type { Kernel } from './kernel';
import { ipSend } from './l3';
import { resolveInterfaceName } from './names';
import type { IcmpUnreachableCode } from './packets';
import { openUdpSocket, tcpConnect, type SocketError, type TcpConnectResult } from './transport';

export const TRACEROUTE_BASE_PORT = 33434;
export const DEFAULT_TCP_TIMEOUT_MS = 5000;

const noop = (): void => undefined;

function unreachableText(code: IcmpUnreachableCode | undefined): string {
  if (code === 'admin-prohibited') return 'admin-prohibited';
  return `${code ?? 'host'}-unreachable`;
}

/**
 * Resolves `name` the way the device would: literal address, `localhost`, hosts table, then whichever module
 * implements `resolveName` (DNS). `done` may be called synchronously. Returns a cancel function.
 */
export function resolveTarget(k: Kernel, dev: Device, name: string, done: (res: NameResolution) => void): () => void {
  const text = name.trim();
  if (isValidIpv4(text)) {
    done({ address: text });
    return noop;
  }
  const lower = text.toLowerCase();
  if (lower === 'localhost') {
    done({ address: '127.0.0.1' });
    return noop;
  }
  const host = dev.config.hosts.find((h) => h.name.toLowerCase() === lower);
  if (host && isValidIpv4(host.address)) {
    done({ address: host.address });
    return noop;
  }
  let finished = false;
  const once = (res: NameResolution): void => {
    if (finished) return;
    finished = true;
    done(res);
  };
  if (text) {
    for (const mod of k.modules) {
      const handled = mod.resolveName?.(k.ctx, dev, text, once);
      if (!handled) continue;
      return () => {
        finished = true;
        if (typeof handled === 'function') handled();
      };
    }
  }
  once({ error: 'unknown-host' });
  return noop;
}

/** Source address for `opts.source` (an address of the device or one of its interfaces). */
function pickSource(k: Kernel, dev: Device, source: string | undefined): { src?: string; error?: string } {
  if (!source) return {};
  const mem = k.memOf(dev.id);
  if (isValidIpv4(source)) return mem.localIps.has(source) ? { src: source } : { error: 'bad-source' };
  const name = resolveInterfaceName(dev, source) ?? source;
  const iface = mem.l3.find((i) => i.name === name);
  return iface?.up && iface.ip ? { src: iface.ip } : { error: 'bad-source' };
}

export function resolveName(k: Kernel, from: DeviceId, name: string): SimTask<NameResolution> {
  return k.createTask<NameResolution>((finish) => {
    const dev = k.state.devices[from];
    if (!dev?.powered) {
      finish({ error: 'device-off' });
      return () => ({ error: 'device-off' });
    }
    const cancel = resolveTarget(k, dev, name, finish);
    return () => {
      cancel();
      return { error: 'cancelled' };
    };
  });
}

// ───────────────────────── ping ─────────────────────────

export function ping(k: Kernel, from: DeviceId, target: string, opts: PingOptions = {}): SimTask<PingResult> {
  return k.createTask<PingResult>((finish) => {
    const result: PingResult = { target, sent: 0, received: 0, probes: [] };
    const dev = k.state.devices[from];
    if (!dev?.powered) {
      result.error = dev ? 'device-off' : 'unknown-device';
      finish(result);
      return () => result;
    }
    const count = Math.max(1, Math.floor(opts.count ?? 4));
    const sequential = !!opts.sequential;
    const intervalMs = Math.max(0, opts.intervalMs ?? (sequential ? 0 : 1000));
    const timeoutMs = Math.max(1, opts.timeoutMs ?? 2000);
    const traceId = k.newTraceId();
    result.traceId = traceId;

    const cancels = new Set<() => void>();
    let stopped = false;
    let icmpId: number | undefined;
    let cancelResolve = noop;

    const cleanup = (): void => {
      stopped = true;
      cancelResolve();
      for (const cancel of cancels) cancel();
      cancels.clear();
      if (icmpId !== undefined) k.peekMem(from)?.icmpWaiters.delete(icmpId);
    };
    const end = (): void => {
      cleanup();
      finish(result);
    };
    const later = (ms: number, fn: () => void): void => {
      const cancel = k.schedule(
        ms,
        () => {
          cancels.delete(cancel);
          fn();
        },
        true,
      );
      cancels.add(cancel);
    };

    const start = (address: string): void => {
      const source = pickSource(k, dev, opts.source);
      if (source.error) {
        result.error = source.error;
        end();
        return;
      }
      const mem = k.memOf(from);
      const id = mem.nextIcmpId;
      mem.nextIcmpId = id >= 65535 ? 1 : id + 1;
      icmpId = id;
      const open = new Map<number, { sentAt: number; cancelTimeout: () => void }>();
      let completed = 0;

      const complete = (probe: PingProbe): void => {
        const pending = open.get(probe.seq);
        if (!pending) return;
        open.delete(probe.seq);
        pending.cancelTimeout();
        cancels.delete(pending.cancelTimeout);
        result.probes.push(probe);
        if (probe.status === 'reply') result.received++;
        completed++;
        opts.onProbe?.(probe);
        if (stopped) return;
        if (completed >= count) end();
        else if (sequential) later(intervalMs, () => send(probe.seq + 1));
      };
      const send = (seq: number): void => {
        if (stopped) return;
        result.sent++;
        const cancelTimeout = k.schedule(timeoutMs, () => complete({ seq, status: 'timeout' }), true);
        cancels.add(cancelTimeout);
        open.set(seq, { sentAt: k.now, cancelTimeout });
        const device = k.state.devices[from];
        const sent = device?.powered
          ? ipSend(
              k,
              device,
              { src: source.src, dst: address, ttl: opts.ttl, protocol: 'icmp', payload: { kind: 'icmp', type: 'echo-request', id, seq, dataBytes: opts.sizeBytes ?? 56 } },
              { traceId },
            )
          : ({ ok: false, error: 'device-off' } as const);
        if (!sent.ok) complete({ seq, status: sent.error === 'no-route' ? 'no-route' : 'send-failed', detail: sent.error });
      };

      mem.icmpWaiters.set(id, {
        onReply: (seq, fromIp, ttl) => {
          const pending = open.get(seq);
          if (pending) complete({ seq, status: 'reply', from: fromIp, rttMs: k.now - pending.sentAt, ttl });
        },
        onError: (seq, err) => {
          if (!open.has(seq)) return;
          if (err.type === 'time-exceeded') complete({ seq, status: 'ttl-exceeded', from: err.from, detail: 'ttl-exceeded' });
          else complete({ seq, status: 'unreachable', from: err.from, detail: unreachableText(err.code) });
        },
      });

      if (sequential) {
        send(1);
      } else {
        for (let i = 1; i < count; i++) later(i * intervalMs, () => send(i + 1));
        send(1);
      }
    };

    cancelResolve = resolveTarget(k, dev, target, (res) => {
      if (!res.address) {
        result.error = res.error ?? 'unknown-host';
        end();
        return;
      }
      result.address = res.address;
      start(res.address);
    });
    return () => {
      cleanup();
      return result;
    };
  });
}

// ───────────────────────── traceroute ─────────────────────────

export function traceroute(k: Kernel, from: DeviceId, target: string, opts: TracerouteOptions = {}): SimTask<TracerouteHop[]> {
  return k.createTask<TracerouteHop[]>((finish) => {
    const hops: TracerouteHop[] = [];
    const dev = k.state.devices[from];
    if (!dev?.powered) {
      opts.onError?.(dev ? 'device-off' : 'unknown-device');
      finish(hops);
      return () => hops;
    }
    const maxHops = Math.max(1, Math.floor(opts.maxHops ?? 30));
    const timeoutMs = Math.max(1, opts.timeoutMs ?? 1000);
    const traceId = k.newTraceId();
    let stopped = false;
    let cancelResolve = noop;
    let cancelTimeout = noop;
    let socket: { port: number; close(): void } | undefined;

    const cleanup = (): void => {
      stopped = true;
      cancelResolve();
      cancelTimeout();
      socket?.close();
    };
    const end = (error?: string): void => {
      cleanup();
      if (error) opts.onError?.(error);
      finish(hops);
    };
    const record = (hop: TracerouteHop): void => {
      hops.push(hop);
      opts.onHop?.(hop);
    };

    const start = (address: string): void => {
      const source = pickSource(k, dev, opts.source);
      if (source.error) {
        end(source.error);
        return;
      }
      let current = 0;
      let sentAt = 0;

      const next = (): void => {
        if (stopped) return;
        current++;
        if (current > maxHops) {
          end();
          return;
        }
        const ttl = current;
        sentAt = k.now;
        cancelTimeout = k.schedule(
          timeoutMs,
          () => {
            record({ ttl, reached: false });
            next();
          },
          true,
        );
        const device = k.state.devices[from];
        const sent = device?.powered
          ? ipSend(
              k,
              device,
              { src: source.src, dst: address, ttl, protocol: 'udp', payload: { kind: 'udp', srcPort: socket!.port, dstPort: TRACEROUTE_BASE_PORT + ttl, sizeBytes: 32 } },
              { traceId },
            )
          : ({ ok: false, error: 'device-off' } as const);
        if (!sent.ok) {
          cancelTimeout();
          if (ttl === 1) end(sent.error);
          else {
            record({ ttl, reached: false });
            end();
          }
        }
      };
      const onError = (err: SocketError): void => {
        const ttl = (err.original.dstPort ?? 0) - TRACEROUTE_BASE_PORT;
        if (stopped || ttl !== current) return;
        cancelTimeout();
        const hop: TracerouteHop = { ttl, address: err.from, rttMs: k.now - sentAt, reached: false };
        if (err.type === 'time-exceeded') {
          record(hop);
          next();
          return;
        }
        if (err.code === 'port') hop.reached = true;
        else hop.error = err.code === 'net' ? 'net-unreachable' : err.code === 'admin-prohibited' ? 'admin-prohibited' : 'host-unreachable';
        record(hop);
        end();
      };
      socket = openUdpSocket(k, from, noop, onError);
      next();
    };

    cancelResolve = resolveTarget(k, dev, target, (res) => {
      if (!res.address) end(res.error ?? 'unknown-host');
      else start(res.address);
    });
    return () => {
      cleanup();
      return hops;
    };
  });
}

// ───────────────────────── TCP ─────────────────────────

interface ConnectOutcome extends TcpConnectResult {
  address: string;
  traceId: number;
}

/** Shared skeleton of tcpProbe/httpGet: resolve, connect, hand the transport result to `map`. */
function tcpTask<T>(
  k: Kernel,
  from: DeviceId,
  target: string,
  port: number,
  opts: { timeoutMs?: number; source?: string },
  request: Parameters<typeof tcpConnect>[2]['request'],
  fail: (status: 'unknown-host' | 'unreachable' | 'timeout', address?: string) => T,
  map: (outcome: ConnectOutcome) => T,
): SimTask<T> {
  return k.createTask<T>((finish) => {
    const dev = k.state.devices[from];
    if (!dev?.powered) {
      finish(fail('unreachable'));
      return () => fail('unreachable');
    }
    let address: string | undefined;
    let cancelConnect = noop;
    const cancelResolve = resolveTarget(k, dev, target, (res) => {
      if (!res.address) {
        finish(fail('unknown-host'));
        return;
      }
      address = res.address;
      const dstIp = res.address;
      const source = pickSource(k, dev, opts.source);
      if (source.error) {
        finish(fail('unreachable', dstIp));
        return;
      }
      const traceId = k.newTraceId();
      const spec: Parameters<typeof tcpConnect>[2] = { dstIp, dstPort: port, awaitData: true, timeoutMs: Math.max(1, opts.timeoutMs ?? DEFAULT_TCP_TIMEOUT_MS), traceId };
      if (source.src) spec.srcIp = source.src;
      if (request) spec.request = request;
      cancelConnect = tcpConnect(k, dev, spec, (r) => finish(map({ ...r, address: dstIp, traceId })));
    });
    return () => {
      cancelResolve();
      cancelConnect();
      return fail('timeout', address);
    };
  });
}

export function tcpProbe(k: Kernel, from: DeviceId, target: string, port: number, opts: { timeoutMs?: number; source?: string } = {}): SimTask<TcpProbeResult> {
  return tcpTask<TcpProbeResult>(
    k,
    from,
    target,
    port,
    opts,
    undefined,
    (status, address) => (address ? { status, address } : { status }),
    (r) => {
      const out: TcpProbeResult = { status: r.status, address: r.address, traceId: r.traceId };
      if (r.rttMs !== undefined) out.rttMs = r.rttMs;
      if (r.serverDevice) out.deviceId = r.serverDevice;
      if (typeof r.data?.data === 'string') out.banner = r.data.data;
      else if (r.data?.info) out.banner = r.data.info;
      return out;
    },
  );
}

/** Shape of the `data` of HTTP segments (request and response) exchanged by `httpGet` and the http module. */
export interface HttpRequestData {
  method: 'GET';
  path: string;
  host: string;
}
export interface HttpResponseData {
  status: number;
  body?: string;
}

export function httpGet(
  k: Kernel,
  from: DeviceId,
  target: string,
  opts: { port?: number; path?: string; timeoutMs?: number; source?: string } = {},
): SimTask<HttpResult> {
  const path = opts.path && opts.path.startsWith('/') ? opts.path : `/${opts.path ?? ''}`;
  const data: HttpRequestData = { method: 'GET', path, host: target };
  return tcpTask<HttpResult>(
    k,
    from,
    target,
    opts.port ?? 80,
    opts,
    { app: 'HTTP', info: `GET ${path} HTTP/1.1`, data, sizeBytes: 60 + path.length + target.length },
    (status, address) => (address ? { status, address } : { status }),
    (r) => {
      const out: HttpResult = { status: 'timeout', address: r.address, traceId: r.traceId };
      if (r.rttMs !== undefined) out.rttMs = r.rttMs;
      if (r.serverDevice) out.deviceId = r.serverDevice;
      if (r.status === 'open') {
        const response = r.data?.data as Partial<HttpResponseData> | undefined;
        if (response && typeof response.status === 'number') {
          out.httpCode = response.status;
          out.status = response.status === 404 ? 'not-found' : 'ok';
          if (typeof response.body === 'string') out.body = response.body;
        }
      } else if (r.status === 'filtered') {
        out.status = 'unreachable';
      } else {
        out.status = r.status;
      }
      return out;
    },
  );
}

// ───────────────────────── DHCP client entry points ─────────────────────────

export function dhcpRenew(k: Kernel, id: DeviceId, iface: string): SimTask<DhcpRenewResult> {
  return k.createTask<DhcpRenewResult>((finish) => {
    const dev = k.state.devices[id];
    if (!dev?.powered) {
      finish({ ok: false, error: dev ? 'device-off' : 'unknown-device' });
      return () => ({ ok: false, error: 'cancelled' });
    }
    const name = resolveInterfaceName(dev, iface) ?? iface;
    if (!dev.config.interfaces.some((i) => i.name === name)) {
      finish({ ok: false, error: 'unknown-interface' });
      return () => ({ ok: false, error: 'cancelled' });
    }
    let cancel = noop;
    let handledBy = false;
    for (const mod of k.modules) {
      const handled = mod.dhcpRenew?.(k.ctx, dev, name, finish);
      if (!handled) continue;
      handledBy = true;
      if (typeof handled === 'function') cancel = handled;
      break;
    }
    if (!handledBy) finish({ ok: false, error: 'not-implemented' });
    return () => {
      cancel();
      return { ok: false, error: 'cancelled' };
    };
  });
}

export function dhcpRelease(k: Kernel, id: DeviceId, iface: string): void {
  const dev = k.state.devices[id];
  if (!dev?.powered) return;
  const name = resolveInterfaceName(dev, iface) ?? iface;
  for (const mod of k.modules) {
    if (mod.dhcpRelease?.(k.ctx, dev, name)) return;
  }
}
