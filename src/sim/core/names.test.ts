import { describe, expect, it } from 'vitest';
import { defaultConfig, getModel, listModels } from './catalog';
import { parentInterfaceName, resolveInterfaceName, shortInterfaceName, sviVlanId } from './names';

describe('resolveInterfaceName', () => {
  it('accepts the usual IOS abbreviations and spacing', () => {
    for (const text of ['g0/0', 'gi0/0', 'gig 0/0', 'Gig0/0', 'GigabitEthernet0/0', 'gigabitethernet 0/0', '  G0/0 ']) {
      expect(resolveInterfaceName('router-4g', text), text).toBe('GigabitEthernet0/0');
    }
    expect(resolveInterfaceName('switch-24', 'fa0/1')).toBe('FastEthernet0/1');
    expect(resolveInterfaceName('switch-24', 'f0/24')).toBe('FastEthernet0/24');
    expect(resolveInterfaceName('switch-24', 'fast 0/3')).toBe('FastEthernet0/3');
    expect(resolveInterfaceName('switch-24', 'g0/2')).toBe('GigabitEthernet0/2');
    expect(resolveInterfaceName('switch-l3-24', 'te1/1/1')).toBe('TenGigabitEthernet1/1/1');
    expect(resolveInterfaceName('switch-l3-24', 'gi1/0/24')).toBe('GigabitEthernet1/0/24');
  });

  it('names SVIs, loopbacks and subinterfaces', () => {
    expect(resolveInterfaceName('switch-24', 'vlan 10')).toBe('Vlan10');
    expect(resolveInterfaceName('switch-24', 'vl10')).toBe('Vlan10');
    expect(resolveInterfaceName('switch-24', 'Vlan1')).toBe('Vlan1');
    expect(resolveInterfaceName('router-4g', 'lo0')).toBe('Loopback0');
    expect(resolveInterfaceName('router-4g', 'loopback 12')).toBe('Loopback12');
    expect(resolveInterfaceName('router-4g', 'g0/0.10')).toBe('GigabitEthernet0/0.10');
    expect(resolveInterfaceName('router-4g', 'gig 0/1.200')).toBe('GigabitEthernet0/1.200');
  });

  it('handles Linux names', () => {
    expect(resolveInterfaceName('pc', 'eth0')).toBe('eth0');
    expect(resolveInterfaceName('server-2u', 'ETH3')).toBe('eth3');
    expect(resolveInterfaceName('server-1u', 'eth1.20')).toBe('eth1.20');
    expect(resolveInterfaceName('pc', 'lo')).toBe('lo');
    expect(resolveInterfaceName('pc', 'eth1')).toBeNull();
    expect(resolveInterfaceName('pc', 'g0/0')).toBeNull();
  });

  it('rejects what cannot exist on the model', () => {
    expect(resolveInterfaceName('router-4g', 'g0/4')).toBeNull();
    expect(resolveInterfaceName('router-4g', 'fa0/1')).toBeNull();
    expect(resolveInterfaceName('router-4g', 'vlan 10')).toBeNull();
    expect(resolveInterfaceName('switch-24', 'fa0/1.10')).toBeNull();
    expect(resolveInterfaceName('switch-24', 'vlan 5000')).toBeNull();
    expect(resolveInterfaceName('switch-24', 'console')).toBeNull();
    expect(resolveInterfaceName('router-4g', '')).toBeNull();
    expect(resolveInterfaceName('router-4g', 'x0/0')).toBeNull();
    expect(resolveInterfaceName('nope', 'g0/0')).toBeNull();
  });

  it('accepts a model object or a device-like object', () => {
    expect(resolveInterfaceName(getModel('switch-8')!, 'g0/1')).toBe('GigabitEthernet0/1');
  });
});

describe('shortInterfaceName and friends', () => {
  it('prints the short IOS form', () => {
    expect(shortInterfaceName('GigabitEthernet0/0')).toBe('Gi0/0');
    expect(shortInterfaceName('FastEthernet0/1')).toBe('Fa0/1');
    expect(shortInterfaceName('TenGigabitEthernet1/1/1')).toBe('Te1/1/1');
    expect(shortInterfaceName('Vlan10')).toBe('Vl10');
    expect(shortInterfaceName('Loopback0')).toBe('Lo0');
    expect(shortInterfaceName('GigabitEthernet0/0.10')).toBe('Gi0/0.10');
    expect(shortInterfaceName('eth0')).toBe('eth0');
  });

  it('splits subinterface and SVI names', () => {
    expect(parentInterfaceName('GigabitEthernet0/0.10')).toBe('GigabitEthernet0/0');
    expect(parentInterfaceName('GigabitEthernet0/0')).toBeUndefined();
    expect(sviVlanId('Vlan20')).toBe(20);
    expect(sviVlanId('GigabitEthernet0/0')).toBeUndefined();
  });
});

describe('catalog', () => {
  const portNames = (id: string) => getModel(id)!.ports.map((p) => p.name);

  it('offers the eight generic models with Spanish descriptions', () => {
    const models = listModels();
    expect(models.map((m) => m.id)).toEqual(['router-4g', 'router-edge', 'switch-8', 'switch-24', 'switch-l3-24', 'pc', 'server-1u', 'server-2u']);
    for (const m of models) {
      expect(m.description.length, m.id).toBeGreaterThan(10);
      expect(m.label).not.toMatch(/cisco|catalyst|juniper|dell|hp /i);
    }
  });

  it('has the specified ports', () => {
    expect(portNames('router-4g')).toEqual(['GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'GigabitEthernet0/3', 'console']);
    const edge = getModel('router-edge')!;
    expect(edge.ports.filter((p) => p.media === 'copper').map((p) => p.name)).toEqual(['GigabitEthernet0/0', 'GigabitEthernet0/1']);
    expect(edge.ports.filter((p) => p.media === 'fiber').map((p) => p.name)).toEqual(['GigabitEthernet0/2', 'GigabitEthernet0/3']);
    expect(portNames('switch-8')).toHaveLength(8 + 1 + 1);
    expect(portNames('switch-24')).toContain('FastEthernet0/24');
    expect(portNames('switch-24')).toContain('GigabitEthernet0/2');
    const l3 = getModel('switch-l3-24')!;
    expect(l3.layer3).toBe(true);
    expect(l3.ports.filter((p) => p.name.startsWith('GigabitEthernet1/0/'))).toHaveLength(24);
    expect(l3.ports.filter((p) => p.media === 'fiber').map((p) => p.name)).toEqual(['TenGigabitEthernet1/1/1', 'TenGigabitEthernet1/1/2']);
    expect(portNames('pc')).toEqual(['eth0', 'serial0']);
    expect(portNames('server-1u')).toEqual(['eth0', 'eth1', 'serial0']);
    expect(portNames('server-2u')).toEqual(['eth0', 'eth1', 'eth2', 'eth3', 'serial0']);
    expect(getModel('pc')!.ports.find((p) => p.name === 'serial0')!.media).toBe('console');
    expect(getModel('switch-24')!.ports.find((p) => p.name === 'console')!.media).toBe('console');
  });

  it('builds factory defaults', () => {
    const router = defaultConfig('router-4g');
    expect(router.hostname).toBe('Router');
    expect(router.ipRouting).toBe(true);
    expect(router.interfaces.every((i) => i.kind === 'physical' && i.shutdown && !i.switchport)).toBe(true);
    expect(router.ios?.lineVty.transportInput).toEqual(['telnet']);

    const sw = defaultConfig('switch-24');
    expect(sw.hostname).toBe('Switch');
    expect(sw.ipRouting).toBe(false);
    expect(sw.vlans).toEqual([{ id: 1, name: 'default' }]);
    expect(sw.stp).toEqual({ enabled: true, mode: 'pvst', priority: {} });
    const physical = sw.interfaces.filter((i) => i.kind === 'physical');
    expect(physical).toHaveLength(26);
    expect(physical.every((i) => !i.shutdown && i.switchport?.mode === 'access' && i.switchport.accessVlan === 1)).toBe(true);
    expect(sw.interfaces.find((i) => i.name === 'Vlan1')).toMatchObject({ kind: 'svi', shutdown: true });

    const pc = defaultConfig('pc');
    expect(pc.interfaces).toEqual([{ name: 'eth0', kind: 'physical', shutdown: false, speed: 'auto', duplex: 'auto' }]);
    expect(pc.services.ssh.enabled).toBe(false);
    expect(defaultConfig('server-2u').services.ssh.enabled).toBe(true);
    expect(pc.ios).toBeUndefined();

    expect(defaultConfig('pc')).not.toBe(defaultConfig('pc'));
    expect(() => defaultConfig('toaster')).toThrow();
  });
});
