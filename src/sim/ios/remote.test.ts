import { describe, expect, it } from 'vitest';
import type { Simulator } from '@/sim';
import { exec as linuxExec, fakeIO as linuxIO, sessionOn } from '../linux/testkit';
import { campusNetwork, flushMicrotasks, seat, type Seat } from './testkit';

/**
 * The campus network with remote access set up the way a student would:
 *  - R2: telnet with a line password, enable secret;
 *  - SW1: management SVI in VLAN 10, local user, SSH only;
 *  - R1: both, with local users (admin is privilege 15).
 */
async function managed(): Promise<Simulator> {
  const sim = campusNetwork();
  const r2 = await seat(sim, 'R2', { enable: true });
  await r2.run('conf t', 'enable secret class', 'banner motd #R2: authorized access only#', 'line vty 0 4', 'password vtypass', 'login', 'end');
  const sw = await seat(sim, 'SW1', { enable: true, answers: [] });
  sw.io.answers.push('1024');
  await sw.run('conf t', 'interface vlan 10', 'ip address 192.168.10.2 255.255.255.0', 'no shutdown', 'exit', 'ip default-gateway 192.168.10.1', 'ip domain-name lab.local', 'crypto key generate rsa', 'ip ssh version 2', 'username admin privilege 15 secret S3cret', 'line vty 0 15', 'login local', 'transport input ssh', 'end');
  const r1 = await seat(sim, 'R1', { enable: true });
  r1.io.answers.push('1024');
  await r1.run('conf t', 'ip domain-name lab.local', 'crypto key generate rsa', 'username admin privilege 15 secret S3cret', 'username oper secret oper1', 'enable secret class', 'line vty 0 4', 'login local', 'transport input all', 'end');
  for (const s of [r2, sw, r1]) s.session.dispose!();
  sim.advance(5000);
  return sim;
}

/** Privileged EXEC on R1 of the managed network (its enable secret is "class"), with a clean prompt record. */
async function atR1(sim: Simulator): Promise<Seat> {
  const r1 = await seat(sim, 'R1', { enable: true, answers: ['class'] });
  r1.io.prompts.length = 0;
  r1.io.take();
  return r1;
}

describe('telnet from a router', () => {
  it('logs in to another router, works there and comes back on exit', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('vtypass');
    expect(await r1.run('telnet 10.0.0.2')).toBe('Trying 10.0.0.2 ... Open\nR2: authorized access only\n\nUser Access Verification\n\nPassword: \n');
    expect(r1.io.prompts).toEqual([{ prompt: 'Password: ', mask: true }]);
    expect(r1.prompt()).toBe('R2>');
    r1.io.answers.push('class');
    expect(await r1.run('enable')).toBe('Password: \n');
    expect(r1.prompt()).toBe('R2#');
    // commands, help and completion are the remote device's
    expect(await r1.run('show ip interface brief | include 172')).toBe('GigabitEthernet0/0         172.16.0.1      YES NVRAM  up                    up\n');
    expect(r1.session.contextHelp!('show ip ro')).toBe('route');
    expect(r1.session.complete!('sh ip ro')).toEqual({ line: 'sh ip route ', candidates: [] });
    expect(await r1.run('show users')).toBe(
      '    Line       User       Host(s)              Idle       Location\n*  2 vty 0                idle                 00:00:00   10.0.0.1\n\n  Interface    User               Mode         Idle     Peer Address\n',
    );
    await r1.run('conf t', 'hostname CORE');
    expect(r1.prompt()).toBe('CORE(config)#');
    expect(sim.findDevice('CORE')).toBeDefined();
    await r1.run('end');
    expect(await r1.run('exit')).toBe('\n[Connection to 10.0.0.2 closed by foreign host]\n');
    expect(r1.prompt()).toBe('R1#');
    expect(await r1.run('show clock')).toMatch(/UTC/);
  });

  it('prints the real refusals', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    // SW1 only accepts SSH
    expect(await r1.run('telnet 192.168.10.2')).toBe('Trying 192.168.10.2 ... \n% Connection refused by remote host\n\n');
    // nobody has that address on the connected network
    expect(await r1.run('telnet 172.16.0.77')).toBe('Trying 172.16.0.77 ... \n% Destination unreachable; gateway or host down\n\n');
    // no route at all
    expect(await r1.run('telnet 8.8.8.8')).toBe('Trying 8.8.8.8 ... \n% Destination unreachable; gateway or host down\n\n');
    // three wrong passwords
    r1.io.answers.push('a', 'b', 'c');
    expect(await r1.run('telnet 10.0.0.2')).toBe(
      'Trying 10.0.0.2 ... Open\nR2: authorized access only\n\nUser Access Verification\n\nPassword: \nPassword: \nPassword: \n% Bad passwords\n\n[Connection to 10.0.0.2 closed by foreign host]\n',
    );
    expect(r1.prompt()).toBe('R1#');
  });

  it('times out when the answer never comes back', async () => {
    const sim = await managed();
    // SRV1 cannot reply (wrong gateway)
    sim.configure(sim.findDevice('SRV1')!.id, (cfg) => void (cfg.defaultGateway = '172.16.0.99'));
    const r1 = await atR1(sim);
    const before = sim.now;
    expect(await r1.run('telnet 172.16.0.10 22')).toBe('Trying 172.16.0.10, 22 ... \n% Connection timed out; remote host not responding\n\n');
    expect(sim.now - before).toBeGreaterThan(3000);
  });

  it('is refused by a line with login and no password, like a factory-default device', async () => {
    const sim = campusNetwork();
    const r1 = await seat(sim, 'R1', { enable: true });
    expect(await r1.run('telnet 10.0.0.2')).toBe('Trying 10.0.0.2 ... Open\n\nPassword required, but none set\n\n[Connection to 10.0.0.2 closed by foreign host]\n');
    expect(r1.prompt()).toBe('R1#');
  });

  it('connects to another port and shows what the service says', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    expect(await r1.run('telnet 172.16.0.10 22')).toBe('Trying 172.16.0.10, 22 ... Open\nSSH-2.0-OpenSSH_9.6\n\n[Connection to 172.16.0.10 closed by foreign host]\n');
    expect(await r1.run('telnet 172.16.0.10 81')).toBe('Trying 172.16.0.10, 81 ... \n% Connection refused by remote host\n\n');
  });

  it('resolves host names and takes a lone host name as a telnet target', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    await r1.run('conf t', 'ip host core 10.0.0.2', 'end');
    r1.io.answers.push('vtypass');
    expect(await r1.run('core')).toBe('Trying core (10.0.0.2) ... Open\nR2: authorized access only\n\nUser Access Verification\n\nPassword: \n');
    expect(r1.prompt()).toBe('R2>');
    expect(await r1.run('logout')).toBe('\n[Connection to core closed by foreign host]\n');
    await r1.run('conf t', 'no ip domain-lookup', 'end');
    expect(await r1.run('telnet nowhere')).toBe('% Bad IP address or host name\n% Unknown command or computer name, or unable to find computer address\n');
  });

  it('drops the session when the remote device loses power', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('vtypass');
    await r1.run('telnet 10.0.0.2');
    expect(r1.prompt()).toBe('R2>');
    r1.io.take();
    sim.setPower(sim.findDevice('R2')!.id, false);
    await flushMicrotasks();
    expect(r1.prompt()).toBe('R1#');
    expect(r1.io.take()).toContain('[Connection to 10.0.0.2 closed by foreign host]');
  });

  it('can be chained: R1 → R2 → R1', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('vtypass');
    await r1.run('telnet 10.0.0.2');
    // back into R1 over its vty lines (login local): the client asks for the user, the line for the password
    r1.io.answers.push('admin', 'S3cret');
    expect(await r1.run('telnet 10.0.0.1')).toBe('Trying 10.0.0.1 ... Open\n\nUser Access Verification\n\nUsername: admin\nPassword: \n');
    expect(r1.io.prompts.slice(-2)).toEqual([
      { prompt: 'Username: ', mask: false },
      { prompt: 'Password: ', mask: true },
    ]);
    expect(r1.prompt()).toBe('R1#');
    expect(await r1.run('show users')).toContain('*  2 vty 0     admin      idle                 00:00:00   10.0.0.2');
    expect(await r1.run('exit')).toBe('\n[Connection to 10.0.0.1 closed by foreign host]\n');
    expect(r1.prompt()).toBe('R2>');
    await r1.run('exit');
    expect(r1.prompt()).toBe('R1#');
  });
});

describe('ssh from a router', () => {
  it('logs in to a switch with a local user', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('S3cret');
    expect(await r1.run('ssh -l admin 192.168.10.2')).toBe('\nUser Access Verification\n\nPassword: \n');
    expect(r1.io.prompts).toEqual([{ prompt: 'Password: ', mask: true }]);
    // privilege 15: straight into privileged EXEC on the switch
    expect(r1.prompt()).toBe('SW1#');
    expect(await r1.run('show vlan brief')).toContain('10   VENTAS                           active    Fa0/1\n');
    expect(await r1.run('show users')).toContain('*  1 vty 0     admin      idle                 00:00:00   192.168.10.1');
    expect(await r1.run('show ip ssh')).toContain('SSH Enabled - version 2.0\n');
    expect(await r1.run('exit')).toBe('\n[Connection to 192.168.10.2 closed by foreign host]\n');
    expect(r1.prompt()).toBe('R1#');
  });

  it('accepts -v 2 and needs a user name', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('S3cret');
    await r1.run('ssh -v 2 -l admin 192.168.10.2');
    expect(r1.prompt()).toBe('SW1#');
    await r1.run('exit');
    expect(await r1.run('ssh 192.168.10.2')).toBe('% No user specified nor available for SSH client\n');
    expect(await r1.run('ssh -l admin')).toBe('% Incomplete command.\n');
  });

  it('rejects wrong credentials and reports closed ports', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('x', 'y', 'z');
    expect(await r1.run('ssh -l admin 192.168.10.2')).toBe(
      '\nUser Access Verification\n\nPassword: \n% Login invalid\n\nPassword: \n% Login invalid\n\nPassword: \n% Login invalid\n\n\n[Connection to 192.168.10.2 closed by foreign host]\n',
    );
    expect(r1.prompt()).toBe('R1#');
    // R2 has no RSA keys: SSH is not listening
    expect(await r1.run('ssh -l admin 10.0.0.2')).toBe('% Connection refused by remote host\n\n');
  });

  it('opens a shell on a Linux server and returns when it ends', async () => {
    const sim = await managed();
    const r1 = await atR1(sim);
    r1.io.answers.push('admin');
    const login = await r1.run('ssh -l admin 172.16.0.10');
    expect(r1.io.prompts).toEqual([{ prompt: "admin@172.16.0.10's password: ", mask: true }]);
    expect(login).toContain('Welcome to Ubuntu');
    expect(r1.prompt()).toBe('admin@SRV1:~$ ');
    expect(await r1.run('hostname')).toBe('SRV1\n');
    // no IOS-style instant help inside a Linux shell
    expect(r1.session.contextHelp!('ls ')).toBeNull();
    expect(await r1.run('exit')).toContain('[Connection to 172.16.0.10 closed by foreign host]\n');
    expect(r1.prompt()).toBe('R1#');
  });
});

describe('remote logins from a Linux PC (real sessions on both sides)', () => {
  it('telnet into a router: user, password, commands, exit', async () => {
    const sim = await managed();
    const pc = sessionOn(sim, 'PC1');
    const io = linuxIO(['admin', 'S3cret', 'show ip interface brief | include 0/1', 'exit']);
    const out = await linuxExec(sim, pc, 'telnet 192.168.10.1', io);
    expect(out).toBe(
      [
        'Trying 192.168.10.1...',
        'Connected to 192.168.10.1.',
        "Escape character is '^]'.",
        '',
        'User Access Verification',
        '',
        'GigabitEthernet0/1         10.0.0.1        YES NVRAM  up                    up',
        'Connection closed by foreign host.',
        '',
      ].join('\n'),
    );
    expect(io.prompts).toEqual(['Username: ', 'Password: ', 'R1#', 'R1#']);
    expect(io.masks).toEqual([false, true, false, false]);
    expect(pc.getPrompt()).toBe('admin@PC1:~$ ');
  });

  it('ssh into a router: host key, password for the given user, user EXEC for an unprivileged account', async () => {
    const sim = await managed();
    const pc = sessionOn(sim, 'PC1');
    const io = linuxIO(['yes', 'oper1', 'show users', 'enable', 'class', 'show privilege', 'exit']);
    const out = await linuxExec(sim, pc, 'ssh oper@192.168.10.1', io);
    expect(io.prompts).toEqual(['Are you sure you want to continue connecting (yes/no/[fingerprint])? ', "oper@192.168.10.1's password: ", 'R1>', 'R1>', 'Password: ', 'R1#', 'R1#']);
    expect(io.masks).toEqual([false, true, false, false, true, false, false]);
    expect(out).toContain('*  2 vty 0     oper       idle                 00:00:00   192.168.10.10\n');
    expect(out).toContain('Current privilege level is 15\n');
    expect(out.endsWith('Connection to 192.168.10.1 closed.\n')).toBe(true);
    expect(pc.getPrompt()).toBe('admin@PC1:~$ ');
    // the vty line was released
    const r1 = await atR1(sim);
    expect(await r1.run('show users')).not.toContain('vty');
  });

  it('ssh with wrong passwords is dropped by the router after three attempts', async () => {
    const sim = await managed();
    const pc = sessionOn(sim, 'PC1');
    const io = linuxIO(['yes', 'bad1', 'bad2', 'bad3']);
    const out = await linuxExec(sim, pc, 'ssh admin@192.168.10.1', io);
    expect(io.prompts.slice(1)).toEqual(["admin@192.168.10.1's password: ", 'Password: ', 'Password: ']);
    expect(io.masks.slice(1)).toEqual([true, true, true]);
    expect(out).toContain('% Login invalid\n');
    expect(out).not.toContain('Connection to 192.168.10.1 closed.');
    expect(await linuxExec(sim, pc, 'echo $?', io)).toBe('255\n');
  });

  it('ssh into a switch through the router and telnet refused where only SSH is allowed', async () => {
    const sim = await managed();
    const pc = sessionOn(sim, 'PC2');
    const io = linuxIO(['yes', 'S3cret', 'show vlan brief', 'exit']);
    const out = await linuxExec(sim, pc, 'ssh admin@192.168.10.2', io);
    expect(io.prompts).toEqual(['Are you sure you want to continue connecting (yes/no/[fingerprint])? ', "admin@192.168.10.2's password: ", 'SW1#', 'SW1#']);
    expect(out).toContain('20   SOPORTE                          active    Fa0/2\n');
    expect(out.endsWith('Connection to 192.168.10.2 closed.\n')).toBe(true);
    expect(await linuxExec(sim, pc, 'telnet 192.168.10.2', linuxIO())).toContain('telnet: Unable to connect to remote host: Connection refused');
  });

  it('telnet to a line without password shows the refusal and closes', async () => {
    const sim = campusNetwork();
    const pc = sessionOn(sim, 'PC1');
    const out = await linuxExec(sim, pc, 'telnet 192.168.10.1', linuxIO());
    expect(out).toBe(['Trying 192.168.10.1...', 'Connected to 192.168.10.1.', "Escape character is '^]'.", '', 'Password required, but none set', 'Connection closed by foreign host.', ''].join('\n'));
  });
});
