import { describe, expect, it } from 'vitest';
import { pingFrom, topology } from '@/sim';
import type { ShellSession } from '@/shell/types';
import type { Simulator } from '@/sim';
import { applyIosConfig, runIosCommand, showRunningConfig } from './index';
import { campusNetwork, FakeIO, flushMicrotasks, invalidAt, seat } from './testkit';

/** Starts a command without waiting for it; `done()` tells whether it finished. */
function start(session: ShellSession, io: FakeIO, line: string): { done(): boolean } {
  let finished = false;
  void session.execute(line, io).then(() => (finished = true));
  return { done: () => finished };
}

async function advance(sim: Simulator, ms: number, stepMs = 10): Promise<void> {
  for (let t = 0; t < ms; t += stepMs) {
    sim.advance(stepMs);
    await flushMicrotasks();
  }
}

describe('ping', () => {
  it('prints the IOS header, one mark per probe and the success line', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('ping 172.16.0.10')).toMatch(
      /^\nType escape sequence to abort\.\nSending 5, 100-byte ICMP Echos to 172\.16\.0\.10, timeout is 2 seconds:\n!!!!!\nSuccess rate is 100 percent \(5\/5\), round-trip min\/avg\/max = \d+\/\d+\/\d+ ms\n\n$/,
    );
  });

  it('works from user EXEC too', async () => {
    const r1 = await seat(campusNetwork(), 'R1');
    expect(await r1.run('ping 10.0.0.2')).toContain('Success rate is 100 percent (5/5)');
  });

  it('writes each mark when its probe completes on the virtual clock', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    const cmd = start(r1.session, r1.io, 'ping 8.8.8.8 repeat 3');
    await flushMicrotasks();
    expect(r1.io.output).toBe('\nType escape sequence to abort.\nSending 3, 100-byte ICMP Echos to 8.8.8.8, timeout is 2 seconds:\n');
    await advance(sim, 1900);
    expect(r1.io.output.endsWith('seconds:\n')).toBe(true);
    await advance(sim, 200);
    expect(r1.io.output.endsWith('seconds:\n.')).toBe(true);
    await advance(sim, 2000);
    expect(r1.io.output.endsWith('seconds:\n..')).toBe(true);
    expect(cmd.done()).toBe(false);
    await advance(sim, 2100);
    expect(cmd.done()).toBe(true);
    expect(r1.io.output.endsWith('seconds:\n...\nSuccess rate is 0 percent (0/3)\n\n')).toBe(true);
  });

  it('shows U for unreachable destinations and . for silence', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('ping 172.16.0.99 repeat 2')).toContain('\nUU\nSuccess rate is 0 percent (0/2)\n');
    expect(await r1.run('ping 8.8.8.8 repeat 2')).toContain('\n..\nSuccess rate is 0 percent (0/2)\n');
  });

  it('reports partial success with the percentage rounded down', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    const cmd = start(r1.session, r1.io, 'ping 172.16.0.10 repeat 3 timeout 1');
    for (let i = 0; i < 100 && !r1.io.output.endsWith('!'); i++) await advance(sim, 1, 1);
    // the far router goes dark after the first reply
    sim.setPower(sim.findDevice('R2')!.id, false);
    await advance(sim, 3000);
    expect(cmd.done()).toBe(true);
    expect(r1.io.output).toMatch(/timeout is 1 seconds:\n!\.\.\nSuccess rate is 33 percent \(1\/3\), round-trip min\/avg\/max = \d+\/\d+\/\d+ ms\n/);
    // the link going down was announced once the command had finished
    expect(r1.io.output.indexOf('%LINK-3-UPDOWN')).toBeGreaterThan(r1.io.output.indexOf('Success rate'));
  });

  it('takes repeat, size, timeout and source in any order', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('ping 172.16.0.10 repeat 3 source 192.168.10.1')).toMatch(
      /Sending 3, 100-byte ICMP Echos to 172\.16\.0\.10, timeout is 2 seconds:\nPacket sent with a source address of 192\.168\.10\.1\n!!!\nSuccess rate is 100 percent \(3\/3\)/,
    );
    expect(await r1.run('ping 172.16.0.10 source g0/0.20 repeat 2 size 1400 timeout 1')).toMatch(
      /Sending 2, 1400-byte ICMP Echos to 172\.16\.0\.10, timeout is 1 seconds:\nPacket sent with a source address of 192\.168\.20\.1\n!!\n/,
    );
    expect(await r1.run('ping ip 10.0.0.2 repeat 1')).toContain('\n!\nSuccess rate is 100 percent (1/1)');
    expect(await r1.run('ping 172.16.0.10 source 9.9.9.9')).toBe('% Invalid source interface - IP not enabled or interface is down\n');
    expect(await r1.run('ping 172.16.0.10 source g0/3')).toBe('% Invalid source interface - IP not enabled or interface is down\n');
    expect(await r1.run('ping 172.16.0.10 repeat 0')).toBe(invalidAt('R1#', 24));
    expect(await r1.run('ping 172.16.0.10 repeat')).toBe('% Incomplete command.\n');
  });

  it('times out probe by probe on a device that has no address or route at all', async () => {
    const sim = topology().device('Router', 'router-4g').build();
    const r = await seat(sim, 'Router', { enable: true });
    const before = sim.now;
    expect(await r.run('ping 1.1.1.1 repeat 2')).toBe('\nType escape sequence to abort.\nSending 2, 100-byte ICMP Echos to 1.1.1.1, timeout is 2 seconds:\n..\nSuccess rate is 0 percent (0/2)\n\n');
    expect(sim.now - before).toBeGreaterThanOrEqual(4000);
    // the host-name lookup of an unknown word also ends on such a device
    expect(await r.run('pnig')).toContain('% Unknown command or computer name, or unable to find computer address\n');
  });

  it('breaks the marks every 70 characters', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    const out = await r1.run('ping 10.0.0.2 repeat 75');
    expect(out).toContain(`seconds:\n${'!'.repeat(70)}\n${'!'.repeat(5)}\nSuccess rate is 100 percent (75/75)`);
  });

  it('resolves names from ip host and reports unknown hosts', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'ip host srv 172.16.0.10', 'no ip domain-lookup', 'end');
    expect(await r1.run('ping srv repeat 1')).toContain('Sending 1, 100-byte ICMP Echos to 172.16.0.10, timeout is 2 seconds:\n!\n');
    expect(await r1.run('ping nohost')).toBe('% Unrecognized host or address, or protocol not running.\n\n');
    await r1.run('conf t', 'ip domain-lookup', 'end');
    const before = sim.now;
    expect(await r1.run('ping nohost')).toBe('Translating "nohost"...domain server (255.255.255.255)\n% Unrecognized host or address, or protocol not running.\n\n');
    expect(sim.now - before).toBeGreaterThanOrEqual(9000);
  });

  it('stops at Ctrl+C and summarises what was sent', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    const cmd = start(r1.session, r1.io, 'ping 8.8.8.8 repeat 100');
    await advance(sim, 4500);
    r1.session.interrupt!();
    await advance(sim, 20);
    expect(cmd.done()).toBe(true);
    expect(r1.io.output).toMatch(/seconds:\n\.\.\nSuccess rate is 0 percent \(0\/2\)\n\n$/);
    expect(r1.prompt()).toBe('R1#');
  });

  it('runs the extended dialogue when no target is given', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    r1.io.answers.push('', '172.16.0.10', '2', '', '', 'y', '192.168.10.1', '', '', '', '', '', '');
    const out = await r1.run('ping');
    expect(r1.io.prompts.map((p) => p.prompt)).toEqual([
      'Protocol [ip]: ',
      'Target IP address: ',
      'Repeat count [5]: ',
      'Datagram size [100]: ',
      'Timeout in seconds [2]: ',
      'Extended commands [n]: ',
      'Source address or interface: ',
      'Type of service [0]: ',
      'Set DF bit in IP header? [no]: ',
      'Validate reply data? [no]: ',
      'Data pattern [0xABCD]: ',
      'Loose, Strict, Record, Timestamp, Verbose[none]: ',
      'Sweep range of sizes [n]: ',
    ]);
    expect(out).toContain('Sending 2, 100-byte ICMP Echos to 172.16.0.10, timeout is 2 seconds:\nPacket sent with a source address of 192.168.10.1\n!!\n');
  });
});

describe('traceroute', () => {
  it('lists every hop in the IOS layout', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('traceroute 172.16.0.10')).toMatch(
      /^Type escape sequence to abort\.\nTracing the route to 172\.16\.0\.10\nVRF info: \(vrf in name\/id, vrf out name\/id\)\n {2}1 10\.0\.0\.2 \d+ msec \d+ msec \d+ msec\n {2}2 172\.16\.0\.10 \d+ msec \d+ msec \d+ msec\n\n$/,
    );
  });

  it('marks unreachable hosts with !H and missing answers with *', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    expect(await r1.run('traceroute 172.16.0.99')).toMatch(/\n {2}1 10\.0\.0\.2 \d+ msec \d+ msec \d+ msec\n {2}2 10\.0\.0\.2 !H {2}\* {2}!H\n\n$/);
    expect(await r1.run('traceroute 8.8.8.8')).toMatch(/\n {2}1 {2}\* {2}\* {2}\*\n\n$/);
  });

  it('prints hops as the clock advances and stops at Ctrl+C', async () => {
    const sim = campusNetwork();
    // the server cannot answer (wrong gateway): every hop after R2 stays silent
    sim.configure(sim.findDevice('SRV1')!.id, (cfg) => void (cfg.defaultGateway = '172.16.0.99'));
    const r1 = await seat(sim, 'R1', { enable: true });
    r1.io.take();
    const cmd = start(r1.session, r1.io, 'traceroute 172.16.0.10');
    await advance(sim, 100);
    expect(r1.io.output).toMatch(/Tracing the route to 172\.16\.0\.10\nVRF info: \(vrf in name\/id, vrf out name\/id\)\n {2}1 10\.0\.0\.2 \d+ msec \d+ msec \d+ msec\n$/);
    await advance(sim, 7000);
    expect(cmd.done()).toBe(false);
    expect(r1.io.output).toMatch(/\n {2}2 {2}\* {2}\* {2}\*\n/);
    r1.session.interrupt!();
    await advance(sim, 20);
    expect(cmd.done()).toBe(true);
    expect(r1.prompt()).toBe('R1#');
    const hops = r1.io.output.match(/^ +\d+ /gm)!.length;
    expect(hops).toBeLessThan(10);
  });

  it('reports an unknown host', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    await r1.run('conf t', 'no ip domain-lookup', 'end');
    expect(await r1.run('traceroute nohost')).toBe('% Unrecognized host or address.\n\n');
  });
});

describe('saving, erasing and reloading', () => {
  it('copy running-config startup-config asks for the destination and saves', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'hostname EDGE', 'end');
    r1.io.answers.push('');
    expect(await r1.run('copy running-config startup-config')).toBe('Destination filename [startup-config]? \nBuilding configuration...\n[OK]\n');
    expect(sim.getDevice(r1.sim.findDevice('EDGE')!.id)!.startupConfig!.hostname).toBe('EDGE');
    r1.io.answers.push('other-file');
    expect(await r1.run('copy run start')).toBe('Destination filename [startup-config]? other-file\n%Error copying system:/running-config (Invalid argument)\n');
    expect(await r1.run('show startup-config')).toContain('\nhostname EDGE\n');
  });

  it('write memory and wr do the same without asking', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'hostname A1', 'end');
    expect(await r1.run('write memory')).toBe('Building configuration...\n[OK]\n');
    expect(sim.getDevice(id)!.startupConfig!.hostname).toBe('A1');
    await r1.run('conf t', 'hostname A2', 'end');
    expect(await r1.run('wr')).toBe('Building configuration...\n[OK]\n');
    expect(sim.getDevice(id)!.startupConfig!.hostname).toBe('A2');
    // from configuration mode with "do"
    await r1.run('conf t', 'hostname A3');
    expect(await r1.run('do wr')).toBe('Building configuration...\n[OK]\n');
    expect(sim.getDevice(id)!.startupConfig!.hostname).toBe('A3');
  });

  it('reload loses what was not saved, after asking to save and to confirm', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'hostname TEMP', 'interface lo5', 'ip address 5.5.5.5 255.255.255.255', 'end');
    r1.io.take();
    r1.io.answers.push('maybe', 'no', '');
    const out = await r1.run('reload');
    expect(out).toMatch(/^System configuration has been modified\. Save\? \[yes\/no\]: maybe\n% Please answer 'yes' or 'no'\.\nSystem configuration has been modified\. Save\? \[yes\/no\]: no\nProceed with reload\? \[confirm\]\n/);
    expect(out).toContain('System Bootstrap, Version 15.4(1r), RELEASE SOFTWARE (fc1)');
    expect(out).toContain('Press RETURN to get started!');
    expect(sim.getDevice(id)!.config.hostname).toBe('R1');
    expect(sim.getDevice(id)!.config.interfaces.some((i) => i.name === 'Loopback5')).toBe(false);
    expect(r1.prompt()).toBe('R1>');
    // the network works again once the device is back
    sim.advance(5000);
    expect(pingFrom(sim, 'PC1', '172.16.0.10').received).toBe(4);
  });

  it('reload keeps the configuration when the answer is yes, and does not ask when nothing changed', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'hostname KEEP', 'end');
    r1.io.answers.push('yes', 'y');
    expect(await r1.run('reload')).toContain('Save? [yes/no]: yes\nBuilding configuration...\n[OK]\nProceed with reload? [confirm]y\n');
    expect(sim.getDevice(id)!.config.hostname).toBe('KEEP');
    expect(r1.prompt()).toBe('KEEP>');
    await r1.run('enable');
    r1.io.prompts.length = 0;
    r1.io.answers.push('n');
    expect(await r1.run('reload')).toBe('Proceed with reload? [confirm]n\n');
    expect(r1.io.prompts).toEqual([{ prompt: 'Proceed with reload? [confirm]', mask: false }]);
    expect(r1.prompt()).toBe('KEEP#');
  });

  it('erase startup-config / write erase confirm and leave a factory-default device after reload', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    const r1 = await seat(sim, 'R1', { enable: true });
    r1.io.answers.push('n');
    expect(await r1.run('erase startup-config')).toBe('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]n\n');
    expect(sim.getDevice(id)!.startupConfig).toBeTruthy();
    r1.io.answers.push('');
    const out = await r1.run('write erase');
    expect(out).toContain('Erasing the nvram filesystem will remove all configuration files! Continue? [confirm]\n[OK]\nErase of nvram: complete\n');
    expect(out).toContain('%SYS-7-NV_BLOCK_INIT: Initialized the geometry of nvram');
    expect(sim.getDevice(id)!.startupConfig ?? null).toBeNull();
    expect(await r1.run('show startup-config')).toBe('startup-config is not present\n');
    r1.io.answers.push('no', '');
    await r1.run('reload');
    expect(sim.getDevice(id)!.config.hostname).toBe('Router');
    expect(r1.prompt()).toBe('Router>');
    await r1.run('enable');
    expect(await r1.run('show ip interface brief')).toContain('GigabitEthernet0/0         unassigned      YES unset  administratively down down');
  });

  it('show ip interface brief tells saved addresses (NVRAM) from typed ones (manual)', async () => {
    const r1 = await seat(campusNetwork(), 'R1', { enable: true });
    await r1.run('conf t', 'interface g0/2', 'ip address 10.2.2.1 255.255.255.0', 'end');
    const out = await r1.run('show ip interface brief');
    expect(out).toContain('GigabitEthernet0/1         10.0.0.1        YES NVRAM  up                    up');
    expect(out).toContain('GigabitEthernet0/2         10.2.2.1        YES manual administratively down down');
  });
});

describe('clear commands', () => {
  it('clear mac address-table dynamic and clear arp-cache empty the tables', async () => {
    const sim = campusNetwork();
    pingFrom(sim, 'PC1', '172.16.0.10');
    const sw = await seat(sim, 'SW1', { enable: true });
    const r1 = await seat(sim, 'R1', { enable: true });
    expect(sim.findDevice('SW1')!.runtime.macTable.length).toBeGreaterThan(0);
    expect(await sw.run('clear mac address-table dynamic')).toBe('');
    expect(await sw.run('show mac address-table')).toContain('Total Mac Addresses for this criterion: 0\n');
    expect(sim.findDevice('R1')!.runtime.arpTable.length).toBeGreaterThan(0);
    expect(await r1.run('clear arp-cache')).toBe('');
    expect(await r1.run('show arp')).not.toMatch(/ {3}0 {3}/);
    expect(sim.findDevice('R1')!.runtime.arpTable).toEqual([]);
  });

  it('clear counters confirms and resets interface counters', async () => {
    const sim = campusNetwork();
    pingFrom(sim, 'PC1', '172.16.0.10');
    const r1 = await seat(sim, 'R1', { enable: true });
    expect(await r1.run('show interfaces g0/1')).not.toContain('     0 packets input');
    r1.io.answers.push('');
    const out = await r1.run('clear counters');
    expect(out).toContain('Clear "show interface" counters on all interfaces [confirm]\n');
    expect(out).toContain('%CLEAR-5-COUNTERS: Clear counter on all interfaces by console');
    expect(await r1.run('show interfaces g0/1')).toContain('     0 packets input, 0 bytes, 0 no buffer');
  });

  it('clear ip nat translation * and clear port-security are accepted where they exist', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    const sw = await seat(sim, 'SW1', { enable: true });
    sim.findDevice('R1')!.runtime.natTable.push({ protocol: 'icmp', insideLocal: '192.168.10.10', insideGlobal: '10.0.0.1', type: 'dynamic', lastUsedAt: 0 });
    expect(await r1.run('clear ip nat translation *')).toBe('');
    expect(sim.findDevice('R1')!.runtime.natTable).toEqual([]);
    expect(await sw.run('clear port-security all')).toBe('');
    expect(await sw.run('clear ip nat translation *')).toBe(invalidAt('SW1#', 9));
    expect(await r1.run('clear mac address-table dynamic')).toBe(invalidAt('R1#', 6));
  });

  it('is privileged', async () => {
    const r1 = await seat(campusNetwork(), 'R1');
    expect(await r1.run('clear arp-cache')).toBe(invalidAt('R1>', 0));
    expect(await r1.run('write memory')).toBe(invalidAt('R1>', 0));
    expect(await r1.run('copy running-config startup-config')).toBe(invalidAt('R1>', 0));
  });
});

describe('applyIosConfig', () => {
  const fresh = (model = 'router-4g') => {
    const sim = topology().device('X1', model).build();
    return { sim, id: sim.findDevice('X1')!.id };
  };

  it('applies text as if pasted in global configuration mode', () => {
    const { sim, id } = fresh();
    const errors = applyIosConfig(
      sim,
      id,
      `hostname BRANCH
!
interface GigabitEthernet0/0
 description LAN
 ip address 192.168.5.1 255.255.255.0
 no shutdown
!
interface g0/1.30
 encapsulation dot1Q 30
 ip address 10.30.0.1 255.255.255.0
exit
ip route 0.0.0.0 0.0.0.0 192.168.5.254
line vty 0 4
 password cisco
 login
`,
    );
    expect(errors).toEqual([]);
    const cfg = sim.getDevice(id)!.config;
    expect(cfg.hostname).toBe('BRANCH');
    expect(cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/0')).toMatchObject({ description: 'LAN', shutdown: false, ipv4: { address: '192.168.5.1', mask: '255.255.255.0' } });
    expect(cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/1.30')!.dot1q).toEqual({ vlan: 30 });
    // a pasted snippet does not enable ports it does not mention
    expect(cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.shutdown).toBe(true);
    expect(cfg.staticRoutes).toEqual([{ network: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.5.254' }]);
    expect(cfg.ios!.lineVty).toMatchObject({ login: 'password', password: 'cisco' });
  });

  it('reports rejected lines with their number, text and the IOS message, and keeps going', () => {
    const { sim, id } = fresh();
    const errors = applyIosConfig(
      sim,
      id,
      ['hostname R9', 'interface GigabitEthernet0/7', ' ip address 10.0.0.1 255.255.255.0', 'interface GigabitEthernet0/0', ' ip address 10.0.0.1 255.0.255.0', ' ip address 10.0.0.1', ' switchport mode access', 'vlan 10', 'ip route 10.0.0.0 255.0.0.0', 'router rip', 'do show version', 'banner motd #hi#'].join('\n'),
    );
    expect(errors).toEqual([
      { line: 2, text: 'interface GigabitEthernet0/7', message: "% Invalid input detected at '^' marker." },
      { line: 3, text: ' ip address 10.0.0.1 255.255.255.0', message: "% Invalid input detected at '^' marker." },
      { line: 5, text: ' ip address 10.0.0.1 255.0.255.0', message: 'Bad mask 0xFF00FF00 for address 10.0.0.1' },
      { line: 6, text: ' ip address 10.0.0.1', message: '% Incomplete command.' },
      { line: 7, text: ' switchport mode access', message: "% Invalid input detected at '^' marker." },
      { line: 8, text: 'vlan 10', message: "% Invalid input detected at '^' marker." },
      { line: 9, text: 'ip route 10.0.0.0 255.0.0.0', message: '% Incomplete command.' },
      { line: 10, text: 'router rip', message: "% Invalid input detected at '^' marker." },
      { line: 11, text: 'do show version', message: '% EXEC commands are not run from configuration text' },
    ]);
    expect(sim.getDevice(id)!.config.hostname).toBe('R9');
    expect(sim.getDevice(id)!.config.ios!.bannerMotd).toBe('hi');
  });

  it('never blocks on questions: keys are generated with the default modulus, banners may span lines', () => {
    const { sim, id } = fresh();
    const errors = applyIosConfig(sim, id, ['hostname R7', 'ip domain-name lab.local', 'crypto key generate rsa', 'banner motd $', 'Line one', 'Line two$', 'username admin secret pw', 'end', 'hostname AFTER'].join('\n'));
    expect(errors).toEqual([]);
    const cfg = sim.getDevice(id)!.config;
    expect(cfg.ios!.cryptoKeyBits).toBe(512);
    expect(cfg.ios!.bannerMotd).toBe('Line one\nLine two');
    expect(cfg.ios!.users).toEqual([{ username: 'admin', secret: 'pw', privilege: 1 }]);
    // "end" in a file does not stop the load
    expect(cfg.hostname).toBe('AFTER');
  });

  it('treats a full listing (with a version line) as a start-up file: ports without shutdown come up', () => {
    const { sim, id } = fresh();
    const listing = showRunningConfig(campusNetwork(), campusNetwork().findDevice('R1')!.id);
    expect(applyIosConfig(sim, id, listing)).toEqual([]);
    const cfg = sim.getDevice(id)!.config;
    expect(cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.shutdown).toBe(false);
    expect(cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/3')!.shutdown).toBe(true);
    expect(showRunningConfig(sim, id)).toBe(listing);
  });

  it('loads a listing copied from real equipment: filler lines are swallowed, real hashes kept verbatim', async () => {
    const { sim, id } = fresh('switch-24');
    const listing = `!
version 15.0
no service pad
service timestamps debug datetime msec
service timestamps log datetime msec
no service password-encryption
!
hostname S1
!
boot-start-marker
boot-end-marker
!
enable secret 5 $1$mERr$hx5rVt7rPNoS4wqbXKX7m0
!
no aaa new-model
system mtu routing 1500
!
no ip domain-lookup
!
spanning-tree mode pvst
spanning-tree extend system-id
!
vlan internal allocation policy ascending
!
interface FastEthernet0/1
 switchport mode access
 switchport nonegotiate
 mdix auto
 no cdp enable
!
interface Vlan1
 ip address 192.168.1.2 255.255.255.0
 no ip route-cache
!
ip default-gateway 192.168.1.1
ip http server
ip http secure-server
logging 192.168.1.50
!
line con 0
 password 7 0822455D0A16
 logging synchronous
 login
line aux 0
 password nothing
 no exec
line vty 0 4
 password 7 0822455D0A16
 login
line vty 5 15
 password 7 0822455D0A16
 login
!
end`;
    expect(applyIosConfig(sim, id, listing)).toEqual([]);
    const cfg = sim.getDevice(id)!.config;
    expect(cfg.hostname).toBe('S1');
    expect(cfg.defaultGateway).toBe('192.168.1.1');
    expect(cfg.interfaces.find((i) => i.name === 'Vlan1')).toMatchObject({ shutdown: false, ipv4: { address: '192.168.1.2', mask: '255.255.255.0' } });
    // the aux block did not leak into the console or the vty lines
    expect(cfg.ios!.lineConsole).toEqual({ login: 'password', password: 'cisco', transportInput: [], loggingSynchronous: true });
    expect(cfg.ios!.lineVty).toMatchObject({ login: 'password', password: 'cisco' });
    expect(cfg.ios!.vtyLast).toBe(15);
    // a hash from a real device prints back as it came, and no password matches it
    expect(showRunningConfig(sim, id)).toContain('\nenable secret 5 $1$mERr$hx5rVt7rPNoS4wqbXKX7m0\n');
    const s1 = await seat(sim, 'S1', { answers: ['cisco'] });
    s1.io.answers.push('cisco', 'class', '$1$mERr$hx5rVt7rPNoS4wqbXKX7m0');
    await s1.run('');
    expect(s1.prompt()).toBe('S1>');
    expect(await s1.run('enable')).toContain('% Bad secrets\n');
    // typed at a terminal, the filler commands do not exist
    const other = await seat(topology().device('SW9', 'switch-24').build(), 'SW9', { enable: true });
    await other.run('conf t');
    expect(await other.run('system mtu routing 1500')).toBe(invalidAt('SW9(config)#', 1));
    expect(await other.run('no service pad')).toBe(invalidAt('SW9(config)#', 13));
  });

  it('applies switch configuration and rejects devices that are off or not IOS', () => {
    const { sim, id } = fresh('switch-24');
    expect(applyIosConfig(sim, id, 'vlan 10\n name VENTAS\ninterface range fa0/1 - 2\n switchport mode access\n switchport access vlan 10\n')).toEqual([]);
    expect(sim.getDevice(id)!.config.vlans).toContainEqual({ id: 10, name: 'VENTAS' });
    expect(sim.getDevice(id)!.config.interfaces.find((i) => i.name === 'FastEthernet0/2')!.switchport).toMatchObject({ mode: 'access', accessVlan: 10 });
    sim.setPower(id, false);
    expect(applyIosConfig(sim, id, 'hostname X')).toEqual([{ line: 1, text: '', message: '% The device is powered off' }]);
    const pcSim = topology().device('PC1', 'pc').build();
    expect(applyIosConfig(pcSim, pcSim.findDevice('PC1')!.id, 'hostname X')).toEqual([{ line: 1, text: '', message: '% Not a device with this command line' }]);
    expect(showRunningConfig(pcSim, pcSim.findDevice('PC1')!.id)).toBe('');
  });
});

describe('runIosCommand', () => {
  it('runs a privileged EXEC command and resolves with what it printed', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    expect(await runIosCommand(sim, id, 'show ip interface brief | include 0/1')).toBe('GigabitEthernet0/1         10.0.0.1        YES NVRAM  up                    up');
    expect(await runIosCommand(sim, id, 'show running-config | include hostname')).toBe('hostname R1');
    expect(await runIosCommand(sim, id, 'show bogus')).toBe("     ^\n% Invalid input detected at '^' marker.");
    expect(await runIosCommand(sim, sim.findDevice('PC1')!.id, 'show version')).toBe('');
  });

  it('resolves clock-driven commands as the virtual clock advances', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    let out: string | undefined;
    void runIosCommand(sim, id, 'ping 172.16.0.10 repeat 2').then((text) => (out = text));
    await flushMicrotasks();
    expect(out).toBeUndefined();
    await advance(sim, 200);
    expect(out).toMatch(/^\nType escape sequence to abort\.\nSending 2, 100-byte ICMP Echos to 172\.16\.0\.10, timeout is 2 seconds:\n!!\nSuccess rate is 100 percent \(2\/2\)/);
  });

  it('runs several lines in sequence, configuration included, answering confirmations with the default', async () => {
    const sim = campusNetwork();
    const id = sim.findDevice('R1')!.id;
    const out = await runIosCommand(sim, id, 'configure terminal\ninterface g0/2\ndescription Spare\nend\nshow running-config interface g0/2\ncopy running-config startup-config');
    expect(sim.getDevice(id)!.config.interfaces.find((i) => i.name === 'GigabitEthernet0/2')!.description).toBe('Spare');
    expect(out).toContain('interface GigabitEthernet0/2\n description Spare\n');
    expect(out).toContain('Building configuration...\n[OK]');
    expect(sim.getDevice(id)!.startupConfig!.interfaces.find((i) => i.name === 'GigabitEthernet0/2')!.description).toBe('Spare');
  });
});
