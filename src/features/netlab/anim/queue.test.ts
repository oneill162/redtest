import { describe, expect, it } from 'vitest';
import type { FrameSummary, ProtocolLabel, SimEvent } from '@/sim/api';
import { collectEvents, topology } from '@/sim';
import { PacketQueue } from './queue';

let frameSeq = 0;

function summary(traceId: number, protocol: ProtocolLabel = 'ICMP'): FrameSummary {
  return { id: ++frameSeq, traceId, protocol, info: 'test', srcMac: 'aa', dstMac: 'bb', sizeBytes: 64, layers: [] };
}

function tx(from: string, to: string, time: number, traceId = 1, frame: FrameSummary = summary(traceId)): Extract<SimEvent, { type: 'frame-tx' }> {
  return {
    type: 'frame-tx',
    time,
    linkId: `${from}-${to}`,
    from: { deviceId: from, port: 'p' },
    to: { deviceId: to, port: 'p' },
    durationMs: 1,
    frame,
  };
}

function drop(deviceId: string, time: number, frame: FrameSummary): SimEvent {
  return { type: 'frame-drop', time, deviceId, port: 'p', reason: 'not-for-me', detail: 'not addressed to this host', frame };
}

const OPTS = { pulseMs: 100, stepPulseMs: 200, maxActive: 4, chainWindowMs: 20, maxLagMs: 1000, dropHoldMs: 500, stormHoldMs: 300 };

describe('PacketQueue — realtime', () => {
  it('draws one hop as a fixed pulse whatever its virtual latency', () => {
    const q = new PacketQueue(OPTS);
    q.push(tx('pc', 'sw', 0), 1000);
    let f = q.frame(1000);
    expect(f.flights).toHaveLength(1);
    expect(f.flights[0]!.t).toBe(0);
    expect(f.started).toHaveLength(1);
    f = q.frame(1050);
    expect(f.flights[0]!.t).toBeCloseTo(0.5);
    expect(f.started).toHaveLength(0);
    f = q.frame(1100);
    expect(f.flights).toHaveLength(0);
    expect(f.arrived).toHaveLength(1);
    expect(q.size).toBe(0);
  });

  it('chains the next hop of a conversation after the arrival that caused it', () => {
    const q = new PacketQueue(OPTS);
    q.push(tx('pc', 'sw', 0), 1000);
    q.push(tx('sw', 'r1', 1), 1000); // forwarded 1 virtual ms later, same real instant
    q.push(tx('r1', 'srv', 2), 1000);
    let f = q.frame(1010);
    expect(f.flights.map((a) => a.flight.linkId)).toEqual(['pc-sw']);
    f = q.frame(1110);
    expect(f.flights.map((a) => a.flight.linkId)).toEqual(['sw-r1']);
    expect(f.flights[0]!.t).toBeCloseTo(0.1);
    f = q.frame(1250);
    expect(f.flights.map((a) => a.flight.linkId)).toEqual(['r1-srv']);
    expect(q.frame(1300).flights).toHaveLength(0);
  });

  it('floods start together once the frame reached the switch', () => {
    const q = new PacketQueue(OPTS);
    q.push(tx('pc', 'sw', 0), 0);
    q.push(tx('sw', 'a', 1), 0);
    q.push(tx('sw', 'b', 1), 0);
    const f = q.frame(120);
    expect(f.flights.map((a) => a.flight.to.deviceId)).toEqual(['a', 'b']);
    expect(f.flights[0]!.t).toBeCloseTo(f.flights[1]!.t);
  });

  it('does not chain unrelated conversations nor events far apart in virtual time', () => {
    const q = new PacketQueue(OPTS);
    q.push(tx('pc', 'sw', 0, 1), 0);
    q.push(tx('sw', 'r1', 1, 2), 0); // another trace
    q.push(tx('sw', 'pc2', 900, 1), 10); // same trace, but 900 virtual ms after the arrival
    const f = q.frame(20);
    expect(f.flights).toHaveLength(3);
  });

  it('keeps flights ordered by start time', () => {
    const q = new PacketQueue(OPTS);
    q.push(tx('pc', 'sw', 0, 1), 0);
    q.push(tx('sw', 'r1', 1, 1), 0); // starts at 100
    q.push(tx('x', 'y', 5, 2), 30); // starts at 30
    const f = q.frame(120);
    expect(f.flights.map((a) => a.flight.linkId)).toEqual(['x-y', 'sw-r1']);
    expect(f.arrived.map((a) => a.linkId)).toEqual(['pc-sw']);
    expect(q.frame(150).arrived.map((a) => a.linkId)).toEqual(['x-y']);
  });

  it('limits how long a chained flight may wait', () => {
    const q = new PacketQueue({ ...OPTS, pulseMs: 5000, maxLagMs: 1000 });
    q.push(tx('pc', 'sw', 0), 0);
    q.push(tx('sw', 'r1', 1), 0);
    expect(q.frame(999).flights).toHaveLength(1);
    expect(q.frame(1000).flights).toHaveLength(2);
  });

  it('caps simultaneous flights and raises the storm flag', () => {
    const q = new PacketQueue(OPTS);
    for (let i = 0; i < 10; i++) q.push(tx(`a${i}`, `b${i}`, i, 100 + i), 0);
    expect(q.size).toBe(4);
    expect(q.overflow).toBe(6);
    expect(q.frame(10).storm).toBe(true);
    expect(q.frame(299).storm).toBe(true);
    const later = q.frame(300);
    expect(later.storm).toBe(false);
    expect(later.idle).toBe(true);
    // once there is room again, new flights are accepted
    q.push(tx('pc', 'sw', 50), 400);
    expect(q.size).toBe(1);
  });

  it('raises the storm flag on a kernel storm event', () => {
    const q = new PacketQueue(OPTS);
    q.push({ type: 'storm', time: 5, deviceId: 'sw', detail: 'broadcast storm' }, 0);
    expect(q.frame(1).storm).toBe(true);
    expect(q.frame(1).idle).toBe(false);
    expect(q.frame(400).storm).toBe(false);
  });

  it('shows a drop when the drawing of the discarded frame arrives, then removes it', () => {
    const q = new PacketQueue(OPTS);
    const frame = summary(1);
    q.push(tx('sw', 'pc2', 1, 1, frame), 0);
    q.push(drop('pc2', 2, frame), 0);
    expect(q.frame(50).drops).toHaveLength(0);
    const f = q.frame(100);
    expect(f.drops).toHaveLength(1);
    expect(f.drops[0]!.deviceId).toBe('pc2');
    expect(f.idle).toBe(false);
    expect(q.frame(599).drops).toHaveLength(1);
    const end = q.frame(600);
    expect(end.drops).toHaveLength(0);
    expect(end.idle).toBe(true);
  });

  it('shows a drop of a frame that never left right away', () => {
    const q = new PacketQueue(OPTS);
    q.push(drop('pc', 0, summary(7)), 40);
    expect(q.frame(40).drops).toHaveLength(1);
  });

  it('ignores events that are not frames', () => {
    const q = new PacketQueue(OPTS);
    q.push({ type: 'link-state', time: 0, linkId: 'l', up: true }, 0);
    q.push({ type: 'frame-rx', time: 0, at: { deviceId: 'a', port: 'p' }, frame: summary(1) }, 0);
    expect(q.frame(0).idle).toBe(true);
  });
});

describe('PacketQueue — step', () => {
  it('starts everything a step emitted together and parks it at the destination', () => {
    const q = new PacketQueue(OPTS, 'step');
    q.beginStep();
    q.push(tx('sw', 'a', 1), 0);
    q.push(tx('sw', 'b', 1), 0);
    let f = q.frame(100);
    expect(f.flights.map((a) => a.t)).toEqual([0.5, 0.5]);
    f = q.frame(5000);
    expect(f.flights.map((a) => a.t)).toEqual([1, 1]);
    expect(f.arrived).toHaveLength(2);
    expect(f.idle).toBe(true);
    expect(q.frame(6000).arrived).toHaveLength(0);
  });

  it('does not chain inside a step and clears the previous step', () => {
    const q = new PacketQueue(OPTS, 'step');
    q.beginStep();
    q.push(tx('pc', 'sw', 0), 0);
    const frame = summary(1);
    q.push(drop('sw', 0, frame), 0);
    expect(q.frame(10).drops).toHaveLength(1);
    q.beginStep();
    q.push(tx('sw', 'r1', 1), 20);
    const f = q.frame(20);
    expect(f.flights.map((a) => a.flight.linkId)).toEqual(['sw-r1']);
    expect(f.flights[0]!.t).toBe(0);
    expect(f.drops).toHaveLength(0);
  });

  it('keeps drop marks until the next step', () => {
    const q = new PacketQueue(OPTS, 'step');
    q.beginStep();
    q.push(drop('pc', 0, summary(3)), 0);
    expect(q.frame(60_000).drops).toHaveLength(1);
    q.beginStep();
    expect(q.frame(60_001).drops).toHaveLength(0);
  });

  it('forgets everything when the mode changes', () => {
    const q = new PacketQueue(OPTS, 'step');
    q.push(tx('pc', 'sw', 0), 0);
    q.setMode('realtime');
    expect(q.size).toBe(0);
    expect(q.mode).toBe('realtime');
  });
});

describe('PacketQueue with the real kernel', () => {
  it('replays one ARP + ping exchange hop by hop', () => {
    const sim = topology()
      .device('PC1', 'pc')
      .device('SW1', 'switch-8')
      .device('PC2', 'pc')
      .link('PC1:eth0', 'SW1:fa0/1')
      .link('PC2:eth0', 'SW1:fa0/2')
      .ip('PC1:eth0', '10.0.0.1/24')
      .ip('PC2:eth0', '10.0.0.2/24')
      .build();
    const rec = collectEvents(sim);
    const q = new PacketQueue({ ...OPTS, maxActive: 50 });
    const off = sim.onEvent((event) => q.push(event, 0));
    sim.ping(sim.findDevice('PC1')!.id, '10.0.0.2', { count: 1 });
    sim.advance(50);
    off();
    rec.stop();

    const txs = rec.events.filter((e) => e.type === 'frame-tx');
    expect(txs.length).toBeGreaterThanOrEqual(8); // ARP request ×2, ARP reply ×2, echo ×2, echo reply ×2
    expect(q.size).toBe(txs.length);

    // Replay: hops must never overlap out of order for a two-hop path — each hop starts when the previous one ended.
    const order: string[] = [];
    for (let now = 0; now <= 100 * txs.length + 100; now += 50) {
      for (const flight of q.frame(now).started) order.push(`${flight.protocol}:${flight.from.deviceId}>${flight.to.deviceId}@${flight.startAt}`);
    }
    const pc1 = sim.findDevice('PC1')!.id;
    const sw1 = sim.findDevice('SW1')!.id;
    const pc2 = sim.findDevice('PC2')!.id;
    expect(order.slice(0, 4)).toEqual([`ARP:${pc1}>${sw1}@0`, `ARP:${sw1}>${pc2}@100`, `ARP:${pc2}>${sw1}@200`, `ARP:${sw1}>${pc1}@300`]);
    expect(order[4]).toBe(`ICMP:${pc1}>${sw1}@400`);
    expect(order[order.length - 1]).toBe(`ICMP:${sw1}>${pc1}@700`);
  });
});
