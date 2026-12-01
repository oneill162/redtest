import { describe, expect, it } from 'vitest';
import { topology } from '@/sim';
import type { DeviceConfig, InterfaceConfig, Simulator } from '@/sim';
import { applyIosConfig, showRunningConfig } from './index';
import { invalidAt, seat, type Seat } from './testkit';

function net(): Simulator {
  return topology()
    .device('R1', 'router-4g')
    .device('SW1', 'switch-24')
    .device('MLS1', 'switch-l3-24')
    .device('PC1', 'pc')
    .link('R1:g0/0', 'SW1:g0/1')
    .link('PC1:eth0', 'SW1:fa0/1')
    .link('SW1:g0/2', 'MLS1:g1/0/1')
    .ip('R1:g0/0', '192.168.1.1/24')
    .ip('PC1:eth0', '192.168.1.10/24', { gateway: '192.168.1.1' })
    .build();
}

/** A seat in global configuration mode plus shortcuts to the device's state. */
async function configuring(host: string, sim: Simulator = net()): Promise<Seat & { id: string; cfg(): DeviceConfig; ifc(name: string): InterfaceConfig; running(): string }> {
  const id = sim.findDevice(host)!.id;
  const s = await seat(sim, host, { enable: true });
  await s.run('configure terminal');
  return Object.assign(s, {
    id,
    cfg: () => sim.getDevice(id)!.config,
    ifc: (name: string) => sim.getDevice(id)!.config.interfaces.find((i) => i.name === name)!,
    running: () => showRunningConfig(sim, id),
  });
}

const sortedByName = <T extends { name: string }>(list: T[]): T[] => [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

/**
 * The round trip every feature must survive: the running-config text applied to a factory-default device of the
 * same model gives the same text AND the same configuration object.
 */
function expectRoundTrip(sim: Simulator, id: string): void {
  const original = sim.getDevice(id)!;
  const text = showRunningConfig(sim, id);
  const fresh = topology().device('FRESH', original.modelId).build();
  const fid = fresh.findDevice('FRESH')!.id;
  expect(applyIosConfig(fresh, fid, text)).toEqual([]);
  expect(showRunningConfig(fresh, fid)).toBe(text);
  // Order of interfaces and ACLs follows the listing, and RSA keys are not part of a configuration listing (as on
  // real equipment: `crypto key generate rsa` has to be run again on the new device).
  const comparable = (c: DeviceConfig): unknown => {
    const ios = c.ios ? { ...c.ios } : undefined;
    delete ios?.cryptoKeyBits;
    return { ...c, ios, interfaces: sortedByName(c.interfaces), acls: sortedByName(c.acls) };
  };
  expect(comparable(fresh.getDevice(fid)!.config)).toEqual(comparable(original.config));
}

/** Lines of the running-config between `start` and the next "!" (one block). */
function block(text: string, start: string): string[] {
  const lines = text.split('\n');
  const at = lines.indexOf(start);
  if (at < 0) return [];
  const end = lines.findIndex((l, i) => i > at && !l.startsWith(' '));
  return lines.slice(at, end < 0 ? undefined : end);
}

describe('system settings', () => {
  it('hostname: sets, validates and restores the factory name', async () => {
    const r1 = await configuring('R1');
    await r1.run('hostname Edge-1');
    expect(r1.cfg().hostname).toBe('Edge-1');
    expect(r1.prompt()).toBe('Edge-1(config)#');
    expect(r1.running()).toContain('\nhostname Edge-1\n');
    expect(await r1.run('hostname 9lives')).toBe('% Hostname contains one or more illegal characters.\n');
    expect(await r1.run('hostname')).toBe('% Incomplete command.\n');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no hostname');
    expect(r1.cfg().hostname).toBe('Router');
    expect(r1.prompt()).toBe('Router(config)#');
  });

  it('enable secret / enable password and how service password-encryption prints them', async () => {
    const r1 = await configuring('R1');
    await r1.run('enable secret class', 'enable password cisco');
    expect(r1.cfg().ios!.enableSecret).toBe('class');
    expect(r1.cfg().ios!.enablePassword).toBe('cisco');
    expect(r1.running()).toMatch(/\nno service password-encryption\n/);
    expect(r1.running()).toMatch(/\nenable secret 5 \$1\$[./0-9A-Za-z]{4}\$[./0-9A-Za-z]{22}\nenable password cisco\n/);
    expect(r1.running()).not.toContain('class');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('service password-encryption');
    expect(r1.cfg().ios!.servicePasswordEncryption).toBe(true);
    expect(r1.running()).toMatch(/\nservice password-encryption\n/);
    expect(r1.running()).toMatch(/\nenable password 7 [0-9A-F]+\n/);
    expect(r1.running()).not.toContain('cisco');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no service password-encryption', 'no enable secret', 'no enable password');
    expect(r1.cfg().ios!.enableSecret).toBeUndefined();
    expect(r1.cfg().ios!.enablePassword).toBeUndefined();
    expect(r1.running()).not.toContain('enable ');
  });

  it('accepts a real type-7 string and rejects a malformed one', async () => {
    const r1 = await configuring('R1');
    await r1.run('enable password 7 0822455D0A16');
    expect(r1.cfg().ios!.enablePassword).toBe('cisco');
    expect(await r1.run('enable password 7 zz')).toBe('Invalid encrypted password: zz\n');
  });

  it('banner motd: one line, several lines typed at the terminal, and removal', async () => {
    const r1 = await configuring('R1');
    await r1.run('banner motd #Authorized access only#');
    expect(r1.cfg().ios!.bannerMotd).toBe('Authorized access only');
    expect(r1.running()).toContain('\nbanner motd ^CAuthorized access only^C\n');
    expectRoundTrip(r1.sim, r1.id);
    r1.io.answers.push('  Line one', 'Line two', '$ ignored');
    expect(await r1.run('banner motd $')).toBe("Enter TEXT message.  End with the character '$'.\n  Line one\nLine two\n$ ignored\n");
    expect(r1.cfg().ios!.bannerMotd).toBe('  Line one\nLine two');
    expect(r1.running()).toContain('\nbanner motd ^C  Line one\nLine two^C\n');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no banner motd');
    expect(r1.cfg().ios!.bannerMotd).toBeUndefined();
  });

  it('name resolution: domain-lookup, domain-name, name-server, host', async () => {
    const r1 = await configuring('R1');
    await r1.run('no ip domain-lookup', 'ip domain-name lab.local', 'ip name-server 8.8.8.8 1.1.1.1', 'ip host srv 192.168.1.20', 'ip host web 192.168.1.30');
    expect(r1.cfg().ios!.domainLookup).toBe(false);
    expect(r1.cfg().ios!.domainName).toBe('lab.local');
    expect(r1.cfg().nameServers).toEqual(['8.8.8.8', '1.1.1.1']);
    expect(r1.cfg().hosts).toEqual([
      { name: 'srv', address: '192.168.1.20' },
      { name: 'web', address: '192.168.1.30' },
    ]);
    expect(r1.running()).toContain('\nno ip domain-lookup\nip domain-name lab.local\nip name-server 8.8.8.8\nip name-server 1.1.1.1\nip host srv 192.168.1.20\nip host web 192.168.1.30\n');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('ip domain-lookup', 'no ip domain-name', 'no ip name-server 8.8.8.8', 'no ip host srv');
    expect(r1.cfg().ios!.domainLookup).toBe(true);
    expect(r1.cfg().ios!.domainName).toBeUndefined();
    expect(r1.cfg().nameServers).toEqual(['1.1.1.1']);
    expect(r1.cfg().hosts).toEqual([{ name: 'web', address: '192.168.1.30' }]);
    // the newer spelling is accepted too
    await r1.run('no ip domain lookup', 'ip domain name corp.example');
    expect(r1.cfg().ios!.domainLookup).toBe(false);
    expect(r1.cfg().ios!.domainName).toBe('corp.example');
  });

  it('username with secret or password, privilege, replacement and removal', async () => {
    const r1 = await configuring('R1');
    await r1.run('username admin privilege 15 secret S3cret', 'username oper password oper1');
    expect(r1.cfg().ios!.users).toEqual([
      { username: 'admin', secret: 'S3cret', privilege: 15 },
      { username: 'oper', secret: 'oper1', privilege: 1, passwordType: 'password' },
    ]);
    expect(r1.running()).toMatch(/\nusername admin privilege 15 secret 5 \$1\$\S+\nusername oper password 0 oper1\n/);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('service password-encryption');
    expect(r1.running()).toMatch(/\nusername oper password 7 [0-9A-F]+\n/);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('username admin secret Other', 'no username oper');
    expect(r1.cfg().ios!.users).toEqual([{ username: 'admin', secret: 'Other', privilege: 15 }]);
    expect(await r1.run('username bob')).toBe('% Incomplete command.\n');
  });

  it('crypto key generate rsa needs a hostname and a domain name, asks the modulus and enables SSH', async () => {
    const sim = topology().device('Router', 'router-4g').build();
    const r = await configuring('Router', sim);
    expect(await r.run('crypto key generate rsa')).toBe('% Please define a hostname other than Router.\n');
    await r.run('hostname R1');
    expect(await r.run('crypto key generate rsa')).toBe('% Please define a domain-name first.\n');
    await r.run('ip domain-name lab.local');
    r.io.answers.push('99999', '1024');
    const out = await r.run('crypto key generate rsa');
    expect(out).toBe(
      [
        'The name for the keys will be: R1.lab.local',
        'Choose the size of the key modulus in the range of 360 to 4096 for your',
        '  General Purpose Keys. Choosing a key modulus greater than 512 may take',
        '  a few minutes.',
        '',
        'How many bits in the modulus [512]: 99999',
        '% A decimal number between 360 and 4096.',
        'How many bits in the modulus [512]: 1024',
        '% Generating 1024 bit RSA keys, keys will be non-exportable...',
        '[OK] (elapsed time was 1 seconds)',
        '',
        '*Mar  1 00:00:04.150: %SSH-5-ENABLED: SSH 1.99 has been enabled',
        '',
      ].join('\n'),
    );
    expect(r.cfg().ios!.cryptoKeyBits).toBe(1024);
    // the modulus on the command line skips the question; an existing key asks before replacing
    r.io.answers.push('no');
    expect(await r.run('crypto key generate rsa general-keys modulus 2048')).toBe('% You already have RSA keys defined named R1.lab.local.\n% Do you really want to replace them? [yes/no]: no\n');
    expect(r.cfg().ios!.cryptoKeyBits).toBe(1024);
    r.io.answers.push('yes');
    expect(await r.run('crypto key generate rsa modulus 2048')).toContain('% The key modulus size is 2048 bits\n% Generating 2048 bit RSA keys, keys will be non-exportable...');
    expect(r.cfg().ios!.cryptoKeyBits).toBe(2048);
    await r.run('ip ssh version 2');
    expect(r.cfg().ios!.sshVersion).toBe(2);
    expect(r.running()).toContain('\nip ssh version 2\n');
    await r.run('no ip ssh version');
    expect(r.cfg().ios!.sshVersion).toBeUndefined();
    expect(await r.run('crypto key generate rsa modulus 100')).toBe(invalidAt('R1(config)#', 32));
  });

  it('opens the SSH port only once keys exist and the vty lines allow it', async () => {
    const r1 = await configuring('R1');
    const ports = () => r1.sim.listeningPorts(r1.id).map((p) => p.port);
    expect(ports()).toEqual([23]);
    r1.io.answers.push('1024');
    await r1.run('ip domain-name lab.local', 'crypto key generate rsa', 'line vty 0 4', 'transport input ssh');
    expect(ports()).toEqual([22]);
    await r1.run('transport input all');
    expect(ports()).toEqual([22, 23]);
    await r1.run('transport input none');
    expect(ports()).toEqual([]);
  });

  it('lines: password, login, login local, transport input, exec-timeout, logging synchronous', async () => {
    const r1 = await configuring('R1');
    await r1.run('line console 0', 'password conpass', 'login', 'exec-timeout 5 30', 'logging synchronous');
    expect(r1.cfg().ios!.lineConsole).toEqual({ login: 'password', password: 'conpass', transportInput: [], execTimeout: { minutes: 5, seconds: 30 }, loggingSynchronous: true });
    await r1.run('line vty 0 4', 'password vtypass', 'login local', 'transport input ssh', 'exec-timeout 0 0');
    expect(r1.cfg().ios!.lineVty).toEqual({ login: 'local', password: 'vtypass', transportInput: ['ssh'], execTimeout: { minutes: 0, seconds: 0 } });
    expect(block(r1.running(), 'line con 0')).toEqual(['line con 0', ' exec-timeout 5 30', ' password conpass', ' logging synchronous', ' login']);
    expect(block(r1.running(), 'line vty 0 4')).toEqual(['line vty 0 4', ' exec-timeout 0 0', ' password vtypass', ' login local', ' transport input ssh']);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('line vty 0 15', 'transport input telnet ssh');
    expect(r1.cfg().ios!.vtyLast).toBe(15);
    expect(r1.cfg().ios!.lineVty.transportInput).toEqual(['telnet', 'ssh']);
    expect(block(r1.running(), 'line vty 5 15')).toEqual(['line vty 5 15', ' exec-timeout 0 0', ' password vtypass', ' login local', ' transport input all']);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no password', 'no login', 'no exec-timeout', 'transport input none', 'line con 0', 'no logging synchronous', 'no login', 'exec-timeout 10 0');
    expect(r1.cfg().ios!.lineVty).toEqual({ login: 'none', transportInput: [], execTimeout: { minutes: 0, seconds: 0 } });
    expect(r1.cfg().ios!.lineConsole).toEqual({ login: 'none', password: 'conpass', transportInput: [] });
    expect(block(r1.running(), 'line vty 0 4')).toEqual(['line vty 0 4', ' exec-timeout 0 0', ' no login', ' transport input none']);
    expectRoundTrip(r1.sim, r1.id);
  });

  it('warns when login is enabled on a line without password and rejects transport on the console', async () => {
    const r1 = await configuring('R1');
    await r1.run('line vty 0 4');
    expect(await r1.run('login')).toBe("% Login disabled on line 2, until 'password' is set\n");
    await r1.run('line console 0');
    expect(await r1.run('login')).toBe("% Login disabled on line 0, until 'password' is set\n");
    expect(await r1.run('transport input ssh')).toBe(invalidAt('R1(config-line)#', 0));
    expect(await r1.run('line vty 4 2')).toBe('% Bad line number range\n');
  });

  it('cdp run and service dhcp toggles', async () => {
    const r1 = await configuring('R1');
    await r1.run('no cdp run');
    expect(r1.cfg().ios!.cdpEnabled).toBe(false);
    expect(r1.running()).toContain('\nno cdp run\n');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('cdp run');
    expect(r1.cfg().ios!.cdpEnabled).toBe(true);
  });
});

describe('interfaces', () => {
  it('description, addresses, shutdown, speed and duplex on a router port', async () => {
    const r1 = await configuring('R1');
    await r1.run('interface GigabitEthernet0/1', 'description WAN uplink to ISP', 'ip address 203.0.113.2 255.255.255.252', 'speed 100', 'duplex full', 'no shutdown');
    expect(r1.ifc('GigabitEthernet0/1')).toMatchObject({ description: 'WAN uplink to ISP', ipv4: { address: '203.0.113.2', mask: '255.255.255.252' }, shutdown: false, speed: 100, duplex: 'full' });
    expect(block(r1.running(), 'interface GigabitEthernet0/1')).toEqual(['interface GigabitEthernet0/1', ' description WAN uplink to ISP', ' ip address 203.0.113.2 255.255.255.252', ' duplex full', ' speed 100']);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no description', 'no ip address', 'shutdown', 'no speed', 'duplex auto');
    expect(block(r1.running(), 'interface GigabitEthernet0/1')).toEqual(['interface GigabitEthernet0/1', ' no ip address', ' shutdown', ' duplex auto', ' speed auto']);
    expectRoundTrip(r1.sim, r1.id);
  });

  it('validates addresses like IOS', async () => {
    const r1 = await configuring('R1');
    await r1.run('interface g0/1');
    expect(await r1.run('ip address 10.0.0.1 255.0.255.0')).toBe('Bad mask 0xFF00FF00 for address 10.0.0.1\n');
    expect(await r1.run('ip address 10.0.0.0 255.255.255.0')).toBe('Bad mask /24 for address 10.0.0.0\n');
    expect(await r1.run('ip address 10.0.0.255 255.255.255.0')).toBe('Bad mask /24 for address 10.0.0.255\n');
    expect(await r1.run('ip address 127.0.0.1 255.0.0.0')).toBe('Not a valid host address - 127.0.0.1\n');
    expect(await r1.run('ip address 192.168.1.2 255.255.255.0')).toBe('% 192.168.1.0 overlaps with GigabitEthernet0/0\n');
    expect(r1.ifc('GigabitEthernet0/1').ipv4).toBeUndefined();
    // /31 point-to-point addresses are fine
    expect(await r1.run('ip address 10.0.0.0 255.255.255.254')).toBe('');
  });

  it('ip address dhcp replaces the static address and back', async () => {
    const r1 = await configuring('R1');
    await r1.run('interface g0/3', 'ip address 10.3.3.1 255.255.255.0', 'ip address dhcp');
    expect(r1.ifc('GigabitEthernet0/3').dhcpClient).toBe(true);
    expect(r1.ifc('GigabitEthernet0/3').ipv4).toBeUndefined();
    expect(block(r1.running(), 'interface GigabitEthernet0/3')).toContain(' ip address dhcp');
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no ip address dhcp');
    expect(r1.ifc('GigabitEthernet0/3').dhcpClient).toBeUndefined();
  });

  it('creates subinterfaces, loopbacks and (on switches) SVIs, and removes them', async () => {
    const r1 = await configuring('R1');
    await r1.run('interface g0/2.10');
    expect(await r1.run('ip address 10.0.10.1 255.255.255.0')).toContain('% Configuring IP routing on a LAN subinterface is only allowed if that\nsubinterface is already configured as part of an IEEE 802.10, IEEE 802.1Q,\nor ISL vLAN.');
    await r1.run('encapsulation dot1Q 10', 'ip address 10.0.10.1 255.255.255.0', 'interface g0/2.99', 'encapsulation dot1Q 99 native', 'interface loopback 0', 'ip address 1.1.1.1 255.255.255.255');
    expect(r1.ifc('GigabitEthernet0/2.10')).toMatchObject({ kind: 'subinterface', dot1q: { vlan: 10 }, ipv4: { address: '10.0.10.1', mask: '255.255.255.0' } });
    expect(r1.ifc('GigabitEthernet0/2.99').dot1q).toEqual({ vlan: 99, native: true });
    expect(r1.ifc('Loopback0')).toMatchObject({ kind: 'loopback', ipv4: { address: '1.1.1.1', mask: '255.255.255.255' } });
    expect(block(r1.running(), 'interface GigabitEthernet0/2.10')).toEqual(['interface GigabitEthernet0/2.10', ' encapsulation dot1Q 10', ' ip address 10.0.10.1 255.255.255.0']);
    expect(block(r1.running(), 'interface GigabitEthernet0/2.99')).toEqual(['interface GigabitEthernet0/2.99', ' encapsulation dot1Q 99 native', ' no ip address']);
    // loopbacks first, subinterfaces right after their parent
    const names = r1.running().split('\n').filter((l) => l.startsWith('interface ')).map((l) => l.slice(10));
    expect(names).toEqual(['Loopback0', 'GigabitEthernet0/0', 'GigabitEthernet0/1', 'GigabitEthernet0/2', 'GigabitEthernet0/2.10', 'GigabitEthernet0/2.99', 'GigabitEthernet0/3']);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('interface g0/2.20');
    expect(await r1.run('encapsulation dot1Q 10')).toContain('%Configuration of multiple subinterfaces of the same main\ninterface with the same VID (10) is not permitted.\nThis VID is already configured on GigabitEthernet0/2.10.');
    await r1.run('exit', 'no interface g0/2.20', 'no interface loopback 0');
    expect(r1.cfg().interfaces.map((i) => i.name)).not.toContain('Loopback0');
    expect(r1.cfg().interfaces.map((i) => i.name)).not.toContain('GigabitEthernet0/2.20');
    expect(await r1.run('no interface g0/1')).toBe('% Removal of physical interfaces is not permitted\n');
    // the caret goes under the port number that does not exist, or under the type this device does not have
    expect(await r1.run('interface g0/9')).toBe(invalidAt('R1(config)#', 13));
    expect(await r1.run('interface gigabitEthernet 0/9')).toBe(invalidAt('R1(config)#', 28));
    expect(await r1.run('interface g0/0.x')).toBe(invalidAt('R1(config)#', 15));
    expect(await r1.run('interface vlan 10')).toBe(invalidAt('R1(config)#', 10));
    expect(await r1.run('interface gigabitEthernet')).toBe('% Incomplete command.\n');
  });

  it('helper-address, access-group, nat role and OSPF interface settings', async () => {
    const r1 = await configuring('R1');
    await r1.run('interface g0/0', 'ip helper-address 10.9.9.9', 'ip helper-address 10.9.9.10', 'ip access-group WEB in', 'ip access-group 110 out', 'ip nat inside', 'ip ospf cost 10', 'ip ospf priority 5', 'ip ospf hello-interval 5', 'ip ospf dead-interval 20');
    expect(r1.ifc('GigabitEthernet0/0')).toMatchObject({ helperAddresses: ['10.9.9.9', '10.9.9.10'], aclIn: 'WEB', aclOut: '110', natRole: 'inside', ospf: { cost: 10, priority: 5, helloInterval: 5, deadInterval: 20 } });
    expect(block(r1.running(), 'interface GigabitEthernet0/0')).toEqual([
      'interface GigabitEthernet0/0',
      ' ip address 192.168.1.1 255.255.255.0',
      ' ip helper-address 10.9.9.9',
      ' ip helper-address 10.9.9.10',
      ' ip access-group WEB in',
      ' ip access-group 110 out',
      ' ip nat inside',
      ' ip ospf cost 10',
      ' ip ospf priority 5',
      ' ip ospf hello-interval 5',
      ' ip ospf dead-interval 20',
      ' duplex auto',
      ' speed auto',
    ]);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no ip helper-address 10.9.9.9', 'no ip access-group WEB in', 'no ip access-group out', 'ip nat outside', 'no ip ospf cost', 'no ip ospf priority', 'no ip ospf hello-interval', 'no ip ospf dead-interval');
    const ifc = r1.ifc('GigabitEthernet0/0');
    expect(ifc.helperAddresses).toEqual(['10.9.9.10']);
    expect(ifc.aclIn).toBeUndefined();
    expect(ifc.aclOut).toBeUndefined();
    expect(ifc.natRole).toBe('outside');
    expect(ifc.ospf).toBeUndefined();
    await r1.run('no ip nat outside', 'no ip helper-address');
    expect(r1.ifc('GigabitEthernet0/0').natRole).toBeUndefined();
    expect(r1.ifc('GigabitEthernet0/0').helperAddresses).toBeUndefined();
  });

  it('interface range applies each command to every member', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface range fa0/3 - 5 , gi0/2', 'description Staff', 'switchport mode access', 'switchport access vlan 20', 'shutdown');
    for (const name of ['FastEthernet0/3', 'FastEthernet0/4', 'FastEthernet0/5', 'GigabitEthernet0/2']) {
      expect(sw.ifc(name)).toMatchObject({ description: 'Staff', shutdown: true, switchport: { mode: 'access', accessVlan: 20 } });
    }
    expect(sw.ifc('FastEthernet0/6').description).toBeUndefined();
    expect(await sw.run('interface range fa0/30 - 31')).toBe(invalidAt('SW1(config-if-range)#', 18));
    expect(await sw.run('interface range fa0/5 - 2')).toBe(invalidAt('SW1(config-if-range)#', 16));
    await sw.run('interface range fa0/7-8,fa0/10');
    expect(sw.prompt()).toBe('SW1(config-if-range)#');
    await sw.run('no shutdown', 'speed 10');
    expect(sw.ifc('FastEthernet0/10').speed).toBe(10);
    expectRoundTrip(sw.sim, sw.id);
  });

  it('default interface puts a port back to factory settings', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface fa0/2', 'description x', 'switchport mode access', 'switchport access vlan 30', 'exit');
    expect(await sw.run('default interface fa0/2')).toBe('Interface FastEthernet0/2 set to default configuration\n');
    expect(block(sw.running(), 'interface FastEthernet0/2')).toEqual(['interface FastEthernet0/2']);
  });
});

describe('switching', () => {
  it('vlan: create (also as a list), name, delete', async () => {
    const sw = await configuring('SW1');
    await sw.run('vlan 10', 'name VENTAS', 'vlan 20', 'name SOPORTE', 'vlan 30,40-41', 'exit');
    expect(sw.cfg().vlans).toEqual([
      { id: 1, name: 'default' },
      { id: 10, name: 'VENTAS' },
      { id: 20, name: 'SOPORTE' },
      { id: 30, name: 'VLAN0030' },
      { id: 40, name: 'VLAN0040' },
      { id: 41, name: 'VLAN0041' },
    ]);
    expect(sw.running()).toContain('\nvlan 10\n name VENTAS\n!\nvlan 20\n name SOPORTE\n!\nvlan 30\n!\nvlan 40\n!\nvlan 41\n!\n');
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no vlan 40-41', 'vlan 20', 'no name');
    expect(sw.cfg().vlans.map((v) => v.id)).toEqual([1, 10, 20, 30]);
    expect(sw.cfg().vlans.find((v) => v.id === 20)!.name).toBe('VLAN0020');
    expect(await sw.run('name VENTAS')).toBe('%VLAN #20 and #10 have an identical name: VENTAS\n');
    await sw.run('exit');
    expect(await sw.run('no vlan 1')).toBe('Default VLAN 1 may not be deleted.\n');
    expect(await sw.run('vlan 1002')).toBe('Default VLAN 1002 may not be modified.\n');
    expect(await sw.run('vlan 5000')).toBe(invalidAt('SW1(config)#', 5));
  });

  it('access ports: mode, access vlan (creating the VLAN with the IOS notice) and no forms', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface fa0/2', 'switchport mode access');
    expect(await sw.run('switchport access vlan 77')).toBe('% Access VLAN does not exist. Creating vlan 77\n');
    expect(sw.cfg().vlans).toContainEqual({ id: 77, name: 'VLAN0077' });
    expect(await sw.run('switchport access vlan 77')).toBe('');
    expect(sw.ifc('FastEthernet0/2').switchport).toMatchObject({ mode: 'access', accessVlan: 77, modeExplicit: true });
    expect(block(sw.running(), 'interface FastEthernet0/2')).toEqual(['interface FastEthernet0/2', ' switchport access vlan 77', ' switchport mode access']);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no switchport access vlan', 'no switchport mode');
    expect(block(sw.running(), 'interface FastEthernet0/2')).toEqual(['interface FastEthernet0/2']);
  });

  it('trunks: mode, native vlan, allowed list with add / remove / all / none / except', async () => {
    const sw = await configuring('SW1');
    const sp = () => sw.ifc('GigabitEthernet0/1').switchport!;
    await sw.run('interface g0/1', 'switchport mode trunk', 'switchport trunk native vlan 99', 'switchport trunk allowed vlan 10,20');
    expect(sp()).toMatchObject({ mode: 'trunk', trunkNativeVlan: 99, trunkAllowedVlans: [10, 20] });
    await sw.run('switchport trunk allowed vlan add 30-32');
    expect(sp().trunkAllowedVlans).toEqual([10, 20, 30, 31, 32]);
    await sw.run('switchport trunk allowed vlan remove 31,20');
    expect(sp().trunkAllowedVlans).toEqual([10, 30, 32]);
    expect(block(sw.running(), 'interface GigabitEthernet0/1')).toEqual(['interface GigabitEthernet0/1', ' switchport trunk native vlan 99', ' switchport trunk allowed vlan 10,30,32', ' switchport mode trunk']);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('switchport trunk allowed vlan none');
    expect(sp().trunkAllowedVlans).toEqual([]);
    expect(block(sw.running(), 'interface GigabitEthernet0/1')).toContain(' switchport trunk allowed vlan none');
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('switchport trunk allowed vlan except 5-4094');
    expect(sp().trunkAllowedVlans).toEqual([1, 2, 3, 4]);
    await sw.run('switchport trunk allowed vlan all', 'no switchport trunk native vlan');
    expect(sp()).toMatchObject({ trunkAllowedVlans: 'all', trunkNativeVlan: 1 });
    await sw.run('switchport trunk allowed vlan 10', 'no switchport trunk allowed vlan');
    expect(sp().trunkAllowedVlans).toBe('all');
    expect(await sw.run('switchport trunk allowed vlan 10,x')).toBe(invalidAt('SW1(config-if)#', 30));
    // a layer-2 switch has a single encapsulation: the command does not exist
    expect(await sw.run('switchport trunk encapsulation dot1q')).toBe(invalidAt('SW1(config-if)#', 17));
  });

  it('port security: needs an access port, maximum, violation, static and sticky addresses', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface fa0/1');
    expect(await sw.run('switchport port-security')).toBe('Command rejected: FastEthernet0/1 is a dynamic port.\n');
    await sw.run('switchport mode access', 'switchport port-security', 'switchport port-security maximum 2', 'switchport port-security violation restrict', 'switchport port-security mac-address sticky', 'switchport port-security mac-address sticky 0011.2233.4455');
    expect(sw.ifc('FastEthernet0/1').switchport!.portSecurity).toEqual({ enabled: true, maximum: 2, violation: 'restrict', sticky: true, macs: ['00:11:22:33:44:55'] });
    expect(block(sw.running(), 'interface FastEthernet0/1')).toEqual([
      'interface FastEthernet0/1',
      ' switchport mode access',
      ' switchport port-security maximum 2',
      ' switchport port-security',
      ' switchport port-security violation restrict',
      ' switchport port-security mac-address sticky',
      ' switchport port-security mac-address sticky 0011.2233.4455',
    ]);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no switchport port-security mac-address sticky', 'switchport port-security mac-address 00aa.bbcc.ddee', 'no switchport port-security violation', 'no switchport port-security maximum');
    expect(sw.ifc('FastEthernet0/1').switchport!.portSecurity).toEqual({ enabled: true, maximum: 1, violation: 'shutdown', sticky: false, macs: ['00:aa:bb:cc:dd:ee'] });
    expect(block(sw.running(), 'interface FastEthernet0/1')).toEqual(['interface FastEthernet0/1', ' switchport mode access', ' switchport port-security', ' switchport port-security mac-address 00aa.bbcc.ddee']);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no switchport port-security mac-address 00aa.bbcc.ddee', 'no switchport port-security');
    expect(sw.ifc('FastEthernet0/1').switchport!.portSecurity).toBeUndefined();
  });

  it('spanning-tree portfast and bpduguard on a port', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface fa0/1');
    expect(await sw.run('spanning-tree portfast')).toBe(
      [
        '%Warning: portfast should only be enabled on ports connected to a single',
        ' host. Connecting hubs, concentrators, switches, bridges, etc... to this',
        ' interface  when portfast is enabled, can cause temporary bridging loops.',
        ' Use with CAUTION',
        '',
        '%Portfast has been configured on FastEthernet0/1 but will only',
        ' have effect when the interface is in a non-trunking mode.',
        '',
      ].join('\n'),
    );
    await sw.run('spanning-tree bpduguard enable');
    expect(sw.ifc('FastEthernet0/1').stp).toEqual({ portfast: true, bpduGuard: true });
    expect(block(sw.running(), 'interface FastEthernet0/1')).toEqual(['interface FastEthernet0/1', ' spanning-tree portfast', ' spanning-tree bpduguard enable']);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no spanning-tree portfast', 'spanning-tree bpduguard disable');
    expect(sw.ifc('FastEthernet0/1').stp).toBeUndefined();
  });

  it('spanning-tree mode, priority, root primary / secondary and disabling per VLAN', async () => {
    const sw = await configuring('SW1');
    await sw.run('vlan 10,20,30', 'exit', 'spanning-tree mode rapid-pvst', 'spanning-tree vlan 10 priority 4096', 'spanning-tree vlan 20,30 root primary', 'spanning-tree vlan 1 root secondary');
    expect(sw.cfg().stp).toMatchObject({ enabled: true, mode: 'rapid-pvst', priority: { 1: 28672, 10: 4096, 20: 24576, 30: 24576 } });
    expect(sw.sim.getDevice(sw.id)!.runtime.stp[10]!.bridgePriority).toBe(4106);
    expect(sw.running()).toContain('\nspanning-tree mode rapid-pvst\nspanning-tree extend system-id\nspanning-tree vlan 1 priority 28672\nspanning-tree vlan 10 priority 4096\nspanning-tree vlan 20,30 priority 24576\n');
    expectRoundTrip(sw.sim, sw.id);
    expect(await sw.run('spanning-tree vlan 10 priority 5000')).toBe(
      '% Bridge Priority must be in increments of 4096.\n% Allowed values are:\n  0     4096  8192  12288 16384 20480 24576 28672\n  32768 36864 40960 45056 49152 53248 57344 61440\n',
    );
    await sw.run('no spanning-tree vlan 30');
    expect(sw.cfg().stp.disabledVlans).toBe('30');
    expect(sw.cfg().stp.enabled).toBe(true);
    expect(sw.sim.getDevice(sw.id)!.config.stp.priority[30]).toBe(24576);
    expect(sw.running()).toContain('\nno spanning-tree vlan 30\n');
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('spanning-tree vlan 30', 'no spanning-tree vlan 10 priority', 'no spanning-tree mode');
    expect(sw.cfg().stp.disabledVlans).toBeUndefined();
    expect(sw.cfg().stp.priority[10]).toBeUndefined();
    expect(sw.cfg().stp.mode).toBe('pvst');
    // switching every VLAN off turns the protocol off for the kernel
    await sw.run('no spanning-tree vlan 1-4094');
    expect(sw.cfg().stp.enabled).toBe(false);
    expect(Object.keys(sw.sim.getDevice(sw.id)!.runtime.stp)).toEqual([]);
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('spanning-tree vlan 1-4094');
    expect(sw.cfg().stp.enabled).toBe(true);
  });

  it('management address and default gateway on a layer-2 switch', async () => {
    const sw = await configuring('SW1');
    await sw.run('interface vlan 1', 'ip address 192.168.1.2 255.255.255.0', 'no shutdown', 'exit', 'ip default-gateway 192.168.1.1');
    expect(sw.cfg().defaultGateway).toBe('192.168.1.1');
    expect(sw.running()).toContain('\ninterface Vlan1\n ip address 192.168.1.2 255.255.255.0\n!\nip default-gateway 192.168.1.1\n');
    expectRoundTrip(sw.sim, sw.id);
    await sw.run('no ip default-gateway');
    expect(sw.cfg().defaultGateway).toBeUndefined();
  });
});

describe('multilayer switch', () => {
  it('ip routing, routed ports, trunk encapsulation and SVIs', async () => {
    const mls = await configuring('MLS1');
    expect(mls.cfg().ipRouting).toBe(false);
    await mls.run('ip routing', 'vlan 10', 'exit', 'interface g1/0/1');
    expect(await mls.run('switchport mode trunk')).toBe('Command rejected: An interface whose trunk encapsulation is "Auto" can not be configured to "trunk" mode.\n');
    await mls.run('switchport trunk encapsulation dot1q', 'switchport mode trunk', 'interface g1/0/2', 'no switchport', 'ip address 10.1.1.1 255.255.255.252', 'interface vlan 10', 'ip address 10.0.10.254 255.255.255.0', 'exit', 'ip route 0.0.0.0 0.0.0.0 10.1.1.2');
    expect(mls.cfg().ipRouting).toBe(true);
    expect(mls.ifc('GigabitEthernet1/0/1').switchport).toMatchObject({ mode: 'trunk', trunkEncapsulation: 'dot1q' });
    expect(mls.ifc('GigabitEthernet1/0/2').switchport).toBeUndefined();
    expect(mls.ifc('GigabitEthernet1/0/2').ipv4).toEqual({ address: '10.1.1.1', mask: '255.255.255.252' });
    expect(mls.running()).toContain('\nip routing\n');
    expect(block(mls.running(), 'interface GigabitEthernet1/0/1')).toEqual(['interface GigabitEthernet1/0/1', ' switchport trunk encapsulation dot1q', ' switchport mode trunk']);
    expect(block(mls.running(), 'interface GigabitEthernet1/0/2')).toEqual(['interface GigabitEthernet1/0/2', ' no switchport', ' ip address 10.1.1.1 255.255.255.252']);
    expect(block(mls.running(), 'interface Vlan10')).toEqual(['interface Vlan10', ' ip address 10.0.10.254 255.255.255.0']);
    expectRoundTrip(mls.sim, mls.id);
    // a routed port has no layer-2 commands, a switched port no address
    expect(await mls.run('interface g1/0/2', 'switchport mode access')).toBe(invalidAt('MLS1(config-if)#', 11));
    await mls.run('switchport');
    expect(mls.ifc('GigabitEthernet1/0/2').switchport).toBeDefined();
    expect(mls.ifc('GigabitEthernet1/0/2').ipv4).toBeUndefined();
    await mls.run('exit', 'no ip routing');
    expect(mls.cfg().ipRouting).toBe(false);
    expect(mls.running()).not.toContain('ip routing');
  });
});

describe('static routing', () => {
  it('ip route with next hop, exit interface, both, and administrative distance', async () => {
    const r1 = await configuring('R1');
    await r1.run('ip route 10.50.0.0 255.255.0.0 192.168.1.254', 'ip route 0.0.0.0 0.0.0.0 GigabitEthernet0/0 192.168.1.254 5', 'ip route 10.60.0.0 255.255.0.0 g0/0', 'ip route 10.70.0.0 255.255.0.0 192.168.1.253 200');
    expect(r1.cfg().staticRoutes).toEqual([
      { network: '10.50.0.0', mask: '255.255.0.0', nextHop: '192.168.1.254' },
      { network: '0.0.0.0', mask: '0.0.0.0', exitInterface: 'GigabitEthernet0/0', nextHop: '192.168.1.254', distance: 5 },
      { network: '10.60.0.0', mask: '255.255.0.0', exitInterface: 'GigabitEthernet0/0' },
      { network: '10.70.0.0', mask: '255.255.0.0', nextHop: '192.168.1.253', distance: 200 },
    ]);
    expect(r1.running()).toContain(
      '\nip route 10.50.0.0 255.255.0.0 192.168.1.254\nip route 0.0.0.0 0.0.0.0 GigabitEthernet0/0 192.168.1.254 5\nip route 10.60.0.0 255.255.0.0 GigabitEthernet0/0\nip route 10.70.0.0 255.255.0.0 192.168.1.253 200\n',
    );
    const routes = r1.sim.getDevice(r1.id)!.runtime.routes;
    expect(routes).toContainEqual(expect.objectContaining({ network: '10.50.0.0', source: 'static', nextHop: '192.168.1.254', distance: 1 }));
    expect(routes).toContainEqual(expect.objectContaining({ network: '0.0.0.0', prefixLen: 0, distance: 5 }));
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('no ip route 10.50.0.0 255.255.0.0 192.168.1.254', 'no ip route 10.60.0.0 255.255.0.0');
    expect(r1.cfg().staticRoutes.map((r) => r.network)).toEqual(['0.0.0.0', '10.70.0.0']);
    expect(await r1.run('no ip route 10.99.0.0 255.255.0.0')).toBe('%No matching route to delete\n');
    expect(await r1.run('ip route 10.1.1.1 255.255.0.0 192.168.1.254')).toBe('%Inconsistent address and mask\n');
    expect(await r1.run('ip route 10.80.0.0 255.255.0.0 192.168.1.1')).toBe("%Invalid next hop address (it's this router)\n");
    expect(await r1.run('ip route 10.80.0.0 255.255.0.0')).toBe('% Incomplete command.\n');
  });

  it('ip routing can be switched off on a router', async () => {
    const r1 = await configuring('R1');
    await r1.run('no ip routing', 'ip default-gateway 192.168.1.254');
    expect(r1.cfg().ipRouting).toBe(false);
    expect(r1.running()).toContain('\nno ip routing\n');
    expect(r1.running()).toContain('\nip default-gateway 192.168.1.254\n');
    expectRoundTrip(r1.sim, r1.id);
  });
});

describe('features stored for the kernel modules', () => {
  it('router ospf: router-id, networks, passive interfaces, default route and redistribution', async () => {
    const r1 = await configuring('R1');
    await r1.run('router ospf 10');
    expect(await r1.run('router-id 1.1.1.1')).toBe('% OSPF: Reload or use "clear ip ospf process" command, for this to take effect\n');
    await r1.run('network 192.168.1.77 0.0.0.255 area 0', 'network 10.0.0.0 0.255.255.255 area 0.0.0.1', 'passive-interface GigabitEthernet0/0', 'passive-interface g0/2', 'default-information originate', 'redistribute static');
    expect(r1.cfg().ospf).toEqual({
      processId: 10,
      routerId: '1.1.1.1',
      networks: [
        { address: '192.168.1.0', wildcard: '0.0.0.255', area: 0 },
        { address: '10.0.0.0', wildcard: '0.255.255.255', area: 1 },
      ],
      passiveInterfaces: ['GigabitEthernet0/0', 'GigabitEthernet0/2'],
      defaultInformationOriginate: true,
      redistributeStatic: true,
    });
    expect(block(r1.running(), 'router ospf 10')).toEqual([
      'router ospf 10',
      ' router-id 1.1.1.1',
      ' passive-interface GigabitEthernet0/0',
      ' passive-interface GigabitEthernet0/2',
      ' redistribute static subnets',
      ' network 192.168.1.0 0.0.0.255 area 0',
      ' network 10.0.0.0 0.255.255.255 area 1',
      ' default-information originate',
    ]);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('passive-interface default', 'no passive-interface GigabitEthernet0/1', 'no network 10.0.0.0 0.255.255.255 area 1', 'no redistribute static', 'no default-information originate', 'no router-id');
    expect(r1.cfg().ospf).toEqual({ processId: 10, networks: [{ address: '192.168.1.0', wildcard: '0.0.0.255', area: 0 }], passiveInterfaces: [], passiveDefault: true, nonPassiveInterfaces: ['GigabitEthernet0/1'] });
    expect(block(r1.running(), 'router ospf 10')).toEqual(['router ospf 10', ' passive-interface default', ' no passive-interface GigabitEthernet0/1', ' network 192.168.1.0 0.0.0.255 area 0']);
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('exit');
    expect(await r1.run('router ospf 20')).toBe('% OSPF process 10 is already running; only one OSPF process is supported on this platform\n');
    await r1.run('no router ospf 10');
    expect(r1.cfg().ospf).toBeUndefined();
  });

  it('DHCP server: excluded addresses and pools', async () => {
    const r1 = await configuring('R1');
    await r1.run('ip dhcp excluded-address 192.168.1.1 192.168.1.10', 'ip dhcp excluded-address 192.168.1.254', 'ip dhcp pool LAN', 'network 192.168.1.0 255.255.255.0', 'default-router 192.168.1.1', 'dns-server 8.8.8.8 1.1.1.1', 'domain-name lab.local', 'lease 0 12', 'ip dhcp pool GUESTS', 'network 10.9.0.0 /16', 'lease infinite');
    expect(r1.cfg().dhcpServer.excluded).toEqual([
      { start: '192.168.1.1', end: '192.168.1.10' },
      { start: '192.168.1.254', end: '192.168.1.254' },
    ]);
    expect(r1.cfg().dhcpServer.pools).toEqual([
      { name: 'LAN', network: '192.168.1.0', mask: '255.255.255.0', defaultRouter: '192.168.1.1', dnsServers: ['8.8.8.8', '1.1.1.1'], domainName: 'lab.local', leaseSeconds: 43200 },
      { name: 'GUESTS', network: '10.9.0.0', mask: '255.255.0.0', dnsServers: [], leaseSeconds: 0 },
    ]);
    expect(r1.running()).toContain(
      [
        'ip dhcp excluded-address 192.168.1.1 192.168.1.10',
        'ip dhcp excluded-address 192.168.1.254',
        '!',
        'ip dhcp pool LAN',
        ' network 192.168.1.0 255.255.255.0',
        ' default-router 192.168.1.1',
        ' dns-server 8.8.8.8 1.1.1.1',
        ' domain-name lab.local',
        ' lease 0 12',
        '!',
        'ip dhcp pool GUESTS',
        ' network 10.9.0.0 255.255.0.0',
        ' lease infinite',
        '!',
      ].join('\n'),
    );
    expectRoundTrip(r1.sim, r1.id);
    await r1.run('exit', 'ip dhcp pool LAN', 'no default-router', 'no dns-server', 'no domain-name', 'lease 2', 'exit', 'no ip dhcp pool GUESTS', 'no ip dhcp excluded-address 192.168.1.254');
    expect(r1.cfg().dhcpServer.pools).toEqual([{ name: 'LAN', network: '192.168.1.0', mask: '255.255.255.0', dnsServers: [], leaseSeconds: 172800 }]);
    expect(r1.cfg().dhcpServer.excluded).toHaveLength(1);
    expect(await r1.run('ip dhcp excluded-address 192.168.1.9 192.168.1.2')).toBe('% Range [192.168.1.9, 192.168.1.2] is illegal - bad range\n');
    expectRoundTrip(r1.sim, r1.id);
  });

  it('numbered access lists, standard and extended, with remarks, ports and established', async () => {
    const r1 = await configuring('R1');
    await r1.run(
      'access-list 10 permit 192.168.1.77 0.0.0.255',
      'access-list 10 permit host 10.0.0.9',
      'access-list 10 deny any',
      'access-list 110 remark web only',
      'access-list 110 permit tcp any host 10.0.0.5 eq 80',
      'access-list 110 permit tcp any host 10.0.0.5 eq 443',
      'access-list 110 deny udp any any range 5000 5010',
      'access-list 110 permit tcp 10.0.0.0 0.0.0.255 gt 1023 any established',
      'access-list 110 permit udp any neq domain host 10.0.0.6 lt 1024',
      'access-list 110 permit icmp any any',
    );
    const acl10 = r1.cfg().acls.find((a) => a.name === '10')!;
    expect(acl10.type).toBe('standard');
    expect(acl10.entries).toEqual([
      { seq: 10, action: 'permit', protocol: 'ip', src: { address: '192.168.1.0', wildcard: '0.0.0.255' }, dst: { any: true } },
      { seq: 20, action: 'permit', protocol: 'ip', src: { address: '10.0.0.9', wildcard: '0.0.0.0' }, dst: { any: true } },
      { seq: 30, action: 'deny', protocol: 'ip', src: { any: true }, dst: { any: true } },
    ]);
    const acl110 = r1.cfg().acls.find((a) => a.name === '110')!;
    expect(acl110.type).toBe('extended');
    expect(acl110.entries[0]).toEqual({ seq: 10, action: 'permit', protocol: 'tcp', src: { any: true }, dst: { address: '10.0.0.5', wildcard: '0.0.0.0' }, dstPort: { op: 'eq', ports: [80] }, remark: 'web only' });
    expect(acl110.entries[2]).toMatchObject({ protocol: 'udp', dstPort: { op: 'range', ports: [5000, 5010] } });
    expect(acl110.entries[3]).toMatchObject({ srcPort: { op: 'gt', ports: [1023] }, established: true });
    expect(acl110.entries[4]).toMatchObject({ srcPort: { op: 'neq', ports: [53] }, dstPort: { op: 'lt', ports: [1024] } });
    expect(r1.running()).toContain(
      [
        'access-list 10 permit 192.168.1.0 0.0.0.255',
        'access-list 10 permit 10.0.0.9',
        'access-list 10 deny any',
        'access-list 110 remark web only',
        'access-list 110 permit tcp any host 10.0.0.5 eq www',
        'access-list 110 permit tcp any host 10.0.0.5 eq 443',
        'access-list 110 deny udp any any range 5000 5010',
        'access-list 110 permit tcp 10.0.0.0 0.0.0.255 gt 1023 any established',
        'access-list 110 permit udp any neq domain host 10.0.0.6 lt 1024',
        'access-list 110 permit icmp any any',
      ].join('\n'),
    );
    expectRoundTrip(r1.sim, r1.id);
    expect(await r1.run('access-list 10 permit tcp any any')).toBe(invalidAt('R1(config)#', 22));
    expect(await r1.run('access-list 110 permit 10.0.0.1')).toBe(invalidAt('R1(config)#', 23));
    expect(await r1.run('access-list 250 permit any')).toBe(invalidAt('R1(config)#', 12));
    await r1.run('no access-list 10');
    expect(r1.cfg().acls.map((a) => a.name)).toEqual(['110']);
  });

  it('named access lists with sequence numbers, insertion and removal of entries', async () => {
    const r1 = await configuring('R1');
    await r1.run('ip access-list extended WEB', 'remark allow web', 'permit tcp any any eq 443', 'deny ip any any', '15 permit icmp any any', 'exit', 'ip access-list standard ADMIN', 'permit host 192.168.1.50', 'deny 10.0.0.0 0.255.255.255', '5 permit 172.16.0.0 0.0.255.255');
    const web = r1.cfg().acls.find((a) => a.name === 'WEB')!;
    expect(web.entries.map((e) => [e.seq, e.action, e.protocol])).toEqual([
      [10, 'permit', 'tcp'],
      [15, 'permit', 'icmp'],
      [20, 'deny', 'ip'],
    ]);
    expect(r1.cfg().acls.find((a) => a.name === 'ADMIN')!.entries.map((e) => e.seq)).toEqual([5, 10, 20]);
    expect(r1.running()).toContain(
      [
        'ip access-list extended WEB',
        ' remark allow web',
        ' permit tcp any any eq 443',
        ' permit icmp any any',
        ' deny ip any any',
        'ip access-list standard ADMIN',
        ' permit 172.16.0.0 0.0.255.255',
        ' permit 192.168.1.50',
        ' deny 10.0.0.0 0.255.255.255',
      ].join('\n'),
    );
    expect(await r1.run('10 permit any')).toBe('% Duplicate sequence number\n');
    await r1.run('no 20', 'exit', 'ip access-list extended WEB', 'no permit icmp any any');
    expect(r1.cfg().acls.find((a) => a.name === 'ADMIN')!.entries.map((e) => e.seq)).toEqual([5, 10]);
    expect(r1.cfg().acls.find((a) => a.name === 'WEB')!.entries.map((e) => e.seq)).toEqual([10, 20]);
    expect(await r1.run('no 99')).toBe('% Entry does not exist\n');
    await r1.run('exit');
    expect(await r1.run('ip access-list standard WEB')).toBe('% Access-list type conflicts with prior definition\n');
    await r1.run('no ip access-list extended WEB');
    expect(r1.cfg().acls.map((a) => a.name)).toEqual(['ADMIN']);
  });

  it('NAT: static, port forwards, pools and dynamic rules with overload', async () => {
    const r1 = await configuring('R1');
    await r1.run(
      'access-list 1 permit 192.168.1.0 0.0.0.255',
      'ip nat pool PUB 203.0.113.10 203.0.113.20 netmask 255.255.255.0',
      'ip nat inside source list 1 pool PUB',
      'ip nat inside source list LAN2 interface GigabitEthernet0/1 overload',
      'ip nat inside source static 192.168.1.20 203.0.113.5',
      'ip nat inside source static tcp 192.168.1.20 80 203.0.113.2 8080',
      'ip nat inside source static udp 192.168.1.21 53 203.0.113.2 53',
    );
    expect(r1.cfg().nat).toEqual({
      staticEntries: [{ insideLocal: '192.168.1.20', insideGlobal: '203.0.113.5' }],
      portForwards: [
        { protocol: 'tcp', insideLocal: '192.168.1.20', localPort: 80, insideGlobal: '203.0.113.2', globalPort: 8080 },
        { protocol: 'udp', insideLocal: '192.168.1.21', localPort: 53, insideGlobal: '203.0.113.2', globalPort: 53 },
      ],
      pools: [{ name: 'PUB', start: '203.0.113.10', end: '203.0.113.20', mask: '255.255.255.0' }],
      dynamicRules: [
        { acl: '1', pool: 'PUB', overload: false },
        { acl: 'LAN2', interface: 'GigabitEthernet0/1', overload: true },
      ],
    });
    expect(r1.running()).toContain(
      [
        'ip nat pool PUB 203.0.113.10 203.0.113.20 netmask 255.255.255.0',
        'ip nat inside source list 1 pool PUB',
        'ip nat inside source list LAN2 interface GigabitEthernet0/1 overload',
        'ip nat inside source static 192.168.1.20 203.0.113.5',
        'ip nat inside source static tcp 192.168.1.20 80 203.0.113.2 8080',
        'ip nat inside source static udp 192.168.1.21 53 203.0.113.2 53',
      ].join('\n'),
    );
    expectRoundTrip(r1.sim, r1.id);
    expect(await r1.run('ip nat inside source list 1 pool NOPE')).toBe('%Pool NOPE not found\n');
    expect(await r1.run('no ip nat pool PUB')).toBe('%Pool PUB in use, cannot destroy\n');
    await r1.run('no ip nat inside source list 1', 'no ip nat pool PUB', 'no ip nat inside source static 192.168.1.20 203.0.113.5', 'no ip nat inside source static tcp 192.168.1.20 80 203.0.113.2 8080', 'ip nat pool P2 10.0.0.1 10.0.0.9 prefix-length 24');
    expect(r1.cfg().nat.pools).toEqual([{ name: 'P2', start: '10.0.0.1', end: '10.0.0.9', mask: '255.255.255.0' }]);
    expect(r1.cfg().nat.staticEntries).toEqual([]);
    expect(r1.cfg().nat.portForwards).toHaveLength(1);
    expect(r1.cfg().nat.dynamicRules).toEqual([{ acl: 'LAN2', interface: 'GigabitEthernet0/1', overload: true }]);
    // NAT is a router feature
    const sw = await configuring('SW1', r1.sim);
    expect(await sw.run('ip nat pool X 10.0.0.1 10.0.0.2 netmask 255.255.255.0')).toBe(invalidAt('SW1(config)#', 5));
  });
});

describe('running-config as a whole', () => {
  const ROUTER = `!
version 15.4
service timestamps debug datetime msec
service timestamps log datetime msec
service password-encryption
!
hostname EDGE
!
boot-start-marker
boot-end-marker
!
enable secret 5 $1$zjUD$rARSEmRDnttoU6eI9NTbgE
!
ip dhcp excluded-address 192.168.1.1 192.168.1.10
!
ip dhcp pool LAN
 network 192.168.1.0 255.255.255.0
 default-router 192.168.1.1
 dns-server 8.8.8.8
!
no ip domain-lookup
ip domain-name lab.local
ip name-server 8.8.8.8
!
username admin privilege 15 secret 5 $1$5qGt$.DHRh7j82.cQpcDb136UR.
!
ip ssh version 2
!
interface Loopback0
 ip address 1.1.1.1 255.255.255.255
!
interface GigabitEthernet0/0
 description LAN
 ip address 192.168.1.1 255.255.255.0
 ip nat inside
 duplex auto
 speed auto
!
interface GigabitEthernet0/1
 ip address 203.0.113.2 255.255.255.252
 ip access-group INBOUND in
 ip nat outside
 duplex auto
 speed auto
!
interface GigabitEthernet0/2
 no ip address
 shutdown
 duplex auto
 speed auto
!
interface GigabitEthernet0/3
 no ip address
 shutdown
 duplex auto
 speed auto
!
router ospf 1
 router-id 1.1.1.1
 passive-interface GigabitEthernet0/0
 network 192.168.1.0 0.0.0.255 area 0
!
ip nat inside source list 1 interface GigabitEthernet0/1 overload
ip route 0.0.0.0 0.0.0.0 203.0.113.1
!
ip access-list extended INBOUND
 permit tcp any any established
 deny ip any any
access-list 1 permit 192.168.1.0 0.0.0.255
!
banner motd ^CAuthorized access only^C
!
line con 0
 password 7 070C2E425E080A16
 login
line vty 0 4
 login local
 transport input ssh
!
end`;

  it('lists a full router configuration in canonical order', async () => {
    const r1 = await configuring('R1');
    r1.io.answers.push('1024');
    await r1.run(
      'access-list 1 permit 192.168.1.0 0.0.0.255',
      'ip access-list extended INBOUND',
      'permit tcp any any established',
      'deny ip any any',
      'line vty 0 4',
      'transport input ssh',
      'login local',
      'line con 0',
      'password conpass',
      'login',
      'banner motd #Authorized access only#',
      'ip route 0.0.0.0 0.0.0.0 203.0.113.1',
      'ip nat inside source list 1 interface g0/1 overload',
      'router ospf 1',
      'network 192.168.1.0 0.0.0.255 area 0',
      'passive-interface g0/0',
      'router-id 1.1.1.1',
      'interface lo0',
      'ip address 1.1.1.1 255.255.255.255',
      'interface g0/1',
      'ip address 203.0.113.2 255.255.255.252',
      'ip nat outside',
      'ip access-group INBOUND in',
      'no shutdown',
      'interface g0/0',
      'description LAN',
      'ip nat inside',
      'ip ssh version 2',
      'username admin privilege 15 secret S3cret',
      'ip name-server 8.8.8.8',
      'ip domain-name lab.local',
      'no ip domain-lookup',
      'ip dhcp pool LAN',
      'network 192.168.1.0 255.255.255.0',
      'default-router 192.168.1.1',
      'dns-server 8.8.8.8',
      'ip dhcp excluded-address 192.168.1.1 192.168.1.10',
      'enable secret class',
      'service password-encryption',
      'hostname EDGE',
      'crypto key generate rsa',
      'end',
    );
    expect(r1.running()).toBe(ROUTER);
    expectRoundTrip(r1.sim, r1.id);
    const shown = await r1.run('show running-config');
    expect(shown).toBe(`Building configuration...\n\nCurrent configuration : ${ROUTER.length + 1} bytes\n${ROUTER}\n\n`);
  });

  it('prints a factory-default switch the way a new one looks', async () => {
    const sim = topology().device('Switch', 'switch-8').build({ saveStartup: false });
    const text = showRunningConfig(sim, sim.findDevice('Switch')!.id);
    expect(text).toBe(
      [
        '!',
        'version 15.4',
        'service timestamps debug datetime msec',
        'service timestamps log datetime msec',
        'no service password-encryption',
        '!',
        'hostname Switch',
        '!',
        'boot-start-marker',
        'boot-end-marker',
        '!',
        'spanning-tree mode pvst',
        'spanning-tree extend system-id',
        '!',
        ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [`interface FastEthernet0/${n}`, '!']),
        'interface GigabitEthernet0/1',
        '!',
        'interface Vlan1',
        ' no ip address',
        ' shutdown',
        '!',
        'line con 0',
        'line vty 0 4',
        ' login',
        ' transport input telnet',
        '!',
        'end',
      ].join('\n'),
    );
    expectRoundTrip(sim, sim.findDevice('Switch')!.id);
  });

  it('survives the round trip on every model at factory defaults', () => {
    for (const model of ['router-4g', 'router-edge', 'switch-8', 'switch-24', 'switch-l3-24']) {
      const sim = topology().device('X1', model).build();
      expectRoundTrip(sim, sim.findDevice('X1')!.id);
    }
  });
});
