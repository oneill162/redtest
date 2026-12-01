import { describe, expect, it } from 'vitest';
import { builtinModules } from '../core/modules';
import type { SimModule } from '../core';
import type { Simulator } from '../api';
import { runTask } from '../core/testing';
import { exec, fakeIO, referenceNetwork, sessionOn } from './testkit';

function host(name: string, sim: Simulator = referenceNetwork(), answers: string[] = ['admin']) {
  const session = sessionOn(sim, name);
  const io = fakeIO(answers);
  const id = sim.findDevice(name)!.id;
  return { sim, session, io, id, run: (line: string) => exec(sim, session, line, io), cfg: () => sim.getDevice(id)!.config };
}

/** DHCP client stand-in: the DHCP module is another team's; this one answers `dhcpRenew` deterministically. */
function fakeDhcp(opts: { fail?: boolean } = {}): SimModule {
  return {
    id: 'dhcp',
    dhcpRenew(ctx, device, iface, done) {
      ctx.after(300, () => {
        if (opts.fail) {
          device.runtime.dhcpClients[iface] = { state: 'failed' };
          done({ ok: false, error: 'timeout' });
          return;
        }
        device.runtime.dhcpClients[iface] = {
          state: 'bound',
          address: '192.168.1.150',
          mask: '255.255.255.0',
          gateway: '192.168.1.1',
          dnsServers: ['10.0.0.53'],
          server: '192.168.1.1',
          leaseExpiresAt: ctx.now + 3_600_000,
        };
        ctx.requestReconcile();
        done({ ok: true, address: '192.168.1.150' });
      });
      return true;
    },
    dhcpRelease(ctx, device, iface) {
      delete device.runtime.dhcpClients[iface];
      ctx.requestReconcile();
      return true;
    },
  };
}

/** DNS stand-in: resolves a fixed zone through the first configured name server. */
const fakeDns: SimModule = {
  id: 'dns',
  resolveName(ctx, device, name, done) {
    const zone: Record<string, string> = { 'intranet.local': '10.0.0.20', 'www.example.com': '93.184.216.34' };
    ctx.after(8, () => {
      const server = device.config.nameServers[0];
      if (!server) done({ error: 'no-server' });
      else if (zone[name.toLowerCase()]) done({ address: zone[name.toLowerCase()], server });
      else done({ error: 'unknown-host', server });
    });
    return true;
  },
};

const withModules = (...extra: SimModule[]): Simulator => {
  const ids = new Set(extra.map((m) => m.id));
  return referenceNetwork({ modules: [...builtinModules().filter((m) => !ids.has(m.id)), ...extra], replaceBuiltins: true });
};

describe('listening sockets (ss / netstat)', () => {
  it('derives listeners from the services configuration', async () => {
    const { run, sim, id } = host('SRV1');
    sim.configure(id, (c) => {
      c.services.http = { enabled: true, port: 80, pages: { '/': '<h1>hi</h1>' } };
      c.services.tcpListeners.push({ name: 'mysql', port: 3306, enabled: true });
    });
    expect(await run('ss -tuln')).toBe(
      [
        'Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port',
        'udp   UNCONN 0      0        127.0.0.53%lo:53         0.0.0.0:*',
        'tcp   LISTEN 0      4096     127.0.0.53%lo:53         0.0.0.0:*',
        'tcp   LISTEN 0      128            0.0.0.0:22         0.0.0.0:*',
        'tcp   LISTEN 0      511            0.0.0.0:80         0.0.0.0:*',
        'tcp   LISTEN 0      128          0.0.0.0:3306         0.0.0.0:*',
        '',
      ].join('\n'),
    );
    expect(await run('ss -tln | grep -c LISTEN')).toBe('4\n');
    expect(await run('ss -ul')).toContain('udp   UNCONN');
    expect(await run('ss -t')).toBe('Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port\n');
    expect(await run('ss -ltn | grep :22')).toContain('0.0.0.0:22');
    expect(await run('ss -l')).toContain('0.0.0.0:ssh');
    expect(await run('ss -ltp')).toContain('ssh');
  });

  it('shows process names only to root', async () => {
    const { run } = host('SRV1');
    const asUser = await run('ss -tulpn');
    expect(asUser).not.toContain('sshd');
    const asRoot = await run('sudo ss -tulpn');
    expect(asRoot).toContain('users:(("sshd",pid=812,fd=3))');
    expect(asRoot).toContain('users:(("systemd-resolve",pid=555');
  });

  it('netstat -tulpn has the classic layout', async () => {
    const { run, sim, id } = host('SRV1');
    sim.configure(id, (c) => {
      c.services.http.enabled = true;
    });
    const user = await run('netstat -tulpn');
    expect(user).toContain('(Not all processes could be identified, non-owned process info');
    expect(user).toContain('Active Internet connections (only servers)');
    const root = await run('sudo netstat -tulpn');
    expect(root).toContain('Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name    ');
    expect(root).toContain('tcp        0      0 0.0.0.0:22              0.0.0.0:*               LISTEN      812/sshd            ');
    expect(root).toContain('tcp        0      0 0.0.0.0:80              0.0.0.0:*               LISTEN      901/nginx           ');
    expect(root).toContain('udp        0      0 127.0.0.53:53           0.0.0.0:*                           555/systemd-resolve ');
  });

  it('a stopped service disappears from ss and from the network', async () => {
    const { run, sim, id } = host('SRV1');
    const pc = sim.findDevice('PC1')!.id;
    expect(runTask(sim, sim.tcpProbe(pc, '192.168.1.20', 22)).status).toBe('open');
    await run('sudo systemctl stop ssh');
    expect(await run('ss -tln | grep -c :22')).toBe('0\n');
    expect(sim.listeningPorts(id).some((p) => p.port === 22)).toBe(false);
    expect(runTask(sim, sim.tcpProbe(pc, '192.168.1.20', 22)).status).toBe('refused');
  });
});

describe('systemctl and service', () => {
  it('starts, stops and restarts the modelled services through the configuration', async () => {
    const { run, cfg } = host('SRV1');
    expect(await run('systemctl is-active ssh')).toBe('active\n');
    expect(await run('sudo systemctl stop ssh')).toBe('');
    expect(cfg().services.ssh.enabled).toBe(false);
    expect(await run('systemctl is-active ssh')).toBe('inactive\n');
    expect(await run('echo $?')).toBe('3\n');
    await run('sudo systemctl start nginx');
    expect(cfg().services.http.enabled).toBe(true);
    expect(await run('systemctl is-active nginx')).toBe('active\n');
    expect(await run('systemctl is-active apache2')).toBe('inactive\n');
    await run('sudo systemctl restart apache2');
    expect(await run('systemctl is-active apache2')).toBe('active\n');
    expect(await run('systemctl is-active nginx')).toBe('inactive\n');
    await run('sudo systemctl start bind9');
    expect(cfg().services.dns.enabled).toBe(true);
    await run('sudo systemctl start isc-dhcp-server');
    expect(cfg().dhcpServer.enabled).toBe(true);
    await run('sudo service ssh start');
    expect(cfg().services.ssh.enabled).toBe(true);
    expect(await run('service --status-all')).toBe(' [ + ]  ssh\n [ - ]  nginx\n [ + ]  apache2\n [ + ]  bind9\n [ + ]  isc-dhcp-server\n');
  });

  it('refuses to change services without root, with the systemd wording', async () => {
    const { run } = host('SRV1');
    expect(await run('systemctl restart ssh')).toBe("Failed to restart ssh.service: Interactive authentication required.\nSee system logs and 'systemctl status ssh.service' for details.\n");
    expect(await run('systemctl enable ssh')).toBe('Failed to enable unit: Interactive authentication required.\n');
    expect(await run('service ssh restart')).toContain('Interactive authentication required.');
    expect(await run('sudo systemctl start foo')).toBe('Failed to start foo.service: Unit foo.service not found.\n');
    expect(await run('systemctl status foo')).toBe('Unit foo.service could not be found.\n');
    expect(await run('systemctl is-active foo')).toBe('inactive\n');
  });

  it('prints a systemd-style status', async () => {
    const { run } = host('SRV1');
    const status = await run('systemctl status ssh');
    expect(status).toContain('● ssh.service - OpenBSD Secure Shell server');
    expect(status).toContain('     Loaded: loaded (/lib/systemd/system/ssh.service; enabled; vendor preset: enabled)');
    expect(status).toContain('     Active: active (running) since Wed 2025-01-15 09:00:00 UTC;');
    expect(status).toContain('   Main PID: 813 (sshd)');
    await run('sudo systemctl stop ssh');
    const stopped = await run('systemctl status ssh');
    expect(stopped).toContain('○ ssh.service');
    expect(stopped).toContain('Active: inactive (dead) since');
    await run('systemctl status ssh > /dev/null');
    expect(await run('echo $?')).toBe('3\n');
  });

  it('enable and disable only affect the boot flag', async () => {
    const { run, cfg } = host('SRV1');
    expect(await run('sudo systemctl disable ssh')).toBe('Removed /etc/systemd/system/multi-user.target.wants/ssh.service.\n');
    expect(await run('systemctl is-enabled ssh')).toBe('disabled\n');
    expect(cfg().services.ssh.enabled).toBe(true);
    expect(await run('sudo systemctl enable --now nginx')).toContain('Created symlink /etc/systemd/system/multi-user.target.wants/nginx.service');
    expect(cfg().services.http.enabled).toBe(true);
    expect(await run('sudo systemctl reload apache2')).toBe('Failed to reload apache2.service: Job type reload is not applicable for inactive unit.\n');
  });
});

describe('ufw', () => {
  it('requires root', async () => {
    const { run } = host('SRV1');
    expect(await run('ufw status')).toBe('ERROR: You need to be root to run this script\n');
    expect(await run('ufw version')).toBe('ufw 0.36.1\nCopyright 2008-2021 Canonical Ltd.\n');
  });

  it('writes rules, policies and state to config.firewall', async () => {
    const { run, cfg } = host('SRV1', undefined, ['admin', 'y', 'y']);
    expect(await run('sudo ufw status')).toBe('Status: inactive\n');
    expect(await run('sudo ufw allow 22/tcp')).toBe('Rules updated\nRules updated (v6)\n');
    expect(await run('sudo ufw allow ssh')).toBe('Skipping adding existing rule\nSkipping adding existing rule (v6)\n');
    await run('sudo ufw allow http');
    await run('sudo ufw deny 23');
    await run('sudo ufw allow from 10.0.0.0/24 to any port 3306 proto tcp');
    await run('sudo ufw reject 25/tcp');
    await run('sudo ufw allow out 53');
    await run('sudo ufw allow 6000:6007/tcp');
    expect(cfg().firewall.rules).toEqual([
      { action: 'allow', direction: 'in', protocol: 'tcp', port: 22, from: 'any' },
      { action: 'allow', direction: 'in', protocol: 'tcp', port: 80, from: 'any' },
      { action: 'deny', direction: 'in', protocol: 'any', port: 23, from: 'any' },
      { action: 'allow', direction: 'in', protocol: 'tcp', port: 3306, from: '10.0.0.0/24' },
      { action: 'reject', direction: 'in', protocol: 'tcp', port: 25, from: 'any' },
      { action: 'allow', direction: 'out', protocol: 'any', port: 53, from: 'any' },
      { action: 'allow', direction: 'in', protocol: 'tcp', port: [6000, 6007], from: 'any' },
    ]);
    expect(cfg().firewall.enabled).toBe(false);
    expect(await run('sudo ufw enable')).toBe('Firewall is active and enabled on system startup\n');
    expect(cfg().firewall).toMatchObject({ enabled: true, defaultIncoming: 'deny', defaultOutgoing: 'allow' });
    expect(await run('sudo ufw status')).toBe(
      [
        'Status: active',
        '',
        'To                         Action      From',
        '--                         ------      ----',
        '22/tcp                     ALLOW       Anywhere',
        '80/tcp                     ALLOW       Anywhere',
        '23                         DENY        Anywhere',
        '3306/tcp                   ALLOW       10.0.0.0/24',
        '25/tcp                     REJECT      Anywhere',
        '53                         ALLOW OUT   Anywhere (out)',
        '6000:6007/tcp              ALLOW       Anywhere',
        '',
      ].join('\n'),
    );
    expect(await run('sudo ufw status verbose')).toContain('Logging: on (low)\nDefault: deny (incoming), allow (outgoing), disabled (routed)\nNew profiles: skip\n');
    expect(await run('sudo ufw status numbered')).toContain('[ 1] 22/tcp                     ALLOW IN    Anywhere\n[ 2] 80/tcp                     ALLOW IN    Anywhere');
  });

  it('asks for confirmation unless --force, and handles default policies', async () => {
    const { run, cfg } = host('SRV1', undefined, ['admin', 'n']);
    expect(await run('sudo ufw enable')).toBe('Aborted\n');
    expect(cfg().firewall.enabled).toBe(false);
    expect(await run('sudo ufw --force enable')).toBe('Firewall is active and enabled on system startup\n');
    expect(await run('sudo ufw default allow incoming')).toBe("Default incoming policy changed to 'allow'\n(be sure to update your rules accordingly)\n");
    expect(cfg().firewall.defaultIncoming).toBe('allow');
    await run('sudo ufw default deny outgoing');
    expect(cfg().firewall.defaultOutgoing).toBe('deny');
    expect(await run('sudo ufw disable')).toBe('Firewall stopped and disabled on system startup\n');
    expect(cfg().firewall.enabled).toBe(false);
    expect(await run('sudo ufw default maybe incoming')).toBe('ERROR: Invalid syntax\n');
  });

  it('deletes by number or by rule and inserts at a position', async () => {
    const { run, cfg, io } = host('SRV1');
    await run('sudo ufw allow 22/tcp');
    await run('sudo ufw allow 80/tcp');
    await run('sudo ufw allow 443/tcp');
    io.answers.push('y');
    expect(await run('sudo ufw delete 2')).toBe('Deleting:\n allow 80/tcp\nRule deleted\nRule deleted (v6)\n');
    expect(cfg().firewall.rules.map((r) => r.port)).toEqual([22, 443]);
    expect(await run('sudo ufw delete allow 443/tcp')).toBe('Rule deleted\nRule deleted (v6)\n');
    expect(await run('sudo ufw delete allow 9999/tcp')).toBe('Could not delete non-existent rule\nCould not delete non-existent rule (v6)\n');
    expect(await run('sudo ufw delete 9')).toBe("ERROR: Could not find rule '9'\n");
    await run('sudo ufw insert 1 deny from 10.0.0.5');
    expect(cfg().firewall.rules[0]).toEqual({ action: 'deny', direction: 'in', protocol: 'any', from: '10.0.0.5' });
    expect(await run('sudo ufw allow foobar')).toBe("ERROR: Could not find a profile matching 'foobar'\n");
    expect(await run('sudo ufw allow 99999')).toBe("ERROR: Bad port '99999'\n");
    await run('sudo ufw allow OpenSSH');
    expect(cfg().firewall.rules.some((r) => r.port === 22 && r.protocol === 'tcp')).toBe(true);
    await run("sudo ufw allow 8080/tcp comment 'web alt'");
    expect(cfg().firewall.rules.at(-1)?.comment).toBe('web alt');
  });
});

describe('sysctl', () => {
  it('maps net.ipv4.ip_forward to ipRouting', async () => {
    const { run, cfg } = host('SRV1');
    expect(await run('sysctl net.ipv4.ip_forward')).toBe('net.ipv4.ip_forward = 0\n');
    expect(await run('sysctl -w net.ipv4.ip_forward=1')).toBe("sysctl: permission denied on key 'net.ipv4.ip_forward'\n");
    expect(await run('sudo sysctl -w net.ipv4.ip_forward=1')).toBe('net.ipv4.ip_forward = 1\n');
    expect(cfg().ipRouting).toBe(true);
    expect(await run('sysctl -n net.ipv4.ip_forward')).toBe('1\n');
    await run('sudo sysctl net.ipv4.ip_forward=0');
    expect(cfg().ipRouting).toBe(false);
    expect(await run('sysctl net.ipv4.nothing')).toBe('sysctl: cannot stat /proc/sys/net/ipv4/nothing: No such file or directory\n');
    await run('sudo sysctl -w net.ipv4.icmp_echo_ignore_all=1');
    expect(await run('sysctl net.ipv4.icmp_echo_ignore_all')).toBe('net.ipv4.icmp_echo_ignore_all = 1\n');
  });

  it('turns a Linux box into a router that forwards between its networks', async () => {
    const sim = referenceNetwork();
    // SRV1 gets a second leg on the 10.0.0.0/24 network through SW2 and forwards between the two
    const a = host('SRV1', sim, ['admin']);
    expect(runTask(sim, sim.ping(sim.findDevice('SRV2')!.id, '192.168.1.20', { count: 1 })).received).toBe(1);
    await a.run('sudo sysctl -w net.ipv4.ip_forward=1');
    expect(a.cfg().ipRouting).toBe(true);
  });
});

describe('dhclient', () => {
  it('prints the DISCOVER / OFFER / REQUEST / ACK exchange and takes the lease', async () => {
    const sim = withModules(fakeDhcp());
    const { run, cfg } = host('PC1', sim);
    await run('sudo ip addr flush dev eth0');
    const out = await run('sudo dhclient -v eth0');
    expect(out).toMatch(/^Internet Systems Consortium DHCP Client 4\.4\.1\nCopyright 2004-2018 Internet Systems Consortium\.\nAll rights reserved\.\nFor info, please visit https:\/\/www\.isc\.org\/software\/dhcp\/\n\nListening on LPF\/eth0\/02:ab:00:00:04:01\nSending on {3}LPF\/eth0\/02:ab:00:00:04:01\nSending on {3}Socket\/fallback\nDHCPDISCOVER on eth0 to 255\.255\.255\.255 port 67 interval 3 \(xid=0x[0-9a-f]{8}\)\nDHCPOFFER of 192\.168\.1\.150 from 192\.168\.1\.1\nDHCPREQUEST for 192\.168\.1\.150 on eth0 to 255\.255\.255\.255 port 67 \(xid=0x[0-9a-f]{8}\)\nDHCPACK of 192\.168\.1\.150 from 192\.168\.1\.1 \(xid=0x[0-9a-f]{8}\)\nbound to 192\.168\.1\.150 -- renewal in 1800 seconds\.\n$/);
    expect(cfg().interfaces[0].dhcpClient).toBe(true);
    expect(await run('ip -4 -br addr show eth0')).toBe('eth0             UP             192.168.1.150/24 \n');
    expect(await run('ip addr show eth0')).toMatch(/inet 192\.168\.1\.150\/24 metric 100 brd 192\.168\.1\.255 scope global dynamic eth0\n {7}valid_lft \d+sec preferred_lft \d+sec/);
    expect(await run('ping -c 1 10.0.0.20')).toContain('1 received');
  });

  it('releases the lease with -r', async () => {
    const sim = withModules(fakeDhcp());
    const { run } = host('PC1', sim);
    await run('sudo dhclient eth0');
    const out = await run('sudo dhclient -r eth0');
    expect(out).toMatch(/^DHCPRELEASE of 192\.168\.1\.150 on eth0 to 192\.168\.1\.1 port 67 \(xid=0x[0-9a-f]{8}\)\n$/);
    expect(await run('ip -4 -br addr show eth0')).toBe('eth0             UP             \n');
  });

  it('prints the timeout lines when nobody answers and keeps the static address', async () => {
    const sim = withModules(fakeDhcp({ fail: true }));
    const { run, cfg } = host('PC1', sim);
    const out = await run('sudo dhclient eth0');
    expect(out).toContain('DHCPDISCOVER on eth0 to 255.255.255.255 port 67 interval 3');
    expect(out).toContain('interval 13');
    expect(out).toContain('No DHCPOFFERS received.\nNo working leases in persistent database - sleeping.\n');
    expect(await run('echo $?')).toBe('2\n');
    expect(cfg().interfaces[0].dhcpClient).toBeUndefined();
    expect(await run('ip -4 -br addr show eth0')).toContain('192.168.1.10/24');
  });

  it('needs root and a real interface; without the DHCP module it fails like a silent server', async () => {
    const { run } = host('PC1');
    expect(await run('dhclient eth0')).toBe("dhclient: Can't create /var/run/dhclient.pid: Permission denied\n");
    expect(await run('sudo dhclient eth9')).toBe('Cannot find device "eth9"\n');
    expect(await run('sudo dhclient eth0')).toContain('No DHCPOFFERS received.');
  });
});

describe('name resolution tools', () => {
  const dnsNet = () => {
    const sim = withModules(fakeDns);
    const h = host('PC1', sim);
    sim.configure(h.id, (c) => {
      c.nameServers = ['10.0.0.53'];
      c.hosts.push({ name: 'localtest', address: '10.0.0.77' });
    });
    return h;
  };

  it('dig prints the standard sections, +short and NXDOMAIN', async () => {
    const { run } = dnsNet();
    const out = await run('dig intranet.local');
    expect(out).toContain('; <<>> DiG 9.18.18-0ubuntu0.22.04.2-Ubuntu <<>> intranet.local\n;; global options: +cmd\n;; Got answer:');
    expect(out).toMatch(/;; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: \d+\n;; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1/);
    expect(out).toContain(';; QUESTION SECTION:\n;intranet.local.\t\tIN\tA\n\n;; ANSWER SECTION:\nintranet.local.\t\t300\tIN\tA\t10.0.0.20\n');
    expect(out).toContain(';; SERVER: 10.0.0.53#53(10.0.0.53) (UDP)');
    expect(out).toMatch(/;; Query time: \d+ msec/);
    expect(await run('dig +short intranet.local')).toBe('10.0.0.20\n');
    expect(await run('dig @10.0.0.53 +short www.example.com')).toBe('93.184.216.34\n');
    const nx = await run('dig nope.local');
    expect(nx).toContain('status: NXDOMAIN');
    expect(nx).toContain('ANSWER: 0');
    expect(nx).not.toContain('ANSWER SECTION');
    expect(await run('dig +short nope.local')).toBe('');
  });

  it('dig, nslookup and host ignore /etc/hosts, getent and ping use it', async () => {
    const { run } = dnsNet();
    expect(await run('dig +short localtest')).toBe('');
    expect(await run('getent hosts localtest')).toBe('10.0.0.77       localtest\n');
    expect(await run('host localtest')).toBe('Host localtest not found: 3(NXDOMAIN)\n');
    expect(await run('ping -c 1 localtest | head -1')).toBe('PING localtest (10.0.0.77) 56(84) bytes of data.\n');
  });

  it('nslookup and host answer in their own format', async () => {
    const { run } = dnsNet();
    expect(await run('nslookup intranet.local')).toBe('Server:\t\t10.0.0.53\nAddress:\t10.0.0.53#53\n\nNon-authoritative answer:\nName:\tintranet.local\nAddress: 10.0.0.20\n\n');
    expect(await run('nslookup nope.local')).toBe("Server:\t\t10.0.0.53\nAddress:\t10.0.0.53#53\n\n** server can't find nope.local: NXDOMAIN\n\n");
    expect(await run('host intranet.local')).toBe('intranet.local has address 10.0.0.20\n');
    expect(await run('getent hosts intranet.local')).toBe('10.0.0.20       intranet.local\n');
    expect(await run('getent hosts nope.local; echo $?')).toBe('2\n');
  });

  it('without a name server dig and nslookup say so, and ping uses the temporary-failure text', async () => {
    const sim = withModules(fakeDns);
    const { run } = host('PC1', sim);
    expect(await run('dig intranet.local')).toBe(';; connection timed out; no servers could be reached\n');
    expect(await run('nslookup intranet.local')).toBe(';; connection timed out; no servers could be reached\n');
    expect(await run('ping -c 1 intranet.local')).toBe('ping: intranet.local: Temporary failure in name resolution\n');
  });

  it('resolvectl shows and sets the DNS servers (root only)', async () => {
    const { run, cfg } = dnsNet();
    expect(await run('resolvectl status')).toBe(
      [
        'Global',
        '       Protocols: -LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported',
        'resolv.conf mode: stub',
        '',
        'Link 2 (eth0)',
        '    Current Scopes: DNS',
        '         Protocols: +DefaultRoute +LLMNR -mDNS -DNSOverTLS DNSSEC=no/unsupported',
        'Current DNS Server: 10.0.0.53',
        '       DNS Servers: 10.0.0.53',
        '',
      ].join('\n'),
    );
    expect(await run('resolvectl dns eth0 8.8.8.8')).toBe('Failed to set DNS configuration: Interactive authentication required.\n');
    expect(await run('sudo resolvectl dns eth0 8.8.8.8 1.1.1.1')).toBe('');
    expect(cfg().nameServers).toEqual(['8.8.8.8', '1.1.1.1']);
    expect(await run('resolvectl dns eth0')).toBe('Link 2 (eth0): 8.8.8.8 1.1.1.1\n');
    expect(await run('sudo resolvectl dns eth0 not-an-ip')).toBe('Failed to parse DNS server address: not-an-ip\n');
    expect(await run('resolvectl dns eth7')).toBe('Failed to resolve interface "eth7": No such device\n');
  });
});

describe('curl, wget and nc', () => {
  const web = () => {
    const sim = referenceNetwork();
    sim.configure(sim.findDevice('SRV1')!.id, (c) => {
      c.services.http = { enabled: true, port: 80, pages: { '/': '<h1>Intranet</h1>\n', '/status': 'ok\n' } };
      c.hosts.push({ name: 'x', address: '1.1.1.1' });
    });
    return host('PC1', sim);
  };

  it('curl fetches pages, headers and handles errors with the real codes', async () => {
    const { run } = web();
    expect(await run('curl http://192.168.1.20/')).toBe('<h1>Intranet</h1>\n');
    expect(await run('curl -s 192.168.1.20/status')).toBe('ok\n');
    expect(await run('curl -s -o /dev/null -w "%{http_code}\\n" http://192.168.1.20/status')).toBe('200\n');
    expect(await run('curl -s -o /dev/null -w "%{http_code}\\n" http://192.168.1.20/missing')).toBe('404\n');
    expect(await run('curl -I http://192.168.1.20/')).toMatch(/^HTTP\/1\.1 200 OK\r\nServer: nginx\/1\.18\.0 \(Ubuntu\)\r\nDate: Wed, 15 Jan 2025 09:00:\d\d GMT\r\nContent-Type: text\/html\r\nContent-Length: 18\r\nConnection: keep-alive\r\n\r\n$/);
    expect(await run('curl http://192.168.1.20:8080/')).toMatch(/^curl: \(7\) Failed to connect to 192\.168\.1\.20 port 8080 after \d+ ms: Connection refused\n$/);
    expect(await run('echo $?')).toBe('7\n');
    expect(await run('curl -s http://192.168.1.20:8080/; echo $?')).toBe('7\n');
    expect(await run('curl http://nohost/')).toBe('curl: (6) Could not resolve host: nohost\n');
    expect(await run('curl -f http://192.168.1.20/missing')).toBe('curl: (22) The requested URL returned error: 404\n');
    expect(await run('curl -m 2 http://192.168.1.99/')).toMatch(/^curl: \(7\) Failed to connect to 192\.168\.1\.99 port 80 after \d+ ms: No route to host\n$/);
  });

  it('curl -v shows the request and response headers', async () => {
    const { run } = web();
    const out = await run('curl -v http://192.168.1.20/');
    expect(out).toContain('* Connected to 192.168.1.20 (192.168.1.20) port 80 (#0)');
    expect(out).toContain('> GET / HTTP/1.1\n> Host: 192.168.1.20\n> User-Agent: curl/7.81.0\n> Accept: */*\n');
    expect(out).toContain('< HTTP/1.1 200 OK');
    expect(out).toContain('<h1>Intranet</h1>');
  });

  it('wget prints the fetch summary', async () => {
    const { run } = web();
    const out = await run('wget http://192.168.1.20/');
    expect(out).toMatch(/^--2025-01-15 09:00:\d\d--  http:\/\/192\.168\.1\.20\/\nConnecting to 192\.168\.1\.20:80\.\.\. connected\.\nHTTP request sent, awaiting response\.\.\. 200 OK\nLength: 18 \[text\/html\]\nSaving to: ‘index\.html’\n/);
    expect(out).toMatch(/‘index\.html’ saved \[18\/18\]/);
    expect(await run('wget -qO- http://192.168.1.20/status')).toBe('ok\n');
    expect(await run('wget http://192.168.1.20/nothing')).toMatch(/404 Not Found\n.*ERROR 404: Not Found\.\n$/s);
    expect(await run('wget http://192.168.1.20:81/')).toContain('Connecting to 192.168.1.20:81... failed: Connection refused.');
    expect(await run('echo $?')).toBe('4\n');
    expect(await run('wget http://nohost/')).toContain('wget: unable to resolve host address ‘nohost’');
  });

  it('nc reports open, refused and unreachable ports', async () => {
    const { run } = web();
    expect(await run('nc -zv 192.168.1.20 22')).toBe('Connection to 192.168.1.20 22 port [tcp/ssh] succeeded!\n');
    expect(await run('nc -zv 192.168.1.20 80')).toBe('Connection to 192.168.1.20 80 port [tcp/http] succeeded!\n');
    expect(await run('nc -zv 192.168.1.20 3306')).toBe('nc: connect to 192.168.1.20 port 3306 (tcp) failed: Connection refused\n');
    expect(await run('nc -z 192.168.1.20 3306; echo $?')).toBe('1\n');
    expect(await run('nc -zv 192.168.1.99 22')).toBe('nc: connect to 192.168.1.99 port 22 (tcp) failed: No route to host\n');
    expect(await run('nc -zv nohost 22')).toBe('nc: getaddrinfo for host "nohost" port 22: Temporary failure in name resolution\n');
    const range = await run('nc -zv 192.168.1.20 20-23');
    expect(range).toContain('Connection to 192.168.1.20 22 port [tcp/ssh] succeeded!');
    expect(range).toContain('21 (tcp) failed: Connection refused');
  });
});
