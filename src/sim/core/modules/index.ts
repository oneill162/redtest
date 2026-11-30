/** Built-in kernel modules, in registration order (hook order inside a stage is set by each module's `order`). */
import type { SimModule } from '../hooks';
import { aclModule } from './acl';
import { dhcpModule } from './dhcp';
import { dnsModule } from './dns';
import { hostFirewallModule } from './hostfw';
import { httpModule } from './http';
import { natModule } from './nat';
import { ospfModule } from './ospf';

export { aclModule, dhcpModule, dnsModule, hostFirewallModule, httpModule, natModule, ospfModule };

export function builtinModules(): SimModule[] {
  return [hostFirewallModule, aclModule, natModule, dhcpModule, dnsModule, httpModule, ospfModule];
}
