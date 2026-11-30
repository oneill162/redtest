/**
 * Host firewall (`config.firewall`, ufw-like) for packets addressed to / originated by the device itself.
 * PLACEHOLDER: every packet passes.
 *
 * Next phase (owner: filters): evaluate rules on the `local-in` hook (direction 'in') and on `local-out`
 * (direction 'out'). 'deny' is a silent drop (`reason: 'firewall-denied'`, the client times out); 'reject'
 * answers with `respond: 'tcp-reset'` for TCP or `respond: 'icmp-port'` otherwise. Replies to connections the
 * host itself opened must keep flowing (track them in `ctx.moduleState`).
 */
import type { SimModule } from '../hooks';

export const hostFirewallModule: SimModule = {
  id: 'hostfw',
  hooks: {
    'local-in': () => undefined,
    'local-out': () => undefined,
  },
};
