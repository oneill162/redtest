import { describe, expect, it } from 'vitest';
import type { Simulator, TracerouteHop } from '../api';
import type { RouteEntry } from '../types';
import { collectEvents, pingFrom, runTask, topology, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const dev = (sim: Simulator, host: string) => sim.findDevice(host)!;
const one = (sim: Simulator, from: string, to: string, opts = {}) => pingFrom(sim, from, to, { count: 1, ...opts }).probes[0];
const ok = (sim: Simulator, from: string, to: string) => one(sim, from, to).status === 'reply';
const routes = (sim: Simulator, host: string, source?: RouteEntry['source']) =>
  dev(sim, host)
    .runtime.routes.filter((r) => !source || r.source === source)
    .map((r) => `${r.source} ${r.network}/${r.prefixLen}${r.nextHop ? ` via ${r.nextHop}` : ''} ${r.interface ?? '-'} [${r.distance}]`);
const trace = (sim: Simulator, from: string, to: string, opts = {}): TracerouteHop[] => runTask(sim, sim.traceroute(id(sim, from), to, opts));

function sameSubnet(): TopologyBuilder {
  return topology()
    .device('PC1', 'pc').device('PC2', 'pc')
    .link('PC1:eth0', 'PC2:eth0')
    .ip('PC1:eth0', '192.168.1.10/24').ip('PC2:eth0', '192.168.1.20/24');
}

/** PC1 — R1 — PC2 */
function oneRouter(): TopologyBuilder {
  return topology()
    .device('R1', 'router-4g').device('PC1', 'pc').device('PC2', 'pc')
    .link('PC1:eth0', 'R1:g0/0').link('PC2:eth0', 'R1:g0/1')
    .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '192.168.2.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('PC2:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' });
}

/** PC1 — R1 — R2 — R3 — PC2 with static routes everywhere. */
function chain(): TopologyBuilder {
  return topology()
    .device('R1', 'router-4g').device('R2', 'router-4g').device('R3', 'router-4g').device('PC1', 'pc').device('PC2', 'pc')
    .link('PC1:eth0', 'R1:g0/0').link('R1:g0/1', 'R2:g0/0').link('R2:g0/1', 'R3:g0/0').link('R3:g0/1', 'PC2:eth0')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '10.0.12.1/30')
    .ip('R2:g0/0', '10.0.12.2/30').ip('R2:g0/1', '10.0.23.1/30')
    .ip('R3:g0/0', '10.0.23.2/30').ip('R3:g0/1', '192.168.3.1/24')
    .ip('PC2:eth0', '192.168.3.10/24', { gateway: '192.168.3.1' })
    .route('R1', '192.168.3.0/24', '10.0.12.2').route('R1', '10.0.23.0/30', '10.0.12.2')
    .route('R2', '192.168.1.0/24', '10.0.12.1').route('R2', '192.168.3.0/24', '10.0.23.2')
    .route('R3', 'default', '10.0.23.1');
}

describe('ARP and ping inside one subnet', () => {
  it('resolves the MAC with ARP first, then exchanges echo and reply', () => {
    const sim = sameSubnet().build();
    const rec = collectEvents(sim);
    const res = pingFrom(sim, 'PC1', '192.168.1.20', { count: 2 });
    expect(res).toMatchObject({ target: '192.168.1.20', address: '192.168.1.20', sent: 2, received: 2 });
    expect(res.probes[0]).toEqual({ seq: 1, status: 'reply', from: '192.168.1.20', rttMs: 4, ttl: 64 });
    expect(res.probes[1].rttMs).toBe(2); // no ARP the second time
    const tx = rec.events.filter((e) => e.type === 'frame-tx').map((e) => (e.type === 'frame-tx' ? e.frame : undefined)!);
    expect(tx.map((f) => f.info)).toEqual([
      'Who has 192.168.1.20? Tell 192.168.1.10',
      `192.168.1.20 is at ${dev(sim, 'PC2').runtime.ports.eth0.mac}`,
      'Echo (ping) request id=1 seq=1',
      'Echo (ping) reply id=1 seq=1',
      'Echo (ping) request id=1 seq=2',
      'Echo (ping) reply id=1 seq=2',
    ]);
    expect(tx[0]).toMatchObject({ protocol: 'ARP', dstMac: 'ff:ff:ff:ff:ff:ff', srcMac: dev(sim, 'PC1').runtime.ports.eth0.mac, sizeBytes: 60 });
    expect(tx[1].dstMac).toBe(dev(sim, 'PC1').runtime.ports.eth0.mac); // unicast reply
    expect(tx.every((f) => f.traceId === res.traceId)).toBe(true);
    expect(new Set(tx.map((f) => f.id)).size).toBe(6);
    // complete summary with the layer breakdown
    expect(tx[2]).toMatchObject({ protocol: 'ICMP', srcIp: '192.168.1.10', dstIp: '192.168.1.20', ttl: 64, sizeBytes: 98 });
    expect(tx[2].layers.map((l) => `${l.layer} ${l.title}`)).toEqual(['2 Ethernet II', '3 IPv4', '3 ICMP']);
    expect(tx[2].layers[1].fields).toMatchObject({ Source: '192.168.1.10', Destination: '192.168.1.20', TTL: '64', Protocol: 'ICMP (1)' });
    expect(tx[0].layers[1]).toMatchObject({ title: 'ARP', fields: { Opcode: 'request (1)', 'Target IP': '192.168.1.20', 'Target MAC': '00:00:00:00:00:00' } });
    expect(rec.events.filter((e) => e.type === 'frame-rx')).toHaveLength(6);

    expect(dev(sim, 'PC1').runtime.arpTable).toEqual([{ ip: '192.168.1.20', mac: dev(sim, 'PC2').runtime.ports.eth0.mac, interface: 'eth0', learnedAt: expect.any(Number) }]);
    expect(dev(sim, 'PC2').runtime.arpTable.map((e) => e.ip)).toEqual(['192.168.1.10']);
    expect(rec.events.some((e) => e.type === 'table-change' && e.table === 'arp' && e.deviceId === id(sim, 'PC1'))).toBe(true);
  });

  it('retries ARP and reports host unreachable when nobody answers', () => {
    const sim = sameSubnet().build();
    const rec = collectEvents(sim);
    const start = sim.now;
    const probe = one(sim, 'PC1', '192.168.1.99');
    expect(probe).toEqual({ seq: 1, status: 'unreachable', from: '192.168.1.10', detail: 'host-unreachable' });
    const requests = rec.events.filter((e) => e.type === 'frame-tx' && e.frame.protocol === 'ARP');
    expect(requests.map((e) => e.time - start)).toEqual([0, 500, 1000]);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'arp-failed' && e.frame.protocol === 'ICMP')).toBe(true);
    expect(rec.events.filter((e) => e.type === 'frame-tx' && e.frame.protocol === 'ICMP')).toHaveLength(0);
    expect(dev(sim, 'PC1').runtime.arpTable).toHaveLength(0);
  });

  it('expires and clears ARP entries', () => {
    const b = sameSubnet();
    b.sim.setOptions({ arpTimeoutMs: 60_000 });
    const sim = b.build();
    ok(sim, 'PC1', '192.168.1.20');
    sim.advance(59_000);
    expect(dev(sim, 'PC1').runtime.arpTable).toHaveLength(1);
    sim.advance(2_000);
    expect(dev(sim, 'PC1').runtime.arpTable).toHaveLength(0);
    ok(sim, 'PC1', '192.168.1.20');
    expect(dev(sim, 'PC1').runtime.arpTable).toHaveLength(1);
    sim.clearTable(id(sim, 'PC1'), 'arp');
    expect(dev(sim, 'PC1').runtime.arpTable).toHaveLength(0);
  });

  it('answers on its own addresses without touching the wire', () => {
    const sim = sameSubnet().build();
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '192.168.1.10')).toMatchObject({ status: 'reply', from: '192.168.1.10', rttMs: 0 });
    expect(one(sim, 'PC1', '127.0.0.1')).toMatchObject({ status: 'reply', from: '127.0.0.1' });
    expect(one(sim, 'PC1', 'localhost')).toMatchObject({ status: 'reply' });
    expect(rec.events.filter((e) => e.type === 'frame-tx')).toHaveLength(0);
  });

  it('wrong mask: the request arrives but the answer has nowhere to go', () => {
    const b = sameSubnet().ip('PC2:eth0', '192.168.1.200/25');
    const sim = b.build();
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '192.168.1.200')).toEqual({ seq: 1, status: 'timeout' });
    // PC2 answered ARP and received the echo, but 192.168.1.10 is outside 192.168.1.128/25 and it has no gateway
    expect(rec.events.some((e) => e.type === 'frame-rx' && e.at.deviceId === id(sim, 'PC2') && e.frame.protocol === 'ICMP')).toBe(true);
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.frame.info.startsWith('Echo (ping) reply'))).toBe(false);
    expect(one(sim, 'PC2', '192.168.1.10')).toMatchObject({ status: 'no-route', detail: 'no-route' });
    b.ip('PC2:eth0', '192.168.1.200/24');
    expect(ok(sim, 'PC1', '192.168.1.200')).toBe(true);
  });

  it('reports errors that prevent the ping from starting', () => {
    const sim = sameSubnet().build();
    expect(pingFrom(sim, 'PC1', 'nowhere.example')).toMatchObject({ sent: 0, received: 0, error: 'unknown-host' });
    expect(pingFrom(sim, 'PC1', '192.168.1.20', { source: '9.9.9.9' }).error).toBe('bad-source');
    sim.setPower(id(sim, 'PC1'), false);
    expect(pingFrom(sim, 'PC1', '192.168.1.20').error).toBe('device-off');
    expect(runTask(sim, sim.ping('ghost', '192.168.1.20')).error).toBe('unknown-device');
  });

  it('calls onProbe for each probe, supports sequential mode and cancel', () => {
    const sim = sameSubnet().build();
    const seen: number[] = [];
    const t0 = sim.now;
    const res = pingFrom(sim, 'PC1', '192.168.1.20', { count: 5, sequential: true, onProbe: (p) => seen.push(p.seq) });
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(res.received).toBe(5);
    expect(sim.now - t0).toBeLessThan(100); // IOS style: no pause between probes
    const t1 = sim.now;
    pingFrom(sim, 'PC1', '192.168.1.20', { count: 3 });
    expect(sim.now - t1).toBeGreaterThanOrEqual(2000); // Linux style: one per second

    const task = sim.ping(id(sim, 'PC1'), '192.168.1.20', { count: 100 });
    sim.advance(2500);
    expect(task.settled).toBe(false);
    expect(sim.hasPendingTraffic()).toBe(true);
    task.cancel();
    expect(task.settled).toBe(true);
    expect(task.result).toMatchObject({ sent: 3, received: 3 });
    expect(sim.hasPendingTraffic()).toBe(false);
  });

  it('resolves names from the hosts table (promise API)', async () => {
    const b = sameSubnet().configure('PC1', (c) => c.hosts.push({ name: 'Server.Lab', address: '192.168.1.20' }));
    const sim = b.build();
    const task = sim.ping(id(sim, 'PC1'), 'server.lab', { count: 1 });
    sim.advance(100);
    const res = await task.promise;
    expect(res).toMatchObject({ target: 'server.lab', address: '192.168.1.20', received: 1 });
    expect(runTask(sim, sim.resolveName(id(sim, 'PC1'), 'SERVER.LAB'))).toEqual({ address: '192.168.1.20' });
    expect(runTask(sim, sim.resolveName(id(sim, 'PC1'), '10.1.2.3'))).toEqual({ address: '10.1.2.3' });
    expect(runTask(sim, sim.resolveName(id(sim, 'PC1'), 'other.lab'))).toEqual({ error: 'unknown-host' });
  });
});

describe('routing table', () => {
  it('has connected and local routes only for interfaces that are up/up with an address', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').link('PC1:eth0', 'R1:g0/0');
    const sim = b.sim;
    b.iface('R1:g0/0', (i) => (i.ipv4 = { address: '192.168.1.1', mask: '255.255.255.0' }));
    b.iface('R1:g0/1', (i) => {
      i.ipv4 = { address: '10.0.0.1', mask: '255.255.255.252' };
      i.shutdown = false;
    });
    expect(routes(sim, 'R1')).toEqual([]); // g0/0 is shutdown, g0/1 has no cable
    expect(dev(sim, 'R1').runtime.interfaces['GigabitEthernet0/1']).toMatchObject({ adminDown: false, linkUp: false, protocolUp: false, ipv4: { address: '10.0.0.1' } });
    const rec = collectEvents(sim);
    b.noShutdown('R1:g0/0');
    expect(routes(sim, 'R1')).toEqual(['connected 192.168.1.0/24 GigabitEthernet0/0 [0]', 'local 192.168.1.1/32 GigabitEthernet0/0 [0]']);
    expect(rec.events.some((e) => e.type === 'table-change' && e.table === 'route')).toBe(true);
    expect(rec.events.some((e) => e.type === 'port-state' && e.what === 'protocol' && e.at.port === 'GigabitEthernet0/0')).toBe(true);
    sim.setPower(id(sim, 'PC1'), false);
    expect(routes(sim, 'R1')).toEqual([]);
  });

  it('installs static routes only while their next hop is reachable, default route and host gateway included', () => {
    const sim = chain().build();
    expect(routes(sim, 'R1', 'static')).toEqual(['static 192.168.3.0/24 via 10.0.12.2 GigabitEthernet0/1 [1]', 'static 10.0.23.0/30 via 10.0.12.2 GigabitEthernet0/1 [1]']);
    expect(routes(sim, 'R3', 'static')).toEqual(['static 0.0.0.0/0 via 10.0.23.1 GigabitEthernet0/0 [1]']);
    expect(routes(sim, 'PC1', 'static')).toEqual(['static 0.0.0.0/0 via 192.168.1.1 eth0 [1]']);
    sim.configure(id(sim, 'R1'), (c) => (c.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.shutdown = true));
    expect(routes(sim, 'R1', 'static')).toEqual([]);
    expect(routes(sim, 'R2', 'static')).toEqual(['static 192.168.3.0/24 via 10.0.23.2 GigabitEthernet0/1 [1]']);
  });

  it('uses the longest prefix and resolves recursive next hops', () => {
    const b = chain()
      .loopback('R2', 0, '2.2.2.2/32')
      .loopback('R2', 1, '172.16.0.1/16')
      .route('R1', '2.2.2.2/32', '10.0.12.2')
      .route('R1', '172.16.0.0/16', '2.2.2.2') // next hop is not connected: resolved through the /32 above
      .route('R1', '172.16.5.0/24', '192.168.1.10') // more specific, pointing the wrong way
      .route('R2', '172.16.5.0/24', '10.0.23.2');
    const sim = b.build();
    expect(routes(sim, 'R1', 'static')).toContain('static 172.16.0.0/16 via 2.2.2.2 GigabitEthernet0/1 [1]');
    expect(dev(sim, 'R2').runtime.interfaces.Loopback0).toMatchObject({ kind: 'loopback', linkUp: true, protocolUp: true });
    expect(one(sim, 'PC1', '2.2.2.2')).toMatchObject({ status: 'reply', from: '2.2.2.2', ttl: 254 });
    expect(ok(sim, 'PC1', '172.16.0.1')).toBe(true);
    // 172.16.5.5 matches the /24 first: R1 hands it to PC1, which is not a router
    const rec = collectEvents(sim);
    expect(one(sim, 'R1', '172.16.5.5', { timeoutMs: 500 }).status).toBe('timeout');
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.deviceId === id(sim, 'PC1') && e.reason === 'not-for-me')).toBe(true);
  });

  it('floating static route takes over when the primary path goes down', () => {
    const b = topology()
      .device('R1', 'router-4g').device('R2', 'router-4g').device('R3', 'router-4g').device('SW1', 'switch-8').device('PC1', 'pc').device('PC2', 'pc')
      .link('PC1:eth0', 'R1:g0/0').link('R1:g0/1', 'R2:g0/0').link('R1:g0/2', 'R3:g0/0')
      .link('R2:g0/1', 'SW1:fa0/1').link('R3:g0/1', 'SW1:fa0/2').link('PC2:eth0', 'SW1:fa0/3')
      .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
      .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '10.0.12.1/30').ip('R1:g0/2', '10.0.13.1/30')
      .ip('R2:g0/0', '10.0.12.2/30').ip('R2:g0/1', '192.168.2.1/24')
      .ip('R3:g0/0', '10.0.13.2/30').ip('R3:g0/1', '192.168.2.2/24')
      .ip('PC2:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' })
      .route('R1', '192.168.2.0/24', '10.0.12.2').route('R1', '192.168.2.0/24', '10.0.13.2', 200)
      .route('R2', '192.168.1.0/24', '10.0.12.1').route('R2', '192.168.1.0/24', '192.168.2.2', 200)
      .route('R3', '192.168.1.0/24', '10.0.13.1');
    const sim = b.build();
    expect(routes(sim, 'R1', 'static')).toEqual(['static 192.168.2.0/24 via 10.0.12.2 GigabitEthernet0/1 [1]']);
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    expect(trace(sim, 'PC1', '192.168.2.10').map((h) => h.address)).toEqual(['192.168.1.1', '10.0.12.2', '192.168.2.10']);

    sim.setLinkFault(sim.getLinkAt({ deviceId: id(sim, 'R1'), port: 'GigabitEthernet0/1' })!.link.id, 'cut');
    expect(routes(sim, 'R1', 'static')).toEqual(['static 192.168.2.0/24 via 10.0.13.2 GigabitEthernet0/2 [200]']);
    expect(routes(sim, 'R2', 'static')).toEqual(['static 192.168.1.0/24 via 192.168.2.2 GigabitEthernet0/1 [200]']);
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    expect(trace(sim, 'PC1', '192.168.2.10').map((h) => h.address)).toEqual(['192.168.1.1', '10.0.13.2', '192.168.2.10']);

    sim.setLinkFault(sim.getLinkAt({ deviceId: id(sim, 'R1'), port: 'GigabitEthernet0/1' })!.link.id, null);
    expect(routes(sim, 'R1', 'static')).toEqual(['static 192.168.2.0/24 via 10.0.12.2 GigabitEthernet0/1 [1]']);
  });

  it('exit-interface-only static routes work on Ethernet thanks to proxy ARP on the next router', () => {
    const b = chain();
    b.configure('R1', (c) => (c.staticRoutes = []));
    b.route('R1', '192.168.3.0/24', 'g0/1');
    const sim = b.build();
    expect(routes(sim, 'R1', 'static')).toEqual(['static 192.168.3.0/24 GigabitEthernet0/1 [1]']);
    expect(ok(sim, 'PC1', '192.168.3.10')).toBe(true);
    // R1 believes 192.168.3.10 is on the wire and R2 answered for it with its own MAC
    expect(dev(sim, 'R1').runtime.arpTable).toContainEqual(expect.objectContaining({ ip: '192.168.3.10', mac: dev(sim, 'R2').runtime.ports['GigabitEthernet0/0'].mac, interface: 'GigabitEthernet0/1' }));
  });
});

describe('ping across routers', () => {
  it('crosses one router: the frame is rewritten hop by hop and TTL drops by one', () => {
    const sim = oneRouter().build();
    const rec = collectEvents(sim);
    const res = pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 });
    expect(res.probes[0]).toMatchObject({ status: 'reply', from: '192.168.2.10', ttl: 63 });
    const r1 = dev(sim, 'R1').runtime.ports;
    const echo = rec.events.filter((e) => e.type === 'frame-tx' && e.frame.info.startsWith('Echo (ping) request')).map((e) => (e.type === 'frame-tx' ? e.frame : undefined)!);
    expect(echo).toHaveLength(2);
    expect(echo[0]).toMatchObject({ dstMac: r1['GigabitEthernet0/0'].mac, ttl: 64, dstIp: '192.168.2.10' }); // to the gateway's MAC, not the target's
    expect(echo[1]).toMatchObject({ srcMac: r1['GigabitEthernet0/1'].mac, dstMac: dev(sim, 'PC2').runtime.ports.eth0.mac, ttl: 63, srcIp: '192.168.1.10' });
    // PC1 only ever ARPs for its gateway
    expect(dev(sim, 'PC1').runtime.arpTable.map((e) => e.ip)).toEqual(['192.168.1.1']);
    expect(dev(sim, 'R1').runtime.arpTable.map((e) => e.ip).sort()).toEqual(['192.168.1.10', '192.168.2.10']);
  });

  it('fails without a default gateway and with a wrong one', () => {
    const b = oneRouter();
    b.configure('PC1', (c) => delete c.defaultGateway);
    const sim = b.build();
    expect(one(sim, 'PC1', '192.168.2.10')).toEqual({ seq: 1, status: 'no-route', detail: 'no-route' });
    b.gateway('PC1', '192.168.1.254'); // nobody has that address
    expect(one(sim, 'PC1', '192.168.2.10')).toEqual({ seq: 1, status: 'unreachable', from: '192.168.1.10', detail: 'host-unreachable' });
    b.gateway('PC1', '192.168.2.1'); // not in PC1's subnet: unusable, the route is not even installed
    expect(routes(sim, 'PC1', 'static')).toEqual([]);
    expect(one(sim, 'PC1', '192.168.2.10').status).toBe('no-route');
    b.gateway('PC1', '192.168.1.1');
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    // the far side needs its gateway too: the request arrives, the reply cannot leave
    b.configure('PC2', (c) => delete c.defaultGateway);
    expect(one(sim, 'PC1', '192.168.2.10').status).toBe('timeout');
  });

  it('crosses several routers with static routes', () => {
    const sim = chain().build();
    expect(one(sim, 'PC1', '192.168.3.10')).toMatchObject({ status: 'reply', from: '192.168.3.10', ttl: 61 });
    expect(one(sim, 'PC2', '192.168.1.10')).toMatchObject({ status: 'reply', ttl: 61 });
    expect(one(sim, 'R1', '192.168.3.10')).toMatchObject({ status: 'reply', ttl: 62 });
    expect(one(sim, 'PC1', '10.0.23.2')).toMatchObject({ status: 'reply', from: '10.0.23.2', ttl: 253 }); // IOS answers with TTL 255
    expect(one(sim, 'R3', '192.168.1.10', { source: 'g0/1' })).toMatchObject({ status: 'reply' });
  });

  it('a Linux server forwards only with ip_forward on, and keeps using its default gateway', () => {
    // PC1 — SRV1(eth0/eth1) — R1 — PC2
    const b = topology()
      .device('SRV1', 'server-1u').device('R1', 'router-4g').device('PC1', 'pc').device('PC2', 'pc')
      .link('PC1:eth0', 'SRV1:eth0').link('SRV1:eth1', 'R1:g0/0').link('R1:g0/1', 'PC2:eth0')
      .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
      .ip('SRV1:eth0', '192.168.1.1/24').ip('SRV1:eth1', '10.0.0.2/30', { gateway: '10.0.0.1' })
      .ip('R1:g0/0', '10.0.0.1/30').ip('R1:g0/1', '192.168.2.1/24').route('R1', '192.168.1.0/24', '10.0.0.2')
      .ip('PC2:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' });
    const sim = b.build();
    expect(one(sim, 'SRV1', '192.168.2.10')).toMatchObject({ status: 'reply', ttl: 63 });
    expect(one(sim, 'PC1', '192.168.2.10').status).toBe('timeout'); // net.ipv4.ip_forward = 0
    b.configure('SRV1', (c) => (c.ipRouting = true));
    expect(one(sim, 'PC1', '192.168.2.10')).toMatchObject({ status: 'reply', ttl: 62 });
    expect(routes(sim, 'SRV1', 'static')).toEqual(['static 0.0.0.0/0 via 10.0.0.1 eth1 [1]']);
  });

  it('missing return route: the echo arrives, the reply dies on the way back', () => {
    const b = chain();
    b.configure('R3', (c) => (c.staticRoutes = []));
    const sim = b.build();
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '192.168.3.10')).toEqual({ seq: 1, status: 'timeout' });
    expect(rec.events.some((e) => e.type === 'frame-rx' && e.at.deviceId === id(sim, 'PC2') && e.frame.info.startsWith('Echo (ping) request'))).toBe(true);
    const drop = rec.events.find((e) => e.type === 'frame-drop' && e.reason === 'no-route');
    expect(drop).toMatchObject({ deviceId: id(sim, 'R3'), port: 'GigabitEthernet0/1', detail: 'no route to 192.168.1.10 in the routing table' });
    // R3 tells PC2 (the sender of the reply) that the network is unreachable
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.to.deviceId === id(sim, 'PC2') && e.frame.info === 'Destination unreachable (Network unreachable)')).toBe(true);
    // a ping sourced from R1's transit interface fails the same way, while one from R2 works
    expect(one(sim, 'R2', '192.168.3.10').status).toBe('reply');
    expect(one(sim, 'R1', '192.168.3.10').status).toBe('timeout');
  });
});

describe('ICMP errors and traceroute', () => {
  it('time exceeded comes back from the router where TTL ran out', () => {
    const sim = chain().build();
    expect(one(sim, 'PC1', '192.168.3.10', { ttl: 1 })).toEqual({ seq: 1, status: 'ttl-exceeded', from: '192.168.1.1', detail: 'ttl-exceeded' });
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '192.168.3.10', { ttl: 2 })).toMatchObject({ status: 'ttl-exceeded', from: '10.0.12.2' });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'ttl-expired' && e.deviceId === id(sim, 'R2'))).toBe(true);
    expect(one(sim, 'PC1', '192.168.3.10', { ttl: 4 }).status).toBe('reply');
  });

  it('traceroute lists every hop', () => {
    const sim = chain().build();
    const seen: number[] = [];
    const hops = trace(sim, 'PC1', '192.168.3.10', { onHop: (h: TracerouteHop) => seen.push(h.ttl) });
    expect(hops.map((h) => [h.ttl, h.address, h.reached])).toEqual([
      [1, '192.168.1.1', false],
      [2, '10.0.12.2', false],
      [3, '10.0.23.2', false],
      [4, '192.168.3.10', true],
    ]);
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(hops.every((h) => typeof h.rttMs === 'number' && h.rttMs > 0)).toBe(true);
    expect(trace(sim, 'R1', '192.168.3.10').map((h) => h.address)).toEqual(['10.0.12.2', '10.0.23.2', '192.168.3.10']);
    expect(sim.hasPendingTraffic()).toBe(false);
  });

  it('traceroute shows stars for silent hops, stops on unreachables and reports start errors', () => {
    const b = chain();
    b.configure('R3', (c) => (c.staticRoutes = [])); // R3 cannot answer PC1 any more
    const sim = b.build();
    const hops = trace(sim, 'PC1', '192.168.3.10', { maxHops: 5, timeoutMs: 300 });
    expect(hops.map((h) => h.address)).toEqual(['192.168.1.1', '10.0.12.2', undefined, undefined, undefined]);
    expect(hops[2]).toEqual({ ttl: 3, reached: false });

    const dead = trace(sim, 'PC1', '172.30.0.1');
    expect(dead).toEqual([{ ttl: 1, address: '192.168.1.1', rttMs: expect.any(Number), reached: false, error: 'net-unreachable' }]);

    const errors: string[] = [];
    expect(trace(sim, 'PC1', 'nope.example', { onError: (e: string) => errors.push(e) })).toEqual([]);
    b.configure('PC1', (c) => delete c.defaultGateway);
    expect(trace(sim, 'PC1', '192.168.3.10', { onError: (e: string) => errors.push(e) })).toEqual([]);
    expect(errors).toEqual(['unknown-host', 'no-route']);
  });

  it('network unreachable from a router without a route; host unreachable when ARP fails at the last hop', () => {
    const sim = chain().build();
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '172.30.0.1')).toEqual({ seq: 1, status: 'unreachable', from: '192.168.1.1', detail: 'net-unreachable' });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'no-route' && e.deviceId === id(sim, 'R1'))).toBe(true);
    expect(one(sim, 'PC1', '192.168.3.99')).toEqual({ seq: 1, status: 'unreachable', from: '10.0.23.2', detail: 'host-unreachable' });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'arp-failed' && e.deviceId === id(sim, 'R3'))).toBe(true);
  });

  it('a closed UDP port answers with port unreachable', () => {
    const sim = sameSubnet().build();
    const rec = collectEvents(sim);
    const hops = trace(sim, 'PC1', '192.168.1.20');
    expect(hops).toEqual([{ ttl: 1, address: '192.168.1.20', rttMs: expect.any(Number), reached: true }]);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-closed' && e.deviceId === id(sim, 'PC2'))).toBe(true);
    const error = rec.events.find((e) => e.type === 'frame-tx' && e.frame.protocol === 'ICMP');
    expect(error?.type === 'frame-tx' && error.frame.info).toBe('Destination unreachable (Port unreachable)');
    const probe = rec.events.find((e) => e.type === 'frame-tx' && e.frame.protocol === 'UDP');
    expect(probe?.type === 'frame-tx' && probe.frame).toMatchObject({ dstPort: 33435, ttl: 1 });
    expect(probe?.type === 'frame-tx' && probe.frame.layers.map((l) => l.title)).toEqual(['Ethernet II', 'IPv4', 'UDP']);
  });
});

describe('inter-VLAN routing', () => {
  it('router-on-a-stick: dot1q subinterfaces on a trunk', () => {
    const b = topology()
      .device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc')
      .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW1:fa0/2')
      .access('SW1:fa0/1', 10).access('SW1:fa0/2', 20).vlan('SW1', 99).trunk('SW1:g0/1', { native: 99 })
      .subinterface('R1:g0/0.10', 10, '192.168.10.1/24')
      .subinterface('R1:g0/0.20', 20, '192.168.20.1/24')
      .subinterface('R1:g0/0.99', 99, '192.168.99.1/24', { native: true })
      .svi('SW1', 99, '192.168.99.2/24')
      .ip('PC1:eth0', '192.168.10.10/24', { gateway: '192.168.10.1' })
      .ip('PC2:eth0', '192.168.20.10/24', { gateway: '192.168.20.1' });
    const sim = b.build();
    expect(dev(sim, 'R1').runtime.interfaces['GigabitEthernet0/0.10']).toMatchObject({ kind: 'subinterface', linkUp: true, protocolUp: true, ipv4: { address: '192.168.10.1' } });
    expect(routes(sim, 'R1', 'connected')).toEqual([
      'connected 192.168.10.0/24 GigabitEthernet0/0.10 [0]',
      'connected 192.168.20.0/24 GigabitEthernet0/0.20 [0]',
      'connected 192.168.99.0/24 GigabitEthernet0/0.99 [0]',
    ]);
    const trunk = sim.getLinkAt({ deviceId: id(sim, 'R1'), port: 'GigabitEthernet0/0' })!.link.id;
    const rec = collectEvents(sim);
    expect(one(sim, 'PC1', '192.168.20.10')).toMatchObject({ status: 'reply', ttl: 63 });
    const tags = rec.events.filter((e) => e.type === 'frame-tx' && e.linkId === trunk && e.frame.protocol === 'ICMP').map((e) => e.type === 'frame-tx' && e.frame.vlan);
    expect(tags).toEqual([10, 20, 20, 10]); // in on VLAN 10, out on VLAN 20, and back
    // the native subinterface talks untagged
    rec.clear();
    expect(one(sim, 'R1', '192.168.99.2')).toMatchObject({ status: 'reply', ttl: 255 });
    expect(rec.events.filter((e) => e.type === 'frame-tx' && e.linkId === trunk).every((e) => e.type === 'frame-tx' && e.frame.vlan === undefined)).toBe(true);
    // a subinterface without encapsulation, or whose VLAN the trunk does not carry, does not work
    b.trunk('SW1:g0/1', { native: 99, allowed: [10, 99] });
    sim.advance(5000);
    expect(ok(sim, 'PC1', '192.168.20.10')).toBe(false);
    expect(ok(sim, 'PC1', '192.168.10.1')).toBe(true);
    b.iface('R1:g0/0.10', (i) => delete i.dot1q);
    expect(dev(sim, 'R1').runtime.interfaces['GigabitEthernet0/0.10']).toMatchObject({ linkUp: true, protocolUp: false });
    expect(ok(sim, 'PC1', '192.168.10.1')).toBe(false);
    // shutting the physical port takes every subinterface with it
    b.shutdown('R1:g0/0');
    expect(routes(sim, 'R1')).toEqual([]);
  });

  it('layer-3 switch routes between its SVIs when ip routing is on', () => {
    const b = topology()
      .device('MLS', 'switch-l3-24').device('PC1', 'pc').device('PC2', 'pc').device('R1', 'router-4g')
      .link('PC1:eth0', 'MLS:g1/0/1').link('PC2:eth0', 'MLS:g1/0/2').link('R1:g0/0', 'MLS:g1/0/24')
      .access('MLS:g1/0/1', 10).access('MLS:g1/0/2', 20).vlan('MLS', 30)
      .svi('MLS', 10, '192.168.10.1/24').svi('MLS', 20, '192.168.20.1/24').svi('MLS', 30, '192.168.30.1/24')
      .iface('MLS:g1/0/24', (i) => {
        delete i.switchport; // `no switchport`: a routed port
        i.ipv4 = { address: '10.0.0.1', mask: '255.255.255.252' };
      })
      .ip('R1:g0/0', '10.0.0.2/30').route('R1', 'default', '10.0.0.1')
      .ip('PC1:eth0', '192.168.10.10/24', { gateway: '192.168.10.1' })
      .ip('PC2:eth0', '192.168.20.10/24', { gateway: '192.168.20.1' });
    const sim = b.build();
    expect(dev(sim, 'MLS').config.ipRouting).toBe(false);
    expect(ok(sim, 'PC1', '192.168.10.1')).toBe(true); // its own gateway answers…
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '192.168.20.10')).toBe(false); // …but nothing is routed yet
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.deviceId === id(sim, 'MLS') && e.detail.includes('IP routing is off'))).toBe(true);

    b.configure('MLS', (c) => (c.ipRouting = true));
    expect(one(sim, 'PC1', '192.168.20.10')).toMatchObject({ status: 'reply', ttl: 63 });
    expect(one(sim, 'PC2', '10.0.0.2')).toMatchObject({ status: 'reply', ttl: 254 });
    expect(one(sim, 'R1', '192.168.10.10')).toMatchObject({ status: 'reply' });
    // SVI state: Vlan30 exists but no port carries it → up/down, no route
    expect(dev(sim, 'MLS').runtime.interfaces.Vlan10).toMatchObject({ kind: 'svi', linkUp: true, protocolUp: true, mac: dev(sim, 'MLS').baseMac });
    expect(dev(sim, 'MLS').runtime.interfaces.Vlan30).toMatchObject({ linkUp: true, protocolUp: false });
    expect(routes(sim, 'MLS', 'connected')).toEqual([
      'connected 10.0.0.0/30 GigabitEthernet1/0/24 [0]',
      'connected 192.168.10.0/24 Vlan10 [0]',
      'connected 192.168.20.0/24 Vlan20 [0]',
    ]);
    // unplugging the only port of VLAN 20 takes the SVI and its route down
    sim.disconnect(sim.getLinkAt({ deviceId: id(sim, 'PC2'), port: 'eth0' })!.link.id);
    expect(dev(sim, 'MLS').runtime.interfaces.Vlan20).toMatchObject({ linkUp: true, protocolUp: false });
    expect(routes(sim, 'MLS', 'connected')).not.toContain('connected 192.168.20.0/24 Vlan20 [0]');
    expect(dev(sim, 'MLS').runtime.logs.at(-1)).toMatchObject({ facility: 'LINEPROTO', mnemonic: 'UPDOWN', message: 'Line protocol on Interface Vlan20, changed state to down' });
    expect(one(sim, 'PC1', '192.168.20.10')).toMatchObject({ status: 'unreachable', from: '192.168.10.1', detail: 'net-unreachable' });
  });

  it('a layer-2 switch is an IP host through its management SVI and default gateway', () => {
    const b = topology()
      .device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc')
      .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'R1:g0/1')
      .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '192.168.2.1/24')
      .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
      .ip('PC2:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' });
    const sim = b.build();
    expect(dev(sim, 'SW1').runtime.interfaces.Vlan1).toMatchObject({ adminDown: true, linkUp: false, protocolUp: false }); // factory default: shutdown
    b.svi('SW1', 1, '192.168.1.2/24');
    expect(dev(sim, 'SW1').runtime.interfaces.Vlan1).toMatchObject({ adminDown: false, linkUp: true, protocolUp: true });
    expect(one(sim, 'PC1', '192.168.1.2')).toMatchObject({ status: 'reply', from: '192.168.1.2', ttl: 255 });
    expect(one(sim, 'SW1', '192.168.1.10')).toMatchObject({ status: 'reply' });
    // from another network it needs `ip default-gateway`
    expect(one(sim, 'PC2', '192.168.1.2').status).toBe('timeout');
    expect(one(sim, 'SW1', '192.168.2.10').status).toBe('no-route');
    b.gateway('SW1', '192.168.1.1');
    expect(one(sim, 'PC2', '192.168.1.2')).toMatchObject({ status: 'reply', ttl: 254 });
    expect(one(sim, 'SW1', '192.168.2.10')).toMatchObject({ status: 'reply' });
    // …and it never forwards for others
    b.gateway('PC1', '192.168.1.2');
    expect(one(sim, 'PC1', '192.168.2.10').status).toBe('timeout');
    // the SVI follows its VLAN: with every VLAN 1 port down it goes down
    b.shutdown('SW1:g0/1').shutdown('SW1:fa0/1');
    expect(dev(sim, 'SW1').runtime.interfaces.Vlan1).toMatchObject({ linkUp: true, protocolUp: false });
    expect(routes(sim, 'SW1')).toEqual([]);
  });
});
