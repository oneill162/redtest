/**
 * Router ACLs (`ip access-group <acl> in|out`). PLACEHOLDER: every packet passes.
 *
 * Next phase (owner: filters): evaluate `interface.aclIn` on the `ingress` hook and `interface.aclOut` on the
 * `egress` hook (transit packets only, like IOS), count matches in `device.runtime.aclHits` and drop with
 * `{ action: 'drop', reason: 'acl-denied', detail, respond: 'icmp-admin-prohibited' }`.
 * Hook order: inbound ACLs run BEFORE destination NAT (ingress 50 < 100), outbound ACLs AFTER source NAT
 * (egress 150 > 100), which is the IOS order of operations.
 */
import type { SimModule } from '../hooks';

export const aclModule: SimModule = {
  id: 'acl',
  order: { ingress: 50, egress: 150 },
  hooks: {
    ingress: () => undefined,
    egress: () => undefined,
  },
};
