import { describe, expect, it } from 'vitest';
import { createSimulator, ensureInterface, parsePortRef, pingFrom, settle, topology } from './index';
import { defaultConfig } from './catalog';

describe('topology builder', () => {
  it('builds a routed network from a few declarative calls', () => {
    const sim = topology({ linkDelayMs: 2 })
      .device('R1', 'router-4g', { position: { x: 10, y: 20 } })
      .device('SW1', 'switch-24')
      .device('PC1', 'pc')
      .device('SRV1', 'server-1u')
      .link('R1:g0/0', 'SW1:g0/1')
      .link('PC1:eth0', 'SW1:fa0/1')
      .link('SRV1:eth0', 'R1:gig 0/1', { cable: 'copper-crossover' })
      .ip('R1:g0/0', '192.168.1.1/24')
      .ip('R1:g0/1', '10.0.0.1/30')
      .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
      .ip('SRV1:eth0', '10.0.0.2/30')
      .gateway('SRV1', '10.0.0.1')
      .build();
    expect(sim.state.options.linkDelayMs).toBe(2);
    expect(sim.findDevice('R1')!.position).toEqual({ x: 10, y: 20 });
    expect(Object.keys(sim.state.links)).toHaveLength(3);
    expect(sim.now).toBe(4150); // spanning tree was given time to converge
    expect(pingFrom(sim, 'PC1', '10.0.0.2', { count: 1 }).received).toBe(1);
    expect(settle(sim)).toBe(0);
    expect(sim.findDevice('R1')!.startupConfig).toEqual(sim.findDevice('R1')!.config);
  });

  it('configures VLANs, trunks, SVIs, subinterfaces, loopbacks and routes', () => {
    const b = topology()
      .device('SW1', 'switch-24')
      .device('R1', 'router-4g')
      .vlan('SW1', 10, 'VENTAS')
      .access('SW1:fa0/1', 10)
      .access('SW1:fa0/2', 20)
      .trunk('SW1:g0/1', { native: 99, allowed: [10, 20, 99] })
      .svi('SW1', 10, '192.168.10.2/24')
      .subinterface('R1:g0/0.10', 10, '192.168.10.1/24')
      .loopback('R1', 0, '1.1.1.1/32')
      .route('R1', 'default', '192.168.10.254')
      .route('R1', '172.16.0.0/16', 'g0/1', 150)
      .iface('R1:g0/1', (i) => (i.description = 'WAN'));
    const sw = b.sim.findDevice('SW1')!.config;
    expect(sw.vlans).toEqual([{ id: 1, name: 'default' }, { id: 10, name: 'VENTAS' }, { id: 20, name: 'VLAN0020' }]);
    expect(sw.interfaces.find((i) => i.name === 'FastEthernet0/1')!.switchport).toMatchObject({ mode: 'access', accessVlan: 10 });
    expect(sw.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.switchport).toEqual({ mode: 'trunk', accessVlan: 1, trunkNativeVlan: 99, trunkAllowedVlans: [10, 20, 99] });
    expect(sw.interfaces.find((i) => i.name === 'Vlan10')).toMatchObject({ kind: 'svi', shutdown: false, ipv4: { address: '192.168.10.2', mask: '255.255.255.0' } });
    const r1 = b.sim.findDevice('R1')!.config;
    expect(r1.interfaces.find((i) => i.name === 'GigabitEthernet0/0.10')).toMatchObject({ kind: 'subinterface', dot1q: { vlan: 10 }, shutdown: false });
    expect(r1.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.shutdown).toBe(false);
    expect(r1.interfaces.find((i) => i.name === 'Loopback0')).toMatchObject({ kind: 'loopback', ipv4: { address: '1.1.1.1', mask: '255.255.255.255' } });
    expect(r1.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.description).toBe('WAN');
    expect(r1.staticRoutes).toEqual([
      { network: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.254' },
      { network: '172.16.0.0', mask: '255.255.0.0', exitInterface: 'GigabitEthernet0/1', distance: 150 },
    ]);
    const sim = b.build({ settleMs: 0, saveStartup: false });
    expect(sim.now).toBe(0);
    expect(sim.findDevice('R1')!.startupConfig).toBeNull();
  });

  it('fails loudly on mistakes', () => {
    const b = topology().device('R1', 'router-4g').device('PC1', 'pc').link('R1:g0/0', 'PC1:eth0');
    expect(() => b.device('r1', 'pc')).toThrow(/Duplicate hostname/);
    expect(() => b.device('X', 'mainframe')).toThrow(/Unknown device model/);
    expect(() => b.link('R1:g0/0', 'PC1:eth0')).toThrow(/port-in-use/);
    expect(() => b.link('R1:g0/7', 'PC1:eth0')).toThrow(/Unknown interface/);
    expect(() => b.link('R9:g0/1', 'PC1:eth0')).toThrow(/Unknown device/);
    expect(() => b.link('R1 g0/1', 'PC1:eth0')).toThrow(/Bad port reference/);
    expect(() => b.ip('R1:g0/1', '10.0.0.300/24')).toThrow(/Bad address/);
    expect(() => b.access('R1:g0/1', 10)).toThrow(/not a switch port/);
    expect(() => b.route('R1', '10.0.0.0/8', 'fa9/9')).toThrow(/Unknown exit interface/);
    expect(() => b.configure('nobody', () => undefined)).toThrow(/Unknown device/);
  });

  it('can extend an existing simulator and exposes its helpers', () => {
    const sim = createSimulator();
    const pc = sim.addDevice('pc');
    topology(sim).device('SW9', 'switch-8', { powered: false }).link('PC1:eth0', 'SW9:fa0/1');
    expect(sim.findDevice('SW9')!.powered).toBe(false);
    expect(parsePortRef(sim, 'pc1:ETH0')).toEqual({ deviceId: pc.id, port: 'eth0' });
    expect(parsePortRef(sim, 'SW9:console')).toEqual({ deviceId: sim.findDevice('SW9')!.id, port: 'console' });
    expect(parsePortRef(sim, 'SW9:vlan 20').port).toBe('Vlan20');
    const cfg = defaultConfig('router-4g');
    expect(ensureInterface(cfg, 'GigabitEthernet0/0')).toBe(cfg.interfaces[0]);
    expect(ensureInterface(cfg, 'Loopback5')).toMatchObject({ kind: 'loopback', shutdown: false });
    expect(ensureInterface(cfg, 'Loopback5')).toBe(cfg.interfaces.at(-1));
    expect(() => ensureInterface(cfg, 'GigabitEthernet0/9')).toThrow();
  });
});
