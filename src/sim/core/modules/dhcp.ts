/**
 * DHCP server, client and relay. PLACEHOLDER: `dhcpRenew` answers `{ ok: false, error: 'not-implemented' }`.
 *
 * Next phase (owner: services):
 *  - server: `ctx.listenUdp(device.id, 67, 'dhcp', handler)` from `reconcile` when `config.dhcpServer` has pools;
 *    leases go to `device.runtime.dhcpLeases` (emit `table-change` 'dhcp'), expiry through `ctx.setTimer`;
 *  - client: `ctx.listenUdp(device.id, 68, 'dhcp', handler, { acceptAnyDestination: true })`; DISCOVER/REQUEST are
 *    broadcasts sent with `ctx.sendUdp(…, { outInterface, dstMac: BROADCAST })`; once bound write
 *    `device.runtime.dhcpClients[iface]` and call `ctx.requestReconcile()`: the kernel then gives the interface
 *    its address and installs the default route (distance 254) by itself;
 *  - relay: on interfaces with `helperAddresses`, forward broadcasts received on port 67 as unicast.
 */
import type { SimModule } from '../hooks';

export const dhcpModule: SimModule = {
  id: 'dhcp',
  dhcpRenew(_ctx, _device, _iface, done) {
    done({ ok: false, error: 'not-implemented' });
    return true;
  },
  dhcpRelease(ctx, device, iface) {
    if (!device.runtime.dhcpClients[iface]) return true;
    delete device.runtime.dhcpClients[iface];
    ctx.emit({ type: 'table-change', time: ctx.now, deviceId: device.id, table: 'dhcp' });
    ctx.requestReconcile();
    return true;
  },
  onClearTable(ctx, device, table) {
    if (table !== 'dhcp' || device.runtime.dhcpLeases.length === 0) return;
    device.runtime.dhcpLeases = [];
    ctx.emit({ type: 'table-change', time: ctx.now, deviceId: device.id, table: 'dhcp' });
  },
};
