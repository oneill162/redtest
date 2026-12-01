import { test } from 'vitest';
import { topology } from '@/sim';
import { seat } from './testkit';
import { showRunningConfig } from './index';

test('smoke', async () => {
  const sim = topology().device('R1', 'router-4g').device('SW1', 'switch-24').device('PC1', 'pc')
    .link('R1:g0/0', 'SW1:g0/1').link('PC1:eth0', 'SW1:fa0/1').ip('R1:g0/0', '192.168.1.1/24').ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' }).build();
  const r1 = await seat(sim, 'R1');
  console.log(JSON.stringify(r1.session.getBanner?.()));
  console.log(r1.prompt());
  console.log(await r1.run('show running-config', 'enable', 'sh ip int br', 'conf t', 'int g0/1', 'ip address 10.0.0.1 255.255.255.252', 'no shut', 'exit', 'ip route 0.0.0.0 0.0.0.0 10.0.0.2', 'end', 'show ip route', 'ping 192.168.1.10', 'sh run', 'show interfaces g0/0', 'show arp', 'show version', 'shwo', 'show ip rout x y', 'sh i', 'sh ip'));
  console.log(r1.session.contextHelp?.('show ip '));
  console.log(r1.session.contextHelp?.('sh'));
  console.log(r1.session.contextHelp?.('show interfaces '));
  console.log(r1.session.complete?.('sh ip int b'));
  const sw = await seat(sim, 'SW1', { enable: true });
  console.log(await sw.run('show vlan brief', 'show interfaces status', 'show mac address-table', 'show spanning-tree', 'show cdp neighbors', 'show cdp neighbors detail', 'show interfaces trunk', 'show interfaces fa0/1 switchport', 'show users', 'show clock', 'show ip route'));
  console.log(showRunningConfig(sim, sim.findDevice('SW1')!.id));
});
