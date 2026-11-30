/** `HostAdapter` on top of the network simulator. */
import { runTask } from '../core/testing';
import type { Simulator, SimTask } from '../api';
import { createConsoleSession } from '../console';
import type { DeviceId } from '../types';
import type { DnsQueryOptions, DnsQueryResult, HostAdapter } from './types';

function settledTask<T>(value: T): SimTask<T> {
  return { promise: Promise.resolve(value), cancel: () => undefined, settled: true, result: value };
}

export function createSimAdapter(sim: Simulator, deviceId: DeviceId): HostAdapter {
  const device = () => {
    const d = sim.getDevice(deviceId);
    if (!d) throw new Error(`Device ${deviceId} no longer exists`);
    return d;
  };
  return {
    deviceId,
    now: () => sim.now,
    device,
    model: () => sim.getModel(device().modelId),
    configure: (mutate) => sim.configure(deviceId, mutate),
    findDevice: (nameOrId) => sim.findDevice(nameOrId),
    findDeviceByAddress(address) {
      for (const d of Object.values(sim.state.devices)) {
        if (d.powered && Object.values(d.runtime.interfaces).some((i) => i.ipv4?.address === address && !i.adminDown)) return d;
      }
      return undefined;
    },
    peer(port) {
      const hit = sim.getLinkAt({ deviceId, port });
      return hit ? { deviceId: hit.peer.deviceId, port: hit.peer.port } : undefined;
    },
    ping: (target, opts) => sim.ping(deviceId, target, opts),
    traceroute: (target, opts) => sim.traceroute(deviceId, target, opts),
    tcpProbe: (target, port, opts) => sim.tcpProbe(deviceId, target, port, opts),
    httpGet: (target, opts) => sim.httpGet(deviceId, target, opts),
    resolveName: (name) => sim.resolveName(deviceId, name),
    dnsQuery(name: string, opts: DnsQueryOptions = {}): SimTask<DnsQueryResult> {
      if (!opts.server && !opts.skipHosts) {
        const start = sim.now;
        const t = sim.resolveName(deviceId, name);
        return {
          promise: t.promise.then((r) => ({ ...r, elapsedMs: sim.now - start })),
          cancel: () => t.cancel(),
          get settled() {
            return t.settled;
          },
          get result() {
            return t.result ? { ...t.result, elapsedMs: sim.now - start } : undefined;
          },
        };
      }
      // A DNS-only query (no /etc/hosts) or a query aimed at one server: ask an independent copy of the network
      // configured that way, so the learner's real configuration is never touched.
      const copy = sim.fork();
      copy.configure(deviceId, (cfg) => {
        if (opts.skipHosts) cfg.hosts = [];
        if (opts.server) cfg.nameServers = [opts.server];
      });
      const start = copy.now;
      const task = copy.resolveName(deviceId, name);
      let res: { address?: string; server?: string; error?: string };
      try {
        res = runTask(copy, task, 30_000, 1);
      } catch {
        res = { error: 'timeout' };
      }
      return settledTask({ ...res, elapsedMs: copy.now - start });
    },
    dhcpRenew: (iface) => sim.dhcpRenew(deviceId, iface),
    dhcpRelease: (iface) => sim.dhcpRelease(deviceId, iface),
    listeningPorts: () => sim.listeningPorts(deviceId),
    clearArp: () => sim.clearTable(deviceId, 'arp'),
    openSession: (id, options) => createConsoleSession(sim, id, options),
    subscribe: (listener) => sim.subscribe(listener),
    power(action) {
      sim.setPower(deviceId, false);
      if (action === 'reboot') sim.setPower(deviceId, true);
    },
  };
}
