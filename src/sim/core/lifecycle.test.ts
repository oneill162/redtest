import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import type { NetworkSnapshot } from '../types';
import { collectEvents, createSimulator, loadSimulator, pingFrom, runTask, simulatorFactory, topology, traceLines, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const dev = (sim: Simulator, host: string) => sim.findDevice(host)!;
const ok = (sim: Simulator, from: string, to: string) => pingFrom(sim, from, to, { count: 1, timeoutMs: 1000 }).received === 1;

/** PC1 — SW1 — R1 — PC2, with a redundant SW1—SW2 pair so spanning tree has something to do. */
function lab(options = {}): TopologyBuilder {
  return topology(options)
    .device('R1', 'router-4g').device('SW1', 'switch-24').device('SW2', 'switch-24').device('PC1', 'pc').device('PC2', 'pc').device('SRV1', 'server-1u')
    .link('PC1:eth0', 'SW1:fa0/1').link('SW1:g0/1', 'R1:g0/0').link('R1:g0/1', 'PC2:eth0')
    .link('SW1:fa0/23', 'SW2:fa0/23').link('SW1:fa0/24', 'SW2:fa0/24').link('SRV1:eth0', 'SW2:fa0/1')
    .ip('R1:g0/0', '192.168.1.1/24').ip('R1:g0/1', '192.168.2.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('SRV1:eth0', '192.168.1.20/24', { gateway: '192.168.1.1' })
    .ip('PC2:eth0', '192.168.2.10/24', { gateway: '192.168.2.1' });
}

describe('devices', () => {
  it('get friendly unique hostnames, factory defaults and stable MAC addresses', () => {
    const sim = createSimulator();
    const names = ['router-4g', 'router-edge', 'switch-24', 'switch-l3-24', 'pc', 'pc', 'server-1u', 'server-2u'].map((m) => sim.addDevice(m).config.hostname);
    expect(names).toEqual(['R1', 'R2', 'SW1', 'SW2', 'PC1', 'PC2', 'SRV1', 'SRV2']);
    sim.removeDevice(id(sim, 'PC1'));
    expect(sim.addDevice('pc').config.hostname).toBe('PC1'); // the freed name is reused
    expect(sim.addDevice('pc', { hostname: 'caja-3', id: 'till', position: { x: 5, y: 7 } })).toMatchObject({ id: 'till', position: { x: 5, y: 7 }, kind: 'pc' });
    expect(() => sim.addDevice('pc', { id: 'till' })).toThrow();
    expect(() => sim.addDevice('mainframe')).toThrow();
    expect(sim.findDevice('CAJA-3')!.id).toBe('till');
    expect(sim.findDevice('till')!.config.hostname).toBe('caja-3');
    expect(sim.getDevice('till')).toBe(sim.findDevice('caja-3'));
    expect(sim.findDevice('nobody')).toBeUndefined();

    const r1 = dev(sim, 'R1');
    expect(r1).toMatchObject({ powered: true, startupConfig: null, kind: 'router', modelId: 'router-4g' });
    expect(r1.config.interfaces.every((i) => i.shutdown)).toBe(true);
    expect(r1.runtime.booted).toBe(true);
    expect(Object.keys(r1.runtime.ports)).toEqual(['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'GigabitEthernet0/3', 'console']);
    const macs = Object.values(sim.state.devices).flatMap((d) => [d.baseMac, ...Object.values(d.runtime.ports).map((p) => p.mac)]);
    expect(new Set(macs).size).toBe(macs.length);
    expect(r1.runtime.ports['GigabitEthernet0/0'].mac).toBe('02:ab:00:00:01:01');
    expect(dev(sim, 'SW1').config.stp.enabled).toBe(true);
    expect(dev(sim, 'SRV1').startupConfig).toBeUndefined();
    sim.moveDevice('till', { x: 40, y: 50 });
    expect(sim.getDevice('till')!.position).toEqual({ x: 40, y: 50 });
    expect(sim.listModels().length).toBe(8);
    expect(sim.getModel('pc')!.kind).toBe('pc');
    expect(sim.getModel('nope')).toBeUndefined();
  });

  it('removeDevice also removes its links', () => {
    const sim = lab().build();
    const rec = collectEvents(sim);
    sim.removeDevice(id(sim, 'SW1'));
    expect(Object.values(sim.state.links).map((l) => `${dev(sim, l.a.deviceId as string)?.config.hostname ?? l.a.deviceId}`)).toEqual(['R1', 'SRV1']);
    expect(sim.findDevice('SW1')).toBeUndefined();
    expect(dev(sim, 'PC1').runtime.ports.eth0.linkUp).toBe(false);
    expect(dev(sim, 'R1').runtime.ports['GigabitEthernet0/0'].linkUp).toBe(false);
    expect(dev(sim, 'R1').runtime.routes.map((r) => r.network)).toEqual(['192.168.2.0', '192.168.2.1']);
    expect(rec.events.filter((e) => e.type === 'link-state' && !e.up)).toHaveLength(4);
    expect(sim.getLinkAt({ deviceId: id(sim, 'PC1'), port: 'eth0' })).toBeUndefined();
  });
});

describe('power and startup-config', () => {
  it('an IOS device loses unsaved running-config on a power cycle', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').link('PC1:eth0', 'R1:g0/0').ip('PC1:eth0', '10.0.0.2/24');
    const sim = b.sim;
    b.ip('R1:g0/0', '10.0.0.1/24');
    const r1 = id(sim, 'R1');
    const router = () => sim.getDevice(r1)!;
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(true);
    const rec = collectEvents(sim);
    sim.setPower(r1, false);
    expect(router()).toMatchObject({ powered: false });
    expect(router().runtime).toMatchObject({ booted: false, arpTable: [], routes: [], logs: [], interfaces: {} });
    expect(dev(sim, 'PC1').runtime.ports.eth0).toMatchObject({ linkUp: false, downReason: 'device-off' });
    expect(runTask(sim, sim.ping(r1, '10.0.0.2')).error).toBe('device-off');
    sim.setPower(r1, true);
    expect(rec.events.filter((e) => e.type === 'device-power').map((e) => e.type === 'device-power' && e.on)).toEqual([false, true]);
    // nothing was saved: back to factory defaults (hostname included)
    expect(router().config.hostname).toBe('Router');
    expect(router().config.interfaces[0]).toMatchObject({ name: 'GigabitEthernet0/0', shutdown: true });
    expect(router().config.interfaces[0].ipv4).toBeUndefined();
    expect(router().runtime).toMatchObject({ booted: true, bootedAt: sim.now });
    expect(router().runtime.logs[0]).toMatchObject({ facility: 'SYS', mnemonic: 'RESTART' });
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(false);
    expect(sim.findDevice('Router')!.id).toBe(r1);
    expect(sim.findDevice('R1')).toBeUndefined();
  });

  it('copy running-config startup-config survives reload; erase goes back to factory', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').link('PC1:eth0', 'R1:g0/0').ip('PC1:eth0', '10.0.0.2/24').ip('R1:g0/0', '10.0.0.1/24');
    const sim = b.sim;
    const r1 = id(sim, 'R1');
    const router = () => sim.getDevice(r1)!;
    sim.saveStartupConfig(r1);
    expect(router().startupConfig).toEqual(router().config);
    expect(router().startupConfig).not.toBe(router().config);
    sim.configure(r1, (c) => (c.hostname = 'Edge')); // not saved
    sim.configure(r1, (c) => c.staticRoutes.push({ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.0.2' }));
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(true);
    expect(router().runtime.arpTable).toHaveLength(1);
    const bootedAt = router().runtime.bootedAt;
    sim.advance(1000);
    sim.reload(r1);
    expect(router().config.hostname).toBe('R1');
    expect(router().config.staticRoutes).toEqual([]);
    expect(router().runtime.arpTable).toHaveLength(0); // dynamic state is gone
    expect(router().runtime.bootedAt).toBeGreaterThan(bootedAt);
    expect(router().powered).toBe(true);
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(true);

    sim.eraseStartupConfig(r1);
    expect(router().startupConfig).toBeNull();
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(true); // running-config is untouched until the next boot
    sim.reload(r1);
    expect(router().config.hostname).toBe('Router');
    expect(ok(sim, 'PC1', '10.0.0.1')).toBe(false);
  });

  it('a Linux host keeps its configuration; the builder saves IOS configs by default', () => {
    const sim = lab().build();
    expect(dev(sim, 'R1').startupConfig).toEqual(dev(sim, 'R1').config);
    for (const host of ['PC1', 'R1', 'SW1']) {
      sim.setPower(id(sim, host), false);
      sim.setPower(id(sim, host), true);
    }
    expect(dev(sim, 'PC1').config.interfaces[0].ipv4).toEqual({ address: '192.168.1.10', mask: '255.255.255.0' });
    expect(dev(sim, 'PC1').config.defaultGateway).toBe('192.168.1.1');
    sim.advance(5000);
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    sim.setPower(id(sim, 'PC1'), true); // already on: no-op
    expect(dev(sim, 'PC1').runtime.arpTable.length).toBeGreaterThan(0);
  });
});

describe('observation', () => {
  it('bumps version and notifies subscribers once per change', () => {
    const b = lab();
    const sim = b.build();
    let calls = 0;
    const off = sim.subscribe(() => calls++);
    const v0 = sim.version;
    b.configure('R1', (c) => (c.hostname = 'Core'));
    expect(sim.version).toBe(v0 + 1);
    expect(calls).toBe(1);
    sim.advance(10_000); // nothing happens: no notification, same version
    expect(sim.version).toBe(v0 + 1);
    expect(sim.now).toBe(sim.state.time);
    pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 });
    expect(sim.version).toBeGreaterThan(v0 + 1);
    const seen = calls;
    off();
    b.configure('Core', (c) => (c.hostname = 'R1'));
    expect(calls).toBe(seen);
  });

  it('ignores nonsense clock arguments instead of hanging', () => {
    const sim = lab().build();
    const t = sim.now;
    sim.advance(Number.NaN);
    sim.advance(-5);
    sim.advance(Number.POSITIVE_INFINITY);
    expect(sim.now).toBe(t);
    sim.setOptions({ linkDelayMs: Number.NaN });
    expect(pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 }).received).toBe(1);
    expect(createSimulator().step()).toEqual([]);
  });

  it('configure is idempotent: reconciling an unchanged network emits nothing', () => {
    const sim = lab().build();
    pingFrom(sim, 'PC1', '192.168.2.10', { count: 1 });
    const before = JSON.stringify(sim.state);
    const rec = collectEvents(sim);
    for (const d of Object.values(sim.state.devices)) sim.configure(d.id, () => undefined);
    sim.setOptions({});
    expect(rec.events).toEqual([]);
    expect(JSON.stringify(sim.state)).toBe(before);
  });

  it('step() processes the next instant and returns its events; hasPendingTraffic follows user traffic only', () => {
    const sim = lab().build();
    sim.advance(400_000); // let tables age out so only housekeeping timers remain
    expect(sim.hasPendingTraffic()).toBe(false);
    const task = sim.ping(id(sim, 'PC1'), '192.168.1.20', { count: 1 });
    expect(sim.hasPendingTraffic()).toBe(true);
    const t0 = sim.now;
    const first = sim.step();
    expect(sim.now).toBe(t0 + 1);
    expect(first.map((e) => e.type)).toEqual(['frame-rx', 'table-change', 'frame-tx', 'frame-tx', 'frame-tx']); // SW1 learns and floods the ARP request
    let steps = 0;
    while (!task.settled && steps++ < 100) sim.step();
    expect(task.result).toMatchObject({ received: 1 });
    expect(sim.hasPendingTraffic()).toBe(false);
    // log() API appends a syslog line and emits it
    const rec = collectEvents(sim);
    sim.log(id(sim, 'R1'), { severity: 5, facility: 'SYS', mnemonic: 'CONFIG_I', message: 'Configured from console by console' });
    expect(rec.events).toEqual([{ type: 'log', time: sim.now, deviceId: id(sim, 'R1'), severity: 5, message: '%SYS-5-CONFIG_I: Configured from console by console' }]);
    expect(dev(sim, 'R1').runtime.logs.at(-1)).toEqual({ time: sim.now, severity: 5, facility: 'SYS', mnemonic: 'CONFIG_I', message: 'Configured from console by console' });
    sim.clearTable(id(sim, 'R1'), 'logs');
    expect(dev(sim, 'R1').runtime.logs).toEqual([]);
  });
});

describe('serialize / load', () => {
  it('round-trips through JSON and keeps working', () => {
    const sim = lab().build();
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    sim.advance(2000);
    const snapshot = JSON.parse(JSON.stringify(sim.serialize())) as NetworkSnapshot;
    expect(snapshot).toMatchObject({ format: 'redlab-network', version: 1 });
    expect(snapshot.state.time).toBe(sim.now);

    const copy = loadSimulator(snapshot);
    expect(copy.now).toBe(sim.now);
    expect(JSON.stringify(copy.state)).toBe(JSON.stringify(sim.state));
    expect(copy.state).not.toBe(sim.state);
    // converged state came along: no spanning-tree wait, no ARP
    const rec = collectEvents(copy);
    expect(pingFrom(copy, 'PC1', '192.168.2.10', { count: 1 }).probes[0]).toMatchObject({ status: 'reply', rttMs: 6 });
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.frame.protocol === 'ARP')).toBe(false);
    expect(copy.linkStatus(copy.getLinkAt({ deviceId: id(copy, 'PC1'), port: 'eth0' })!.link.id)!.up).toBe(true);
    // new devices and links get fresh ids and MACs
    const pc = copy.addDevice('pc');
    expect(pc.config.hostname).toBe('PC3');
    expect(Object.values(copy.state.devices).filter((d) => d.baseMac === pc.baseMac)).toHaveLength(1);
    expect(simulatorFactory.load(sim.serialize()).now).toBe(sim.now);
    expect(simulatorFactory.create({ linkDelayMs: 5 }).state.options.linkDelayMs).toBe(5);
  });

  it('re-arms timers after load: aging and spanning-tree transitions continue', () => {
    const live = lab().build({ settleMs: 1000 }); // mid-convergence: ports are still listening
    expect(dev(live, 'SW1').runtime.ports['FastEthernet0/1'].stp![1]).toMatchObject({ state: 'listening', nextAt: 2000 });
    const copy = loadSimulator(live.serialize());
    copy.advance(1000);
    expect(dev(copy, 'SW1').runtime.ports['FastEthernet0/1'].stp![1].state).toBe('learning');
    copy.advance(2000);
    expect(dev(copy, 'SW1').runtime.ports['FastEthernet0/1'].stp![1].state).toBe('forwarding');
    expect(ok(copy, 'PC1', '192.168.1.20')).toBe(true);
    expect(dev(copy, 'SW1').runtime.macTable.length).toBeGreaterThan(0);
    const again = loadSimulator(copy.serialize());
    again.advance(301_000);
    expect(dev(again, 'SW1').runtime.macTable).toHaveLength(0); // aged out in the reloaded copy too
  });

  it('loads a minimal hand-written snapshot (no runtime, no engine) and rejects garbage', () => {
    const source = lab().build();
    const state = JSON.parse(JSON.stringify(source.state));
    delete state.engine;
    for (const d of Object.values<Record<string, unknown>>(state.devices)) delete d.runtime;
    const sim = loadSimulator({ format: 'redlab-network', version: 1, state });
    expect(dev(sim, 'R1').runtime.routes.length).toBe(4);
    sim.advance(5000);
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    expect(sim.addDevice('pc').id).not.toBe(id(sim, 'PC1'));
    expect(() => loadSimulator({ format: 'other', version: 1, state } as unknown as NetworkSnapshot)).toThrow();
  });
});

describe('fork', () => {
  it('is an independent copy at the same virtual time that keeps converged state', () => {
    const sim = lab().build();
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
    sim.advance(1500);
    const before = JSON.stringify(sim.state);
    const version = sim.version;
    const liveEvents = collectEvents(sim);

    const fork = sim.fork();
    expect(fork.now).toBe(sim.now);
    expect(dev(fork, 'SW1').runtime.macTable).toEqual(dev(sim, 'SW1').runtime.macTable);
    expect(dev(fork, 'PC1').runtime.arpTable).toEqual(dev(sim, 'PC1').runtime.arpTable);
    expect(dev(fork, 'SW2').runtime.ports['FastEthernet0/24'].stp![1].state).toBe('blocking');
    // what-if ping right away: spanning tree is already forwarding and ARP is warm
    const rec = collectEvents(fork);
    const res = pingFrom(fork, 'PC1', '192.168.2.10', { count: 1 });
    expect(res.probes[0]).toMatchObject({ status: 'reply', rttMs: 6 });
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.frame.protocol === 'ARP')).toBe(false);
    // breaking the fork does not touch the live network
    fork.setLinkFault(fork.getLinkAt({ deviceId: id(fork, 'PC1'), port: 'eth0' })!.link.id, 'cut');
    fork.configure(id(fork, 'R1'), (c) => (c.hostname = 'Changed'));
    fork.removeDevice(id(fork, 'PC2'));
    fork.advance(60_000);
    expect(JSON.stringify(sim.state)).toBe(before);
    expect(sim.version).toBe(version);
    expect(sim.now).toBeLessThan(fork.now);
    expect(liveEvents.events).toEqual([]);
    expect(ok(sim, 'PC1', '192.168.2.10')).toBe(true);
  });

  it('continues pending spanning-tree transitions and aging in the fork', () => {
    const sim = lab().build({ settleMs: 2500 }); // learning
    const fork = sim.fork();
    expect(dev(fork, 'SW1').runtime.ports['FastEthernet0/1'].stp![1].state).toBe('learning');
    fork.advance(1500);
    expect(dev(fork, 'SW1').runtime.ports['FastEthernet0/1'].stp![1].state).toBe('forwarding');
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/1'].stp![1].state).toBe('learning');
    expect(ok(fork, 'PC1', '192.168.1.20')).toBe(true);
    const second = fork.fork();
    second.advance(301_000);
    expect(dev(second, 'SW1').runtime.macTable).toHaveLength(0);
    expect(dev(fork, 'SW1').runtime.macTable.length).toBeGreaterThan(0);
  });
});

describe('determinism', () => {
  function script(): string[] {
    const b = lab({ linkDelayMs: 2 });
    const rec = collectEvents(b.sim);
    const sim = b.build();
    pingFrom(sim, 'PC1', '192.168.2.10', { count: 3 });
    runTask(sim, sim.traceroute(id(sim, 'SRV1'), '192.168.2.10'));
    runTask(sim, sim.tcpProbe(id(sim, 'PC2'), '192.168.1.20', 22));
    sim.setLinkFault(sim.getLinkAt({ deviceId: id(sim, 'SW1'), port: 'FastEthernet0/23' })!.link.id, 'cut');
    sim.setLinkFault(sim.getLinkAt({ deviceId: id(sim, 'PC1'), port: 'eth0' })!.link.id, 'degraded');
    sim.advance(6000);
    pingFrom(sim, 'PC1', '192.168.1.20', { count: 10, intervalMs: 200, timeoutMs: 400 });
    sim.setPower(id(sim, 'R1'), false);
    sim.setPower(id(sim, 'R1'), true);
    sim.advance(400_000);
    return [...traceLines(rec.events), JSON.stringify(sim.state)];
  }

  it('the same script produces exactly the same event trace and final state', () => {
    const a = script();
    const b = script();
    expect(a.length).toBeGreaterThan(300);
    expect(b).toEqual(a);
  });

  it('never uses wall-clock time or Math.random', () => {
    const realRandom = Math.random;
    const realNow = Date.now;
    Math.random = () => {
      throw new Error('Math.random used');
    };
    Date.now = () => {
      throw new Error('Date.now used');
    };
    try {
      expect(script().length).toBeGreaterThan(300);
    } finally {
      Math.random = realRandom;
      Date.now = realNow;
    }
  });
});
