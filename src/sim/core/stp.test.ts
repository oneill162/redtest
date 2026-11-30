import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import type { StpPortVlanState } from '../types';
import { collectEvents, pingFrom, settle, topology, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const dev = (sim: Simulator, host: string) => sim.findDevice(host)!;
const ok = (sim: Simulator, from: string, to: string) => pingFrom(sim, from, to, { count: 1, timeoutMs: 1000 }).received === 1;
const stp = (sim: Simulator, host: string, port: string, vlan = 1): StpPortVlanState | undefined => dev(sim, host).runtime.ports[port].stp?.[vlan];

const UPLINKS = ['GigabitEthernet0/1', 'GigabitEthernet0/2'];
const SWITCHES = ['SW1', 'SW2', 'SW3'];

/** SW1 g0/1 — g0/1 SW2, SW2 g0/2 — g0/2 SW3, SW3 g0/1 — g0/2 SW1. One PC per switch on Fa0/1. */
function triangle(options = {}): TopologyBuilder {
  return topology(options)
    .device('SW1', 'switch-24').device('SW2', 'switch-24').device('SW3', 'switch-24')
    .device('PC1', 'pc').device('PC2', 'pc').device('PC3', 'pc')
    .link('SW1:g0/1', 'SW2:g0/1').link('SW2:g0/2', 'SW3:g0/2').link('SW3:g0/1', 'SW1:g0/2')
    .link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW2:fa0/1').link('PC3:eth0', 'SW3:fa0/1')
    .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24').ip('PC3:eth0', '10.0.0.3/24');
}

function uplinkStates(sim: Simulator): { host: string; port: string; role: string; state: string }[] {
  return SWITCHES.flatMap((host) => UPLINKS.map((port) => ({ host, port, role: stp(sim, host, port)?.role ?? 'none', state: stp(sim, host, port)?.state ?? 'down' })));
}

describe('spanning tree on a triangle', () => {
  it('elects the lowest bridge id as root and blocks exactly one port', () => {
    const sim = triangle().build();
    const root = dev(sim, 'SW1');
    for (const host of SWITCHES) {
      const view = dev(sim, host).runtime.stp[1];
      expect(view.rootMac, host).toBe(root.baseMac);
      expect(view.rootPriority).toBe(32769);
      expect(view.bridgeId).toBe(`32769.${dev(sim, host).baseMac}`);
    }
    expect(root.runtime.stp[1]).toMatchObject({ rootCost: 0 });
    expect(root.runtime.stp[1].rootPort).toBeUndefined();
    expect(dev(sim, 'SW2').runtime.stp[1]).toMatchObject({ rootCost: 4, rootPort: 'GigabitEthernet0/1' });
    expect(dev(sim, 'SW3').runtime.stp[1]).toMatchObject({ rootCost: 4, rootPort: 'GigabitEthernet0/1' });

    const states = uplinkStates(sim);
    expect(states.filter((s) => s.state === 'blocking')).toEqual([{ host: 'SW3', port: 'GigabitEthernet0/2', role: 'alternate', state: 'blocking' }]);
    expect(states.filter((s) => s.state === 'forwarding')).toHaveLength(5);
    expect(states.filter((s) => s.host === 'SW1').every((s) => s.role === 'designated')).toBe(true);
    expect(states.filter((s) => s.role === 'root')).toHaveLength(2);
    expect(stp(sim, 'SW1', 'FastEthernet0/1')).toMatchObject({ role: 'designated', state: 'forwarding', cost: 19 });
    expect(stp(sim, 'SW2', 'GigabitEthernet0/1')).toMatchObject({ cost: 4, portId: '128.25' });

    // the loop is broken: everybody reaches everybody and a broadcast dies out
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(true);
    expect(ok(sim, 'PC3', '10.0.0.1')).toBe(true);
    expect(rec.events.some((e) => e.type === 'storm')).toBe(false);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-blocked-stp' && e.port === 'GigabitEthernet0/2')).toBe(true);
    expect(sim.hasPendingTraffic()).toBe(false);
  });

  it('priority decides the root before the MAC address', () => {
    const b = triangle();
    const sim = b.build();
    b.configure('SW3', (c) => (c.stp.priority[1] = 4096));
    sim.advance(5000);
    for (const host of SWITCHES) expect(dev(sim, host).runtime.stp[1]).toMatchObject({ rootMac: dev(sim, 'SW3').baseMac, rootPriority: 4097 });
    const blocked = uplinkStates(sim).filter((s) => s.state === 'blocking');
    expect(blocked).toEqual([{ host: 'SW2', port: 'GigabitEthernet0/1', role: 'alternate', state: 'blocking' }]);
    expect(dev(sim, 'SW1').runtime.logs.some((l) => l.facility === 'SPANTREE' && l.mnemonic === 'ROOTCHANGE')).toBe(true);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
  });

  it('prefers the cheaper path (cost by speed)', () => {
    // SW1—SW2 over FastEthernet (19); SW1—SW3 and SW3—SW2 over Gigabit (4 + 4)
    const sim = topology()
      .device('SW1', 'switch-24').device('SW2', 'switch-24').device('SW3', 'switch-24')
      .link('SW1:fa0/24', 'SW2:fa0/24').link('SW1:g0/1', 'SW3:g0/1').link('SW3:g0/2', 'SW2:g0/2')
      .build();
    expect(dev(sim, 'SW2').runtime.stp[1]).toMatchObject({ rootCost: 8, rootPort: 'GigabitEthernet0/2' });
    expect(stp(sim, 'SW2', 'FastEthernet0/24')).toMatchObject({ role: 'alternate', state: 'blocking', cost: 19 });
    expect(stp(sim, 'SW1', 'FastEthernet0/24')).toMatchObject({ role: 'designated', state: 'forwarding' });
  });

  it('walks through listening and learning before forwarding (and drops data meanwhile)', () => {
    const sim = triangle().build({ settleMs: 0 });
    expect(stp(sim, 'SW1', 'FastEthernet0/1')).toMatchObject({ role: 'designated', state: 'listening', nextAt: 2000 });
    expect(stp(sim, 'SW3', 'GigabitEthernet0/2')).toMatchObject({ role: 'alternate', state: 'blocking' });
    const rec = collectEvents(sim);
    expect(pingFrom(sim, 'PC1', '10.0.0.2', { count: 1, timeoutMs: 500 }).received).toBe(0);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-blocked-stp' && e.detail.includes('listening'))).toBe(true);
    sim.advance(2000 - sim.now);
    expect(stp(sim, 'SW1', 'FastEthernet0/1')!.state).toBe('learning');
    sim.advance(1999);
    expect(stp(sim, 'SW1', 'FastEthernet0/1')!.state).toBe('learning');
    sim.advance(1);
    expect(stp(sim, 'SW1', 'FastEthernet0/1')!.state).toBe('forwarding');
    expect(rec.events.filter((e) => e.type === 'port-state' && e.what === 'stp' && e.at.port === 'FastEthernet0/1' && e.at.deviceId === id(sim, 'SW1'))).toHaveLength(2);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
  });

  it('honours the forward-delay option and rapid-pvst converges almost at once', () => {
    const slow = triangle({ stpForwardDelayMs: 15000 }).build({ settleMs: 0 });
    slow.advance(29_999);
    expect(stp(slow, 'SW1', 'FastEthernet0/1')!.state).toBe('learning');
    slow.advance(1);
    expect(stp(slow, 'SW1', 'FastEthernet0/1')!.state).toBe('forwarding');

    const b = triangle();
    for (const host of SWITCHES) b.configure(host, (c) => (c.stp.mode = 'rapid-pvst'));
    b.device('PC4', 'pc').link('PC4:eth0', 'SW1:fa0/2').ip('PC4:eth0', '10.0.0.4/24');
    const rapid = b.build({ settleMs: 0 });
    expect(stp(rapid, 'SW1', 'FastEthernet0/2')!.state).toBe('learning');
    rapid.advance(50);
    expect(stp(rapid, 'SW1', 'FastEthernet0/2')!.state).toBe('forwarding');
    expect(uplinkStates(rapid).filter((s) => s.state === 'blocking')).toHaveLength(1);
    expect(ok(rapid, 'PC4', '10.0.0.2')).toBe(true);
  });

  it('portfast ports forward immediately', () => {
    const sim = triangle()
      .iface('SW1:fa0/1', (i) => (i.stp = { portfast: true }))
      .iface('SW2:fa0/1', (i) => (i.stp = { portfast: true }))
      .build({ settleMs: 0 });
    expect(stp(sim, 'SW1', 'FastEthernet0/1')).toMatchObject({ role: 'designated', state: 'forwarding' });
    expect(stp(sim, 'SW3', 'FastEthernet0/1')!.state).toBe('listening');
    // the access ports are ready, but the inter-switch links still need to converge
    expect(pingFrom(sim, 'PC1', '10.0.0.2', { count: 1, timeoutMs: 500 }).received).toBe(0);
    sim.advance(4000);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
  });

  it('fails over to the blocked link when the active one is cut', () => {
    const sim = triangle().build();
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    const active = sim.getLinkAt({ deviceId: id(sim, 'SW3'), port: 'GigabitEthernet0/1' })!.link.id; // SW3's root port
    sim.setLinkFault(active, 'cut');
    expect(dev(sim, 'SW3').runtime.stp[1]).toMatchObject({ rootPort: 'GigabitEthernet0/2', rootCost: 8 });
    expect(stp(sim, 'SW3', 'GigabitEthernet0/2')).toMatchObject({ role: 'root', state: 'listening' });
    expect(stp(sim, 'SW3', 'GigabitEthernet0/1')).toBeUndefined();
    expect(pingFrom(sim, 'PC1', '10.0.0.3', { count: 1, timeoutMs: 500 }).received).toBe(0); // reconverging
    sim.advance(4000);
    expect(stp(sim, 'SW3', 'GigabitEthernet0/2')!.state).toBe('forwarding');
    expect(uplinkStates(sim).filter((s) => s.state === 'forwarding')).toHaveLength(4);
    expect(uplinkStates(sim).filter((s) => s.state === 'blocking')).toHaveLength(0);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    // repair: the redundant port goes back to blocking
    sim.setLinkFault(active, null);
    sim.advance(5000);
    expect(uplinkStates(sim).filter((s) => s.state === 'blocking')).toEqual([{ host: 'SW3', port: 'GigabitEthernet0/2', role: 'alternate', state: 'blocking' }]);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
  });

  it('runs one tree per VLAN', () => {
    const b = triangle();
    for (const host of SWITCHES) {
      b.vlan(host, 10);
      for (const p of ['g0/1', 'g0/2']) b.trunk(`${host}:${p}`);
    }
    b.configure('SW2', (c) => (c.stp.priority[10] = 4096));
    const sim = b.build();
    expect(dev(sim, 'SW3').runtime.stp[1].rootMac).toBe(dev(sim, 'SW1').baseMac);
    expect(dev(sim, 'SW3').runtime.stp[10]).toMatchObject({ rootMac: dev(sim, 'SW2').baseMac, rootPriority: 4106, rootPort: 'GigabitEthernet0/2' });
    expect(stp(sim, 'SW3', 'GigabitEthernet0/2', 1)!.state).toBe('blocking');
    expect(stp(sim, 'SW3', 'GigabitEthernet0/2', 10)!.state).toBe('forwarding');
    expect(stp(sim, 'SW3', 'GigabitEthernet0/1', 10)!.state).toBe('blocking');
  });
});

describe('BPDU guard', () => {
  it('err-disables a guarded edge port that faces another switch, but not one that faces a PC', () => {
    const b = topology()
      .device('SW1', 'switch-24').device('SW2', 'switch-8').device('PC1', 'pc')
      .iface('SW1:fa0/1', (i) => (i.stp = { portfast: true, bpduGuard: true }))
      .iface('SW1:fa0/2', (i) => (i.stp = { portfast: true, bpduGuard: true }))
      .link('PC1:eth0', 'SW1:fa0/1');
    const sim = b.sim;
    const rec = collectEvents(sim);
    b.link('SW2:fa0/1', 'SW1:fa0/2');
    const guarded = dev(sim, 'SW1').runtime.ports['FastEthernet0/2'];
    expect(guarded).toMatchObject({ errDisabled: 'bpduguard', linkUp: false, downReason: 'err-disabled' });
    expect(dev(sim, 'SW2').runtime.ports['FastEthernet0/1'].linkUp).toBe(false);
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/1']).toMatchObject({ linkUp: true });
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/1'].errDisabled).toBeUndefined();
    const logs = dev(sim, 'SW1').runtime.logs.map((l) => `%${l.facility}-${l.severity}-${l.mnemonic}: ${l.message}`);
    expect(logs).toContain('%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port Fa0/2 with BPDU Guard enabled. Disabling port.');
    expect(logs).toContain('%PM-4-ERR_DISABLE: bpduguard error detected on Fa0/2, putting Fa0/2 in err-disable state');
    expect(rec.events.some((e) => e.type === 'port-state' && e.what === 'err-disabled' && e.at.port === 'FastEthernet0/2')).toBe(true);
    // shut / no shut with the switch still there trips it again; with the guard removed it stays up
    b.shutdown('SW1:fa0/2').noShutdown('SW1:fa0/2');
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/2'].errDisabled).toBe('bpduguard');
    b.iface('SW1:fa0/2', (i) => (i.stp = { portfast: true })).shutdown('SW1:fa0/2').noShutdown('SW1:fa0/2');
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/2']).toMatchObject({ linkUp: true });
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/2'].errDisabled).toBeUndefined();
  });
});

describe('loop without spanning tree', () => {
  it('lets the broadcast storm happen, reports it and contains it', () => {
    const b = triangle();
    for (const host of SWITCHES) b.configure(host, (c) => (c.stp.enabled = false));
    const sim = b.build();
    expect(dev(sim, 'SW1').runtime.ports['GigabitEthernet0/1'].stp).toBeUndefined();
    expect(dev(sim, 'SW1').runtime.stp).toEqual({});

    const rec = collectEvents(sim);
    const task = sim.ping(id(sim, 'PC1'), '10.0.0.2', { count: 1, timeoutMs: 1000 });
    sim.advance(3000);
    expect(task.settled).toBe(true);

    const tx = rec.events.filter((e) => e.type === 'frame-tx');
    const storms = rec.events.filter((e) => e.type === 'storm');
    // one ARP request became a flood many times larger than the handful of frames a healthy LAN needs…
    expect(tx.length).toBeGreaterThan(100);
    expect(storms.length).toBeGreaterThan(0);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'storm-control')).toBe(true);
    const flap = SWITCHES.flatMap((h) => dev(sim, h).runtime.logs).filter((l) => l.facility === 'SW_MATM' && l.mnemonic === 'MACFLAP_NOTIF');
    expect(flap.length).toBeGreaterThan(0);
    expect(flap[0].message).toMatch(/^Host [0-9a-f.]+ in vlan 1 is flapping between port (Gi|Fa)0\/\d+ and port (Gi|Fa)0\/\d+$/);
    // …but it is bounded: it dies out, nothing is left in flight and time keeps moving
    expect(tx.length).toBeLessThan(5000);
    expect(settle(sim)).toBe(0);
    expect(sim.hasPendingTraffic()).toBe(false);
    const before = rec.events.length;
    sim.advance(10_000);
    expect(rec.events.slice(before).filter((e) => e.type === 'frame-tx')).toHaveLength(0);

    // turning spanning tree back on heals the network
    for (const host of SWITCHES) b.configure(host, (c) => (c.stp.enabled = true));
    sim.advance(5000);
    rec.clear();
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    expect(rec.events.some((e) => e.type === 'storm')).toBe(false);
    expect(rec.events.filter((e) => e.type === 'frame-tx').length).toBeLessThan(30);
  });

  it('stays bounded with zero link delay and in a full mesh of four switches', () => {
    for (const linkDelayMs of [0, 1]) {
      const b = topology({ linkDelayMs })
        .device('S1', 'switch-24').device('S2', 'switch-24').device('S3', 'switch-24').device('S4', 'switch-24')
        .device('PC1', 'pc').device('PC2', 'pc')
        .link('S1:fa0/1', 'S2:fa0/1').link('S1:fa0/2', 'S3:fa0/1').link('S1:fa0/3', 'S4:fa0/1')
        .link('S2:fa0/2', 'S3:fa0/2').link('S2:fa0/3', 'S4:fa0/2').link('S3:fa0/3', 'S4:fa0/3')
        .link('PC1:eth0', 'S1:fa0/10').link('PC2:eth0', 'S4:fa0/10')
        .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24');
      for (const host of ['S1', 'S2', 'S3', 'S4']) b.configure(host, (c) => (c.stp.enabled = false));
      const sim = b.build();
      const rec = collectEvents(sim);
      pingFrom(sim, 'PC1', '10.0.0.2', { count: 2, timeoutMs: 500 });
      sim.advance(5000);
      const tx = rec.events.filter((e) => e.type === 'frame-tx').length;
      expect(tx).toBeGreaterThan(500);
      expect(tx).toBeLessThan(40_000);
      expect(rec.events.some((e) => e.type === 'storm')).toBe(true);
      expect(sim.hasPendingTraffic()).toBe(false);
      const logs = dev(sim, 'S1').runtime.logs.map((l) => `${l.facility}-${l.mnemonic}`);
      expect(logs).toContain('STORM_CONTROL-FILTERED');
      expect(dev(sim, 'S1').runtime.logs.length).toBeLessThanOrEqual(300);
    }
  });

  it('a cable looped back into the same switch is blocked by spanning tree', () => {
    const sim = topology()
      .device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc')
      .link('SW1:fa0/23', 'SW1:fa0/24', { cable: 'copper-crossover' })
      .link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW1:fa0/2')
      .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24')
      .build();
    expect(stp(sim, 'SW1', 'FastEthernet0/23')).toMatchObject({ role: 'designated', state: 'forwarding' });
    expect(stp(sim, 'SW1', 'FastEthernet0/24')).toMatchObject({ role: 'alternate', state: 'blocking' });
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    expect(rec.events.some((e) => e.type === 'storm')).toBe(false);
  });

  it('a switch with STP disabled is transparent to its neighbours, which still break the loop', () => {
    const b = triangle();
    b.configure('SW2', (c) => (c.stp.enabled = false));
    const sim = b.build();
    const blocked = [...uplinkStates(sim).filter((s) => s.host !== 'SW2')].filter((s) => s.state === 'blocking');
    expect(blocked).toHaveLength(1);
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    expect(ok(sim, 'PC3', '10.0.0.2')).toBe(true);
    expect(rec.events.some((e) => e.type === 'storm')).toBe(false);
  });
});
