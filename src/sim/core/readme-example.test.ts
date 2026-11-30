import { expect, it } from 'vitest';
import type { SimModule } from '@/sim';
import { pingFrom, topology } from '@/sim';

interface DemoState { beats: number }

export const demoModule: SimModule = {
  id: 'demo',
  order: { forward: 60 },
  hooks: {
    forward: (_ctx, pkt) =>
      pkt.device.config.hostname.startsWith('FW') && pkt.packet.protocol === 'icmp'
        ? { action: 'drop', reason: 'acl-denied', detail: 'demo: ICMP not allowed through', respond: 'icmp-admin-prohibited' }
        : undefined,
  },
  reconcile(ctx, device) {
    // persistent periodic timer: created once, survives serialize/load/fork, dies with the device's power
    if (device.kind === 'router' && !ctx.getTimer(device.id, 'demo', 'beat')) {
      ctx.setTimer({ deviceId: device.id, module: 'demo', name: 'beat', delayMs: 1000, periodMs: 1000 });
    }
    // listener that exists only while the configuration asks for it
    if (device.config.services.tcpListeners.some((l) => l.name === 'echo' && l.enabled)) {
      ctx.listenUdp(device.id, 7, 'demo', (msg) => {
        ctx.sendUdp(device.id,
          { dst: msg.packet.src, srcPort: 7, dstPort: msg.datagram.srcPort, info: 'echo reply', data: msg.datagram.data, sizeBytes: msg.datagram.sizeBytes },
          { traceId: msg.traceId });
      }, { name: 'echo' });
    }
  },
  onTimer(ctx, timer) {
    const state = ctx.moduleState<DemoState>(timer.deviceId, 'demo', () => ({ beats: 0 }));
    state.beats++;
    ctx.touch(); // runtime changed: let React-side observers know
  },
};

it('README worked example behaves as documented', () => {
  const sim = topology({}, { modules: [demoModule] })
    .device('FW1', 'router-4g').device('PC1', 'pc').device('PC2', 'pc')
    .link('PC1:eth0', 'FW1:g0/0').link('PC2:eth0', 'FW1:g0/1')
    .ip('FW1:g0/0', '10.0.1.1/24').ip('FW1:g0/1', '10.0.2.1/24')
    .ip('PC1:eth0', '10.0.1.10/24', { gateway: '10.0.1.1' }).ip('PC2:eth0', '10.0.2.10/24', { gateway: '10.0.2.1' })
    .build();
  expect(pingFrom(sim, 'PC1', '10.0.2.10', { count: 1 }).probes[0]).toMatchObject({ status: 'unreachable', detail: 'admin-prohibited', from: '10.0.1.1' });
  expect((sim.findDevice('FW1')!.runtime.modules.demo as DemoState).beats).toBeGreaterThan(3);
});
