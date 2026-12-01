import type { ShellIO, ShellSession } from '@/shell/types';
import { describe, expect, it, vi } from 'vitest';

// A scripted stand-in for the IOS CLI (written by another team): password on vty, no password on the console.
vi.mock('../ios', () => ({
  createIosSession: (_sim: unknown, deviceId: string, options: { via?: string }): ShellSession => {
    let authed = options.via !== 'vty';
    return {
      getPrompt: () => (authed ? 'R1>' : 'Password: '),
      getBanner: () => (options.via === 'vty' ? 'User Access Verification' : 'Press RETURN to get started.'),
      async execute(line: string, io: ShellIO) {
        if (!authed) {
          if (line === 'cisco') authed = true;
          else io.print('% Access denied');
          return;
        }
        if (line.trim() === 'show clock') io.print(`clock of ${deviceId}`);
      },
      interrupt() {},
    };
  },
  applyIosConfig: () => [],
  showRunningConfig: () => '',
  runIosCommand: async () => '',
}));

import { exec, fakeIO, referenceNetwork, sessionOn } from './testkit';

function setup(answers: string[] = []) {
  const sim = referenceNetwork();
  const session = sessionOn(sim, 'PC1');
  const io = fakeIO(answers);
  const run = (line: string) => exec(sim, session, line, io);
  return { sim, session, io, run };
}

describe('ssh to another Linux host', () => {
  it('asks for the host key once, authenticates, proxies the remote shell and returns on exit', async () => {
    const { run, io, session } = setup(['yes', 'admin', 'hostname', 'whoami', 'exit']);
    const out = await run('ssh admin@192.168.1.20');
    expect(out).toMatch(
      /^The authenticity of host '192\.168\.1\.20 \(192\.168\.1\.20\)' can't be established\.\nED25519 key fingerprint is SHA256:[A-Za-z0-9+/]{43}\.\nThis key is not known by any other names\nWarning: Permanently added '192\.168\.1\.20' \(ED25519\) to the list of known hosts\.\nWelcome to Ubuntu 22\.04\.4 LTS/,
    );
    expect(out).toContain('\nSRV1\nadmin\nlogout\nConnection to 192.168.1.20 closed.\n');
    expect(io.prompts).toEqual([
      'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
      "admin@192.168.1.20's password: ",
      'admin@SRV1:~$ ',
      'admin@SRV1:~$ ',
      'admin@SRV1:~$ ',
    ]);
    expect(io.masks).toEqual([false, true, false, false, false]);
    expect(session.getPrompt()).toBe('admin@PC1:~$ ');
  });

  it('does not ask again for a known host and keeps the session state separate', async () => {
    const { run, io } = setup(['yes', 'admin', 'exit']);
    await run('ssh admin@192.168.1.20');
    io.prompts.length = 0;
    io.answers.push('admin', 'exit');
    const again = await run('ssh admin@192.168.1.20');
    expect(again).not.toContain('authenticity');
    expect(io.prompts[0]).toBe("admin@192.168.1.20's password: ");
  });

  it('retries wrong passwords and gives up like OpenSSH', async () => {
    const { run } = setup(['yes', 'a', 'b', 'c']);
    const out = await run('ssh admin@192.168.1.20');
    expect(out).toContain('Permission denied, please try again.\nPermission denied, please try again.\nadmin@192.168.1.20: Permission denied (publickey,password).\n');
    expect(out).not.toContain('Connection to');
    expect(await run('echo $?')).toBe('255\n');
  });

  it('refuses root over ssh (locked account, permitRootLogin off)', async () => {
    const { run } = setup(['yes', 'toor', 'toor', 'toor']);
    expect(await run('ssh root@192.168.1.20')).toContain('root@192.168.1.20: Permission denied (publickey,password).');
  });

  it('reports the real client errors', async () => {
    const { run, sim } = setup(['yes']);
    expect(await run('ssh admin@192.168.1.99')).toBe('ssh: connect to host 192.168.1.99 port 22: No route to host\n');
    expect(await run('echo $?')).toBe('255\n');
    sim.configure(sim.findDevice('SRV1')!.id, (c) => {
      c.services.ssh.enabled = false;
    });
    expect(await run('ssh admin@192.168.1.20')).toBe('ssh: connect to host 192.168.1.20 port 22: Connection refused\n');
    expect(await run('ssh admin@nohost')).toBe('ssh: Could not resolve hostname nohost: Temporary failure in name resolution\n');
    expect(await run('ssh -p 2222 admin@10.0.0.20')).toBe('ssh: connect to host 10.0.0.20 port 2222: Connection refused\n');
    expect(await run('ssh')).toContain('usage: ssh');
  });

  it('can use another port, -o StrictHostKeyChecking=no and a remote command', async () => {
    const { run, sim } = setup(['admin']);
    sim.configure(sim.findDevice('SRV2')!.id, (c) => {
      c.services.ssh.port = 2222;
    });
    const out = await run('ssh -o StrictHostKeyChecking=no -p 2222 admin@10.0.0.20 hostname');
    expect(out).not.toContain('authenticity');
    expect(out).toContain("Warning: Permanently added '[10.0.0.20]:2222'");
    expect(out).toContain('SRV2\n');
    expect(out).toContain('Connection to 10.0.0.20 closed.');
  });

  it('forwards Ctrl+C to the remote command, not to the local shell', async () => {
    const { sim, session, io } = setup(['yes', 'admin', 'ping 10.0.0.1', 'exit']);
    io.reset();
    let done = false;
    const p = session.execute('ssh admin@192.168.1.20', io).then(() => {
      done = true;
    });
    for (let i = 0; i < 60; i++) {
      for (let k = 0; k < 30; k++) await Promise.resolve();
      sim.advance(100);
    }
    // the remote ping is running: Ctrl+C reaches it through the proxy
    session.interrupt?.();
    for (let k = 0; k < 60; k++) await Promise.resolve();
    for (let i = 0; i < 20 && !done; i++) {
      sim.advance(100);
      for (let k = 0; k < 30; k++) await Promise.resolve();
    }
    await p;
    expect(io.text()).toContain('--- 10.0.0.1 ping statistics ---');
    expect(io.text()).toContain('Connection to 192.168.1.20 closed.');
  });

  it('the remote machine hostname and prompt are its own', async () => {
    const { run, io } = setup(['yes', 'admin', 'sudo hostname remote9', 'admin', 'exit', 'exit']);
    await run('ssh admin@192.168.1.20');
    expect(io.prompts).toContain('admin@remote9:~$ ');
  });
});

describe('telnet', () => {
  it('shows the Trying / Connected lines and the real refusals', async () => {
    const { run, sim } = setup();
    expect(await run('telnet 192.168.1.20 80')).toBe('Trying 192.168.1.20...\ntelnet: Unable to connect to remote host: Connection refused\n');
    expect(await run('telnet 192.168.1.99')).toBe('Trying 192.168.1.99...\ntelnet: Unable to connect to remote host: No route to host\n');
    expect(await run('telnet nohost')).toBe('telnet: could not resolve nohost: Temporary failure in name resolution\n');
    sim.configure(sim.findDevice('SRV1')!.id, (c) => {
      c.services.http = { enabled: true, port: 80, pages: {} };
    });
    expect(await run('telnet 192.168.1.20 80')).toBe("Trying 192.168.1.20...\nConnected to 192.168.1.20.\nEscape character is '^]'.\nConnection closed by foreign host.\n");
    expect(await run('telnet 192.168.1.20 22')).toContain('SSH-2.0-OpenSSH_9.6\nProtocol mismatch.\nConnection closed by foreign host.');
  });

  it('opens a login on another Linux host with a telnet service', async () => {
    const { run, sim } = setup(['SRV1x', 'bad', 'admin', 'admin', 'hostname', 'exit']);
    sim.configure(sim.findDevice('SRV1')!.id, (c) => {
      c.services.tcpListeners.push({ name: 'telnet', port: 23, enabled: true });
    });
    const out = await run('telnet 192.168.1.20');
    expect(out).toContain("Trying 192.168.1.20...\nConnected to 192.168.1.20.\nEscape character is '^]'.\nUbuntu 22.04.4 LTS\n");
    expect(out).toContain('Login incorrect');
    expect(out).toContain('Welcome to Ubuntu 22.04.4 LTS');
    expect(out).toContain('SRV1\nlogout\nConnection closed by foreign host.\n');
  });

  it('opens the IOS session of a router on port 23 and returns on exit', async () => {
    const { run, io } = setup(['cisco', 'show clock', 'exit']);
    const out = await run('telnet 192.168.1.1');
    expect(out).toContain("Trying 192.168.1.1...\nConnected to 192.168.1.1.\nEscape character is '^]'.\nUser Access Verification\n");
    expect(out).toMatch(/clock of dev\d+\n/);
    expect(out).toContain('Connection closed by foreign host.');
    expect(io.prompts.slice(-3)).toEqual(['Password: ', 'R1>', 'R1>']);
    expect(io.masks.slice(-3)).toEqual([true, false, false]);
  });

  it('is refused when the router has no telnet transport', async () => {
    const { run, sim } = setup();
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.lineVty.transportInput = [];
    });
    expect(await run('telnet 192.168.1.1')).toBe('Trying 192.168.1.1...\ntelnet: Unable to connect to remote host: Connection refused\n');
  });
});

describe('ssh to an IOS device', () => {
  it('connects once SSH is configured and prompts like ssh does for the password', async () => {
    const { run, sim, io } = setup(['yes', 'cisco', 'show clock', 'exit']);
    expect(await run('ssh admin@192.168.1.1')).toBe('ssh: connect to host 192.168.1.1 port 22: Connection refused\n');
    sim.configure(sim.findDevice('R1')!.id, (c) => {
      c.ios!.cryptoKeyBits = 1024;
      c.ios!.domainName = 'lab.local';
      c.ios!.lineVty.transportInput = ['ssh', 'telnet'];
    });
    const out = await run('ssh admin@192.168.1.1');
    expect(out).toContain("Warning: Permanently added '192.168.1.1' (ED25519) to the list of known hosts.");
    expect(out).toContain('User Access Verification');
    expect(out).toMatch(/clock of dev\d+\n/);
    expect(out).toContain('Connection to 192.168.1.1 closed.');
    expect(io.prompts).toContain("admin@192.168.1.1's password: ");
  });
});

describe('serial console (screen / minicom)', () => {
  it('fails like the real tools without a console cable', async () => {
    const { run } = setup();
    expect(await run('screen /dev/ttyUSB0 9600')).toBe("Cannot open line '/dev/ttyUSB0' for R/W: No such file or directory\n");
    expect(await run('minicom -D /dev/ttyUSB0')).toBe('minicom: cannot open /dev/ttyUSB0: No such file or directory\n');
    expect(await run('screen')).toContain('Usage: screen');
  });

  it('opens the console of the device at the other end of the cable', async () => {
    const { run, sim, io } = setup(['show clock', '~.']);
    const r = sim.connect({ deviceId: sim.findDevice('PC1')!.id, port: 'serial0' }, { deviceId: sim.findDevice('R1')!.id, port: 'console' });
    expect(r.ok).toBe(true);
    const out = await run('screen /dev/ttyUSB0 9600');
    expect(out).toContain('Press RETURN to get started.');
    expect(out).toMatch(/clock of dev\d+\n/);
    expect(out).toContain('[screen is terminating]');
    expect(io.prompts.slice(-2)).toEqual(['R1>', 'R1>']);
    io.answers.push('~.');
    expect(await run('minicom -D /dev/ttyUSB0')).toContain('Press RETURN to get started.');
  });

  it('works toward another Linux host and says so when the other end is off', async () => {
    const sim = referenceNetwork();
    sim.connect({ deviceId: sim.findDevice('PC1')!.id, port: 'serial0' }, { deviceId: sim.findDevice('SRV2')!.id, port: 'serial0' });
    const session = sessionOn(sim, 'PC1');
    const io = fakeIO(['whoami', '~.']);
    const out = await exec(sim, session, 'screen /dev/ttyUSB0', io);
    expect(out).toContain('Welcome to Ubuntu');
    expect(out).toContain('admin\n');
    sim.setPower(sim.findDevice('SRV2')!.id, false);
    io.answers.push('~.');
    expect(await exec(sim, session, 'screen /dev/ttyUSB0', io)).toContain('el equipo del otro extremo está apagado');
  });
});
