import { describe, expect, it } from 'vitest';
import { exec, execInterrupted, fakeIO, referenceNetwork, sessionOn } from './testkit';

function setup(host = 'PC1') {
  const sim = referenceNetwork();
  sim.configure(sim.findDevice(host)!.id, (c) => {
    c.hosts.push({ name: 'srv2', address: '10.0.0.20' });
  });
  const session = sessionOn(sim, host);
  const io = fakeIO(['admin', 'admin']);
  return { sim, session, io, run: (line: string) => exec(sim, session, line, io) };
}

describe('ping', () => {
  it('prints replies as the clock advances and the statistics block', async () => {
    const { sim, session, io } = setup();
    io.reset();
    const done = session.execute('ping -c 3 192.168.1.1', io);
    let finished = false;
    void done.then(() => {
      finished = true;
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(io.text()).toBe('PING 192.168.1.1 (192.168.1.1) 56(84) bytes of data.\n');
    // nothing arrives until the virtual clock moves
    expect(io.text()).not.toContain('icmp_seq');
    sim.advance(100);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(io.text()).toContain('icmp_seq=1 ttl=255');
    expect(io.text()).not.toContain('icmp_seq=2');
    expect(finished).toBe(false);
    sim.advance(1100);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(io.text()).toContain('icmp_seq=2');
    sim.advance(2000);
    await done;
    expect(finished).toBe(true);
    expect(io.text()).toMatch(/--- 192\.168\.1\.1 ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss, time 20\d\dms\nrtt min\/avg\/max\/mdev = /);
  });

  it('routes through the gateway (ttl 63) and shows the name when given one', async () => {
    const { run } = setup();
    expect(await run('ping -c 2 srv2')).toBe(
      [
        'PING srv2 (10.0.0.20) 56(84) bytes of data.',
        '64 bytes from srv2 (10.0.0.20): icmp_seq=1 ttl=63 time=16.0 ms',
        '64 bytes from srv2 (10.0.0.20): icmp_seq=2 ttl=63 time=8.00 ms',
        '',
        '--- srv2 ping statistics ---',
        '2 packets transmitted, 2 received, 0% packet loss, time 1008ms',
        'rtt min/avg/max/mdev = 8.000/12.000/16.000/4.000 ms',
        '',
      ].join('\n'),
    );
    expect(await run('echo $?')).toBe('0\n');
  });

  it('honours -s, -t, -q and -w', async () => {
    const { run } = setup();
    expect(await run('ping -c 1 -s 100 10.0.0.20')).toContain('PING 10.0.0.20 (10.0.0.20) 100(128) bytes of data.\n108 bytes from 10.0.0.20');
    expect(await run('ping -c 1 -t 1 10.0.0.20')).toBe(
      'PING 10.0.0.20 (10.0.0.20) 56(84) bytes of data.\nFrom 192.168.1.1 icmp_seq=1 Time to live exceeded\n\n--- 10.0.0.20 ping statistics ---\n1 packets transmitted, 0 received, +1 errors, 100% packet loss, time 0ms\npipe 1\n',
    );
    expect(await run('ping -q -c 2 10.0.0.1')).not.toContain('bytes from');
    expect(await run('ping -w 2 10.0.0.1')).toContain('2 packets transmitted, 2 received');
  });

  it('prints the real error lines for unreachable hosts and no route', async () => {
    const { run } = setup();
    expect(await run('ping -c 2 10.0.0.99')).toBe(
      [
        'PING 10.0.0.99 (10.0.0.99) 56(84) bytes of data.',
        'From 192.168.1.1 icmp_seq=1 Destination Host Unreachable',
        'From 192.168.1.1 icmp_seq=2 Destination Host Unreachable',
        '',
        '--- 10.0.0.99 ping statistics ---',
        '2 packets transmitted, 0 received, +2 errors, 100% packet loss, time 1000ms',
        'pipe 2',
        '',
      ].join('\n'),
    );
    expect(await run('ping -c 1 192.168.1.250')).toContain('From 192.168.1.10 icmp_seq=1 Destination Host Unreachable');
    expect(await run('ping -c 1 10.9.9.9')).toContain('From 192.168.1.1 icmp_seq=1 Destination Net Unreachable');
    expect(await run('echo $?')).toBe('1\n');
  });

  it('is silent for lost packets, like Linux', async () => {
    const { sim, run } = setup();
    sim.setPower(sim.findDevice('SRV1')!.id, false);
    const out = await run('ping -c 2 -W 1 192.168.1.20');
    expect(out).toContain('From 192.168.1.10 icmp_seq=2 Destination Host Unreachable');
    sim.setPower(sim.findDevice('R1')!.id, false);
    expect(await run('ping -c 1 -W 1 10.0.0.20')).toBe(
      'PING 10.0.0.20 (10.0.0.20) 56(84) bytes of data.\n\n--- 10.0.0.20 ping statistics ---\n1 packets transmitted, 0 received, 100% packet loss, time 0ms\n',
    );
  });

  it('reports resolver and argument errors with exit code 2', async () => {
    const { run } = setup();
    expect(await run('ping -c 1 nohost')).toBe('ping: nohost: Temporary failure in name resolution\n');
    expect(await run('echo $?')).toBe('2\n');
    expect(await run('ping')).toBe('ping: usage error: Destination address required\n');
    expect(await run('ping -c x 10.0.0.1')).toBe("ping: invalid argument: 'x'\n");
    expect(await run('ping -i 0.1 10.0.0.1')).toBe('ping: cannot flood; minimal interval allowed for user is 200ms\n');
    expect(await run('ping -z 10.0.0.1')).toContain("ping: invalid option -- 'z'");
    expect(await run('sudo ping -c 1 -i 0.2 10.0.0.1')).toContain('1 packets transmitted, 1 received');
  });

  it('without -c runs until Ctrl+C and then prints the statistics', async () => {
    const { sim, session, io } = setup();
    const out = await execInterrupted(sim, session, 'ping 10.0.0.20', io, 3200);
    expect(out.match(/icmp_seq=/g)).toHaveLength(4);
    expect(out).toContain('--- 10.0.0.20 ping statistics ---');
    expect(out).toMatch(/4 packets transmitted, 4 received, 0% packet loss, time 3\d\d\dms/);
    expect(out).not.toMatch(/\n\n--- /);
  });

  it('reflects a changed network: the same ping starts failing after a link goes down', async () => {
    const { sim, run } = setup();
    expect(await run('ping -c 1 192.168.1.20')).toContain('1 received');
    sim.configure(sim.findDevice('SRV1')!.id, (c) => {
      c.interfaces[0].shutdown = true;
    });
    // the ARP entry is still cached, so the request leaves the host and nobody answers: silence, as on a real LAN
    expect(await run('ping -c 1 192.168.1.20')).toBe('PING 192.168.1.20 (192.168.1.20) 56(84) bytes of data.\n\n--- 192.168.1.20 ping statistics ---\n1 packets transmitted, 0 received, 100% packet loss, time 0ms\n');
    await run('sudo ip neigh flush all');
    expect(await run('ping -c 2 192.168.1.20')).toContain('Destination Host Unreachable');
  });
});

describe('traceroute and tracepath', () => {
  it('lists every hop with three probe times', async () => {
    const { run } = setup();
    await run('ping -c 1 10.0.0.20');
    expect(await run('traceroute -n 10.0.0.20')).toBe(
      [
        'traceroute to 10.0.0.20 (10.0.0.20), 30 hops max, 60 byte packets',
        ' 1  192.168.1.1  4.00 ms  4.00 ms  4.00 ms',
        ' 2  10.0.0.20  8.00 ms  8.00 ms  8.00 ms',
        '',
      ].join('\n'),
    );
    expect(await run('traceroute srv2')).toContain(' 2  srv2 (10.0.0.20)  8.00 ms');
    expect(await run('traceroute -m 1 10.0.0.20')).toBe('traceroute to 10.0.0.20 (10.0.0.20), 1 hops max, 60 byte packets\n 1  192.168.1.1 (192.168.1.1)  4.00 ms  4.00 ms  4.00 ms\n');
  });

  it('marks silent hops with * and unreachable ones with !H / !N', async () => {
    const { run } = setup();
    const out = await run('traceroute 10.0.0.99');
    expect(out).toContain(' 2  * * *');
    expect(out).toContain('!H');
    expect(await run('traceroute -n 10.9.9.9')).toContain(' 1  192.168.1.1  4.00 ms !N  4.00 ms !N  4.00 ms !N');
  });

  it('reports errors like the real tool', async () => {
    const { run, sim } = setup();
    expect(await run('traceroute nohost')).toBe("nohost: Temporary failure in name resolution\nCannot handle \"host\" cmdline arg `nohost' on position 1 (argc 1)\n");
    sim.configure(sim.findDevice('PC1')!.id, (c) => {
      delete c.defaultGateway;
    });
    expect(await run('traceroute 10.0.0.20')).toContain('connect: Network is unreachable');
    expect(await run('traceroute')).toContain('Usage:');
  });

  it('tracepath shows hops and the resume line', async () => {
    const { run } = setup();
    await run('ping -c 1 10.0.0.20');
    expect(await run('tracepath 10.0.0.20')).toBe(
      [
        ' 1?: [LOCALHOST]                      pmtu 1500',
        ' 1:  192.168.1.1                                4.00ms ',
        ' 2:  10.0.0.20                                  8.00ms  reached',
        '     Resume: pmtu 1500 hops 2 back 2 ',
        '',
      ].join('\n'),
    );
  });
});
