import { beforeAll, describe, expect, it } from 'vitest';
import { pingFrom, topology } from '@/sim';
import type { Simulator } from '@/sim';
import { campusNetwork, seat, type Seat } from './testkit';

const ROUTE_CODES = `Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP
       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area
       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2
       E1 - OSPF external type 1, E2 - OSPF external type 2
       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2
       ia - IS-IS inter area, * - candidate default, U - per-user static route
       o - ODR, P - periodic downloaded static route, H - NHRP, l - LISP
       + - replicated route, % - next hop override
`;

/** The campus network after traffic between both VLANs and the server, so that the tables are populated. */
function busyCampus(): Simulator {
  const sim = campusNetwork();
  expect(pingFrom(sim, 'PC1', '172.16.0.10').received).toBe(4);
  expect(pingFrom(sim, 'PC2', '192.168.10.10').received).toBe(4);
  return sim;
}

describe('layer 2 show commands on SW1', () => {
  let sw: Seat;
  beforeAll(async () => {
    sw = await seat(busyCampus(), 'SW1', { enable: true });
  });

  it('show vlan brief', async () => {
    expect(await sw.run('show vlan brief')).toBe(`
VLAN Name                             Status    Ports
---- -------------------------------- --------- -------------------------------
1    default                          active    Fa0/3, Fa0/4, Fa0/5, Fa0/6
                                                Fa0/7, Fa0/8, Fa0/9, Fa0/10
                                                Fa0/11, Fa0/12, Fa0/13, Fa0/14
                                                Fa0/15, Fa0/16, Fa0/17, Fa0/18
                                                Fa0/19, Fa0/20, Fa0/21, Fa0/22
                                                Fa0/23, Fa0/24
10   VENTAS                           active    Fa0/1
20   SOPORTE                          active    Fa0/2
1002 fddi-default                     act/unsup
1003 token-ring-default               act/unsup
1004 fddinet-default                  act/unsup
1005 trnet-default                    act/unsup
`);
  });

  it('show vlan adds the type table', async () => {
    const out = await sw.run('show vlan');
    expect(out).toContain('10   VENTAS                           active    Fa0/1\n');
    expect(out).toContain('VLAN Type  SAID       MTU   Parent RingNo BridgeNo Stp  BrdgMode Trans1 Trans2\n---- ----- ---------- ----- ------ ------ -------- ---- -------- ------ ------\n1    enet  100001     1500  -      -      -        -    -        0      0\n10   enet  100010     1500  -      -      -        -    -        0      0\n');
    expect(out).toContain('Remote SPAN VLANs\n');
  });

  it('show interfaces trunk', async () => {
    expect(await sw.run('show interfaces trunk')).toBe(`Port        Mode             Encapsulation  Status        Native vlan
Gi0/1       on               802.1q         trunking      1
Gi0/2       on               802.1q         trunking      1

Port        Vlans allowed on trunk
Gi0/1       1-4094
Gi0/2       1-4094

Port        Vlans allowed and active in management domain
Gi0/1       1,10,20
Gi0/2       1,10,20

Port        Vlans in spanning tree forwarding state and not pruned
Gi0/1       1,10,20
Gi0/2       1,10,20
`);
  });

  it('show mac address-table and its filters', async () => {
    const head = '          Mac Address Table\n-------------------------------------------\n\nVlan    Mac Address       Type        Ports\n----    -----------       --------    -----\n';
    expect(await sw.run('show mac address-table')).toBe(
      `${head}  10    02ab.0000.0101    DYNAMIC     Gi0/1\n  10    02ab.0000.0501    DYNAMIC     Fa0/1\n  20    02ab.0000.0101    DYNAMIC     Gi0/1\n  20    02ab.0000.0601    DYNAMIC     Fa0/2\nTotal Mac Addresses for this criterion: 4\n`,
    );
    expect(await sw.run('show mac address-table dynamic')).toContain('Total Mac Addresses for this criterion: 4\n');
    expect(await sw.run('show mac address-table interface fa0/1')).toBe(`${head}  10    02ab.0000.0501    DYNAMIC     Fa0/1\nTotal Mac Addresses for this criterion: 1\n`);
    expect(await sw.run('show mac address-table vlan 20')).toBe(`${head}  20    02ab.0000.0101    DYNAMIC     Gi0/1\n  20    02ab.0000.0601    DYNAMIC     Fa0/2\nTotal Mac Addresses for this criterion: 2\n`);
    expect(await sw.run('show mac address-table vlan 30')).toBe(`${head}Total Mac Addresses for this criterion: 0\n`);
    // the pre-12.1 spelling still works
    expect(await sw.run('show mac-address-table')).toContain('Total Mac Addresses for this criterion: 4\n');
  });

  it('show spanning-tree vlan N on the root bridge and on the other switch', async () => {
    expect(await sw.run('show spanning-tree vlan 10')).toBe(`
VLAN0010
  Spanning tree enabled protocol ieee
  Root ID    Priority    32778
             Address     02ab.0000.0300
             This bridge is the root
             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec

  Bridge ID  Priority    32778  (priority 32768 sys-id-ext 10)
             Address     02ab.0000.0300
             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec
             Aging Time  300 sec

Interface           Role Sts Cost      Prio.Nbr Type
------------------- ---- --- --------- -------- --------------------------------
Fa0/1               Desg FWD 19        128.1    P2p
Gi0/1               Desg FWD 4         128.25   P2p
Gi0/2               Desg FWD 4         128.26   P2p

`);
    const sw2 = await seat(sw.sim, 'SW2', { enable: true });
    expect(await sw2.run('show spanning-tree vlan 10')).toBe(`
VLAN0010
  Spanning tree enabled protocol ieee
  Root ID    Priority    32778
             Address     02ab.0000.0300
             Cost        4
             Port        25 (GigabitEthernet0/1)
             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec

  Bridge ID  Priority    32778  (priority 32768 sys-id-ext 10)
             Address     02ab.0000.0400
             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec
             Aging Time  300 sec

Interface           Role Sts Cost      Prio.Nbr Type
------------------- ---- --- --------- -------- --------------------------------
Gi0/1               Root FWD 4         128.25   P2p

`);
    expect(await sw2.run('show spanning-tree vlan 99')).toBe('Spanning tree instance(s) for vlan 99 does not exist.\n');
  });

  it('show spanning-tree lists every VLAN instance', async () => {
    const out = await sw.run('show spanning-tree');
    expect(out.match(/^VLAN\d{4}$/gm)).toEqual(['VLAN0001', 'VLAN0010', 'VLAN0020']);
  });

  it('show interfaces status', async () => {
    const out = await sw.run('show interfaces status');
    const lines = out.split('\n');
    expect(lines[0]).toBe('Port      Name               Status       Vlan       Duplex  Speed Type');
    expect(lines[1]).toBe('Fa0/1                        connected    10         a-full  a-100 10/100BaseTX');
    expect(lines[2]).toBe('Fa0/2                        connected    20         a-full  a-100 10/100BaseTX');
    expect(lines[3]).toBe('Fa0/3                        notconnect   1            auto   auto 10/100BaseTX');
    expect(lines[25]).toBe('Gi0/1                        connected    trunk      a-full a-1000 10/100/1000BaseTX');
    expect(lines).toHaveLength(28);
  });

  it('show interfaces NAME switchport', async () => {
    // a port nobody typed "switchport mode" on is still negotiating (dynamic auto), whatever VLAN it is in
    const access = await sw.run('show interfaces fa0/1 switchport');
    expect(access.split('\n').slice(0, 9)).toEqual([
      'Name: Fa0/1',
      'Switchport: Enabled',
      'Administrative Mode: dynamic auto',
      'Operational Mode: static access',
      'Administrative Trunking Encapsulation: dot1q',
      'Operational Trunking Encapsulation: native',
      'Negotiation of Trunking: On',
      'Access Mode VLAN: 10 (VENTAS)',
      'Trunking Native Mode VLAN: 1 (default)',
    ]);
    const trunk = await sw.run('show interfaces g0/1 switchport');
    expect(trunk).toContain('Administrative Mode: trunk\nOperational Mode: trunk\nAdministrative Trunking Encapsulation: dot1q\nOperational Trunking Encapsulation: dot1q\nNegotiation of Trunking: Off\n');
    expect(trunk).toContain('Trunking VLANs Enabled: ALL\nPruning VLANs Enabled: 2-1001\n');
    const unused = await sw.run('show interfaces fa0/9 switchport');
    expect(unused).toContain('Administrative Mode: dynamic auto\nOperational Mode: down\n');
    const other = await seat(campusNetwork(), 'SW1', { enable: true });
    await other.run('conf t', 'interface fa0/1', 'switchport mode access', 'interface g0/2', 'switchport trunk allowed vlan 10,20', 'switchport trunk native vlan 99', 'end');
    expect(await other.run('show interfaces fa0/1 switchport')).toContain('Administrative Mode: static access\nOperational Mode: static access\nAdministrative Trunking Encapsulation: dot1q\nOperational Trunking Encapsulation: native\nNegotiation of Trunking: Off\n');
    const limited = await other.run('show interfaces g0/2 switchport');
    expect(limited).toContain('Trunking Native Mode VLAN: 99 (Inactive)\n');
    expect(limited).toContain('Trunking VLANs Enabled: 10,20\n');
    expect(await other.run('show interfaces switchport')).toMatch(/^Name: Fa0\/1\n[^]*\n\nName: Fa0\/2\n/);
  });

  it('show interfaces NAME on a switch port', async () => {
    const out = await sw.run('show interfaces fa0/1');
    expect(out.split('\n').slice(0, 8)).toEqual([
      'FastEthernet0/1 is up, line protocol is up (connected)',
      '  Hardware is Fast Ethernet, address is 02ab.0000.0301 (bia 02ab.0000.0301)',
      '  MTU 1500 bytes, BW 100000 Kbit/sec, DLY 100 usec,',
      '     reliability 255/255, txload 1/255, rxload 1/255',
      '  Encapsulation ARPA, loopback not set',
      '  Keepalive set (10 sec)',
      '  Full-duplex, 100Mb/s, media type is 10/100BaseTX',
      '  ARP type: ARPA, ARP Timeout 04:00:00',
    ]);
    expect(await sw.run('show interfaces fa0/9')).toMatch(/^FastEthernet0\/9 is down, line protocol is down \(notconnect\)\n/);
  });

  it('show cdp neighbors', async () => {
    const out = await sw.run('show cdp neighbors');
    expect(out).toMatch(
      /^Capability Codes: R - Router, T - Trans Bridge, B - Source Route Bridge\n {18}S - Switch, H - Host, I - IGMP, r - Repeater, P - Phone,\n {18}D - Remote, C - CVTA, M - Two-port Mac Relay\n\nDevice ID {8}Local Intrfce {5}Holdtme {4}Capability {2}Platform {2}Port ID\nR1 {15}Gig 0\/1 {11}1\d\d {16}R {3}router-4g Gig 0\/0\nSW2 {14}Gig 0\/2 {11}1\d\d {14}S I {3}switch-24 Gig 0\/1\n$/,
    );
  });

  it('show ip interface brief lists the SVI first', async () => {
    const lines = (await sw.run('show ip interface brief')).split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'Interface                  IP-Address      OK? Method Status                Protocol',
      'Vlan1                      unassigned      YES unset  administratively down down',
      'FastEthernet0/1            unassigned      YES unset  up                    up',
    ]);
    expect(lines[4]).toBe('FastEthernet0/3            unassigned      YES unset  down                  down');
  });

  it('show ip route on a layer-2 switch shows the default gateway', async () => {
    expect(await sw.run('show ip route')).toBe('Default gateway is not set\n\nHost               Gateway           Last Use    Total Uses  Interface\nICMP redirect cache is empty\n');
  });
});

describe('port security and err-disable', () => {
  it('learns sticky addresses, counts violations and shuts the port down', async () => {
    const sim = campusNetwork();
    const sw = await seat(sim, 'SW1', { enable: true });
    await sw.run('conf t', 'interface fa0/1', 'switchport mode access', 'switchport port-security', 'switchport port-security mac-address sticky', 'end');
    pingFrom(sim, 'PC1', '192.168.10.1', { count: 1 });
    expect(await sw.run('show port-security')).toBe(`Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action
                (Count)       (Count)          (Count)
---------------------------------------------------------------------------
      Fa0/1              1            1                  0         Shutdown
---------------------------------------------------------------------------
Total Addresses in System (excluding one mac per port)     : 0
Max Addresses limit in System (excluding one mac per port) : 4096
`);
    expect(await sw.run('show port-security interface fa0/1')).toBe(`Port Security              : Enabled
Port Status                : Secure-up
Violation Mode             : Shutdown
Aging Time                 : 0 mins
Aging Type                 : Absolute
SecureStatic Address Aging : Disabled
Maximum MAC Addresses      : 1
Total MAC Addresses        : 1
Configured MAC Addresses   : 0
Sticky MAC Addresses       : 1
Last Source Address:Vlan   : 02ab.0000.0501:10
Security Violation Count   : 0
`);
    expect(await sw.run('show port-security address')).toBe(`               Secure Mac Address Table
-----------------------------------------------------------------------------
Vlan    Mac Address       Type                          Ports   Remaining Age
                                                                   (mins)
----    -----------       ----                          -----   -------------
  10    02ab.0000.0501    SecureSticky                  Fa0/1        -
-----------------------------------------------------------------------------
Total Addresses in System (excluding one mac per port)     : 0
Max Addresses limit in System (excluding one mac per port) : 4096
`);
    expect(await sw.run('show running-config interface fa0/1')).toContain(' switchport port-security mac-address sticky 02ab.0000.0501\n');
    // another machine on the same port: violation, err-disabled, and the console says so
    for (const host of ['PC1', 'PC2']) sim.disconnect(sim.getLinkAt({ deviceId: sim.findDevice(host)!.id, port: 'eth0' })!.link.id);
    sim.connect({ deviceId: sim.findDevice('PC2')!.id, port: 'eth0' }, { deviceId: sim.findDevice('SW1')!.id, port: 'FastEthernet0/1' });
    sim.advance(5000);
    sw.io.take();
    pingFrom(sim, 'PC2', '192.168.20.1', { count: 1 });
    const console = sw.io.take();
    expect(console).toContain('%PM-4-ERR_DISABLE: psecure-violation error detected on Fa0/1, putting Fa0/1 in err-disable state');
    expect(await sw.run('show port-security interface fa0/1')).toContain('Port Status                : Secure-shutdown\n');
    expect(await sw.run('show port-security interface fa0/1')).toContain('Security Violation Count   : 1\n');
    expect(await sw.run('show interfaces status | include Fa0/1 ')).toBe('Fa0/1                        err-disabled 10           auto   auto 10/100BaseTX\n');
    expect(await sw.run('show interfaces fa0/1')).toMatch(/^FastEthernet0\/1 is down, line protocol is down \(err-disabled\)\n/);
    // shutdown / no shutdown recovers the port; clear port-security forgets the sticky address
    await sw.run('clear port-security sticky interface fa0/1', 'conf t', 'interface fa0/1', 'shutdown', 'no shutdown', 'end');
    sim.advance(5000);
    expect(await sw.run('show interfaces status | include Fa0/1 ')).toBe('Fa0/1                        connected    10         a-full  a-100 10/100BaseTX\n');
    expect(await sw.run('show port-security interface fa0/1')).toContain('Sticky MAC Addresses       : 0\n');
  });
});

describe('layer 3 show commands on R1', () => {
  let r1: Seat;
  beforeAll(async () => {
    r1 = await seat(busyCampus(), 'R1', { enable: true });
  });

  it('show ip interface brief', async () => {
    expect(await r1.run('show ip interface brief')).toBe(`Interface                  IP-Address      OK? Method Status                Protocol
GigabitEthernet0/0         unassigned      YES unset  up                    up
GigabitEthernet0/0.10      192.168.10.1    YES NVRAM  up                    up
GigabitEthernet0/0.20      192.168.20.1    YES NVRAM  up                    up
GigabitEthernet0/1         10.0.0.1        YES NVRAM  up                    up
GigabitEthernet0/2         unassigned      YES unset  administratively down down
GigabitEthernet0/3         unassigned      YES unset  administratively down down
`);
  });

  it('show ip route', async () => {
    expect(await r1.run('show ip route')).toBe(`${ROUTE_CODES}
Gateway of last resort is not set

      10.0.0.0/8 is variably subnetted, 2 subnets, 2 masks
C        10.0.0.0/30 is directly connected, GigabitEthernet0/1
L        10.0.0.1/32 is directly connected, GigabitEthernet0/1
      172.16.0.0/24 is subnetted, 1 subnets
S        172.16.0.0 [1/0] via 10.0.0.2
      192.168.10.0/24 is variably subnetted, 2 subnets, 2 masks
C        192.168.10.0/24 is directly connected, GigabitEthernet0/0.10
L        192.168.10.1/32 is directly connected, GigabitEthernet0/0.10
      192.168.20.0/24 is variably subnetted, 2 subnets, 2 masks
C        192.168.20.0/24 is directly connected, GigabitEthernet0/0.20
L        192.168.20.1/32 is directly connected, GigabitEthernet0/0.20
`);
  });

  it('show ip route with a default route, floating statics and exit interfaces', async () => {
    const r2 = await seat(r1.sim, 'R2', { enable: true });
    await r2.run('conf t', 'ip route 192.168.0.0 255.255.0.0 GigabitEthernet0/1', 'ip route 10.9.0.0 255.255.0.0 10.0.0.1 50', 'ip route 10.9.0.0 255.255.0.0 172.16.0.10 200', 'interface lo0', 'ip address 2.2.2.2 255.255.255.255', 'end');
    expect(await r2.run('show ip route')).toBe(`${ROUTE_CODES}
Gateway of last resort is 10.0.0.1 to network 0.0.0.0

S*    0.0.0.0/0 [1/0] via 10.0.0.1
      2.0.0.0/32 is subnetted, 1 subnets
C        2.2.2.2 is directly connected, Loopback0
      10.0.0.0/8 is variably subnetted, 3 subnets, 3 masks
C        10.0.0.0/30 is directly connected, GigabitEthernet0/1
L        10.0.0.2/32 is directly connected, GigabitEthernet0/1
S        10.9.0.0/16 [50/0] via 10.0.0.1
      172.16.0.0/16 is variably subnetted, 2 subnets, 2 masks
C        172.16.0.0/24 is directly connected, GigabitEthernet0/0
L        172.16.0.1/32 is directly connected, GigabitEthernet0/0
S     192.168.0.0/16 is directly connected, GigabitEthernet0/1
`);
    expect(await r2.run('show ip route 192.168.10.10')).toBe('Routing entry for 192.168.0.0/16, supernet\n  Known via "static", distance 1, metric 0 (connected)\n  Routing Descriptor Blocks:\n  * directly connected, via GigabitEthernet0/1\n      Route metric is 0, traffic share count is 1\n');
  });

  it('show ip route A.B.C.D', async () => {
    expect(await r1.run('show ip route 172.16.0.10')).toBe('Routing entry for 172.16.0.0/24\n  Known via "static", distance 1, metric 0\n  Routing Descriptor Blocks:\n  * 10.0.0.2\n      Route metric is 0, traffic share count is 1\n');
    expect(await r1.run('show ip route 192.168.10.77')).toBe(
      'Routing entry for 192.168.10.0/24\n  Known via "connected", distance 0, metric 0 (connected, via interface)\n  Routing Descriptor Blocks:\n  * directly connected, via GigabitEthernet0/0.10\n      Route metric is 0, traffic share count is 1\n',
    );
    expect(await r1.run('show ip route 8.8.8.8')).toBe('% Network not in table\n');
    expect(await r1.run('show ip route 10.200.0.1')).toBe('% Subnet not in table\n');
  });

  it('show arp / show ip arp', async () => {
    const expected = `Protocol  Address          Age (min)  Hardware Addr   Type   Interface
Internet  10.0.0.1                -   02ab.0000.0102  ARPA   GigabitEthernet0/1
Internet  10.0.0.2                0   02ab.0000.0202  ARPA   GigabitEthernet0/1
Internet  192.168.10.1            -   02ab.0000.0101  ARPA   GigabitEthernet0/0.10
Internet  192.168.10.10           0   02ab.0000.0501  ARPA   GigabitEthernet0/0.10
Internet  192.168.20.1            -   02ab.0000.0101  ARPA   GigabitEthernet0/0.20
Internet  192.168.20.10           0   02ab.0000.0601  ARPA   GigabitEthernet0/0.20
`;
    expect(await r1.run('show arp')).toBe(expected);
    expect(await r1.run('show ip arp')).toBe(expected);
  });

  it('show interfaces for a routed port, a subinterface and all of them', async () => {
    const out = await r1.run('show interfaces g0/1');
    expect(out.split('\n').slice(0, 9)).toEqual([
      'GigabitEthernet0/1 is up, line protocol is up',
      '  Hardware is Gigabit Ethernet, address is 02ab.0000.0102 (bia 02ab.0000.0102)',
      '  Internet address is 10.0.0.1/30',
      '  MTU 1500 bytes, BW 1000000 Kbit/sec, DLY 10 usec,',
      '     reliability 255/255, txload 1/255, rxload 1/255',
      '  Encapsulation ARPA, loopback not set',
      '  Keepalive set (10 sec)',
      '  Full Duplex, 1000Mbps, media type is RJ45',
      '  ARP type: ARPA, ARP Timeout 04:00:00',
    ]);
    expect(out).toMatch(/\n {5}\d+ packets input, \d+ bytes, 0 no buffer\n/);
    expect(out).toMatch(/\n {5}\d+ packets output, \d+ bytes, 0 underruns\n/);
    expect(await r1.run('show interfaces g0/0.10')).toBe(`GigabitEthernet0/0.10 is up, line protocol is up
  Hardware is Gigabit Ethernet, address is 02ab.0000.0101 (bia 02ab.0000.0101)
  Internet address is 192.168.10.1/24
  MTU 1500 bytes, BW 1000000 Kbit/sec, DLY 10 usec,
     reliability 255/255, txload 1/255, rxload 1/255
  Encapsulation 802.1Q Virtual LAN, Vlan ID  10.
  ARP type: ARPA, ARP Timeout 04:00:00
  Keepalive set (10 sec)
  Last clearing of "show interface" counters never
`);
    expect(await r1.run('show interfaces g0/3')).toContain('GigabitEthernet0/3 is administratively down, line protocol is down\n');
    expect(await r1.run('show interfaces g0/3')).toContain('  Auto Duplex, Auto Speed, media type is RJ45\n');
    const all = await r1.run('show interfaces');
    expect(all.match(/^\S.* line protocol is .*$/gm)).toHaveLength(6);
    expect(await r1.run('show interfaces description')).toBe(`Interface                      Status         Protocol Description
Gi0/0                          up             up
Gi0/0.10                       up             up
Gi0/0.20                       up             up
Gi0/1                          up             up
Gi0/2                          admin down     down
Gi0/3                          admin down     down
`);
  });

  it('show protocols', async () => {
    expect(await r1.run('show protocols')).toBe(`Global values:
  Internet Protocol routing is enabled
GigabitEthernet0/0 is up, line protocol is up
GigabitEthernet0/0.10 is up, line protocol is up
  Internet address is 192.168.10.1/24
GigabitEthernet0/0.20 is up, line protocol is up
  Internet address is 192.168.20.1/24
GigabitEthernet0/1 is up, line protocol is up
  Internet address is 10.0.0.1/30
GigabitEthernet0/2 is administratively down, line protocol is down
GigabitEthernet0/3 is administratively down, line protocol is down
`);
  });

  it('show cdp neighbors [detail], and what turning CDP off does', async () => {
    expect(await r1.run('show cdp neighbors')).toMatch(/\nSW1 {14}Gig 0\/0 {11}1\d\d {14}S I {3}switch-24 Gig 0\/1\nR2 {15}Gig 0\/1 {11}1\d\d {16}R {3}router-4g Gig 0\/1\n$/);
    const detail = await r1.run('show cdp neighbors detail');
    expect(detail).toMatch(
      /-------------------------\nDevice ID: R2\nEntry address\(es\): \n {2}IP address: 10\.0\.0\.2\nPlatform: RedLab Router 4G, {2}Capabilities: Router\nInterface: GigabitEthernet0\/1, {2}Port ID \(outgoing port\): GigabitEthernet0\/1\nHoldtime : 1\d\d sec\n\nVersion :\nRedLab Network OS Software, Router 4G Software \(ROUTER4G-UNIVERSAL-M\), Version 15\.4\(3\), RELEASE SOFTWARE \(fc1\)\n\nadvertisement version: 2\nDuplex: full\n/,
    );
    expect(detail).toContain('Device ID: SW1\n');
    expect(detail).toContain('Native VLAN: 1\n');
    const sim = campusNetwork();
    const r2 = await seat(sim, 'R2', { enable: true });
    await r2.run('conf t', 'no cdp run', 'end');
    expect(await r2.run('show cdp neighbors')).toBe('% CDP is not enabled\n');
    const other = await seat(sim, 'R1', { enable: true });
    expect(await other.run('show cdp neighbors')).not.toContain('R2 ');
    // a link that is down has no neighbour either
    await other.run('conf t', 'interface g0/0', 'shutdown', 'end');
    expect(await other.run('show cdp neighbors')).not.toContain('SW1');
  });

  it('show version names a generic platform', async () => {
    const out = await r1.run('show version');
    expect(out).toMatch(/^RedLab Network OS Software, Router 4G Software \(ROUTER4G-UNIVERSAL-M\), Version 15\.4\(3\), RELEASE SOFTWARE \(fc1\)\n/);
    expect(out).toMatch(/\nR1 uptime is \d+ minutes?\n/);
    expect(out).toContain('\n4 Gigabit Ethernet interfaces\n');
    expect(out).toContain('\nConfiguration register is 0x2102\n');
    expect(out).not.toMatch(/cisco/i);
  });

  it('show users, show clock, show hosts, show ip ssh, show logging', async () => {
    expect(await r1.run('show users')).toBe('    Line       User       Host(s)              Idle       Location\n*  0 con 0                idle                 00:00:00\n\n  Interface    User               Mode         Idle     Peer Address\n');
    expect(await r1.run('show clock')).toMatch(/^\*00:00:\d\d\.\d{3} UTC Mon Mar 1 1993\n$/);
    expect(await r1.run('show hosts')).toBe(`Default domain is not set
Name/address lookup uses domain service
Name servers are 255.255.255.255

Codes: UN - unknown, EX - expired, OK - OK, ?? - revalidate
       temp - temporary, perm - permanent
       NA - Not Applicable None - Not defined

Host                      Port  Flags      Age Type   Address(es)
`);
    expect(await r1.run('show ip ssh')).toBe('SSH Disabled - version 1.99\n%Please create RSA keys to enable SSH (and of atleast 768 bits for SSH v2).\nAuthentication timeout: 120 secs; Authentication retries: 3\n');
    const log = await r1.run('show logging');
    expect(log).toContain('Syslog logging: enabled (0 messages dropped, 0 messages rate-limited, 0 flushes, 0 overruns, xml disabled, filtering disabled)\n');
    expect(log).toContain('Log Buffer (8192 bytes):\n\n');
    expect(log).toMatch(/\n\*Mar {2}1 00:00:00\.000: %LINK-3-UPDOWN: Interface GigabitEthernet0\/1, changed state to up\n/);
    expect(await r1.run('show privilege')).toBe('Current privilege level is 15\n');
  });

  it('show clock after clock set', async () => {
    const sim = campusNetwork();
    const r = await seat(sim, 'R1', { enable: true });
    await r.run('clock set 14:30:00 15 March 2025');
    expect(await r.run('show clock')).toMatch(/^14:30:0\d\.\d{3} UTC Sat Mar 15 2025\n$/);
    await r.run('clock set 8:05:09 Jan 2 2026');
    expect(await r.run('show clock')).toMatch(/^08:05:\d\d\.\d{3} UTC Fri Jan 2 2026\n$/);
    expect(await r.run('clock set 10:00:00 31 February 2025')).toBe('% Invalid date specified\n');
    expect(await r.run('show logging')).toMatch(/\nJan {2}2 08:05:09\.\d{3}: %SYS-6-CLOCKUPDATE: System clock has been updated/);
  });
});

describe('show commands for the features kept as configuration', () => {
  it('prints empty tables with the right headers when nothing is configured', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('show ip protocols')).toBe('*** IP Routing is NSF aware ***\n');
    expect(await r1.run('show ip ospf neighbor')).toBe('');
    expect(await r1.run('show ip ospf interface brief')).toBe('');
    expect(await r1.run('show access-lists')).toBe('');
    expect(await r1.run('show ip nat translations')).toBe('');
    expect(await r1.run('show ip nat statistics')).toBe(
      'Total active translations: 0 (0 static, 0 dynamic; 0 extended)\nOutside interfaces:\nInside interfaces:\nHits: 0  Misses: 0\nCEF Translated packets: 0, CEF Punted packets: 0\nExpired translations: 0\nDynamic mappings:\n',
    );
    expect(await r1.run('show ip dhcp binding')).toBe('Bindings from all pools not associated with VRF:\nIP address          Client-ID/              Lease expiration        Type\n                    Hardware address/\n                    User name\n');
    expect(await r1.run('show ip dhcp pool')).toBe('');
  });

  it('reflects OSPF, DHCP, ACL and NAT configuration, and runtime state when a module provides it', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run(
      'conf t',
      'router ospf 1',
      'router-id 1.1.1.1',
      'network 10.0.0.0 0.0.0.3 area 0',
      'network 192.168.0.0 0.0.255.255 area 1',
      'passive-interface GigabitEthernet0/0.10',
      'redistribute static',
      'exit',
      'ip dhcp pool LAN10',
      'network 192.168.10.0 255.255.255.0',
      'default-router 192.168.10.1',
      'exit',
      'access-list 10 permit 192.168.10.0 0.0.0.255',
      'access-list 10 deny any',
      'ip access-list extended WEB',
      'permit tcp any host 172.16.0.10 eq www',
      'deny ip any any',
      'exit',
      'ip nat inside source static 192.168.10.10 10.0.0.5',
      'ip nat inside source static tcp 192.168.10.10 80 10.0.0.1 8080',
      'ip nat inside source list 10 interface GigabitEthernet0/1 overload',
      'interface g0/1',
      'ip nat outside',
      'interface g0/0.10',
      'ip nat inside',
      'end',
    );
    expect(await r1.run('show ip protocols')).toBe(`*** IP Routing is NSF aware ***

Routing Protocol is "ospf 1"
  Outgoing update filter list for all interfaces is not set
  Incoming update filter list for all interfaces is not set
  Router ID 1.1.1.1
  It is an autonomous system boundary router
  Redistributing External Routes from,
    static, includes subnets in redistribution
  Number of areas in this router is 2. 2 normal 0 stub 0 nssa
  Maximum path: 4
  Routing for Networks:
    10.0.0.0 0.0.0.3 area 0
    192.168.0.0 0.0.255.255 area 1
  Passive Interface(s):
    GigabitEthernet0/0.10
  Routing Information Sources:
    Gateway         Distance      Last Update
  Distance: (default is 110)
`);
    expect(await r1.run('show ip ospf interface brief')).toBe(`Interface    PID   Area            IP Address/Mask    Cost  State Nbrs F/C
Gi0/0.10     1     1               192.168.10.1/24    1     DR    0/0
Gi0/0.20     1     1               192.168.20.1/24    1     DR    0/0
Gi0/1        1     0               10.0.0.1/30        1     DR    0/0
`);
    expect(await r1.run('show access-lists')).toBe(`Standard IP access list 10
    10 permit 192.168.10.0, wildcard bits 0.0.0.255
    20 deny   any
Extended IP access list WEB
    10 permit tcp any host 172.16.0.10 eq www
    20 deny ip any any
`);
    expect(await r1.run('show ip access-lists WEB')).toBe('Extended IP access list WEB\n    10 permit tcp any host 172.16.0.10 eq www\n    20 deny ip any any\n');
    expect(await r1.run('show ip nat translations')).toBe(`Pro Inside global      Inside local       Outside local      Outside global
--- 10.0.0.5           192.168.10.10      ---                ---
tcp 10.0.0.1:8080      192.168.10.10:80   ---                ---
`);
    expect(await r1.run('show ip nat statistics')).toBe(`Total active translations: 2 (2 static, 0 dynamic; 0 extended)
Outside interfaces:
  GigabitEthernet0/1
Inside interfaces:
  GigabitEthernet0/0.10
Hits: 0  Misses: 0
CEF Translated packets: 0, CEF Punted packets: 0
Expired translations: 0
Dynamic mappings:
-- Inside Source
[Id: 1] access-list 10 interface GigabitEthernet0/1 refcount 0
`);
    expect(await r1.run('show ip dhcp pool')).toBe(`Pool LAN10 :
 Utilization mark (high/low)    : 100 / 0
 Subnet size (first/next)       : 0 / 0 
 Total addresses                : 254
 Leased addresses               : 0
 Pending event                  : none
 1 subnet is currently in the pool :
 Current index        IP address range                    Leased addresses
 192.168.10.1         192.168.10.1     - 192.168.10.254   0
`);
    // runtime state written by the kernel modules shows up as soon as it exists
    const dev = sim.findDevice('R1')!;
    dev.runtime.aclHits = { '10': { 10: 7, 20: 1 } };
    dev.runtime.dhcpLeases = [{ ip: '192.168.10.11', mac: '02:ab:00:00:05:01', pool: 'LAN10', expiresAt: sim.now + 86_400_000 }];
    dev.runtime.natTable = [{ protocol: 'icmp', insideLocal: '192.168.10.10', insideLocalPort: 3, insideGlobal: '10.0.0.1', insideGlobalPort: 3, outsideGlobal: '172.16.0.10', outsideGlobalPort: 3, type: 'dynamic', lastUsedAt: sim.now }];
    dev.runtime.ospfNeighbors = [{ routerId: '2.2.2.2', address: '10.0.0.2', interface: 'GigabitEthernet0/1', area: 0, state: 'FULL', role: 'BDR', lastHelloAt: sim.now - 4000 }];
    expect(await r1.run('show access-lists 10')).toBe('Standard IP access list 10\n    10 permit 192.168.10.0, wildcard bits 0.0.0.255 (7 matches)\n    20 deny   any (1 match)\n');
    expect(await r1.run('show ip dhcp binding')).toMatch(/\n192\.168\.10\.11 {7}0102\.ab00\.0005\.01 {7}Mar 02 1993 12:00 AM {4}Automatic\n$/);
    expect(await r1.run('show ip nat translations')).toContain('\nicmp 10.0.0.1:3         192.168.10.10:3    172.16.0.10:3      172.16.0.10:3\n');
    expect(await r1.run('show ip ospf neighbor')).toBe('\nNeighbor ID     Pri   State           Dead Time   Address         Interface\n2.2.2.2           1   FULL/BDR        00:00:36    10.0.0.2        GigabitEthernet0/1\n');
  });
});

describe('output modifiers', () => {
  let r1: Seat;
  beforeAll(async () => {
    r1 = await seat(campusNetwork(), 'R1', { enable: true });
  });

  it('| include', async () => {
    expect(await r1.run('show running-config | include ip address')).toBe(
      ' no ip address\n ip address 192.168.10.1 255.255.255.0\n ip address 192.168.20.1 255.255.255.0\n ip address 10.0.0.1 255.255.255.252\n no ip address\n no ip address\n',
    );
    expect(await r1.run('show ip interface brief | include 0/0\\.')).toBe(
      'GigabitEthernet0/0.10      192.168.10.1    YES NVRAM  up                    up\nGigabitEthernet0/0.20      192.168.20.1    YES NVRAM  up                    up\n',
    );
    expect(await r1.run('sh run | i ^hostname')).toBe('hostname R1\n');
    expect(await r1.run('show running-config | include nothing-matches')).toBe('');
  });

  it('| exclude', async () => {
    expect(await r1.run('show ip interface brief | exclude unassigned')).toBe(
      'Interface                  IP-Address      OK? Method Status                Protocol\nGigabitEthernet0/0.10      192.168.10.1    YES NVRAM  up                    up\nGigabitEthernet0/0.20      192.168.20.1    YES NVRAM  up                    up\nGigabitEthernet0/1         10.0.0.1        YES NVRAM  up                    up\n',
    );
  });

  it('| begin', async () => {
    expect(await r1.run('show running-config | begin ip route')).toBe('ip route 172.16.0.0 255.255.255.0 10.0.0.2\n!\nline con 0\nline vty 0 4\n login\n transport input telnet\n!\nend\n\n');
  });

  it('| section', async () => {
    expect(await r1.run('show running-config | section GigabitEthernet0/0')).toBe(
      'interface GigabitEthernet0/0\n no ip address\n duplex auto\n speed auto\ninterface GigabitEthernet0/0.10\n encapsulation dot1Q 10\n ip address 192.168.10.1 255.255.255.0\ninterface GigabitEthernet0/0.20\n encapsulation dot1Q 20\n ip address 192.168.20.1 255.255.255.0\n',
    );
    expect(await r1.run('show running-config | section line')).toBe('line con 0\nline vty 0 4\n login\n transport input telnet\n');
  });

  it('show running-config interface X and show startup-config', async () => {
    expect(await r1.run('show running-config interface g0/0.10')).toBe('Building configuration...\n\nCurrent configuration : 101 bytes\n!\ninterface GigabitEthernet0/0.10\n encapsulation dot1Q 10\n ip address 192.168.10.1 255.255.255.0\nend\n\n');
    const startup = await r1.run('show startup-config');
    expect(startup).toMatch(/^Using \d+ out of 262136 bytes\n!\nversion 15\.4\n/);
    expect(startup).toContain('\nhostname R1\n');
  });

  it('reports a bad modifier like any other parse error and works after "do"', async () => {
    expect(await r1.run('show running-config | bogus x')).toBe(`${' '.repeat(3 + 23)}^\n% Invalid input detected at '^' marker.\n`);
    expect(await r1.run('show running-config | include')).toBe('% Incomplete command.\n');
    await r1.run('conf t');
    expect(await r1.run('do show running-config | include hostname')).toBe('hostname R1\n');
    await r1.run('end');
  });
});

describe('device without the feature', () => {
  it('a router has no switching tables and a layer-2 switch no NAT', async () => {
    const sim = topology().device('R1', 'router-4g').device('SW1', 'switch-24').build();
    const r1 = await seat(sim, 'R1', { enable: true });
    const sw = await seat(sim, 'SW1', { enable: true });
    for (const line of ['show vlan', 'show mac address-table', 'show spanning-tree', 'show port-security', 'show interfaces trunk', 'show interfaces status']) {
      expect(await r1.run(line)).toContain("% Invalid input detected at '^' marker.");
    }
    expect(await sw.run('show ip nat translations')).toContain("% Invalid input detected at '^' marker.");
    expect(await sw.run('show ip ospf neighbor')).toContain("% Invalid input detected at '^' marker.");
  });
});
