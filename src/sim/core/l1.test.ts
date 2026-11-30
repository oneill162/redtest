import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import type { LinkId } from '../types';
import { collectEvents, createSimulator, pingFrom, topology } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const port = (sim: Simulator, host: string, name: string) => sim.findDevice(host)!.runtime.ports[name];
const linkOf = (sim: Simulator, host: string, name: string): LinkId => sim.getLinkAt({ deviceId: id(sim, host), port: name })!.link.id;

function lan(options = {}) {
  return topology(options)
    .device('SW1', 'switch-24')
    .device('PC1', 'pc')
    .device('PC2', 'pc')
    .link('PC1:eth0', 'SW1:fa0/1')
    .link('PC2:eth0', 'SW1:fa0/2')
    .ip('PC1:eth0', '192.168.1.10/24')
    .ip('PC2:eth0', '192.168.1.20/24');
}

describe('layer 1: carrier', () => {
  it('brings a link up, negotiates the highest common speed and full duplex', () => {
    const sim = lan().build();
    const status = sim.linkStatus(linkOf(sim, 'PC1', 'eth0'))!;
    expect(status).toMatchObject({ up: true, speedMbps: 100, duplexA: 'full', duplexB: 'full', duplexMismatch: false });
    expect(port(sim, 'PC1', 'eth0')).toMatchObject({ linkUp: true, protocolUp: true, negotiatedSpeedMbps: 100, negotiatedDuplex: 'full' });
    expect(port(sim, 'SW1', 'FastEthernet0/1').linkUp).toBe(true);
    expect(port(sim, 'SW1', 'FastEthernet0/3').linkUp).toBe(false);
    expect(sim.getLinkAt({ deviceId: id(sim, 'PC1'), port: 'eth0' })!.peer).toEqual({ deviceId: id(sim, 'SW1'), port: 'FastEthernet0/1' });
  });

  it('keeps the link down while a router port is shutdown and logs like IOS when it comes up', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').link('R1:g0/0', 'PC1:eth0');
    const sim = b.sim;
    const link = linkOf(sim, 'R1', 'GigabitEthernet0/0');
    expect(sim.linkStatus(link)).toMatchObject({ up: false, reason: 'admin-down' });
    expect(port(sim, 'PC1', 'eth0').downReason).toBe('admin-down');
    const rec = collectEvents(sim);
    b.noShutdown('R1:g0/0');
    expect(sim.linkStatus(link)).toMatchObject({ up: true, speedMbps: 1000 });
    expect(rec.events).toContainEqual({ type: 'link-state', time: sim.now, linkId: link, up: true });
    const logs = sim.findDevice('R1')!.runtime.logs.map((l) => `%${l.facility}-${l.severity}-${l.mnemonic}: ${l.message}`);
    expect(logs).toContain('%LINK-3-UPDOWN: Interface GigabitEthernet0/0, changed state to up');
    expect(logs).toContain('%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/0, changed state to up');
    expect(rec.events.some((e) => e.type === 'log' && e.message.startsWith('%LINK-3-UPDOWN'))).toBe(true);
    b.shutdown('R1:g0/0');
    expect(sim.linkStatus(link)!.up).toBe(false);
    expect(sim.findDevice('R1')!.runtime.logs.at(-2)!.message).toBe('Interface GigabitEthernet0/0, changed state to administratively down');
    expect(sim.findDevice('R1')!.runtime.interfaces['GigabitEthernet0/0']).toMatchObject({ adminDown: true, linkUp: false, protocolUp: false });
  });

  it('drops the carrier when a device is powered off', () => {
    const sim = lan().build();
    sim.setPower(id(sim, 'PC1'), false);
    expect(sim.linkStatus(linkOf(sim, 'SW1', 'FastEthernet0/1'))).toMatchObject({ up: false, reason: 'device-off' });
    expect(port(sim, 'SW1', 'FastEthernet0/1').linkUp).toBe(false);
    sim.setPower(id(sim, 'PC1'), true);
    expect(sim.linkStatus(linkOf(sim, 'SW1', 'FastEthernet0/1'))!.up).toBe(true);
  });
});

describe('layer 1: media and cables', () => {
  it('validates ports and connectors on connect', () => {
    const sim = topology().device('RE', 'router-edge').device('SW', 'switch-l3-24').device('PC1', 'pc').device('R1', 'router-4g').sim;
    const ref = (host: string, p: string) => ({ deviceId: id(sim, host), port: p });
    expect(sim.connect(ref('RE', 'GigabitEthernet0/2'), ref('PC1', 'eth0'))).toEqual({ ok: false, error: 'media-mismatch' });
    expect(sim.connect(ref('RE', 'GigabitEthernet0/0'), ref('PC1', 'eth0'), 'fiber')).toEqual({ ok: false, error: 'media-mismatch' });
    expect(sim.connect(ref('RE', 'GigabitEthernet0/9'), ref('PC1', 'eth0'))).toEqual({ ok: false, error: 'unknown-port' });
    expect(sim.connect({ deviceId: 'ghost', port: 'eth0' }, ref('PC1', 'eth0'))).toEqual({ ok: false, error: 'unknown-device' });
    expect(sim.connect(ref('PC1', 'eth0'), ref('PC1', 'eth0'))).toEqual({ ok: false, error: 'same-port' });

    const fiber = sim.connect(ref('RE', 'GigabitEthernet0/2'), ref('SW', 'TenGigabitEthernet1/1/1'));
    expect(fiber.ok && fiber.value.cable).toBe('fiber');
    const copper = sim.connect(ref('R1', 'GigabitEthernet0/0'), ref('PC1', 'eth0'));
    expect(copper.ok && copper.value.cable).toBe('copper-crossover');
    expect(sim.connect(ref('R1', 'GigabitEthernet0/0'), ref('SW', 'GigabitEthernet1/0/1'))).toEqual({ ok: false, error: 'port-in-use' });
    const sw = sim.connect(ref('R1', 'GigabitEthernet0/1'), ref('SW', 'GigabitEthernet1/0/1'));
    expect(sw.ok && sw.value.cable).toBe('copper-straight');
  });

  it('negotiates 1G on a 10G fiber port facing a 1G fiber port', () => {
    const b = topology().device('RE', 'router-edge').device('SW', 'switch-l3-24').link('RE:g0/2', 'SW:te1/1/1').noShutdown('RE:g0/2');
    expect(b.sim.linkStatus(linkOf(b.sim, 'RE', 'GigabitEthernet0/2'))).toMatchObject({ up: true, speedMbps: 1000 });
  });

  it('gives no link when a console cable is plugged into Ethernet ports, and never carries frames on a console link', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').device('PC2', 'pc');
    const sim = b.sim;
    b.link('PC1:eth0', 'PC2:eth0', { cable: 'console' });
    expect(sim.linkStatus(linkOf(sim, 'PC1', 'eth0'))).toEqual({ up: false, reason: 'cable-media' });
    b.link('PC1:serial0', 'R1:console');
    const consoleLink = sim.getLinkAt({ deviceId: id(sim, 'R1'), port: 'console' })!;
    expect(consoleLink.link.cable).toBe('console');
    expect(consoleLink.peer).toEqual({ deviceId: id(sim, 'PC1'), port: 'serial0' });
    expect(sim.linkStatus(consoleLink.link.id)).toEqual({ up: true });
    b.ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24');
    const rec = collectEvents(sim);
    expect(pingFrom(sim, 'PC1', '10.0.0.2', { count: 1 }).received).toBe(0);
    expect(rec.events.filter((e) => e.type === 'frame-tx')).toHaveLength(0);
    // a straight copper cable in the console port fits, but is not a console link
    b.link('PC2:serial0', 'R1:g0/1', { cable: 'copper-straight' });
    expect(sim.linkStatus(linkOf(sim, 'PC2', 'serial0'))).toEqual({ up: false, reason: 'cable-media' });
  });

  it('strictCabling: straight between unlike devices, crossover between like devices', () => {
    const b = topology({ strictCabling: true })
      .device('SW1', 'switch-24').device('SW2', 'switch-24').device('PC1', 'pc').device('PC2', 'pc').device('R1', 'router-4g')
      .link('PC1:eth0', 'SW1:fa0/1', { cable: 'copper-crossover' })
      .link('PC2:eth0', 'SW1:fa0/2', { cable: 'copper-straight' })
      .link('SW1:g0/1', 'SW2:g0/1', { cable: 'copper-straight' })
      .link('SW1:g0/2', 'SW2:g0/2', { cable: 'copper-crossover' })
      .link('R1:g0/0', 'SW2:fa0/1', { cable: 'copper-straight' })
      .noShutdown('R1:g0/0');
    const sim = b.sim;
    expect(sim.linkStatus(linkOf(sim, 'PC1', 'eth0'))).toEqual({ up: false, reason: 'cable-type' });
    expect(sim.linkStatus(linkOf(sim, 'PC2', 'eth0'))!.up).toBe(true);
    expect(sim.linkStatus(linkOf(sim, 'SW1', 'GigabitEthernet0/1'))).toEqual({ up: false, reason: 'cable-type' });
    expect(sim.linkStatus(linkOf(sim, 'SW1', 'GigabitEthernet0/2'))!.up).toBe(true);
    expect(sim.linkStatus(linkOf(sim, 'R1', 'GigabitEthernet0/0'))!.up).toBe(true);
    // the default cable is always the right one
    b.device('PC3', 'pc').link('PC3:eth0', 'R1:g0/1').noShutdown('R1:g0/1');
    expect(sim.linkStatus(linkOf(sim, 'PC3', 'eth0'))!.up).toBe(true);
    // auto-MDIX forgives everything
    sim.setOptions({ strictCabling: false });
    expect(sim.linkStatus(linkOf(sim, 'PC1', 'eth0'))!.up).toBe(true);
    expect(sim.linkStatus(linkOf(sim, 'SW1', 'GigabitEthernet0/1'))!.up).toBe(true);
  });
});

describe('layer 1: speed and duplex', () => {
  it('uses a configured speed and goes down when both ends are hard-set differently', () => {
    const b = lan();
    const sim = b.sim;
    const link = linkOf(sim, 'PC1', 'eth0');
    b.iface('SW1:fa0/1', (i) => (i.speed = 10));
    expect(sim.linkStatus(link)).toMatchObject({ up: true, speedMbps: 10 });
    b.iface('PC1:eth0', (i) => (i.speed = 100));
    expect(sim.linkStatus(link)).toEqual({ up: false, reason: 'speed-mismatch' });
    expect(port(sim, 'PC1', 'eth0').downReason).toBe('speed-mismatch');
    b.iface('PC1:eth0', (i) => (i.speed = 10));
    expect(sim.linkStatus(link)).toMatchObject({ up: true, speedMbps: 10 });
    b.iface('PC1:eth0', (i) => (i.speed = 1000)).iface('SW1:fa0/1', (i) => (i.speed = 'auto'));
    expect(sim.linkStatus(link)).toEqual({ up: false, reason: 'speed-mismatch' }); // FastEthernet cannot do 1000
  });

  it('duplex mismatch: link up, deterministic partial loss, error counters and a CDP warning', () => {
    const build = () => {
      const b = topology().device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc')
        .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1')
        .ip('R1:g0/0', '192.168.1.1/24').ip('PC1:eth0', '192.168.1.10/24')
        .iface('SW1:g0/1', (i) => (i.duplex = 'full'));
      return b.build();
    };
    const sim = build();
    const link = linkOf(sim, 'R1', 'GigabitEthernet0/0');
    expect(sim.linkStatus(link)).toMatchObject({ up: true, duplexA: 'half', duplexB: 'full', duplexMismatch: true, lossy: true });
    expect(port(sim, 'R1', 'GigabitEthernet0/0')).toMatchObject({ negotiatedDuplex: 'half', duplexMismatch: true });
    expect(sim.findDevice('SW1')!.runtime.logs.some((l) => l.facility === 'CDP' && l.mnemonic === 'DUPLEX_MISMATCH')).toBe(true);
    expect(sim.findDevice('R1')!.runtime.logs.some((l) => l.mnemonic === 'DUPLEX_MISMATCH')).toBe(true);

    const rec = collectEvents(sim);
    const res = pingFrom(sim, 'PC1', '192.168.1.1', { count: 40, intervalMs: 100, timeoutMs: 300 });
    expect(res.received).toBeGreaterThan(10);
    expect(res.received).toBeLessThan(40);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'duplex-mismatch')).toBe(true);
    expect(port(sim, 'R1', 'GigabitEthernet0/0').counters.errors + port(sim, 'SW1', 'GigabitEthernet0/1').counters.errors).toBeGreaterThan(0);
    // deterministic: an identical network loses exactly the same probes
    const again = pingFrom(build(), 'PC1', '192.168.1.1', { count: 40, intervalMs: 100, timeoutMs: 300 });
    expect(again.probes.map((p) => p.status)).toEqual(res.probes.map((p) => p.status));
    // fixing the mismatch stops the loss
    sim.configure(id(sim, 'SW1'), (c) => (c.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.duplex = 'auto'));
    sim.advance(5000);
    expect(sim.linkStatus(link)).toMatchObject({ duplexMismatch: false });
    expect(pingFrom(sim, 'PC1', '192.168.1.1', { count: 10, intervalMs: 100 }).received).toBe(10);
  });
});

describe('layer 1: faults', () => {
  it('cut: link down until repaired', () => {
    const sim = lan().build();
    const link = linkOf(sim, 'PC1', 'eth0');
    expect(pingFrom(sim, 'PC1', '192.168.1.20', { count: 1 }).received).toBe(1);
    sim.setLinkFault(link, 'cut');
    expect(sim.linkStatus(link)).toEqual({ up: false, reason: 'cable-cut' });
    expect(pingFrom(sim, 'PC1', '192.168.1.20', { count: 1 }).received).toBe(0);
    sim.setLinkFault(link, null);
    expect(sim.linkStatus(link)!.up).toBe(true);
    sim.advance(5000); // the switch port walks through listening/learning again
    expect(pingFrom(sim, 'PC1', '192.168.1.20', { count: 1 }).received).toBe(1);
  });

  it('degraded: link up with heavy loss and CRC errors', () => {
    const sim = lan().build();
    const link = linkOf(sim, 'PC1', 'eth0');
    sim.setLinkFault(link, 'degraded');
    expect(sim.linkStatus(link)).toMatchObject({ up: true, lossy: true });
    const rec = collectEvents(sim);
    const res = pingFrom(sim, 'PC1', '192.168.1.20', { count: 40, intervalMs: 100, timeoutMs: 300 });
    expect(res.received).toBeGreaterThan(5);
    expect(res.received).toBeLessThan(35);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'cable-fault')).toBe(true);
    expect(port(sim, 'PC1', 'eth0').counters.errors + port(sim, 'SW1', 'FastEthernet0/1').counters.errors).toBeGreaterThan(0);
  });

  it('intermittent: the link flaps on a fixed period', () => {
    const sim = lan({ intermittentPeriodMs: 1000 }).build({ settleMs: 0 });
    const link = linkOf(sim, 'PC1', 'eth0');
    sim.setLinkFault(link, 'intermittent');
    const rec = collectEvents(sim);
    const seen: boolean[] = [];
    for (let t = 0; t < 30; t++) {
      seen.push(sim.linkStatus(link)!.up);
      sim.advance(100);
    }
    // up for the first 70 % of each second, down for the rest
    expect(seen.slice(0, 10)).toEqual([true, true, true, true, true, true, true, false, false, false]);
    expect(seen.slice(10, 20)).toEqual(seen.slice(0, 10));
    const flaps = rec.events.filter((e) => e.type === 'link-state' && e.linkId === link);
    expect(flaps.map((e) => e.type === 'link-state' && e.up)).toEqual([false, true, false, true, false, true]);
    expect(port(sim, 'PC1', 'eth0').downReason).toBeUndefined();
    sim.setLinkFault(link, null);
    sim.advance(5000);
    expect(rec.events.filter((e) => e.type === 'link-state' && e.linkId === link)).toHaveLength(6);
  });
});

describe('layer 1: wire', () => {
  it('takes linkDelayMs per hop and maintains counters and activity timestamps', () => {
    const sim = lan({ linkDelayMs: 3 }).build();
    const rec = collectEvents(sim);
    const res = pingFrom(sim, 'PC1', '192.168.1.20', { count: 1 });
    // ARP request + reply + echo + reply, two hops each
    expect(res.probes[0].rttMs).toBe(8 * 3);
    const tx = rec.events.filter((e) => e.type === 'frame-tx');
    expect(tx).toHaveLength(8);
    expect(tx.every((e) => e.type === 'frame-tx' && e.durationMs === 3)).toBe(true);
    const p = port(sim, 'PC1', 'eth0');
    expect(p.counters).toMatchObject({ txFrames: 2, rxFrames: 2, drops: 0, errors: 0 });
    expect(p.counters.txBytes).toBe(60 + 98);
    expect(p.lastTxAt).toBeGreaterThan(0);
    expect(p.lastRxAt).toBeGreaterThan(p.lastTxAt);
    sim.clearTable(id(sim, 'PC1'), 'counters');
    expect(port(sim, 'PC1', 'eth0').counters.txFrames).toBe(0);
  });

  it('createSimulator starts empty with default options', () => {
    const sim = createSimulator();
    expect(sim.state.options).toMatchObject({ strictCabling: false, linkDelayMs: 1, stpForwardDelayMs: 2000, macAgingMs: 300000 });
    expect(Object.keys(sim.state.devices)).toHaveLength(0);
    expect(sim.now).toBe(0);
  });
});
