import { describe, expect, it } from 'vitest';
import { topology } from '@/sim';
import type { Simulator } from '@/sim';
import { createConsoleSession } from '../console';
import { POWERED_OFF_NOTICE } from './session';
import { FakeIO, flushMicrotasks, invalidAt, run, seat } from './testkit';

function net(): Simulator {
  return topology()
    .device('R1', 'router-4g')
    .device('SW1', 'switch-24')
    .device('MLS1', 'switch-l3-24')
    .link('R1:g0/0', 'SW1:g0/1')
    .ip('R1:g0/0', '192.168.1.1/24')
    .build();
}

const ios = (sim: Simulator, host: string) => sim.findDevice(host)!.config.ios!;

describe('modes and prompts', () => {
  it('walks through every mode of a router', async () => {
    const r1 = await seat(net(), 'R1');
    expect(r1.prompt()).toBe('R1>');
    await r1.run('enable');
    expect(r1.prompt()).toBe('R1#');
    expect(await r1.run('configure terminal')).toBe('Enter configuration commands, one per line.  End with CNTL/Z.\n');
    expect(r1.prompt()).toBe('R1(config)#');
    const steps: [string, string][] = [
      ['interface GigabitEthernet0/1', 'R1(config-if)#'],
      ['interface g0/1.10', 'R1(config-subif)#'],
      ['interface loopback 0', 'R1(config-if)#'],
      ['interface range g0/2 - 3', 'R1(config-if-range)#'],
      ['line console 0', 'R1(config-line)#'],
      ['line vty 0 4', 'R1(config-line)#'],
      ['line vty 0 15', 'R1(config-line)#'],
      ['router ospf 1', 'R1(config-router)#'],
      ['ip dhcp pool LAN', 'R1(dhcp-config)#'],
      ['ip access-list standard ADMIN', 'R1(config-std-nacl)#'],
      ['ip access-list extended WEB', 'R1(config-ext-nacl)#'],
    ];
    for (const [line, prompt] of steps) {
      // creating the loopback announces it on the console; nothing else prints anything
      expect((await r1.run(line)).replace(/^\*Mar.*Loopback0, changed state to up\n/gm, '')).toBe('');
      expect(r1.prompt()).toBe(prompt);
    }
    await r1.run('exit');
    expect(r1.prompt()).toBe('R1(config)#');
    await r1.run('exit');
    expect(r1.prompt()).toBe('R1#');
    await r1.run('disable');
    expect(r1.prompt()).toBe('R1>');
  });

  it('has vlan mode on switches and SVIs as interfaces', async () => {
    const sw = await seat(net(), 'SW1', { enable: true });
    await sw.run('conf t', 'vlan 10');
    expect(sw.prompt()).toBe('SW1(config-vlan)#');
    await sw.run('name VENTAS', 'exit', 'interface vlan 10');
    expect(sw.prompt()).toBe('SW1(config-if)#');
    await sw.run('interface range fa0/1 - 4 , gi0/1');
    expect(sw.prompt()).toBe('SW1(config-if-range)#');
    expect(sw.sim.findDevice('SW1')!.config.vlans).toContainEqual({ id: 10, name: 'VENTAS' });
  });

  it('leaves configuration with end from any depth and logs it', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    await r1.run('conf t', 'interface g0/1');
    const out = await r1.run('end');
    expect(r1.prompt()).toBe('R1#');
    expect(out).toMatch(/^\*Mar {2}1 \d\d:\d\d:\d\d\.\d{3}: %SYS-5-CONFIG_I: Configured from console by console\n$/);
    await r1.run('conf t', 'router ospf 1');
    await r1.run('^Z');
    expect(r1.prompt()).toBe('R1#');
  });

  it('jumps from a submode to another one and runs global commands from a submode', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    await r1.run('conf t', 'interface g0/1', 'interface g0/2');
    expect(r1.prompt()).toBe('R1(config-if)#');
    await r1.run('hostname EDGE');
    expect(r1.prompt()).toBe('EDGE(config)#');
    await r1.run('interface g0/1', 'router ospf 1');
    expect(r1.prompt()).toBe('EDGE(config-router)#');
  });

  it('runs EXEC commands with "do" in every configuration mode', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    await r1.run('conf t');
    expect(await r1.run('do show ip interface brief')).toContain('GigabitEthernet0/0         192.168.1.1     YES NVRAM  up                    up');
    await r1.run('interface g0/0');
    expect(await r1.run('do sh ip int br | include 0/0')).toBe('GigabitEthernet0/0         192.168.1.1     YES NVRAM  up                    up      \n'.replace(/ +\n$/, '\n'));
    expect(r1.prompt()).toBe('R1(config-if)#');
    expect(await r1.run('do')).toBe('% Incomplete command.\n');
    expect(await r1.run('do bogus now')).toBe(invalidAt('R1(config-if)#', 3));
    // show is an EXEC command: without "do" it does not exist here
    expect(await r1.run('show ip interface brief')).toBe(invalidAt('R1(config-if)#', 2));
  });

  it('configure alone asks where from, and exit / logout leave the EXEC', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    r1.io.answers.push('');
    expect(await r1.run('configure')).toBe('Configuring from terminal, memory, or network [terminal]? \nEnter configuration commands, one per line.  End with CNTL/Z.\n');
    expect(r1.prompt()).toBe('R1(config)#');
    await r1.run('end');
    r1.io.answers.push('memory');
    expect(await r1.run('configure')).toBe('Configuring from terminal, memory, or network [terminal]? memory\n?Must be "terminal", "memory" or "network"\n');
    expect(r1.prompt()).toBe('R1#');
    // the console has no login: leaving the EXEC frees the line and a new user EXEC starts
    expect(await r1.run('exit')).toBe('\nR1 con0 is now available\n\n\nPress RETURN to get started.\n\n');
    expect(r1.prompt()).toBe('R1>');
    await r1.run('enable', 'logout');
    expect(r1.prompt()).toBe('R1>');
    expect(r1.session.closed).toBe(false);
  });

  it('ignores empty lines and comments', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    expect(await r1.run('', '   ', '! a comment')).toBe('');
  });

  it('tells prompt listeners when the hostname or the mode changes, also from outside the session', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    const seen: string[] = [];
    const off = r1.session.onPromptChange!(() => seen.push(r1.prompt()));
    await r1.run('conf t', 'hostname CORE');
    expect(seen).toEqual(['R1(config)#', 'CORE(config)#']);
    // the graphical editor (or another session) renames the device
    sim.configure(sim.findDevice('CORE')!.id, (cfg) => void (cfg.hostname = 'EDGE'));
    expect(seen).toEqual(['R1(config)#', 'CORE(config)#', 'EDGE(config)#']);
    off();
    await r1.run('end');
    expect(seen).toHaveLength(3);
  });

  it('shares the configuration with every other writer: nothing is cached in the session', async () => {
    const sim = net();
    const id = sim.findDevice('R1')!.id;
    const a = await seat(sim, 'R1', { enable: true });
    const b = await seat(sim, 'R1', { enable: true });
    await a.run('conf t', 'interface g0/1', 'description typed in session A');
    expect(await b.run('show running-config interface g0/1')).toContain(' description typed in session A\n');
    sim.configure(id, (cfg) => void (cfg.interfaces.find((i) => i.name === 'GigabitEthernet0/1')!.description = 'set by the GUI'));
    expect(await a.run('do show running-config interface g0/1')).toContain(' description set by the GUI\n');
    // a console whose password is removed elsewhere while it waits lets the next RETURN in
    sim.configure(id, (cfg) => void (cfg.ios!.lineConsole = { login: 'password', password: 'x', transportInput: [] }));
    const c = await seat(sim, 'R1');
    expect(c.prompt()).toBe('');
    sim.configure(id, (cfg) => void (cfg.ios!.lineConsole.login = 'none'));
    await c.run('');
    expect(c.prompt()).toBe('R1>');
  });
});

describe('enable', () => {
  it('needs no password on the console when none is set', async () => {
    const r1 = await seat(net(), 'R1');
    expect(await r1.run('enable')).toBe('');
    expect(r1.prompt()).toBe('R1#');
  });

  it('asks for the enable secret (masked) and gives up after three attempts', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.enableSecret = 'class';
      c.ios!.enablePassword = 'old';
    });
    const r1 = await seat(sim, 'R1');
    r1.io.answers.push('x', 'old', 'y');
    expect(await r1.run('enable')).toBe('Password: \nPassword: \nPassword: \n% Bad secrets\n\n');
    expect(r1.prompt()).toBe('R1>');
    expect(r1.io.prompts.every((p) => p.mask && p.prompt === 'Password: ')).toBe(true);
    r1.io.answers.push('nope', 'class');
    expect(await r1.run('enable')).toBe('Password: \nPassword: \n');
    expect(r1.prompt()).toBe('R1#');
  });

  it('falls back to the enable password and reports "% Bad passwords"', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.enablePassword = 'cisco'));
    const r1 = await seat(sim, 'R1');
    r1.io.answers.push('a', 'b', 'c');
    expect(await r1.run('enable')).toContain('% Bad passwords\n');
    r1.io.answers.push('cisco');
    await r1.run('enable');
    expect(r1.prompt()).toBe('R1#');
  });
});

describe('console login', () => {
  it('opens straight into user EXEC by default, with the banner', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.bannerMotd = 'Authorized access only'));
    const r1 = await seat(sim, 'R1');
    expect(r1.session.getBanner!()).toBe('\nR1 con0 is now available\n\n\nPress RETURN to get started.\n\nAuthorized access only');
    expect(r1.prompt()).toBe('R1>');
  });

  it('asks for the line password after RETURN, masked, three attempts', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.lineConsole = { login: 'password', password: 'conpass', transportInput: [] };
      c.ios!.bannerMotd = 'Authorized access only';
    });
    const r1 = await seat(sim, 'R1');
    expect(r1.session.getBanner!()).toBe('\nR1 con0 is now available\n\n\nPress RETURN to get started.\n');
    expect(r1.prompt()).toBe('');
    r1.io.answers.push('bad', 'conpass');
    expect(await r1.run('')).toBe('Authorized access only\n\nUser Access Verification\n\nPassword: \nPassword: \n');
    expect(r1.io.prompts).toEqual([
      { prompt: 'Password: ', mask: true },
      { prompt: 'Password: ', mask: true },
    ]);
    expect(r1.prompt()).toBe('R1>');
    // logout goes back to the idle console
    expect(await r1.run('exit')).toBe('\nR1 con0 is now available\n\n\nPress RETURN to get started.\n\n');
    expect(r1.prompt()).toBe('');
    r1.io.answers.push('1', '2', '3');
    expect(await r1.run('')).toContain('Password: \nPassword: \nPassword: \n% Bad passwords\n');
    expect(r1.prompt()).toBe('');
  });

  it('does not ask when login is set but the console has no password', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.lineConsole.login = 'password'));
    expect((await seat(sim, 'R1')).prompt()).toBe('R1>');
  });

  it('checks local users with "login local" and honours their privilege level', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.lineConsole.login = 'local';
      c.ios!.users.push({ username: 'admin', secret: 'S3cret', privilege: 15 }, { username: 'oper', secret: 'oper1', privilege: 1 });
    });
    const r1 = await seat(sim, 'R1');
    r1.io.answers.push('admin', 'wrong', 'ghost', 'x', 'admin', 'S3cret');
    expect(await r1.run('')).toBe('\nUser Access Verification\n\nUsername: admin\nPassword: \n% Login invalid\n\nUsername: ghost\nPassword: \n% Login invalid\n\nUsername: admin\nPassword: \n');
    expect(r1.prompt()).toBe('R1#');
    expect(r1.io.prompts.map((p) => p.mask)).toEqual([false, true, false, true, false, true]);
    await r1.run('exit');
    r1.io.answers.push('oper', 'oper1');
    await r1.run('');
    expect(r1.prompt()).toBe('R1>');
    expect(await r1.run('show users')).toContain('*  0 con 0     oper       idle                 00:00:00');
  });
});

describe('vty login', () => {
  it('refuses the line when login is on and no password is set', async () => {
    const r1 = await seat(net(), 'R1', { via: 'vty' });
    expect(r1.session.getBanner!()).toBe('\nPassword required, but none set');
    expect(r1.session.closed).toBe(true);
    expect(r1.prompt()).toBe('');
  });

  it('asks for the vty password: the prompt is the question, retries go through readLine masked', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.lineVty.password = 'vtypass'));
    const r1 = await seat(sim, 'R1', { via: 'vty', from: '192.168.1.50' });
    expect(r1.session.getBanner!()).toBe('\nUser Access Verification\n');
    expect(r1.prompt()).toBe('Password: ');
    r1.io.answers.push('vtypass');
    expect(await r1.run('nope')).toBe('Password: \n');
    expect(r1.io.prompts).toEqual([{ prompt: 'Password: ', mask: true }]);
    expect(r1.prompt()).toBe('R1>');
    expect(r1.session.closed).toBe(false);
    // no enable password: remote users cannot become privileged
    expect(await r1.run('enable')).toBe('% No password set\n');
    expect(await r1.run('show users')).toContain('*  2 vty 0                idle                 00:00:00   192.168.1.50');
    await r1.run('exit');
    expect(r1.session.closed).toBe(true);
  });

  it('closes the connection after three bad passwords', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.lineVty.password = 'vtypass'));
    const r1 = await seat(sim, 'R1', { via: 'vty' });
    r1.io.answers.push('b', 'c');
    expect(await r1.run('a')).toBe('Password: \nPassword: \n% Bad passwords\n');
    expect(r1.session.closed).toBe(true);
  });

  it('asks for user and password with login local, or only the password when the client gave the user', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.lineVty.login = 'local';
      c.ios!.users.push({ username: 'admin', secret: 'S3cret', privilege: 15 });
    });
    const telnet = await seat(sim, 'R1', { via: 'vty' });
    expect(telnet.prompt()).toBe('Username: ');
    telnet.io.answers.push('S3cret');
    expect(await telnet.run('admin')).toBe('Password: \n');
    expect(telnet.prompt()).toBe('R1#');
    const ssh = await seat(sim, 'R1', { via: 'vty', user: 'admin', from: '10.0.0.9' });
    expect(ssh.prompt()).toBe('Password: ');
    await ssh.run('S3cret');
    expect(ssh.prompt()).toBe('R1#');
    // two remote lines in use, each on its own vty
    expect(await ssh.run('show users')).toBe(
      [
        '    Line       User       Host(s)              Idle       Location',
        '   2 vty 0     admin      idle                 00:00:00',
        '*  3 vty 1     admin      idle                 00:00:00   10.0.0.9',
        '',
        '  Interface    User               Mode         Idle     Peer Address',
        '',
      ].join('\n'),
    );
    const bad = await seat(sim, 'R1', { via: 'vty', user: 'admin' });
    bad.io.answers.push('2', '3');
    expect(await bad.run('1')).toBe('% Login invalid\n\nPassword: \n% Login invalid\n\nPassword: \n% Login invalid\n\n');
    expect(bad.session.closed).toBe(true);
  });

  it('gives an EXEC prompt at once with "no login"', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.lineVty.login = 'none'));
    const r1 = await seat(sim, 'R1', { via: 'vty' });
    expect(r1.prompt()).toBe('R1>');
  });

  it('is what createConsoleSession hands to remote clients', () => {
    const sim = net();
    const session = createConsoleSession(sim, sim.findDevice('R1')!.id, { via: 'vty', user: 'x', from: '1.1.1.1' })!;
    expect(session.closed).toBe(true);
    expect(session.getBanner!()).toContain('Password required, but none set');
  });
});

describe('power', () => {
  it('says the device is off and accepts nothing until power returns', async () => {
    const sim = net();
    const id = sim.findDevice('R1')!.id;
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'hostname EDGE');
    sim.setPower(id, false);
    expect(r1.prompt()).toBe('');
    expect(await r1.run('show version')).toBe(`${POWERED_OFF_NOTICE}\n`);
    expect(r1.session.contextHelp!('show ')).toBeNull();
    expect(r1.session.complete!('sh')).toEqual({ candidates: [] });
    r1.io.take();
    sim.setPower(id, true);
    await flushMicrotasks();
    const boot = r1.io.take();
    expect(boot).toContain('System Bootstrap, Version');
    expect(boot).toContain('Press RETURN to get started!');
    // unsaved hostname is gone and the session is back in user EXEC
    expect(r1.prompt()).toBe('R1>');
  });

  it('shows the off notice as the banner of a session opened on a dead device', () => {
    const sim = net();
    const id = sim.findDevice('R1')!.id;
    sim.setPower(id, false);
    expect(createConsoleSession(sim, id)!.getBanner!()).toBe(POWERED_OFF_NOTICE);
  });

  it('drops remote logins when the device loses power', async () => {
    const sim = net();
    sim.configure(sim.findDevice('R1')!.id, (c) => void (c.ios!.lineVty.login = 'none'));
    const r1 = await seat(sim, 'R1', { via: 'vty' });
    sim.setPower(sim.findDevice('R1')!.id, false);
    expect(r1.session.closed).toBe(true);
  });
});

describe('console messages', () => {
  it('prints syslog lines on the console as they happen when idle', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('show clock');
    r1.io.take();
    const link = sim.getLinkAt({ deviceId: sim.findDevice('R1')!.id, port: 'GigabitEthernet0/0' })!.link;
    sim.setLinkFault(link.id, 'cut');
    sim.advance(10);
    const out = r1.io.take();
    expect(out).toMatch(/^\*Mar {2}1 00:00:\d\d\.\d{3}: %LINK-3-UPDOWN: Interface GigabitEthernet0\/0, changed state to down$/m);
    expect(out).toMatch(/%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0\/0, changed state to down$/m);
  });

  it('holds them back while a command is running and prints them when it ends', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    const link = sim.getLinkAt({ deviceId: sim.findDevice('R1')!.id, port: 'GigabitEthernet0/0' })!.link;
    let done = false;
    void r1.session.execute('ping 192.168.1.99 repeat 2', r1.io).then(() => (done = true));
    await flushMicrotasks();
    sim.advance(500);
    sim.setLinkFault(link.id, 'cut');
    sim.advance(100);
    await flushMicrotasks();
    expect(r1.io.output).not.toContain('%LINK-3-UPDOWN');
    for (let i = 0; i < 1000 && !done; i++) {
      sim.advance(100);
      await flushMicrotasks();
    }
    expect(done).toBe(true);
    const out = r1.io.take();
    expect(out.indexOf('Success rate is 0 percent (0/2)')).toBeGreaterThan(0);
    expect(out.indexOf('%LINK-3-UPDOWN')).toBeGreaterThan(out.indexOf('Success rate'));
  });

  it('does not copy them to remote lines unless terminal monitor is on', async () => {
    const sim = net();
    const id = sim.findDevice('R1')!.id;
    sim.configure(id, (c) => {
      c.ios!.lineVty.login = 'none';
      c.ios!.enablePassword = 'en';
    });
    const vty = await seat(sim, 'R1', { via: 'vty', answers: ['en'], enable: true });
    await vty.run('show clock');
    vty.io.take();
    sim.log(id, { severity: 5, facility: 'TEST', mnemonic: 'ONE', message: 'first' });
    expect(vty.io.take()).toBe('');
    await vty.run('terminal monitor');
    sim.log(id, { severity: 5, facility: 'TEST', mnemonic: 'TWO', message: 'second' });
    expect(vty.io.take()).toMatch(/%TEST-5-TWO: second\n$/);
  });
});

describe('a word that is not a command', () => {
  it('is looked up as a host name and fails after the DNS timeout on the virtual clock', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    const before = sim.now;
    expect(await r1.run('shwo')).toBe('Translating "shwo"...domain server (255.255.255.255)\n% Unknown command or computer name, or unable to find computer address\n');
    expect(sim.now - before).toBeGreaterThanOrEqual(9000);
  });

  it('fails at once with no ip domain-lookup', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    await r1.run('conf t', 'no ip domain-lookup', 'end');
    expect(ios(sim, 'R1').domainLookup).toBe(false);
    const before = sim.now;
    expect(await r1.run('shwo')).toBe('Translating "shwo"\n% Unknown command or computer name, or unable to find computer address\n');
    expect(sim.now - before).toBeLessThan(100);
  });

  it('can be interrupted with Ctrl+C', async () => {
    const sim = net();
    const r1 = await seat(sim, 'R1', { enable: true });
    let done = false;
    void r1.session.execute('shwo', r1.io).then(() => (done = true));
    await flushMicrotasks();
    sim.advance(500);
    r1.session.interrupt!();
    await flushMicrotasks();
    sim.advance(10);
    await flushMicrotasks();
    expect(done).toBe(true);
    expect(sim.now).toBeLessThan(9000 + 5000);
  });

  it('only applies to a single word', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    expect(await r1.run('shwo version')).toBe(invalidAt('R1#', 2));
  });
});

describe('session bookkeeping', () => {
  it('keeps the last ten EXEC commands in show history', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    await r1.run('show clock', 'conf t', 'hostname X', 'end');
    expect(await r1.run('show history')).toBe('  enable\n  show clock\n  conf t\n  show history\n');
  });

  it('accepts terminal length and stores it on the line', async () => {
    const r1 = await seat(net(), 'R1', { enable: true });
    expect(await r1.run('terminal length 0', 'terminal monitor', 'terminal no monitor')).toBe('');
  });

  it('frees its line when disposed', async () => {
    const sim = net();
    const a = await seat(sim, 'R1', { enable: true });
    a.session.dispose!();
    const b = await seat(sim, 'R1', { enable: true });
    expect((await b.run('show users')).split('\n').filter((l) => / con 0/.test(l))).toHaveLength(1);
    expect(a.session.closed).toBe(true);
  });

  it('survives running a command through a raw FakeIO helper', async () => {
    const sim = net();
    const session = createConsoleSession(sim, sim.findDevice('SW1')!.id)!;
    const io = new FakeIO();
    expect(await run(sim, session, io, 'enable')).toBe('');
    expect(session.getPrompt()).toBe('SW1#');
  });
});
