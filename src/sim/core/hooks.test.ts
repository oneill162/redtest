import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import type { HookStage, HookVerdict, KernelContext, PacketHookContext, SimModule, UdpDelivery } from './hooks';
import { collectEvents, loadSimulator, pingFrom, runTask, topology, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const dev = (sim: Simulator, host: string) => sim.findDevice(host)!;

/** PC1 — R1 — SRV1 */
function net(modules: SimModule[]): TopologyBuilder {
  return topology({}, { modules })
    .device('R1', 'router-4g').device('PC1', 'pc').device('SRV1', 'server-1u')
    .link('PC1:eth0', 'R1:g0/0').link('SRV1:eth0', 'R1:g0/1')
    .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '192.168.2.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('SRV1:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' });
}

/** A module whose single hook is decided by the test. */
function hookModule(stage: HookStage, hook: (ctx: KernelContext, p: PacketHookContext) => HookVerdict, extra: Partial<SimModule> = {}): SimModule {
  return { id: `test-${stage}`, hooks: { [stage]: hook }, ...extra };
}

describe('packet hooks', () => {
  it('forward: drop with an ICMP administratively-prohibited answer (what an ACL does)', () => {
    const acl = hookModule('forward', (_ctx, p) => {
      if (p.device.config.hostname !== 'R1' || p.inInterface !== 'GigabitEthernet0/0') return undefined;
      if (p.packet.protocol === 'icmp') return { action: 'drop', reason: 'acl-denied', detail: 'deny icmp any any', respond: 'icmp-admin-prohibited' };
      if (p.packet.payload.kind === 'tcp' && p.packet.payload.dstPort === 22) return { action: 'drop', reason: 'acl-denied', detail: 'deny tcp any any eq 22', respond: 'icmp-admin-prohibited' };
      return { action: 'pass' };
    });
    const sim = net([acl]).build();
    const rec = collectEvents(sim);
    expect(pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 }).probes[0]).toEqual({ seq: 1, status: 'unreachable', from: '192.168.1.1', detail: 'admin-prohibited' });
    expect(rec.events.find((e) => e.type === 'frame-drop' && e.reason === 'acl-denied')).toMatchObject({ deviceId: id(sim, 'R1'), port: 'GigabitEthernet0/0', detail: 'deny icmp any any' });
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.frame.info === 'Destination unreachable (Communication administratively filtered)')).toBe(true);
    // the hook saw where the packet was going
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.2.10', 22)).status).toBe('filtered');
    // other directions and the router itself are untouched
    expect(pingFrom(sim, 'SRV1', '192.168.1.1', { count: 1 }).received).toBe(1);
    expect(pingFrom(sim, 'PC1', '192.168.1.1', { count: 1 }).received).toBe(1);
  });

  it('forward and egress hooks see in/out interfaces and the next hop', () => {
    const seen: string[] = [];
    const spy: SimModule = {
      id: 'spy',
      hooks: {
        ingress: (_c, p) => void seen.push(`ingress ${p.device.config.hostname} in=${p.inInterface} ttl=${p.packet.ttl} ${p.origin}`),
        forward: (_c, p) => void seen.push(`forward ${p.device.config.hostname} ${p.inInterface}>${p.outInterface} via ${p.nextHop} ttl=${p.packet.ttl}`),
        egress: (_c, p) => void seen.push(`egress ${p.device.config.hostname} out=${p.outInterface} via ${p.nextHop} ttl=${p.packet.ttl} ${p.origin}`),
        'local-out': (_c, p) => void seen.push(`local-out ${p.device.config.hostname} ${p.packet.src}>${p.packet.dst}`),
        'local-in': (_c, p) => void seen.push(`local-in ${p.device.config.hostname} in=${p.inInterface}`),
      },
    };
    const sim = net([spy]).build();
    runTask(sim, sim.ping(id(sim, 'PC1'), '192.168.2.10', { count: 1 }));
    expect(seen.slice(0, 6)).toEqual([
      'local-out PC1 192.168.1.10>192.168.2.10',
      'egress PC1 out=eth0 via 192.168.1.1 ttl=64 local',
      'ingress R1 in=GigabitEthernet0/0 ttl=64 remote',
      'forward R1 GigabitEthernet0/0>GigabitEthernet0/1 via 192.168.2.10 ttl=64',
      'egress R1 out=GigabitEthernet0/1 via 192.168.2.10 ttl=63 remote',
      'ingress SRV1 in=eth0 ttl=63 remote',
    ]);
    expect(seen[6]).toBe('local-in SRV1 in=eth0');
  });

  it('local-in: silent drop makes TCP time out, tcp-reset makes it refused', () => {
    let mode: 'drop' | 'reject' | 'allow' = 'drop';
    const fw = hookModule('local-in', (_ctx, p) => {
      const seg = p.packet.payload;
      if (mode === 'allow' || p.device.config.hostname !== 'SRV1' || seg.kind !== 'tcp' || seg.dstPort !== 22) return undefined;
      return { action: 'drop', reason: 'firewall-denied', detail: 'ufw: deny 22/tcp', respond: mode === 'reject' ? 'tcp-reset' : 'none' };
    });
    const sim = net([fw]).build();
    const rec = collectEvents(sim);
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.2.10', 22, { timeoutMs: 1500 })).status).toBe('timeout');
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'firewall-denied' && e.deviceId === id(sim, 'SRV1') && e.port === 'eth0')).toBe(true);
    expect(pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 }).received).toBe(1);
    mode = 'reject';
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.2.10', 22)).status).toBe('refused');
    mode = 'allow';
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.2.10', 22)).status).toBe('open');
  });

  it('local-out: a filtered local packet fails at once', () => {
    const fw = hookModule('local-out', (_ctx, p) => (p.device.config.hostname === 'PC1' && p.packet.protocol === 'icmp' ? { action: 'drop', reason: 'firewall-denied', detail: 'ufw: deny out icmp' } : undefined));
    const sim = net([fw]).build();
    expect(pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 }).probes[0]).toEqual({ seq: 1, status: 'send-failed', detail: 'filtered' });
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.2.10', 22)).status).toBe('open');
  });

  it('rewrite: a port forward on the router (destination NAT in, source NAT out)', () => {
    const nat: SimModule = {
      id: 'test-nat',
      hooks: {
        ingress: (_ctx, p) => {
          const seg = p.packet.payload;
          if (p.device.config.hostname !== 'R1' || seg.kind !== 'tcp' || p.packet.dst !== '192.168.1.1' || seg.dstPort !== 8022) return undefined;
          return { action: 'rewrite', packet: { ...p.packet, dst: '192.168.2.10', payload: { ...seg, dstPort: 22 } } };
        },
        egress: (_ctx, p) => {
          const seg = p.packet.payload;
          if (p.device.config.hostname !== 'R1' || seg.kind !== 'tcp' || p.packet.src !== '192.168.2.10' || seg.srcPort !== 22 || p.outInterface !== 'GigabitEthernet0/0') return undefined;
          return { action: 'rewrite', packet: { ...p.packet, src: '192.168.1.1', payload: { ...seg, srcPort: 8022 } } };
        },
      },
    };
    const sim = net([nat]).build();
    const rec = collectEvents(sim);
    const res = runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.1.1', 8022));
    // the client talked to the router's address, yet the server behind it answered
    expect(res).toMatchObject({ status: 'open', address: '192.168.1.1', banner: 'SSH-2.0-OpenSSH_9.6', deviceId: id(sim, 'SRV1') });
    const inside = rec.events.find((e) => e.type === 'frame-tx' && e.to.deviceId === id(sim, 'SRV1') && e.frame.protocol === 'TCP');
    expect(inside?.type === 'frame-tx' && inside.frame).toMatchObject({ dstIp: '192.168.2.10', dstPort: 22, srcIp: '192.168.1.10' });
    const back = rec.events.find((e) => e.type === 'frame-tx' && e.to.deviceId === id(sim, 'PC1') && e.frame.protocol === 'TCP');
    expect(back?.type === 'frame-tx' && back.frame).toMatchObject({ srcIp: '192.168.1.1', srcPort: 8022 });
    expect(runTask(sim, sim.tcpProbe(id(sim, 'PC1'), '192.168.1.1', 8023)).status).toBe('refused');
  });

  it('consume: the module keeps the packet and no drop is reported; order decides who runs first', () => {
    const calls: string[] = [];
    const late: SimModule = { id: 'late', order: { ingress: 200 }, hooks: { ingress: () => void calls.push('late') } };
    const early: SimModule = {
      id: 'early',
      order: { ingress: 10 },
      hooks: {
        ingress: (_c, p) => {
          calls.push('early');
          return p.packet.protocol === 'icmp' && p.device.config.hostname === 'SRV1' ? { action: 'consume' } : undefined;
        },
      },
    };
    const sim = net([late, early]).build();
    const rec = collectEvents(sim);
    expect(pingFrom(sim, 'PC1', '192.168.2.10', { count: 1, timeoutMs: 300 }).probes[0].status).toBe('timeout');
    expect(rec.events.filter((e) => e.type === 'frame-drop')).toEqual([]);
    expect(calls).toEqual(['early', 'late', 'early']); // R1: both; SRV1: consumed by the first
  });
});

describe('sockets and raw IP for modules', () => {
  const received: string[] = [];
  const echo: SimModule = {
    id: 'echo',
    reconcile(ctx, device) {
      if (device.config.hostname === 'SRV1' && device.config.services.tcpListeners.some((l) => l.name === 'echo' && l.enabled)) {
        ctx.listenUdp(device.id, 7, 'echo', (msg: UdpDelivery) => {
          ctx.sendUdp(device.id, { dst: msg.packet.src, srcPort: 7, dstPort: msg.datagram.srcPort, info: 'echo reply', data: msg.datagram.data, sizeBytes: msg.datagram.sizeBytes }, { traceId: msg.traceId });
        });
      }
      if (device.config.hostname === 'PC1') {
        ctx.listenUdp(device.id, 5000, 'echo', (msg) => received.push(`${msg.packet.src}:${msg.datagram.srcPort} ${String(msg.datagram.data)} on ${msg.inInterface}`), { name: 'echo-client' });
        ctx.handleIpProtocol(device.id, 'ospf', 'echo', (msg) => received.push(`raw ${msg.packet.src}>${msg.packet.dst} ttl=${msg.packet.ttl} ${msg.packet.payload.kind === 'raw' ? msg.packet.payload.info : '?'} from ${msg.srcMac}`));
      }
    },
  };
  let kernel: KernelContext | undefined;
  const grab: SimModule = { id: 'grab', init: (ctx) => void (kernel ??= ctx) };

  it('UDP listeners exist exactly while reconcile registers them; closed ports answer port unreachable', () => {
    received.length = 0;
    kernel = undefined;
    const b = net([echo, grab]);
    const sim = b.build();
    const ctx = kernel!;
    const pc1 = id(sim, 'PC1');
    const send = () => ctx.sendUdp(pc1, { dst: '192.168.2.10', srcPort: 5000, dstPort: 7, app: 'UDP', info: 'echo hello', data: 'hello', sizeBytes: 5 });

    expect(sim.listeningPorts(id(sim, 'SRV1'))).toEqual([{ protocol: 'tcp', port: 22, name: 'ssh' }]);
    const rec = collectEvents(sim);
    expect(send()).toEqual({ ok: true });
    sim.advance(100);
    expect(received).toEqual([]);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-closed' && e.detail === 'UDP port 7 is closed')).toBe(true);
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.frame.info === 'Destination unreachable (Port unreachable)')).toBe(true);

    b.configure('SRV1', (c) => c.services.tcpListeners.push({ name: 'echo', port: 7, enabled: true }));
    expect(sim.listeningPorts(id(sim, 'SRV1'))).toContainEqual({ protocol: 'udp', port: 7, name: 'echo' });
    expect(sim.listeningPorts(pc1)).toEqual([{ protocol: 'udp', port: 5000, name: 'echo-client' }]);
    send();
    sim.advance(100);
    expect(received).toEqual(['192.168.2.10:7 hello on eth0']);
    const udp = rec.events.filter((e) => e.type === 'frame-tx' && e.frame.protocol === 'UDP').map((e) => (e.type === 'frame-tx' ? e.frame.info : ''));
    expect(udp.slice(-2)).toEqual(['echo reply', 'echo reply']);

    b.configure('SRV1', (c) => (c.services.tcpListeners[0].enabled = false));
    expect(sim.listeningPorts(id(sim, 'SRV1')).some((p) => p.protocol === 'udp')).toBe(false);
    expect(ctx.sendUdp('ghost', { dst: '1.1.1.1', srcPort: 1, dstPort: 2 })).toEqual({ ok: false, error: 'device-off' });
    expect(ctx.sendUdp(pc1, { dst: '8.8.8.8', srcPort: 1, dstPort: 2 })).toEqual({ ok: true }); // default route exists
    expect(ctx.sendUdp(id(sim, 'R1'), { dst: '8.8.8.8', srcPort: 1, dstPort: 2 })).toEqual({ ok: false, error: 'no-route' });
  });

  it('openUdpSocket: an ephemeral client socket gets replies and ICMP errors', () => {
    received.length = 0;
    kernel = undefined;
    const b = net([echo, grab]).configure('SRV1', (c) => c.services.tcpListeners.push({ name: 'echo', port: 7, enabled: true }));
    const sim = b.build();
    const ctx = kernel!;
    const pc1 = id(sim, 'PC1');
    const got: string[] = [];
    const sock = ctx.openUdpSocket(pc1, (msg) => got.push(`reply ${String(msg.datagram.data)}`), (err) => got.push(`error ${err.type} ${err.code} from ${err.from}`))!;
    expect(sock.port).toBeGreaterThanOrEqual(49152);
    expect(sim.listeningPorts(pc1).some((p) => p.port === sock.port)).toBe(false);
    ctx.sendUdp(pc1, { dst: '192.168.2.10', srcPort: sock.port, dstPort: 7, data: 'ping', sizeBytes: 4 });
    ctx.sendUdp(pc1, { dst: '192.168.2.10', srcPort: sock.port, dstPort: 9, data: 'x', sizeBytes: 1 });
    ctx.sendUdp(pc1, { dst: '192.168.2.99', srcPort: sock.port, dstPort: 7, data: 'x', sizeBytes: 1 });
    b.configure('PC1', (c) => (c.hostname = 'PC1')); // a reconcile does not close client sockets
    sim.advance(3000);
    expect(got).toEqual(['reply ping', 'error dest-unreachable port from 192.168.2.10', 'error dest-unreachable host from 192.168.1.1']);
    sock.close();
    ctx.sendUdp(pc1, { dst: '192.168.2.10', srcPort: sock.port, dstPort: 7, data: 'late', sizeBytes: 4 });
    sim.advance(100);
    expect(got).toHaveLength(3);
    expect(ctx.openUdpSocket('ghost', () => undefined)).toBeUndefined();
  });

  it('raw IP protocols: a multicast hello out of one interface reaches the neighbour handler (background traffic)', () => {
    received.length = 0;
    kernel = undefined;
    const sim = net([echo, grab]).build();
    const ctx = kernel!;
    const r1 = dev(sim, 'R1');
    const sent = ctx.sendIp(r1.id, { dst: '224.0.0.5', ttl: 1, protocol: 'ospf', payload: { kind: 'raw', app: 'OSPF', info: 'Hello', data: { routerId: '1.1.1.1' }, sizeBytes: 44 } }, { outInterface: 'GigabitEthernet0/0', background: true });
    expect(sent).toEqual({ ok: true });
    expect(sim.hasPendingTraffic()).toBe(false); // control-plane chatter does not count as user traffic
    const rec = collectEvents(sim);
    sim.advance(10);
    expect(received).toEqual([`raw 192.168.1.1>224.0.0.5 ttl=1 Hello from ${r1.runtime.ports['GigabitEthernet0/0'].mac}`]);
    expect(rec.events.some((e) => e.type === 'frame-rx')).toBe(true);
    expect(ctx.sendIp(r1.id, { dst: '224.0.0.5', protocol: 'ospf', payload: { kind: 'raw' } }, { outInterface: 'GigabitEthernet0/3' })).toEqual({ ok: false, error: 'interface-down' });
    // read-only views
    expect(ctx.interfaces(r1.id).map((i) => `${i.name} ${i.ip}/${i.up}`)).toEqual(['GigabitEthernet0/0 192.168.1.1/true', 'GigabitEthernet0/1 192.168.2.1/true', 'GigabitEthernet0/2 undefined/false', 'GigabitEthernet0/3 undefined/false']);
    expect(ctx.getInterface(r1.id, 'GigabitEthernet0/1')).toMatchObject({ kind: 'physical', mask: '255.255.255.0', port: 'GigabitEthernet0/1' });
    expect(ctx.lookupRoute(r1.id, '192.168.2.77')).toMatchObject({ interface: 'GigabitEthernet0/1', route: { source: 'connected' } });
    expect(ctx.lookupRoute(id(sim, 'PC1'), '8.8.8.8')).toMatchObject({ interface: 'eth0', nextHop: '192.168.1.1' });
    expect(ctx.lookupRoute(r1.id, '8.8.8.8')).toBeUndefined();
    expect(ctx.isLocalAddress(r1.id, '192.168.2.1')).toBe(true);
    expect(ctx.isLocalAddress(r1.id, '192.168.2.10')).toBe(false);
  });
});

describe('timers, module state and injected routes', () => {
  interface BeaconState {
    beats: number;
    last?: unknown;
  }
  const lifecycle: string[] = [];
  /** Counts one "beat" per second on every router, entirely through the hook API. */
  const beacon: SimModule = {
    id: 'beacon',
    reconcile(ctx, device) {
      if (device.kind !== 'router') return;
      if (!ctx.getTimer(device.id, 'beacon', 'beat')) ctx.setTimer({ deviceId: device.id, module: 'beacon', name: 'beat', delayMs: 1000, periodMs: 1000, payload: { hello: device.config.hostname } });
    },
    onTimer(ctx, timer) {
      const state = ctx.moduleState<BeaconState>(timer.deviceId, 'beacon', () => ({ beats: 0 }));
      state.beats++;
      state.last = timer.payload;
      ctx.touch();
    },
    onInterfaceChange: (_ctx, device, iface, up) => void lifecycle.push(`${device.config.hostname} ${iface.name} ${up ? 'up' : 'down'}`),
    onDeviceDown: (_ctx, device) => void lifecycle.push(`${device.config.hostname} off`),
  };
  const beats = (sim: Simulator) => (dev(sim, 'R1').runtime.modules.beacon as BeaconState | undefined)?.beats ?? 0;

  it('periodic timers and module state survive serialize/load and fork, and die with the device power', () => {
    const sim = net([beacon]).build({ settleMs: 0 });
    sim.advance(3500);
    expect(beats(sim)).toBe(3);
    expect(dev(sim, 'R1').runtime.modules.beacon).toEqual({ beats: 3, last: { hello: 'R1' } });
    expect(sim.state.engine!.timers[`${id(sim, 'R1')}|beacon|beat`]).toMatchObject({ at: 4000, periodMs: 1000, background: true });
    expect(sim.hasPendingTraffic()).toBe(false);

    const loaded = loadSimulator(JSON.parse(JSON.stringify(sim.serialize())), { modules: [beacon] });
    const fork = sim.fork();
    loaded.advance(600);
    expect(beats(loaded)).toBe(4); // fired at t=4000, not 1000 ms after loading
    fork.advance(2600);
    expect(beats(fork)).toBe(6);
    expect(beats(sim)).toBe(3); // the live simulation did not move
    sim.advance(1000);
    expect(beats(sim)).toBe(4);

    const version = sim.version;
    sim.setPower(id(sim, 'R1'), false);
    expect(dev(sim, 'R1').runtime.modules).toEqual({});
    expect(sim.state.engine!.timers).toEqual({});
    sim.advance(5000);
    expect(beats(sim)).toBe(0);
    sim.setPower(id(sim, 'R1'), true);
    sim.advance(2500);
    expect(beats(sim)).toBe(2);
    expect(sim.version).toBeGreaterThan(version);
    // a module that is not registered leaves its timers and state alone
    const plain = loadSimulator(sim.serialize());
    plain.advance(5000);
    expect(beats(plain)).toBe(2);
  });

  it('notifies interface changes and power-off', () => {
    lifecycle.length = 0;
    const b = net([beacon]);
    const sim = b.build();
    lifecycle.length = 0;
    b.shutdown('R1:g0/1');
    expect(lifecycle).toEqual(['R1 GigabitEthernet0/1 down', 'SRV1 eth0 down']);
    b.noShutdown('R1:g0/1');
    expect(lifecycle.slice(2)).toEqual(['R1 GigabitEthernet0/1 up', 'SRV1 eth0 up']);
    sim.setPower(id(sim, 'SRV1'), false);
    expect(lifecycle.slice(4)).toEqual(['SRV1 off', 'R1 GigabitEthernet0/1 down']);
  });

  it('injected routes compete by administrative distance and are withdrawn cleanly', () => {
    let ctx: KernelContext | undefined;
    const b = net([{ id: 'grab2', init: (c) => void (ctx ??= c) }]);
    const sim = b.build();
    const r1 = id(sim, 'R1');
    const learned = { network: '172.16.0.0', mask: '255.255.0.0', prefixLen: 16, source: 'ospf' as const, distance: 110, metric: 20, nextHop: '192.168.2.10' };
    const view = () => dev(sim, 'R1').runtime.routes.filter((r) => r.prefixLen === 16).map((r) => `${r.source} via ${r.nextHop} ${r.interface} [${r.distance}/${r.metric}]`);

    const rec = collectEvents(sim);
    ctx!.setRoutes(r1, 'ospf', [learned]);
    sim.advance(0); // routes are recomputed right after the current event
    expect(view()).toEqual(['ospf via 192.168.2.10 GigabitEthernet0/1 [110/20]']);
    expect(rec.events.filter((e) => e.type === 'table-change' && e.table === 'route')).toHaveLength(1);
    expect(ctx!.lookupRoute(r1, '172.16.9.9')).toMatchObject({ interface: 'GigabitEthernet0/1', nextHop: '192.168.2.10', route: { source: 'ospf' } });
    // the packet really goes that way: SRV1 gets it and (not being a router) discards it
    pingFrom(sim, 'PC1', '172.16.9.9', { count: 1, timeoutMs: 300 });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.deviceId === id(sim, 'SRV1') && e.reason === 'not-for-me')).toBe(true);

    b.route('R1', '172.16.0.0/16', '192.168.1.10', 200); // floating static: loses against 110
    expect(view()).toEqual(['ospf via 192.168.2.10 GigabitEthernet0/1 [110/20]']);
    b.route('R1', '172.16.0.0/16', '192.168.1.10'); // ordinary static: wins
    expect(view()).toEqual(['static via 192.168.1.10 GigabitEthernet0/0 [1/0]']);
    b.configure('R1', (c) => (c.staticRoutes = c.staticRoutes.filter((r) => r.distance === 200)));
    expect(view()).toEqual(['ospf via 192.168.2.10 GigabitEthernet0/1 [110/20]']);
    // injected routes follow the interface they depend on, survive a fork and vanish when withdrawn
    b.shutdown('R1:g0/1');
    expect(view()).toEqual(['static via 192.168.1.10 GigabitEthernet0/0 [200/0]']);
    b.noShutdown('R1:g0/1');
    expect(sim.fork().getDevice(r1)!.runtime.routes.some((r) => r.source === 'ospf')).toBe(true);
    ctx!.setRoutes(r1, 'ospf', []);
    sim.advance(0);
    expect(view()).toEqual(['static via 192.168.1.10 GigabitEthernet0/0 [200/0]']);
    expect(dev(sim, 'R1').runtime.injectedRoutes).toEqual({});
  });

  it('after(): volatile one-shot callbacks on the virtual clock, with cancel and the traffic flag', () => {
    let ctx: KernelContext | undefined;
    const sim = net([{ id: 'grab3', init: (c) => void (ctx ??= c) }]).build();
    const fired: number[] = [];
    ctx!.after(100, () => fired.push(sim.now));
    const cancel = ctx!.after(200, () => fired.push(-1));
    ctx!.after(300, () => fired.push(sim.now), { background: true });
    expect(sim.hasPendingTraffic()).toBe(true);
    cancel();
    const t0 = sim.now;
    sim.advance(150);
    expect(fired).toEqual([t0 + 100]);
    expect(sim.hasPendingTraffic()).toBe(false);
    sim.advance(200);
    expect(fired).toEqual([t0 + 100, t0 + 300]);
    const task = ctx!.createTask<string>((finish) => {
      const stop = ctx!.after(50, () => finish('done'));
      return () => {
        stop();
        return 'cancelled';
      };
    });
    sim.advance(60);
    expect(task.result).toBe('done');
  });
});
