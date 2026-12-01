import { describe, expect, it } from 'vitest';
import { topology } from '@/sim';
import type { Simulator } from '@/sim/api';
import {
  countLinksOf,
  deepEqual,
  l2Summary,
  selectDeviceIds,
  selectDeviceNode,
  selectInterfaceRows,
  selectLink,
  selectLinkBend,
  selectLinkIds,
  selectPortChoices,
  selectPorts,
  shallowEqual,
  speedText,
  stpAttention,
  visualKind,
} from './selectors';
import { createSelectorSnapshot } from './simStore';

function demo(): Simulator {
  return topology()
    .device('R1', 'router-4g', { position: { x: 100, y: 50 } })
    .device('SW1', 'switch-24', { position: { x: 100, y: 200 } })
    .device('PC1', 'pc', { position: { x: 0, y: 350 } })
    .device('SRV1', 'server-1u', { position: { x: 200, y: 350 } })
    .link('R1:g0/0', 'SW1:g0/1')
    .link('PC1:eth0', 'SW1:fa0/1')
    .link('SRV1:eth0', 'SW1:fa0/2')
    .ip('R1:g0/0', '192.168.1.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .ip('SRV1:eth0', '192.168.1.20/24', { gateway: '192.168.1.1' })
    .build();
}

const idOf = (sim: Simulator, name: string) => sim.findDevice(name)!.id;
const linkAt = (sim: Simulator, host: string, port: string) => sim.getLinkAt({ deviceId: idOf(sim, host), port })!.link.id;

describe('equality helpers', () => {
  it('shallowEqual compares one level', () => {
    expect(shallowEqual([1, 2], [1, 2])).toBe(true);
    expect(shallowEqual([1, 2], [1, 3])).toBe(false);
    expect(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true);
    expect(shallowEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(shallowEqual({ a: { n: 1 } }, { a: { n: 1 } })).toBe(false);
    expect(shallowEqual(null, null)).toBe(true);
    expect(shallowEqual([1], { 0: 1 } as unknown as number[])).toBe(false);
  });

  it('deepEqual compares structure', () => {
    expect(deepEqual({ a: [{ n: 1 }], b: 'x' }, { a: [{ n: 1 }], b: 'x' })).toBe(true);
    expect(deepEqual({ a: [{ n: 1 }] }, { a: [{ n: 2 }] })).toBe(false);
    expect(deepEqual([1, [2, 3]], [1, [2, 3]])).toBe(true);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
  });
});

describe('device selectors', () => {
  it('lists devices and describes a node', () => {
    const sim = demo();
    expect(selectDeviceIds(sim)).toHaveLength(4);
    const node = selectDeviceNode(sim, idOf(sim, 'R1'))!;
    expect(node).toMatchObject({ hostname: 'R1', kind: 'router', powered: true, x: 100, y: 50, modelLabel: 'Router 4G' });
    expect(selectDeviceNode(sim, 'nope')).toBeNull();
  });

  it('tells a layer-3 switch from a plain one', () => {
    expect(visualKind('switch', true)).toBe('l3switch');
    expect(visualKind('switch', false)).toBe('switch');
    expect(visualKind('server', false)).toBe('server');
    const sim = topology().device('DSW1', 'switch-l3-24').build();
    expect(selectDeviceNode(sim, idOf(sim, 'DSW1'))!.kind).toBe('l3switch');
  });
});

describe('selectLink', () => {
  it('describes an up link with both ends', () => {
    const sim = demo();
    const view = selectLink(sim, linkAt(sim, 'PC1', 'eth0'))!;
    expect(view.state).toBe('up');
    expect(view.cable).toBe('copper-straight');
    expect(view.a).toMatchObject({ hostname: 'PC1', short: 'eth0', led: 'up', x: 0, y: 350 });
    expect(view.b).toMatchObject({ hostname: 'SW1', short: 'Fa0/1', led: 'up' });
    expect(view.speedMbps).toBe(100);
    expect(view.reason).toBeUndefined();
  });

  it('reports why a link is down', () => {
    const sim = demo();
    const id = linkAt(sim, 'R1', 'GigabitEthernet0/0');
    sim.configure(idOf(sim, 'R1'), (c) => {
      c.interfaces.find((i) => i.name === 'GigabitEthernet0/0')!.shutdown = true;
    });
    let view = selectLink(sim, id)!;
    expect(view.state).toBe('down');
    expect(view.reason).toBe('admin-down');
    expect(view.a.led).toBe('down');

    sim.setPower(idOf(sim, 'R1'), false);
    view = selectLink(sim, id)!;
    expect(view.reason).toBe('device-off');
    expect(view.a.led).toBe('off');
    expect(view.b.led).toBe('down');
  });

  it('shows injected faults only when allowed', () => {
    const sim = demo();
    const id = linkAt(sim, 'SRV1', 'eth0');
    sim.setLinkFault(id, 'cut');
    const shown = selectLink(sim, id)!;
    expect(shown.state).toBe('faulty');
    expect(shown.fault).toBe('cut');
    expect(shown.reason).toBe('cable-cut');

    const hidden = selectLink(sim, id, { revealFaults: false })!;
    expect(hidden.state).toBe('down');
    expect(hidden.fault).toBeUndefined();
    expect(hidden.reason).toBeUndefined();

    sim.setLinkFault(id, 'degraded');
    // The carrier is back: while spanning tree listens and learns the link is drawn as blocked (amber).
    expect(selectLink(sim, id, { revealFaults: false })!.state).toBe('blocked');
    sim.advance(10_000);
    expect(selectLink(sim, id)!.state).toBe('faulty');
    expect(selectLink(sim, id, { revealFaults: false })!.state).toBe('up');
  });

  it('marks a link blocked by spanning tree', () => {
    const sim = topology()
      .device('SW1', 'switch-8')
      .device('SW2', 'switch-8')
      .link('SW1:fa0/1', 'SW2:fa0/1')
      .link('SW1:fa0/2', 'SW2:fa0/2')
      .build();
    const states = selectLinkIds(sim).map((id) => selectLink(sim, id)!);
    expect(states.map((s) => s.state).sort()).toEqual(['blocked', 'up']);
    const blocked = states.find((s) => s.state === 'blocked')!;
    expect([blocked.a.led, blocked.b.led]).toContain('blocked');
    expect([blocked.a.stp, blocked.b.stp]).toContain('blocking');
  });

  it('returns null for an unknown link', () => {
    expect(selectLink(demo(), 'nope')).toBeNull();
  });
});

describe('stpAttention', () => {
  it('picks the worst state', () => {
    expect(stpAttention(undefined)).toBeUndefined();
    const port = { stp: { 1: { role: 'root', state: 'forwarding' }, 10: { role: 'alternate', state: 'blocking' }, 20: { role: 'designated', state: 'learning' } } };
    expect(stpAttention(port as never)).toBe('blocking');
    expect(stpAttention({ stp: { 1: { role: 'root', state: 'forwarding' } } } as never)).toBeUndefined();
  });
});

describe('interfaces and ports', () => {
  it('lists interface rows with status, address, layer-2 role and neighbour', () => {
    const sim = demo();
    const router = selectInterfaceRows(sim, idOf(sim, 'R1'));
    expect(router[0]).toMatchObject({ short: 'Gi0/0', status: 'up', address: '192.168.1.1/24' });
    expect(router[0]!.neighbour).toMatchObject({ hostname: 'SW1', short: 'Gi0/1' });
    expect(router[1]).toMatchObject({ short: 'Gi0/1', status: 'admin-down' });
    expect(router[1]!.neighbour).toBeUndefined();

    const sw = selectInterfaceRows(sim, idOf(sim, 'SW1'));
    const fa1 = sw.find((r) => r.short === 'Fa0/1')!;
    expect(fa1).toMatchObject({ status: 'up', l2: 'access · VLAN 1' });
    expect(fa1.neighbour).toMatchObject({ hostname: 'PC1', short: 'eth0' });
    expect(sw.find((r) => r.short === 'Fa0/5')!.status).toBe('down');
  });

  it('reports everything as off when the device has no power', () => {
    const sim = demo();
    sim.setPower(idOf(sim, 'PC1'), false);
    const rows = selectInterfaceRows(sim, idOf(sim, 'PC1'));
    expect(rows[0]).toMatchObject({ status: 'off', address: '192.168.1.10/24' });
    expect(selectPorts(sim, idOf(sim, 'PC1'))[0]!.led).toBe('off');
  });

  it('describes trunk ports', () => {
    expect(l2Summary(undefined)).toBeUndefined();
    expect(
      l2Summary({ name: 'x', kind: 'physical', shutdown: false, speed: 'auto', duplex: 'auto', switchport: { mode: 'trunk', accessVlan: 1, trunkNativeVlan: 99, trunkAllowedVlans: [10, 20] } }),
    ).toBe('trunk · native 99 · 10,20');
  });

  it('builds the faceplate ports, console included', () => {
    const sim = demo();
    const ports = selectPorts(sim, idOf(sim, 'R1'));
    expect(ports.map((p) => p.short)).toEqual(['Gi0/0', 'Gi0/1', 'Gi0/2', 'Gi0/3', 'console']);
    expect(ports[0]).toMatchObject({ led: 'up', media: 'copper', cable: 'copper-straight', address: '192.168.1.1/24' });
    expect(ports[0]!.negotiated).toBe('1 Gb/s · full-duplex');
    expect(ports[1]).toMatchObject({ led: 'off', status: 'admin-down' });
    expect(ports[4]).toMatchObject({ media: 'console', led: 'off' });
  });

  it('formats speeds', () => {
    expect(speedText(100)).toBe('100 Mb/s');
    expect(speedText(1000)).toBe('1 Gb/s');
    expect(speedText(10000)).toBe('10 Gb/s');
  });
});

describe('cabling helpers', () => {
  it('offers free ports and flags the used ones', () => {
    const sim = demo();
    const choices = selectPortChoices(sim, idOf(sim, 'SW1'));
    const fa1 = choices.find((c) => c.short === 'Fa0/1')!;
    expect(fa1.inUse).toBe(true);
    expect(fa1.neighbour?.hostname).toBe('PC1');
    expect(choices.find((c) => c.short === 'Fa0/3')).toMatchObject({ inUse: false, fits: true, media: 'copper', speedMbps: 100 });
  });

  it('filters by connector of the cable or of the first end', () => {
    const sim = topology().device('R1', 'router-edge').device('DSW1', 'switch-l3-24').build();
    const r1 = idOf(sim, 'R1');
    const fiber = selectPortChoices(sim, r1, 'fiber');
    expect(fiber.filter((c) => c.fits).map((c) => c.short)).toEqual(['Gi0/2', 'Gi0/3']);
    const copper = selectPortChoices(sim, r1, 'copper-straight');
    expect(copper.filter((c) => c.fits).map((c) => c.short)).toEqual(['Gi0/0', 'Gi0/1', 'console']);

    const other = { deviceId: idOf(sim, 'DSW1'), port: 'TenGigabitEthernet1/1/1' };
    expect(selectPortChoices(sim, r1, 'auto', other).filter((c) => c.fits).map((c) => c.short)).toEqual(['Gi0/2', 'Gi0/3']);
    // the first end itself cannot be chosen again
    const same = selectPortChoices(sim, other.deviceId, 'auto', other).find((c) => c.name === other.port)!;
    expect(same.inUse).toBe(true);
  });

  it('counts the cables of a device', () => {
    const sim = demo();
    expect(countLinksOf(sim, idOf(sim, 'SW1'))).toBe(3);
    expect(countLinksOf(sim, idOf(sim, 'PC1'))).toBe(1);
  });
});

describe('createSelectorSnapshot', () => {
  it('runs the selector once per version and keeps equal results stable', () => {
    const sim = demo();
    let runs = 0;
    const read = createSelectorSnapshot(
      sim,
      (s) => {
        runs++;
        return selectDeviceIds(s);
      },
      shallowEqual,
    );
    const first = read();
    expect(read()).toBe(first);
    expect(runs).toBe(1);

    // A change that does not affect the selection keeps the same reference.
    sim.moveDevice(idOf(sim, 'PC1'), { x: 5, y: 5 });
    expect(read()).toBe(first);
    expect(runs).toBe(2);

    // A real change produces a new value.
    sim.addDevice('pc');
    const second = read();
    expect(second).not.toBe(first);
    expect(second).toHaveLength(5);
  });

  it('does not re-render a node view while traffic flows elsewhere', () => {
    const sim = demo();
    const r1 = idOf(sim, 'R1');
    const read = createSelectorSnapshot(sim, (s) => selectDeviceNode(s, r1), shallowEqual);
    const before = read();
    const version = sim.version;
    sim.ping(idOf(sim, 'PC1'), '192.168.1.20', { count: 1 });
    sim.advance(100);
    expect(sim.version).toBeGreaterThan(version);
    expect(read()).toBe(before);
  });

  it('works with the default identity comparison for primitives', () => {
    let version = 0;
    const fake = { get version() { return version; }, subscribe: () => () => {} };
    let value = 1;
    const read = createSelectorSnapshot(fake, () => value);
    expect(read()).toBe(1);
    value = 2;
    expect(read()).toBe(1); // same version: cached
    version++;
    expect(read()).toBe(2);
  });
});

describe('selectLinkBend', () => {
  it('is 0 for links with a free straight path', () => {
    const sim = demo();
    for (const id of selectLinkIds(sim)) expect(selectLinkBend(sim, id)).toBe(0);
  });

  it('bends a cable whose straight path crosses another device, and follows the devices as they move', () => {
    const sim = demo();
    // PC2 right below SW1, wired to the router's console: R1 — SW1 — PC2 in one column.
    const pc2 = sim.addDevice('pc', { position: { x: 100, y: 350 } });
    const r1 = sim.findDevice('R1')!;
    const consolePort = sim.getModel(r1.modelId)!.ports.find((p) => p.media === 'console')!.name;
    const pcConsole = sim.getModel(pc2.modelId)!.ports.find((p) => p.media === 'console')!.name;
    const result = sim.connect({ deviceId: pc2.id, port: pcConsole }, { deviceId: r1.id, port: consolePort }, 'console');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(selectLinkBend(sim, result.value.id)).not.toBe(0);
    // the cable between R1 and SW1 is unaffected
    expect(selectLinkBend(sim, linkAt(sim, 'R1', 'GigabitEthernet0/0'))).toBe(0);
    sim.moveDevice(idOf(sim, 'SW1'), { x: 300, y: 200 });
    expect(selectLinkBend(sim, result.value.id)).toBe(0);
  });

  it('is 0 for an unknown link', () => {
    expect(selectLinkBend(demo(), 'nope')).toBe(0);
  });
});
