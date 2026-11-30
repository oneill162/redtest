/**
 * DNS server and resolver. PLACEHOLDER: names that are not in the hosts table stay unresolved ('unknown-host').
 *
 * Next phase (owner: services):
 *  - server: `ctx.listenUdp(device.id, 53, 'dns', handler)` from `reconcile` when `services.dns.enabled`;
 *  - resolver: implement `resolveName` — send a query with `ctx.sendUdp` from an ephemeral port to each of
 *    `config.nameServers`, wait with `ctx.after`, call `done({ address, server })` or `done({ error })` once and
 *    return a cancel function. Returning false (as now) lets the kernel answer 'unknown-host'.
 */
import type { SimModule } from '../hooks';

export const dnsModule: SimModule = {
  id: 'dns',
  resolveName: () => false,
};
