/**
 * OSPF. PLACEHOLDER: no adjacencies, no routes.
 *
 * Next phase (owner: OSPF):
 *  - `reconcile`: when `config.ospf` is present, register `ctx.handleIpProtocol(device.id, 'ospf', 'ospf', onPacket)`
 *    and arm one periodic hello timer per enabled interface with `ctx.setTimer` (it survives load/fork);
 *  - hellos are real packets: `ctx.sendIp(device.id, { dst: '224.0.0.5', ttl: 1, protocol: 'ospf', payload:
 *    { kind: 'raw', app: 'OSPF', info: 'Hello', data } }, { outInterface, background: true })`;
 *  - neighbors go to `device.runtime.ospfNeighbors` (emit `table-change` 'ospf'), dead timers through `setTimer`;
 *  - after SPF call `ctx.setRoutes(device.id, 'ospf', routes)` with `source: 'ospf'`, `distance: 110`;
 *  - `onInterfaceChange` / `onDeviceDown` tear adjacencies down at once.
 */
import type { SimModule } from '../hooks';

export const ospfModule: SimModule = {
  id: 'ospf',
  onDeviceDown() {
    // Runtime (neighbors, injected routes) is wiped by the kernel on power-off; nothing else to do yet.
  },
};
