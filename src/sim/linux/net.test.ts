import { describe, expect, it } from 'vitest';
import { exec, fakeIO, referenceNetwork, sessionOn } from './testkit';

function setup(host = 'PC1', answers: string[] = ['admin']) {
  const sim = referenceNetwork();
  const session = sessionOn(sim, host);
  const io = fakeIO(answers);
  const run = (line: string) => exec(sim, session, line, io);
  const id = sim.findDevice(host)!.id;
  const cfg = () => sim.getDevice(id)!.config;
  return { sim, session, io, run, cfg };
}

describe('ip addr / link', () => {
  it('prints the full address listing like iproute2', async () => {
    const { run } = setup();
    expect(await run('ip addr')).toBe(
      [
        '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000',
        '    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00',
        '    inet 127.0.0.1/8 scope host lo',
        '       valid_lft forever preferred_lft forever',
        '    inet6 ::1/128 scope host ',
        '       valid_lft forever preferred_lft forever',
        '2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000',
        '    link/ether 02:ab:00:00:04:01 brd ff:ff:ff:ff:ff:ff',
        '    inet 192.168.1.10/24 brd 192.168.1.255 scope global eth0',
        '       valid_lft forever preferred_lft forever',
        '    inet6 fe80::ab:ff:fe00:401/64 scope link ',
        '       valid_lft forever preferred_lft forever',
        '',
      ].join('\n'),
    );
  });

  it('supports -br, -4, dev filters and abbreviations', async () => {
    const { run } = setup();
    expect(await run('ip -br addr')).toBe('lo               UNKNOWN        127.0.0.1/8 ::1/128 \neth0             UP             192.168.1.10/24 fe80::ab:ff:fe00:401/64 \n');
    expect(await run('ip -4 -br a')).toBe('lo               UNKNOWN        127.0.0.1/8 \neth0             UP             192.168.1.10/24 \n');
    expect(await run('ip -c addr show dev eth0')).toContain('2: eth0:');
    expect(await run('ip addr show dev eth0')).not.toContain('1: lo:');
    expect(await run('ip a s eth0 | grep -c inet')).toBe('2\n');
    expect(await run('ip addr show dev eth9')).toBe('Device "eth9" does not exist.\n');
    expect(await run('ip -o -4 addr show eth0')).toBe('2: eth0    inet 192.168.1.10/24 brd 192.168.1.255 scope global eth0\\       valid_lft forever preferred_lft forever\n');
    expect(await run('ip -br link')).toBe('lo               UNKNOWN        00:00:00:00:00:00 <LOOPBACK,UP,LOWER_UP> \neth0             UP             02:ab:00:00:04:01 <BROADCAST,MULTICAST,UP,LOWER_UP> \n');
    expect(await run('ip link show eth0')).toContain('link/ether 02:ab:00:00:04:01');
    expect(await run('ip -s link show eth0')).toContain('RX:  bytes packets errors dropped  missed   mcast');
  });

  it('fails for the normal user with the real kernel message and works with sudo', async () => {
    const { run, cfg } = setup();
    expect(await run('ip addr add 192.168.1.50/24 dev eth0')).toBe('RTNETLINK answers: Operation not permitted\n');
    expect(await run('echo $?')).toBe('2\n');
    expect(await run('ip link set eth0 down')).toBe('RTNETLINK answers: Operation not permitted\n');
    expect(await run('ip route add default via 192.168.1.2')).toBe('RTNETLINK answers: Operation not permitted\n');
    expect(cfg().interfaces[0].ipv4?.address).toBe('192.168.1.10');
    expect(await run('sudo ip addr add 192.168.1.50/24 dev eth0')).toBe('Aviso (simulador): solo se admite una dirección IPv4 por interfaz; se reemplazó la anterior.\n');
    expect(cfg().interfaces[0].ipv4).toEqual({ address: '192.168.1.50', mask: '255.255.255.0' });
  });

  it('adds, deletes and flushes addresses with the real error messages', async () => {
    const { run, cfg } = setup('PC1', ['admin']);
    await run('sudo ip addr flush dev eth0');
    expect(cfg().interfaces[0].ipv4).toBeUndefined();
    expect(await run('ip -br -4 addr show eth0')).toBe('eth0             UP             \n');
    expect(await run('sudo ip addr add 10.1.1.5/24 dev eth0')).toBe('');
    expect(await run('sudo ip addr add 10.1.1.5/24 dev eth0')).toBe('RTNETLINK answers: File exists\n');
    expect(await run('sudo ip addr add 10.1.1.5/33 dev eth0')).toBe('Error: inet prefix is expected rather than "10.1.1.5/33".\n');
    expect(await run('sudo ip addr add 10.1.1.5/24')).toBe('Not enough information: "dev" argument is required.\n');
    expect(await run('sudo ip addr add 10.1.1.6/24 dev eth7')).toBe('Cannot find device "eth7"\n');
    expect(await run('sudo ip addr del 10.1.1.99/24 dev eth0')).toBe('RTNETLINK answers: Cannot assign requested address\n');
    expect(await run('sudo ip addr del 10.1.1.5/24 dev eth0')).toBe('');
    expect(cfg().interfaces[0].ipv4).toBeUndefined();
  });

  it('brings links down and up', async () => {
    const { run, cfg } = setup('PC1', ['admin']);
    await run('sudo ip link set eth0 down');
    expect(cfg().interfaces[0].shutdown).toBe(true);
    expect(await run('ip -br link show eth0')).toContain('eth0             DOWN');
    expect(await run('ip link show eth0')).toContain('<BROADCAST,MULTICAST> mtu 1500 qdisc noop state DOWN');
    expect(await run('ping -c 1 192.168.1.1')).toContain('ping: connect: Network is unreachable');
    await run('sudo ip link set eth0 up');
    expect(await run('ip -br link show eth0')).toContain('eth0             UP');
    expect(await run('sudo ip link set dev eth0 up')).toBe('');
    expect(await run('sudo ip link set eth5 up')).toBe('Cannot find device "eth5"\n');
  });

  it('shows NO-CARRIER when the cable is unplugged', async () => {
    const { sim, run } = setup();
    const link = Object.values(sim.state.links).find((l) => l.a.deviceId === sim.findDevice('PC1')!.id || l.b.deviceId === sim.findDevice('PC1')!.id)!;
    sim.disconnect(link.id);
    expect(await run('ip link show eth0')).toContain('<NO-CARRIER,BROADCAST,MULTICAST,UP> mtu 1500 qdisc fq_codel state DOWN');
  });

  it('creates and removes VLAN subinterfaces', async () => {
    const { run, cfg } = setup('SRV1', ['admin']);
    await run('sudo ip link add link eth0 name eth0.10 type vlan id 10');
    expect(cfg().interfaces.find((i) => i.name === 'eth0.10')?.dot1q).toEqual({ vlan: 10 });
    await run('sudo ip link set eth0.10 up');
    await run('sudo ip addr add 172.16.10.2/24 dev eth0.10');
    expect(await run('ip -br -4 addr')).toContain('eth0.10@eth0');
    expect(await run('sudo ip link add link eth0 name vlan10 type vlan id 10')).toContain('deben llamarse eth0.10');
    await run('sudo ip link del eth0.10');
    expect(cfg().interfaces.some((i) => i.name === 'eth0.10')).toBe(false);
  });

  it('rejects unknown objects and commands', async () => {
    const { run } = setup();
    expect(await run('ip foo')).toBe('Object "foo" is unknown, try "ip help".\n');
    expect(await run('ip addr bar')).toBe('Command "bar" is unknown, try "ip addr help".\n');
    expect(await run('ip')).toContain('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }');
  });
});

describe('ip route', () => {
  it('lists routes the way iproute2 does', async () => {
    const { run } = setup();
    expect(await run('ip route')).toBe('default via 192.168.1.1 dev eth0 \n192.168.1.0/24 dev eth0 proto kernel scope link src 192.168.1.10 \n');
    expect(await run('ip route show default')).toBe('default via 192.168.1.1 dev eth0 \n');
    expect(await run('ip r | wc -l')).toBe('2\n');
  });

  it('gets the route used for an address', async () => {
    const { run } = setup();
    expect(await run('ip route get 10.0.0.20')).toBe('10.0.0.20 via 192.168.1.1 dev eth0 src 192.168.1.10 uid 1000 \n    cache \n');
    expect(await run('ip route get 192.168.1.20')).toBe('192.168.1.20 dev eth0 src 192.168.1.10 uid 1000 \n    cache \n');
    expect(await run('ip route get 192.168.1.10')).toBe('local 192.168.1.10 dev lo src 192.168.1.10 uid 1000 \n    cache <local> \n');
    expect(await run('sudo ip route del default')).toBe('');
    expect(await run('ip route get 8.8.8.8')).toBe('RTNETLINK answers: Network is unreachable\n');
  });

  it('adds and deletes the default route and static routes', async () => {
    const { run, cfg } = setup();
    expect(await run('sudo ip route add default via 192.168.1.254')).toBe('RTNETLINK answers: File exists\n');
    await run('sudo ip route del default');
    expect(cfg().defaultGateway).toBeUndefined();
    expect(await run('sudo ip route del default')).toBe('RTNETLINK answers: No such process\n');
    expect(await run('sudo ip route add default via 10.5.5.5')).toBe('Error: Nexthop has invalid gateway.\n');
    expect(await run('sudo ip route add default via 192.168.1.1')).toBe('');
    expect(cfg().defaultGateway).toBe('192.168.1.1');
    expect(await run('sudo ip route add 10.0.0.0/24 via 192.168.1.1')).toBe('');
    expect(cfg().staticRoutes).toEqual([{ network: '10.0.0.0', mask: '255.255.255.0', nextHop: '192.168.1.1' }]);
    expect(await run('ip route')).toContain('10.0.0.0/24 via 192.168.1.1 dev eth0');
    expect(await run('sudo ip route add 10.0.0.0/24 via 192.168.1.1')).toBe('RTNETLINK answers: File exists\n');
    expect(await run('sudo ip route add 10.0.0.5/24 via 192.168.1.1')).toBe('Error: Invalid prefix for given prefix length.\n');
    expect(await run('sudo ip route del 10.0.0.0/24')).toBe('');
    expect(cfg().staticRoutes).toEqual([]);
    expect(await run('sudo ip route add 172.16.0.0/16 dev eth0')).toBe('');
    expect(cfg().staticRoutes[0].exitInterface).toBe('eth0');
  });

  it('a removed default route breaks off-subnet pings with the real message', async () => {
    const { run } = setup();
    await run('sudo ip route del default');
    expect(await run('ping -c 1 10.0.0.20')).toBe('PING 10.0.0.20 (10.0.0.20) 56(84) bytes of data.\nping: connect: Network is unreachable\n');
  });
});

describe('ip neigh', () => {
  it('shows learned neighbors and flushes them', async () => {
    const { run } = setup();
    expect(await run('ip neigh')).toBe('');
    await run('ping -c 1 192.168.1.1');
    expect(await run('ip neigh')).toBe('192.168.1.1 dev eth0 lladdr 02:ab:00:00:01:01 REACHABLE\n');
    expect(await run('ip neigh flush all')).toBe('RTNETLINK answers: Operation not permitted\n');
    expect(await run('sudo ip neigh flush all')).toBe('');
    expect(await run('ip neigh')).toBe('');
    await run('ping -c 1 192.168.1.1');
    const stale = (await run('ip -br neigh'));
    expect(stale).toContain('192.168.1.1');
  });
});

describe('legacy tools', () => {
  it('ifconfig shows interfaces and configures them as root', async () => {
    const { run, cfg } = setup();
    const out = await run('ifconfig eth0');
    expect(out).toContain('eth0: flags=4163<UP,BROADCAST,RUNNING,MULTICAST>  mtu 1500');
    expect(out).toContain('        inet 192.168.1.10  netmask 255.255.255.0  broadcast 192.168.1.255');
    expect(out).toContain('        ether 02:ab:00:00:04:01  txqueuelen 1000  (Ethernet)');
    expect(await run('ifconfig')).toContain('lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536');
    expect(await run('ifconfig eth9')).toBe('eth9: error fetching interface information: Device not found\n');
    expect(await run('ifconfig eth0 192.168.1.77 netmask 255.255.255.0')).toBe('SIOCSIFADDR: Operation not permitted\n');
    expect(await run('ifconfig eth0 down')).toBe('SIOCSIFFLAGS: Operation not permitted\n');
    await run('sudo ifconfig eth0 192.168.1.77 netmask 255.255.255.128 up');
    expect(cfg().interfaces[0].ipv4).toEqual({ address: '192.168.1.77', mask: '255.255.255.128' });
    await run('sudo ifconfig eth0 down');
    expect(cfg().interfaces[0].shutdown).toBe(true);
    expect(await run('ifconfig')).not.toContain('eth0:');
    expect(await run('ifconfig -a')).toContain('eth0: flags=4098<BROADCAST,MULTICAST>');
  });

  it('route -n prints the kernel table and edits it', async () => {
    const { run, cfg } = setup();
    expect(await run('route -n')).toBe(
      [
        'Kernel IP routing table',
        'Destination     Gateway         Genmask         Flags Metric Ref    Use Iface',
        '0.0.0.0         192.168.1.1     0.0.0.0         UG    0      0        0 eth0',
        '192.168.1.0     0.0.0.0         255.255.255.0   U     0      0        0 eth0',
        '',
      ].join('\n'),
    );
    expect(await run('route add default gw 192.168.1.9')).toBe('SIOCADDRT: Operation not permitted\n');
    expect(await run('sudo route add default gw 192.168.1.9')).toBe('SIOCADDRT: File exists\n');
    await run('sudo route del default');
    expect(cfg().defaultGateway).toBeUndefined();
    await run('sudo route add default gw 192.168.1.1');
    expect(cfg().defaultGateway).toBe('192.168.1.1');
    await run('sudo route add -net 10.0.0.0 netmask 255.255.255.0 gw 192.168.1.1');
    expect(cfg().staticRoutes).toEqual([{ network: '10.0.0.0', mask: '255.255.255.0', nextHop: '192.168.1.1' }]);
    expect(await run('route')).toContain('default         192.168.1.1     0.0.0.0         UG');
    expect(await run('sudo route add -net 10.9.0.0 netmask 255.255.255.0 gw 172.31.0.1')).toBe('SIOCADDRT: Network is unreachable\n');
    expect(await run('sudo route del -net 10.0.0.0 netmask 255.255.255.0')).toBe('');
    expect(await run('sudo route del -net 10.0.0.0 netmask 255.255.255.0')).toBe('SIOCDELRT: No such process\n');
  });

  it('arp -n lists the neighbor cache', async () => {
    const { run } = setup();
    expect(await run('arp -n')).toBe('');
    await run('ping -c 1 192.168.1.20');
    expect(await run('arp -n')).toBe(
      'Address                  HWtype  HWaddress           Flags Mask            Iface\n192.168.1.20             ether   02:ab:00:00:05:01   C                     eth0\n',
    );
    expect(await run('arp -a')).toBe('? (192.168.1.20) at 02:ab:00:00:05:01 [ether] on eth0\n');
  });

  it('netstat -rn shows the same routes', async () => {
    const { run } = setup();
    expect(await run('netstat -rn')).toContain('0.0.0.0         192.168.1.1     0.0.0.0         UG        0 0          0 eth0');
  });
});

describe('hostname', () => {
  it('reads and changes the hostname', async () => {
    const { run, cfg } = setup();
    expect(await run('hostname')).toBe('PC1\n');
    expect(await run('hostname -I')).toBe('192.168.1.10 \n');
    expect(await run('hostname -i')).toBe('192.168.1.10\n');
    expect(await run('hostname newname')).toBe('hostname: you must be root to change the host name\n');
    expect(await run('hostnamectl set-hostname web01')).toBe('Could not set property: Interactive authentication required.\n');
    expect(await run('sudo hostname bad_name')).toBe('hostname: the specified hostname is invalid\n');
    await run('sudo hostnamectl set-hostname web01');
    expect(cfg().hostname).toBe('web01');
    await run('sudo hostname web02');
    expect(cfg().hostname).toBe('web02');
    const status = await run('hostnamectl');
    expect(status).toContain(' Static hostname: web02');
    expect(status).toContain('Operating System: Ubuntu 22.04.4 LTS');
    expect(status).toContain('Kernel: Linux 5.15.0-97-generic');
  });
});

describe('system identity', () => {
  it('uname, id, whoami, date and uptime derive from the machine and the virtual clock', async () => {
    const { run, sim } = setup();
    expect(await run('uname')).toBe('Linux\n');
    expect(await run('uname -r')).toBe('5.15.0-97-generic\n');
    expect(await run('uname -a')).toBe('Linux PC1 5.15.0-97-generic #107-Ubuntu SMP Wed Feb 7 13:26:48 UTC 2024 x86_64 x86_64 x86_64 GNU/Linux\n');
    expect(await run('whoami')).toBe('admin\n');
    expect(await run('id')).toBe('uid=1000(admin) gid=1000(admin) groups=1000(admin),4(adm),24(cdrom),27(sudo),30(dip),46(plugdev),110(lxd)\n');
    expect(await run('id -un')).toBe('admin\n');
    expect(await run('sudo id')).toBe('uid=0(root) gid=0(root) groups=0(root)\n');
    expect(await run('groups')).toBe('admin adm cdrom sudo dip plugdev lxd\n');
    const t0 = sim.now;
    expect(await run('date +%F')).toBe('2025-01-15\n');
    sim.advance(65 * 60_000);
    expect(await run('date "+%H:%M"')).toBe('10:05\n');
    expect(sim.now - t0).toBeGreaterThan(65 * 60_000 - 1);
    expect(await run('uptime')).toMatch(/^ 10:05:\d\d up 1:05,  1 user,  load average: 0\.00, 0\.00, 0\.00\n$/);
    expect(await run('uptime -p')).toBe('up 1 hour, 5 minutes\n');
    expect(await run('date')).toMatch(/^Wed Jan 15 10:05:\d\d UTC 2025\n$/);
  });
});
