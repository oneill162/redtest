/**
 * NAT/PAT (`ip nat inside|outside`, static, pool, overload, port forwards). PLACEHOLDER: no translation.
 *
 * Next phase (owner: filters): translate destinations of packets arriving on an `outside` interface in the
 * `ingress` hook (before routing) and sources of packets leaving through an `outside` interface in the `egress`
 * hook, returning `{ action: 'rewrite', packet }`. Keep `device.runtime.natTable` up to date (emit
 * `table-change` 'nat'), expire entries with a persistent timer and clear them in `onClearTable('nat')`.
 * `packet.originDevice` must be preserved by rewrites (spread the packet, change only addresses/ports).
 */
import type { SimModule } from '../hooks';

export const natModule: SimModule = {
  id: 'nat',
  order: { ingress: 100, egress: 100 },
  hooks: {
    ingress: () => undefined,
    egress: () => undefined,
  },
  onClearTable(ctx, device, table) {
    if (table !== 'nat' || device.runtime.natTable.length === 0) return;
    device.runtime.natTable = device.runtime.natTable.filter((t) => t.type === 'static');
    ctx.emit({ type: 'table-change', time: ctx.now, deviceId: device.id, table: 'nat' });
  },
};
