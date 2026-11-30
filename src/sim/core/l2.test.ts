import { describe, expect, it } from 'vitest';
import type { Simulator } from '../api';
import type { InterfaceConfig } from '../types';
import { collectEvents, pingFrom, topology, type TopologyBuilder } from './index';

const id = (sim: Simulator, host: string) => sim.findDevice(host)!.id;
const dev = (sim: Simulator, host: string) => sim.findDevice(host)!;
const mac = (sim: Simulator, host: string, p = 'eth0') => dev(sim, host).runtime.ports[p].mac;
const ok = (sim: Simulator, from: string, to: string) => pingFrom(sim, from, to, { count: 1, timeoutMs: 1000 }).received === 1;
const ifc = (sim: Simulator, host: string, name: string): InterfaceConfig => dev(sim, host).config.interfaces.find((i) => i.name === name)!;

/** Two switches joined by a trunk on Gi0/1; A1/A2 hang from SW1, B1/B2 from SW2. All hosts share one IP subnet. */
function twoSwitches(): TopologyBuilder {
  return topology()
    .device('SW1', 'switch-24').device('SW2', 'switch-24')
    .device('A1', 'pc').device('A2', 'pc').device('B1', 'pc').device('B2', 'pc')
    .link('SW1:g0/1', 'SW2:g0/1')
    .link('A1:eth0', 'SW1:fa0/1').link('A2:eth0', 'SW1:fa0/2')
    .link('B1:eth0', 'SW2:fa0/1').link('B2:eth0', 'SW2:fa0/2')
    .ip('A1:eth0', '10.0.0.1/24').ip('A2:eth0', '10.0.0.2/24')
    .ip('B1:eth0', '10.0.0.11/24').ip('B2:eth0', '10.0.0.12/24');
}

describe('VLANs on one switch', () => {
  it('isolates access ports of different VLANs', () => {
    const b = topology()
      .device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc').device('PC3', 'pc')
      .link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW1:fa0/2').link('PC3:eth0', 'SW1:fa0/3')
      .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24').ip('PC3:eth0', '10.0.0.3/24')
      .access('SW1:fa0/1', 10).access('SW1:fa0/2', 20).access('SW1:fa0/3', 10);
    const sim = b.build();
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    const probe = pingFrom(sim, 'PC1', '10.0.0.2', { count: 1 }).probes[0];
    expect(probe).toMatchObject({ status: 'unreachable', from: '10.0.0.1', detail: 'host-unreachable' }); // ARP never answered
    expect(dev(sim, 'PC2').runtime.ports.eth0.counters.rxFrames).toBe(0);
    b.access('SW1:fa0/2', 10);
    sim.advance(5000);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
  });

  it('an access port whose VLAN does not exist is inactive', () => {
    const b = topology()
      .device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc')
      .link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW1:fa0/2')
      .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24')
      .access('SW1:fa0/1', 30, { createVlan: false }).access('SW1:fa0/2', 30, { createVlan: false });
    const sim = b.build();
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(false);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'vlan-mismatch' && e.deviceId === id(sim, 'SW1') && e.detail.includes('does not exist'))).toBe(true);
    expect(dev(sim, 'SW1').runtime.ports['FastEthernet0/1'].stp).toBeUndefined(); // not part of any VLAN
    b.vlan('SW1', 30, 'LAB');
    sim.advance(5000);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    expect(dev(sim, 'SW1').config.vlans).toContainEqual({ id: 30, name: 'LAB' });
  });
});

describe('trunks', () => {
  it('carries several VLANs, tagging all but the native one', () => {
    const sim = twoSwitches()
      .access('SW1:fa0/1', 10).access('SW2:fa0/1', 10)
      .access('SW1:fa0/2', 20).access('SW2:fa0/2', 20)
      .trunk('SW1:g0/1').trunk('SW2:g0/1')
      .build();
    const trunk = sim.getLinkAt({ deviceId: id(sim, 'SW1'), port: 'GigabitEthernet0/1' })!.link.id;
    const rec = collectEvents(sim);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(true);
    const onTrunk = rec.events.filter((e) => e.type === 'frame-tx' && e.linkId === trunk);
    expect(onTrunk.length).toBe(4);
    for (const e of onTrunk) {
      if (e.type !== 'frame-tx') continue;
      expect(e.frame.vlan).toBe(10);
      expect(e.frame.layers[0]).toMatchObject({ layer: 2, title: 'Ethernet II + 802.1Q' });
      expect(e.frame.layers[0].fields['802.1Q VLAN ID']).toBe('10');
    }
    // frames towards hosts are untagged
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.linkId !== trunk && e.frame.vlan !== undefined)).toBe(false);
    expect(ok(sim, 'A2', '10.0.0.12')).toBe(true);
    expect(ok(sim, 'A1', '10.0.0.12')).toBe(false); // VLAN 10 cannot reach VLAN 20
    expect(ok(sim, 'A1', '10.0.0.2')).toBe(false);
  });

  it('sends the native VLAN untagged', () => {
    const sim = twoSwitches().trunk('SW1:g0/1').trunk('SW2:g0/1').build();
    const trunk = sim.getLinkAt({ deviceId: id(sim, 'SW1'), port: 'GigabitEthernet0/1' })!.link.id;
    const rec = collectEvents(sim);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(true); // everything in VLAN 1 = native
    expect(rec.events.filter((e) => e.type === 'frame-tx' && e.linkId === trunk).every((e) => e.type === 'frame-tx' && e.frame.vlan === undefined)).toBe(true);
  });

  it('honours the allowed list on both ends', () => {
    const b = twoSwitches()
      .access('SW1:fa0/1', 10).access('SW2:fa0/1', 10)
      .access('SW1:fa0/2', 20).access('SW2:fa0/2', 20)
      .trunk('SW1:g0/1').trunk('SW2:g0/1', { allowed: [20] });
    const sim = b.build();
    const rec = collectEvents(sim);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(false);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'vlan-not-allowed' && e.deviceId === id(sim, 'SW2') && e.port === 'GigabitEthernet0/1')).toBe(true);
    expect(ok(sim, 'A2', '10.0.0.12')).toBe(true);
    // pruned on the sending side too: nothing for VLAN 10 leaves SW1 any more
    b.trunk('SW1:g0/1', { allowed: [20] });
    sim.advance(5000);
    rec.clear();
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(false);
    expect(rec.events.some((e) => e.type === 'frame-tx' && e.from.port === 'GigabitEthernet0/1')).toBe(false);
    b.trunk('SW1:g0/1', { allowed: [10, 20] }).trunk('SW2:g0/1', { allowed: 'all' });
    sim.advance(5000);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(true);
  });

  it('native VLAN mismatch leaks traffic between VLANs and both switches complain', () => {
    const sim = twoSwitches()
      .access('SW1:fa0/1', 10).access('SW2:fa0/1', 20)
      .vlan('SW1', 20).vlan('SW2', 10)
      .trunk('SW1:g0/1', { native: 10 }).trunk('SW2:g0/1', { native: 20 })
      .build();
    // A1 is in VLAN 10, B1 in VLAN 20: they should be isolated, yet the untagged native frames cross over
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(true);
    const complaint = (host: string) => dev(sim, host).runtime.logs.filter((l) => l.facility === 'CDP' && l.mnemonic === 'NATIVE_VLAN_MISMATCH');
    expect(complaint('SW1').length).toBeGreaterThan(0);
    expect(complaint('SW2').length).toBeGreaterThan(0);
    sim.advance(125_000); // …and they keep complaining once a minute
    expect(complaint('SW1').length).toBe(3);
    expect(complaint('SW1').at(-1)!.message).toBe('Native VLAN mismatch discovered on GigabitEthernet0/1 (10), with SW2 GigabitEthernet0/1 (20).');
    expect(complaint('SW2').at(-1)!.message).toBe('Native VLAN mismatch discovered on GigabitEthernet0/1 (20), with SW1 GigabitEthernet0/1 (10).');
    sim.configure(id(sim, 'SW2'), (c) => (c.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.switchport!.trunkNativeVlan = 10));
    sim.advance(200_000);
    expect(complaint('SW1').length).toBe(3);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(false); // consistent again: VLAN 10 and VLAN 20 are separate
  });

  it('access-to-trunk mismatch: untagged frames land in the native VLAN, tagged ones are dropped', () => {
    const sim = twoSwitches()
      .access('SW1:fa0/1', 10).access('SW1:g0/1', 10) // SW1 side wrongly left as access VLAN 10
      .vlan('SW2', 10).access('SW2:fa0/1', 10) // B1 in VLAN 10, B2 stays in VLAN 1
      .trunk('SW2:g0/1')
      .build();
    const rec = collectEvents(sim);
    // A1 (VLAN 10) leaves SW1 untagged, so SW2 puts it in native VLAN 1: it reaches B2 instead of B1
    expect(ok(sim, 'A1', '10.0.0.12')).toBe(true);
    expect(ok(sim, 'A1', '10.0.0.11')).toBe(false);
    // what SW2 sends for VLAN 10 is tagged, and an access port refuses tagged frames
    rec.clear();
    expect(ok(sim, 'B1', '10.0.0.1')).toBe(false);
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'vlan-mismatch' && e.deviceId === id(sim, 'SW1') && e.detail.includes('access port'))).toBe(true);
  });
});

describe('MAC address table', () => {
  function three() {
    return topology()
      .device('SW1', 'switch-24').device('PC1', 'pc').device('PC2', 'pc').device('PC3', 'pc')
      .link('PC1:eth0', 'SW1:fa0/1').link('PC2:eth0', 'SW1:fa0/2').link('PC3:eth0', 'SW1:fa0/3')
      .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24').ip('PC3:eth0', '10.0.0.3/24');
  }

  it('learns source addresses per VLAN, floods unknown/broadcast and then forwards to one port', () => {
    const sim = three().build();
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    const table = dev(sim, 'SW1').runtime.macTable;
    expect(table).toContainEqual({ vlan: 1, mac: mac(sim, 'PC1'), port: 'FastEthernet0/1', type: 'dynamic', learnedAt: expect.any(Number) });
    expect(table).toContainEqual({ vlan: 1, mac: mac(sim, 'PC2'), port: 'FastEthernet0/2', type: 'dynamic', learnedAt: expect.any(Number) });
    expect(table).toHaveLength(2);
    expect(rec.events.some((e) => e.type === 'table-change' && e.table === 'mac')).toBe(true);
    // PC3 only saw the broadcast ARP request (and ignored it); every unicast frame went straight to its port
    const toPc3 = rec.events.filter((e) => e.type === 'frame-tx' && e.to.deviceId === id(sim, 'PC3'));
    expect(toPc3).toHaveLength(1);
    expect(toPc3[0].type === 'frame-tx' && toPc3[0].frame).toMatchObject({ protocol: 'ARP', dstMac: 'ff:ff:ff:ff:ff:ff' });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.deviceId === id(sim, 'PC3') && e.reason === 'not-for-me')).toBe(true);
  });

  it('floods unicast frames for unknown destinations', () => {
    const sim = three().build();
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
    sim.clearTable(id(sim, 'SW1'), 'mac');
    expect(dev(sim, 'SW1').runtime.macTable).toHaveLength(0);
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true); // ARP caches are warm: the echo itself is flooded
    const toPc3 = rec.events.filter((e) => e.type === 'frame-tx' && e.to.deviceId === id(sim, 'PC3'));
    expect(toPc3).toHaveLength(1);
    expect(toPc3[0].type === 'frame-tx' && toPc3[0].frame.protocol).toBe('ICMP');
  });

  it('ages dynamic entries out after 300 s', () => {
    const sim = three().build();
    ok(sim, 'PC1', '10.0.0.2');
    expect(dev(sim, 'SW1').runtime.macTable).toHaveLength(2);
    sim.advance(299_000);
    expect(dev(sim, 'SW1').runtime.macTable).toHaveLength(2);
    ok(sim, 'PC1', '10.0.0.3'); // refreshes PC1, learns PC3
    sim.advance(2_000);
    expect(dev(sim, 'SW1').runtime.macTable.map((e) => e.port).sort()).toEqual(['FastEthernet0/1', 'FastEthernet0/3']);
    sim.advance(300_000);
    expect(dev(sim, 'SW1').runtime.macTable).toHaveLength(0);
  });

  it('forgets the addresses of a port that loses its link', () => {
    const sim = three().build();
    ok(sim, 'PC1', '10.0.0.2');
    sim.disconnect(sim.getLinkAt({ deviceId: id(sim, 'PC2'), port: 'eth0' })!.link.id);
    expect(dev(sim, 'SW1').runtime.macTable.map((e) => e.port)).toEqual(['FastEthernet0/1']);
  });

  it('static entries win over learning (a wrong one black-holes the host)', () => {
    const b = three();
    const sim = b.build();
    b.configure('SW1', (c) => (c.staticMacs = [{ vlan: 1, mac: mac(sim, 'PC2'), port: 'FastEthernet0/3' }]));
    expect(dev(sim, 'SW1').runtime.macTable).toContainEqual(expect.objectContaining({ mac: mac(sim, 'PC2'), port: 'FastEthernet0/3', type: 'static' }));
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(false);
    sim.clearTable(id(sim, 'SW1'), 'mac'); // `clear mac address-table dynamic` does not touch static entries
    expect(dev(sim, 'SW1').runtime.macTable.some((e) => e.type === 'static')).toBe(true);
    b.configure('SW1', (c) => (c.staticMacs = []));
    expect(ok(sim, 'PC1', '10.0.0.2')).toBe(true);
  });
});

describe('port security', () => {
  /** PC1 and PC2 reach SW1 through a small unmanaged-style switch plugged into SW1 Fa0/1; PC3 is the server side. */
  function secured(mutate: (i: InterfaceConfig) => void) {
    const b = topology()
      .device('SW1', 'switch-24').device('HUB', 'switch-8').device('PC1', 'pc').device('PC2', 'pc').device('PC3', 'pc')
      .link('HUB:g0/1', 'SW1:fa0/1').link('PC1:eth0', 'HUB:fa0/1').link('PC2:eth0', 'HUB:fa0/2').link('PC3:eth0', 'SW1:fa0/2')
      .ip('PC1:eth0', '10.0.0.1/24').ip('PC2:eth0', '10.0.0.2/24').ip('PC3:eth0', '10.0.0.3/24')
      .iface('SW1:fa0/1', mutate);
    return b;
  }
  const security = (violation: 'shutdown' | 'restrict' | 'protect', sticky = false) => (i: InterfaceConfig) => {
    i.switchport!.portSecurity = { enabled: true, maximum: 1, violation, sticky, macs: [] };
  };

  it('shutdown: the second MAC err-disables the port until shutdown / no shutdown', () => {
    const b = secured(security('shutdown'));
    const sim = b.build();
    const rec = collectEvents(sim);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    const p = () => dev(sim, 'SW1').runtime.ports['FastEthernet0/1'];
    expect(p().secureMacs).toEqual([mac(sim, 'PC1')]);
    expect(dev(sim, 'SW1').runtime.macTable).toContainEqual(expect.objectContaining({ mac: mac(sim, 'PC1'), type: 'static', port: 'FastEthernet0/1' }));

    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(false);
    expect(p()).toMatchObject({ errDisabled: 'psecure-violation', linkUp: false, downReason: 'err-disabled', securityViolations: 1 });
    expect(rec.events.some((e) => e.type === 'frame-drop' && e.reason === 'port-security')).toBe(true);
    expect(rec.events.some((e) => e.type === 'port-state' && e.what === 'err-disabled')).toBe(true);
    const logs = dev(sim, 'SW1').runtime.logs.map((l) => `%${l.facility}-${l.severity}-${l.mnemonic}: ${l.message}`);
    expect(logs).toContain('%PM-4-ERR_DISABLE: psecure-violation error detected on Fa0/1, putting Fa0/1 in err-disable state');
    expect(logs.some((l) => l.startsWith('%PORT_SECURITY-2-PSECURE_VIOLATION'))).toBe(true);
    expect(dev(sim, 'SW1').runtime.interfaces['FastEthernet0/1']).toMatchObject({ adminDown: true, linkUp: false });
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(false); // the whole port is gone

    b.shutdown('SW1:fa0/1');
    expect(p().errDisabled).toBeUndefined();
    b.noShutdown('SW1:fa0/1');
    sim.advance(5000);
    expect(p().linkUp).toBe(true);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
  });

  it('restrict: drops and counts, the port stays up', () => {
    const sim = secured(security('restrict')).build();
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(false);
    const p = dev(sim, 'SW1').runtime.ports['FastEthernet0/1'];
    expect(p.errDisabled).toBeUndefined();
    expect(p.linkUp).toBe(true);
    expect(p.securityViolations).toBeGreaterThan(0);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
  });

  it('protect: drops silently', () => {
    const sim = secured(security('protect')).build();
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(false);
    const p = dev(sim, 'SW1').runtime.ports['FastEthernet0/1'];
    expect(p.securityViolations).toBeUndefined();
    expect(dev(sim, 'SW1').runtime.logs.some((l) => l.facility === 'PORT_SECURITY')).toBe(false);
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
  });

  it('sticky: learned addresses are written to the running config', () => {
    const sim = secured(security('restrict', true)).build();
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(true);
    expect(ifc(sim, 'SW1', 'FastEthernet0/1').switchport!.portSecurity!.macs).toEqual([mac(sim, 'PC1')]);
    expect(dev(sim, 'SW1').runtime.macTable).toContainEqual(expect.objectContaining({ mac: mac(sim, 'PC1'), type: 'sticky' }));
    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(false);
  });

  it('a configured address is the only one admitted', () => {
    const sim = secured((i) => {
      i.switchport!.portSecurity = { enabled: true, maximum: 1, violation: 'restrict', sticky: false, macs: ['02:ab:00:00:04:01'] };
    }).build();
    expect(mac(sim, 'PC2')).toBe('02:ab:00:00:04:01');
    expect(ok(sim, 'PC1', '10.0.0.3')).toBe(false);
    expect(ok(sim, 'PC2', '10.0.0.3')).toBe(true);
  });
});
