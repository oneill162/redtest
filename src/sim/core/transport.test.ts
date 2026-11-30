import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import { collectEvents, runTask, topology, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const probe = (sim: Simulator, from: string, target: string, port: number, opts = {}) => runTask(sim, sim.tcpProbe(id(sim, from), target, port, opts));
const get = (sim: Simulator, from: string, target: string, opts = {}) => runTask(sim, sim.httpGet(id(sim, from), target, opts));

/** PC1 — R1 — SRV1 (+ PC2 on the server LAN side of R1 g0/2, without a gateway). */
function net(): TopologyBuilder {
  return topology()
    .device('R1', 'router-4g').device('PC1', 'pc').device('SRV1', 'server-1u').device('PC2', 'pc')
    .link('PC1:eth0', 'R1:g0/0').link('SRV1:eth0', 'R1:g0/1').link('PC2:eth0', 'R1:g0/2')
    .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '192.168.2.1/24').ip('R1:g0/2', '192.168.3.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('SRV1:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' })
    .ip('PC2:eth0', '192.168.3.10/24')
    .configure('PC1', (c) => c.hosts.push({ name: 'srv1.lab', address: '192.168.2.10' }));
}

describe('tcpProbe', () => {
  it('open: handshake, greeting and orderly close across a router', () => {
    const sim = net().build();
    probe(sim, 'PC1', '192.168.2.10', 22); // warm the ARP caches
    sim.advance(100);
    const rec = collectEvents(sim);
    const res = probe(sim, 'PC1', 'srv1.lab', 22);
    sim.advance(100); // let the FIN exchange finish
    expect(res).toEqual({ status: 'open', address: '192.168.2.10', banner: 'SSH-2.0-OpenSSH_9.6', rttMs: 4, deviceId: id(sim, 'SRV1'), traceId: expect.any(Number) });
    const fromClient = rec.events.filter((e) => e.type === 'frame-tx' && e.from.deviceId === id(sim, 'PC1')).map((e) => (e.type === 'frame-tx' ? e.frame.info.replace(/^\d+ → 22 /, '') : ''));
    expect(fromClient).toEqual(['[SYN] Seq=0 Ack=0 Len=0', '[ACK] Seq=1 Ack=1 Len=0', '[FIN, ACK] Seq=1 Ack=22 Len=0', '[ACK] Seq=2 Ack=23 Len=0']);
    const fromServer = rec.events.filter((e) => e.type === 'frame-tx' && e.from.deviceId === id(sim, 'SRV1')).map((e) => (e.type === 'frame-tx' ? e.frame : undefined)!);
    expect(fromServer.map((f) => f.protocol)).toEqual(['TCP', 'SSH', 'TCP']);
    expect(fromServer[0].info).toMatch(/^22 → \d+ \[SYN, ACK\] Seq=0 Ack=1 Len=0$/);
    expect(fromServer[1]).toMatchObject({ info: 'SSH-2.0-OpenSSH_9.6', srcPort: 22, srcIp: '192.168.2.10', dstIp: '192.168.1.10' });
    expect(fromServer[1].layers.map((l) => l.title)).toEqual(['Ethernet II', 'IPv4', 'TCP', 'SSH']);
    expect(fromServer[1].layers[2].fields).toMatchObject({ 'Source Port': '22', Flags: 'PSH, ACK' });
    expect(rec.events.every((e) => e.type !== 'frame-tx' || e.frame.traceId === res.traceId)).toBe(true);
    sim.advance(3000);
    expect(sim.hasPendingTraffic()).toBe(false);
  });

  it('refused: a closed port answers with RST', () => {
    const sim = net().build();
    const rec = collectEvents(sim);
    const res = probe(sim, 'PC1', '192.168.2.10', 81);
    expect(res).toMatchObject({ status: 'refused', address: '192.168.2.10' });
    expect(res.banner).toBeUndefined();
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-closed' && e.deviceId === id(sim, 'SRV1') && e.detail === 'TCP port 81 is closed: connection refused')).toBe(true);
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.from.deviceId === id(sim, 'SRV1') && e.frame.info.includes('[RST, ACK]'))).toBe(true);
    expect(probe(sim, 'PC1', '192.168.2.10', 22).status).toBe('open');
    // a PC does not run an SSH server by default
    expect(probe(sim, 'SRV1', '192.168.1.10', 22).status).toBe('refused');
  });

  it('timeout: silence when the answer cannot come back, with SYN retransmissions', () => {
    const sim = net().build();
    sim.configure(id(sim, 'PC2'), (c) => (c.services.ssh.enabled = true));
    probe(sim, 'PC1', '192.168.2.10', 22); // warm the ARP cache of PC1
    sim.advance(100);
    const rec = collectEvents(sim);
    const t0 = sim.now;
    const res = probe(sim, 'PC1', '192.168.3.10', 22); // PC2 has no gateway: its SYN-ACK has no route
    expect(res).toEqual({ status: 'timeout', address: '192.168.3.10', traceId: expect.any(Number) });
    expect(sim.now - t0).toBeGreaterThanOrEqual(5000);
    const syns = rec.events.filter((e) => e.type === 'frame-tx' && e.from.deviceId === id(sim, 'PC1') && e.frame.info.includes('[SYN]'));
    expect(syns.map((e) => e.time - t0)).toEqual([0, 1000, 3000]);
    expect(probe(sim, 'PC1', '192.168.3.10', 22, { timeoutMs: 400 }).status).toBe('timeout');
  });

  it('unreachable, no-route and unknown-host', () => {
    const sim = net().build();
    expect(probe(sim, 'PC1', '192.168.2.99', 22)).toMatchObject({ status: 'unreachable', address: '192.168.2.99' }); // ICMP host unreachable from R1
    expect(probe(sim, 'PC1', '172.16.0.1', 22).status).toBe('unreachable'); // ICMP net unreachable from R1
    expect(probe(sim, 'PC2', '192.168.1.10', 22)).toMatchObject({ status: 'no-route' });
    expect(probe(sim, 'PC1', 'unknown.lab', 22)).toEqual({ status: 'unknown-host' });
    expect(probe(sim, 'PC1', '192.168.1.99', 22).status).toBe('unreachable'); // local ARP failure
    sim.setPower(id(sim, 'PC1'), false);
    expect(probe(sim, 'PC1', '192.168.2.10', 22).status).toBe('unreachable');
  });

  it('can be cancelled', () => {
    const sim = net().build();
    const task = sim.tcpProbe(id(sim, 'PC1'), '192.168.3.10', 22);
    sim.advance(500);
    expect(task.settled).toBe(false);
    task.cancel();
    expect(task.result).toMatchObject({ status: 'timeout', address: '192.168.3.10' });
    expect(sim.hasPendingTraffic()).toBe(false);
  });
});

describe('listening ports derived from configuration', () => {
  it('IOS: telnet by default, SSH only with transport input ssh + domain name + RSA key', () => {
    const b = net();
    const sim = b.build();
    expect(sim.listeningPorts(id(sim, 'R1'))).toEqual([{ protocol: 'tcp', port: 23, name: 'telnet' }]);
    expect(probe(sim, 'PC1', '192.168.1.1', 23)).toMatchObject({ status: 'open', deviceId: id(sim, 'R1') });
    expect(probe(sim, 'PC1', '192.168.1.1', 22).status).toBe('refused');

    b.configure('R1', (c) => (c.ios!.lineVty.transportInput = ['ssh']));
    expect(sim.listeningPorts(id(sim, 'R1'))).toEqual([]); // no key yet: nothing listens
    expect(probe(sim, 'PC1', '192.168.1.1', 23).status).toBe('refused');
    expect(probe(sim, 'PC1', '192.168.1.1', 22).status).toBe('refused');
    b.configure('R1', (c) => (c.ios!.domainName = 'lab.local'));
    expect(probe(sim, 'PC1', '192.168.1.1', 22).status).toBe('refused');
    b.configure('R1', (c) => {
      c.ios!.cryptoKeyBits = 2048;
      c.ios!.sshVersion = 2;
    });
    expect(sim.listeningPorts(id(sim, 'R1'))).toEqual([{ protocol: 'tcp', port: 22, name: 'ssh' }]);
    expect(probe(sim, 'PC1', '192.168.1.1', 22)).toMatchObject({ status: 'open', banner: 'SSH-2.0-RedLab_IOS' });
    expect(probe(sim, 'SRV1', '192.168.1.1', 22).status).toBe('open'); // any address of the router works
  });

  it('Linux: ssh, http and generic listeners follow services config', () => {
    const b = net();
    const sim = b.build();
    expect(sim.listeningPorts(id(sim, 'SRV1'))).toEqual([{ protocol: 'tcp', port: 22, name: 'ssh' }]);
    expect(sim.listeningPorts(id(sim, 'PC1'))).toEqual([]);
    b.configure('SRV1', (c) => {
      c.services.ssh.port = 2222;
      c.services.http.enabled = true;
      c.services.tcpListeners.push({ name: 'mysql', port: 3306, enabled: true, banner: '5.7.42-log' }, { name: 'redis', port: 6379, enabled: false });
    });
    expect(sim.listeningPorts(id(sim, 'SRV1'))).toEqual([
      { protocol: 'tcp', port: 80, name: 'http' },
      { protocol: 'tcp', port: 2222, name: 'ssh' },
      { protocol: 'tcp', port: 3306, name: 'mysql' },
    ]);
    expect(probe(sim, 'PC1', '192.168.2.10', 22).status).toBe('refused');
    expect(probe(sim, 'PC1', '192.168.2.10', 2222).status).toBe('open');
    expect(probe(sim, 'PC1', '192.168.2.10', 3306)).toMatchObject({ status: 'open', banner: '5.7.42-log' });
    expect(probe(sim, 'PC1', '192.168.2.10', 6379).status).toBe('refused');
    expect(probe(sim, 'PC1', '192.168.2.10', 80)).toMatchObject({ status: 'open' });
    sim.setPower(id(sim, 'SRV1'), false);
    expect(sim.listeningPorts(id(sim, 'SRV1'))).toEqual([]);
  });
});

describe('httpGet', () => {
  function web(): TopologyBuilder {
    return net().configure('SRV1', (c) => {
      c.services.http = { enabled: true, port: 80, pages: { '/': '<h1>Intranet</h1>', '/docs/index.html': 'docs' } };
    });
  }

  it('fetches pages over a real TCP exchange', () => {
    const sim = web().build();
    get(sim, 'PC1', '192.168.2.10');
    const rec = collectEvents(sim);
    const res = get(sim, 'PC1', 'srv1.lab');
    expect(res).toEqual({ status: 'ok', httpCode: 200, body: '<h1>Intranet</h1>', address: '192.168.2.10', rttMs: 4, deviceId: id(sim, 'SRV1'), traceId: expect.any(Number) });
    const http = rec.events.filter((e) => e.type === 'frame-tx' && e.frame.protocol === 'HTTP').map((e) => (e.type === 'frame-tx' ? e.frame : undefined)!);
    expect(http.map((f) => f.info)).toEqual(['GET / HTTP/1.1', 'GET / HTTP/1.1', 'HTTP/1.1 200 OK', 'HTTP/1.1 200 OK']); // two hops each
    expect(http[0].layers.at(-1)).toMatchObject({ layer: 7, title: 'HTTP', fields: { method: 'GET', path: '/', host: 'srv1.lab' } });
    expect(get(sim, 'PC1', '192.168.2.10', { path: '/docs/' })).toMatchObject({ status: 'ok', body: 'docs' });
    expect(get(sim, 'PC1', '192.168.2.10', { path: 'missing.html' })).toMatchObject({ status: 'not-found', httpCode: 404 });
    sim.advance(3000);
    expect(sim.hasPendingTraffic()).toBe(false);
  });

  it('reports refused, unreachable, no-route, timeout and unknown-host', () => {
    const b = web();
    const sim = b.build();
    expect(get(sim, 'PC1', '192.168.2.10', { port: 8080 })).toMatchObject({ status: 'refused', address: '192.168.2.10' });
    b.configure('SRV1', (c) => (c.services.http.port = 8080));
    expect(get(sim, 'PC1', '192.168.2.10', { port: 8080 }).status).toBe('ok');
    expect(get(sim, 'PC1', '192.168.2.10').status).toBe('refused');
    b.configure('SRV1', (c) => (c.services.http.enabled = false));
    expect(get(sim, 'PC1', '192.168.2.10', { port: 8080 }).status).toBe('refused');
    expect(get(sim, 'PC1', '192.168.2.77').status).toBe('unreachable');
    expect(get(sim, 'PC2', '192.168.2.10').status).toBe('no-route');
    expect(get(sim, 'PC1', 'nope.lab')).toEqual({ status: 'unknown-host' });
    b.configure('PC2', (c) => (c.services.http.enabled = true));
    expect(get(sim, 'PC1', '192.168.3.10', { timeoutMs: 1500 }).status).toBe('timeout');
  });
});

describe('DHCP entry points (placeholder module)', () => {
  it('dhcpRenew resolves with not-implemented and dhcpRelease is harmless', () => {
    const sim = net().build();
    expect(runTask(sim, sim.dhcpRenew(id(sim, 'PC1'), 'eth0'))).toEqual({ ok: false, error: 'not-implemented' });
    expect(runTask(sim, sim.dhcpRenew(id(sim, 'PC1'), 'eth7'))).toEqual({ ok: false, error: 'unknown-interface' });
    expect(() => sim.dhcpRelease(id(sim, 'PC1'), 'eth0')).not.toThrow();
  });

  it('an address written by a DHCP client module becomes the interface address and default route', () => {
    // What the dhcp module will do once implemented: fill runtime.dhcpClients and ask for a reconcile.
    const b = net();
    const sim = b.build();
    b.iface('PC1:eth0', (i, c) => {
      delete i.ipv4;
      i.dhcpClient = true;
      delete c.defaultGateway;
    });
    expect(sim.findDevice('PC1')!.runtime.interfaces.eth0.ipv4).toBeUndefined();
    sim.findDevice('PC1')!.runtime.dhcpClients.eth0 = { state: 'bound', address: '192.168.1.50', mask: '255.255.255.0', gateway: '192.168.1.1' };
    sim.configure(id(sim, 'PC1'), () => undefined);
    expect(sim.findDevice('PC1')!.runtime.interfaces.eth0).toMatchObject({ ipv4: { address: '192.168.1.50', mask: '255.255.255.0' }, ipv4Source: 'dhcp' });
    expect(sim.findDevice('PC1')!.runtime.routes).toContainEqual(expect.objectContaining({ network: '0.0.0.0', source: 'dhcp', distance: 254, nextHop: '192.168.1.1' }));
    expect(probe(sim, 'PC1', '192.168.2.10', 22).status).toBe('open');
    sim.dhcpRelease(id(sim, 'PC1'), 'eth0');
    expect(sim.findDevice('PC1')!.runtime.interfaces.eth0.ipv4).toBeUndefined();
  });
});
