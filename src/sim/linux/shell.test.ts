import { describe, expect, it } from 'vitest';
import type { ShellSession } from '@/shell/types';
import { runHostCommand } from './index';
import { exec, fakeIO, referenceNetwork, sessionOn } from './testkit';

async function setup(answers: string[] = []) {
  const sim = referenceNetwork();
  const session = sessionOn(sim, 'PC1');
  const io = fakeIO(answers);
  const run = (line: string) => exec(sim, session, line, io);
  return { sim, session, io, run };
}

describe('session basics', () => {
  it('shows the admin prompt, root prompt and the banner', async () => {
    const { session, run } = await setup(['admin']);
    expect(session.getPrompt()).toBe('admin@PC1:~$ ');
    expect(session.getBanner?.()).toContain('Welcome to Ubuntu 22.04.4 LTS');
    expect(session.getBanner?.()).toContain("Escribe 'help'");
    await run('sudo -i');
    expect(session.getPrompt()).toBe('root@PC1:~# ');
    expect(await run('whoami')).toBe('root\n');
    expect(await run('exit')).toBe('logout\n');
    expect(session.getPrompt()).toBe('admin@PC1:~$ ');
  });

  it('follows hostname changes in the prompt', async () => {
    const { session, run } = await setup(['admin']);
    await run('sudo hostnamectl set-hostname web01');
    expect(session.getPrompt()).toBe('admin@web01:~$ ');
    expect(await run('hostname')).toBe('web01\n');
  });

  it('prints the real bash message for unknown commands', async () => {
    const { run } = await setup();
    expect(await run('foo --bar')).toBe('bash: foo: command not found\n');
    expect(await run('echo $?')).toBe('127\n');
    expect(await run('/usr/bin/nothing')).toBe('bash: /usr/bin/nothing: No such file or directory\n');
  });

  it('console logout leads to a login prompt that authenticates', async () => {
    const { session, run, io } = await setup(['wrong', 'admin']);
    expect(await run('exit')).toBe('logout\n');
    expect(session.getPrompt()).toBe('PC1 login: ');
    io.answers.push('wrong');
    expect(await run('admin')).toBe('Login incorrect\n');
    expect(session.getPrompt()).toBe('PC1 login: ');
    io.answers.push('admin');
    expect(await run('admin')).toContain('Welcome to Ubuntu');
    expect(session.getPrompt()).toBe('admin@PC1:~$ ');
    expect(io.masks.at(-1)).toBe(true);
  });
});

describe('shell language', () => {
  it('handles quotes, escapes and variables', async () => {
    const { run } = await setup();
    expect(await run('echo "a   b" \'c  d\' e\\ f')).toBe('a   b c  d e f\n');
    expect(await run('export TARGET=10.0.0.1')).toBe('');
    expect(await run('echo $TARGET ${TARGET} "$TARGET" \'$TARGET\'')).toBe('10.0.0.1 10.0.0.1 10.0.0.1 $TARGET\n');
    expect(await run('echo ${NOPE:-fallback} [$NOPE]')).toBe('fallback []\n');
    expect(await run('echo $USER@$HOSTNAME $HOME')).toBe('admin@PC1 /home/admin\n');
    expect(await run('echo ~ ~/x')).toBe('/home/admin /home/admin/x\n');
  });

  it('keeps unexported variables local but exports on request', async () => {
    const { run } = await setup();
    await run('X=1');
    expect(await run('echo $X')).toBe('1\n');
    expect(await run('printenv X')).toBe('');
    await run('export X');
    expect(await run('printenv X')).toBe('1\n');
    expect(await run('FOO=bar printenv FOO')).toBe('bar\n');
    expect(await run('echo [$FOO]')).toBe('[]\n');
    expect(await run('unset X; echo [$X]')).toBe('[]\n');
  });

  it('tracks $? and honours ; && ||', async () => {
    const { run } = await setup();
    expect(await run('false; echo $?')).toBe('1\n');
    expect(await run('true && echo yes')).toBe('yes\n');
    expect(await run('false && echo no')).toBe('');
    expect(await run('false || echo fallback')).toBe('fallback\n');
    expect(await run('false && echo a || echo b')).toBe('b\n');
    expect(await run('true || echo a && echo b')).toBe('b\n');
    expect(await run('echo one; echo two')).toBe('one\ntwo\n');
  });

  it('pipes stdout text into the next command', async () => {
    const { run } = await setup();
    expect(await run('echo -e "alpha\\nbeta\\ngamma" | grep a')).toBe('alpha\nbeta\ngamma\n');
    expect(await run('echo -e "alpha\\nbeta\\ngamma" | grep -c a')).toBe('3\n');
    expect(await run('echo -e "a\\nb\\nc\\nd" | head -n 2')).toBe('a\nb\n');
    expect(await run('echo -e "a\\nb\\nc\\nd" | tail -n 2')).toBe('c\nd\n');
    expect(await run('echo -e "a\\nb\\nc" | wc -l')).toBe('3\n');
    expect(await run('echo -e "a\\nb\\nc" | grep -v b | wc -l')).toBe('2\n');
    expect(await run('echo hello | grep -q hello && echo found')).toBe('found\n');
  });

  it('supports grep options after a pipe', async () => {
    const { run } = await setup();
    expect(await run('echo -e "Foo\\nbar" | grep -i foo')).toBe('Foo\n');
    expect(await run('echo -e "Foo\\nbar" | grep -n bar')).toBe('2:bar\n');
    expect(await run('echo -e "ab12\\ncd" | grep -o "[0-9]*"')).toBe('12\n');
    expect(await run('echo x | grep zzz; echo $?')).toBe('1\n');
  });

  it('expands command substitution', async () => {
    const { run } = await setup();
    expect(await run('echo host=$(hostname)')).toBe('host=PC1\n');
    expect(await run('echo "n: $(echo a b | wc -w)"')).toBe('n: 2\n');
    expect(await run('echo `whoami`')).toBe('admin\n');
    expect(await run('ping -c 1 $(echo 192.168.1.1) | grep -c "1 received"')).toBe('1\n');
  });

  it('discards output sent to /dev/null and merges 2>&1', async () => {
    const { run } = await setup();
    expect(await run('echo hi > /dev/null')).toBe('');
    expect(await run('foo 2>/dev/null; echo $?')).toBe('127\n');
    expect(await run('foo 2>&1 | grep -c "command not found"')).toBe('1\n');
  });

  it('explains that redirections to files arrive with the filesystem', async () => {
    const { run } = await setup();
    expect(await run('echo hi > out.txt')).toContain('redirección a archivos no disponible todavía');
    expect(await run('echo $?')).toBe('1\n');
  });

  it('reports syntax errors like bash', async () => {
    const { run } = await setup();
    expect(await run('echo "abc')).toBe("bash: unexpected EOF while looking for matching `\"'\n");
    expect(await run('| echo')).toBe("bash: syntax error near unexpected token `|'\n");
    expect(await run('echo $?')).toBe('2\n');
  });
});

describe('history', () => {
  it('records commands per user and repeats them with !! and !n', async () => {
    const { run, sim } = await setup(['admin']);
    await run('echo one');
    await run('echo two');
    expect(await run('history')).toBe('    1  echo one\n    2  echo two\n    3  history\n');
    expect(await run('!!')).toContain('    1  echo one');
    expect(await run('!1')).toBe('echo one\none\n');
    expect(await run('history 2')).toMatch(/echo one\n.*history 2\n$/);
    await run('whoami');
    expect(await run('sudo !!')).toBe('sudo whoami\nroot\n');
    const os = sim.findDevice('PC1')!.config.os as { history: Record<string, string[]> };
    expect(os.history.admin).toContain('echo one');
    await run('history -c');
    expect(await run('history')).toBe('    1  history\n');
    expect(await run('!zzz')).toBe('bash: !zzz: event not found\n');
  });

  it('does not record lines that start with a space', async () => {
    const { run } = await setup();
    await run(' secret');
    expect(await run('history')).toBe('    1  history\n');
  });
});

describe('sudo', () => {
  it('asks for the password once, masked, then remembers it', async () => {
    const { run, io, sim } = await setup(['admin']);
    expect(await run('sudo whoami')).toBe('root\n');
    expect(io.prompts).toEqual(['[sudo] password for admin: ']);
    expect(io.masks).toEqual([true]);
    io.prompts.length = 0;
    expect(await run('sudo whoami')).toBe('root\n');
    expect(io.prompts).toEqual([]);
    sim.advance(16 * 60_000);
    io.answers.push('admin');
    expect(await run('sudo whoami')).toBe('root\n');
    expect(io.prompts).toEqual(['[sudo] password for admin: ']);
  });

  it('retries wrong passwords and gives up after three', async () => {
    const { run } = await setup(['nope', 'admin']);
    expect(await run('sudo id -u')).toBe('Sorry, try again.\n0\n');
    const second = await setup(['a', 'b', 'c']);
    expect(await second.run('sudo id')).toBe('Sorry, try again.\nSorry, try again.\nsudo: 3 incorrect password attempts\n');
    expect(await second.run('echo $?')).toBe('1\n');
  });

  it('sudo -k forgets the password and -n refuses to ask', async () => {
    const { run } = await setup(['admin']);
    await run('sudo true');
    await run('sudo -k');
    expect(await run('sudo -n true')).toBe('sudo: a password is required\n');
  });

  it('rejects users outside the sudo group and unknown commands', async () => {
    const { run, sim } = await setup(['admin']);
    expect(await run('sudo nothing')).toBe('sudo: nothing: command not found\n');
    sim.configure(sim.findDevice('PC1')!.id, (c) => {
      (c.os as { users: { name: string; groups: string[] }[] }).users.find((u) => u.name === 'admin')!.groups = [];
    });
    expect(await run('sudo true')).toBe('admin is not in the sudoers file.  This incident will be reported.\n');
  });

  it('shows usage and -l', async () => {
    const { run } = await setup(['admin']);
    expect(await run('sudo')).toContain('usage: sudo -h | -K | -k | -V');
    expect(await run('sudo -l')).toContain('(ALL : ALL) ALL');
  });

  it('su requires the target password and root is locked by default', async () => {
    const { run, session } = await setup(['whatever', 'admin']);
    expect(await run('su')).toBe('su: Authentication failure\n');
    expect(await run('sudo -i')).toBe('');
    expect(session.getPrompt()).toBe('root@PC1:~# ');
    expect(await run('su - admin')).toBe('');
    expect(session.getPrompt()).toBe('admin@PC1:~$ ');
    expect(await run('exit')).toBe('logout\n');
    expect(session.getPrompt()).toBe('root@PC1:~# ');
  });

  it('a nested command keeps working as root only for its own run', async () => {
    const { run } = await setup(['admin']);
    expect(await run('sudo whoami; whoami')).toBe('root\nadmin\n');
    expect(await run('sudo sh -c true; echo $?')).toContain('sudo: sh: command not found');
  });
});

describe('help and man', () => {
  it('lists commands in Spanish and documents each with --help', async () => {
    const { run, io } = await setup();
    const overview = await run('help');
    expect(overview).toContain('Red:');
    expect(overview).toMatch(/ping\s+comprueba la conectividad/);
    expect(overview).toContain('ufw');
    const h = await run('ping --help');
    expect(h).toContain('Uso: ping');
    expect(h).toContain('Destination Host Unreachable');
    expect(await run('help ip')).toContain('Uso: ip');
    await run('man traceroute');
    expect(io.editors.at(-1)?.title).toBe('man traceroute');
    expect(io.editors.at(-1)?.content).toContain('NOMBRE');
    expect(await run('man nothing')).toBe('No manual entry for nothing\n');
    expect(await run('man')).toContain('What manual page do you want?');
  });

  it('every registered command documents itself', async () => {
    const { listCommands } = await import('./registry');
    await setup();
    for (const c of listCommands({ includeHidden: true })) {
      expect(c.summary.length, c.name).toBeGreaterThan(5);
      expect(c.usage, c.name).toBeTruthy();
      expect(c.help.length, c.name).toBeGreaterThan(5);
    }
  });
});

describe('completion', () => {
  it('completes command names', async () => {
    const { session } = await setup();
    expect(session.complete?.('tracer')).toEqual({ line: 'traceroute ', candidates: ['traceroute'] });
    expect(session.complete?.('trace')).toEqual({ candidates: ['tracepath', 'traceroute'] });
    const many = session.complete?.('s');
    expect(many?.candidates).toEqual(expect.arrayContaining(['ssh', 'ss', 'sudo', 'sysctl']));
    expect(session.complete?.('zzz')).toEqual({ candidates: [] });
  });

  it('completes interface names, subcommands and known hosts', async () => {
    const { session, sim } = await setup();
    expect(session.complete?.('ip addr show dev e')?.line).toBe('ip addr show dev eth0 ');
    expect(session.complete?.('ip ro')?.line).toBe('ip route ');
    expect(session.complete?.('ip a')?.candidates).toContain('addr');
    sim.configure(sim.findDevice('PC1')!.id, (c) => {
      c.hosts.push({ name: 'intranet', address: '10.0.0.20' });
    });
    expect(session.complete?.('ping intr')?.line).toBe('ping intranet ');
    expect(session.complete?.('sudo ufw st')?.line).toBe('sudo ufw status ');
    expect(session.complete?.('echo hi | gre')?.line).toBe('echo hi | grep ');
  });
});

describe('runHostCommand', () => {
  it('runs as root, captures output and exit code', async () => {
    const sim = referenceNetwork();
    const id = sim.findDevice('PC1')!.id;
    expect(await runHostCommand(sim, id, 'whoami')).toEqual({ output: 'root\n', exitCode: 0 });
    const r = await runHostCommand(sim, id, 'ip -br -4 addr');
    expect(r.output).toBe('lo               UNKNOWN        127.0.0.1/8 \neth0             UP             192.168.1.10/24 \n');
    expect((await runHostCommand(sim, id, 'foo')).exitCode).toBe(127);
    expect(await runHostCommand(sim, id, 'sysctl -w net.ipv4.ip_forward=1')).toEqual({ output: 'net.ipv4.ip_forward = 1\n', exitCode: 0 });
    expect(sim.findDevice('PC1')!.config.ipRouting).toBe(true);
  });

  it('does not touch the history and can drive the clock itself', async () => {
    const sim = referenceNetwork();
    const id = sim.findDevice('PC1')!.id;
    await runHostCommand(sim, id, 'echo x');
    expect((sim.findDevice('PC1')!.config.os as { history?: unknown } | undefined)?.history ?? {}).toEqual({});
    const ping = await runHostCommand(sim, id, 'ping -c 2 192.168.1.1', { driveClock: true });
    expect(ping.exitCode).toBe(0);
    expect(ping.output).toContain('2 packets transmitted, 2 received');
  });
});

describe('OS state', () => {
  it('is plain JSON that survives serialize / load and fork', async () => {
    const { sim, run } = await setup(['admin']);
    const device = sim.findDevice('PC1')!;
    await run('sudo hostnamectl set-hostname lab');
    await run('echo remembered');
    const os = device.config.os as { version: number; users: { name: string }[] };
    expect(os.version).toBe(1);
    expect(os.users.map((u) => u.name)).toEqual(['root', 'admin']);
    expect(JSON.parse(JSON.stringify(os))).toEqual(os);
    const copy = sim.fork();
    const forked = await runHostCommand(copy, device.id, 'history');
    expect(forked.output).toBe('');
    const { loadSimulator } = await import('../core');
    const loaded = loadSimulator(JSON.parse(JSON.stringify(sim.serialize())));
    const s2 = sessionOn(loaded, 'lab') as ShellSession;
    expect(s2.getPrompt()).toBe('admin@lab:~$ ');
    const io2 = fakeIO();
    expect(await exec(loaded, s2, 'history', io2)).toContain('echo remembered');
  });

  it('keeps network configuration out of the OS state', async () => {
    const { sim } = await setup();
    const os = JSON.stringify(sim.findDevice('PC1')!.config.os ?? {});
    expect(os).not.toContain('192.168.1.10');
  });
});
