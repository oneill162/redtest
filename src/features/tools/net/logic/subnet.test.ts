import { describe, expect, it } from 'vitest';
import { analyzeSubnet, splitSubnet } from './subnet';
import { planFixedSubnets, planVlsm } from './vlsm';
import { checkOverlaps, summarizeRoutes } from './summarize';

function analysis(text: string | { address: string; prefix: number }, opts = {}) {
  const r = analyzeSubnet(text, opts);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe('analyzeSubnet', () => {
  it('10.0.0.5/20', () => {
    const a = analysis('10.0.0.5/20');
    expect(a.network).toBe('10.0.0.0');
    expect(a.broadcast).toBe('10.0.15.255');
    expect(a.firstHost).toBe('10.0.0.1');
    expect(a.lastHost).toBe('10.0.15.254');
    expect(a.usableHosts).toBe(4094);
    expect(a.totalAddresses).toBe(4096);
    expect(a.mask).toBe('255.255.240.0');
    expect(a.wildcard).toBe('0.0.15.255');
    expect(a.addressRole).toBe('host');
    expect(a.magic.interestingOctet).toBe(3);
    expect(a.magic.blockSize).toBe(16);
    expect(a.binary.boundary).toBe(20);
    expect(a.ipClass.letter).toBe('A');
    expect(a.scope.id).toBe('private');
    expect(a.previous?.cidr).toBe('9.255.240.0/20');
    expect(a.next?.cidr).toBe('10.0.16.0/20');
    expect(a.steps.length).toBeGreaterThan(2);
  });

  it('accepts mask and wildcard notations', () => {
    expect(analysis('10.0.0.5 255.255.240.0').cidr).toBe('10.0.0.0/20');
    expect(analysis('10.0.0.5 0.0.15.255').cidr).toBe('10.0.0.0/20');
    expect(analysis('10.0.0.5/255.255.240.0').prefix).toBe(20);
    expect(analysis({ address: '10.0.0.5', prefix: 20 }).cidr).toBe('10.0.0.0/20');
  });

  it('192.168.1.130/26 and roles', () => {
    const a = analysis('192.168.1.130/26');
    expect(a.network).toBe('192.168.1.128');
    expect(a.broadcast).toBe('192.168.1.191');
    expect(a.usableHosts).toBe(62);
    expect(analysis('192.168.1.128/26').addressRole).toBe('network');
    expect(analysis('192.168.1.191/26').addressRole).toBe('broadcast');
  });

  it('special prefixes', () => {
    const p2p = analysis('10.0.0.0/31');
    expect(p2p.usableHosts).toBe(2);
    expect(p2p.broadcast).toBeNull();
    expect(analysis('10.0.0.1/30').usableHosts).toBe(2);
    expect(analysis('10.0.0.1/32').usableHosts).toBe(1);
    expect(analysis('0.0.0.0/0').totalAddresses).toBe(2 ** 32);
  });

  it('classifies scope', () => {
    expect(analysis('100.64.1.1/10').scope.id).toBe('cgnat');
    expect(analysis('169.254.1.1/16').scope.id).toBe('link-local');
    expect(analysis('127.0.0.1/8').scope.id).toBe('loopback');
    expect(analysis('224.0.0.5/4').scope.id).toBe('multicast');
    expect(analysis('8.8.8.8/24').scope.id).toBe('public');
    expect(analysis('172.16.5.1/12').scope.id).toBe('private');
    expect(analysis('172.32.5.1/12').scope.id).toBe('public');
    expect(analysis('192.168.1.1/24').ipClass.letter).toBe('C');
    expect(analysis('150.1.1.1/16').ipClass.letter).toBe('B');
  });

  it('lists sibling subnets of a parent', () => {
    const a = analysis('192.168.1.70/26', { parentPrefix: 24 });
    expect(a.siblings?.subnetCount).toBe(4);
    expect(a.siblings?.subnets.map((s) => s.network)).toEqual(['192.168.1.0', '192.168.1.64', '192.168.1.128', '192.168.1.192']);
  });

  it('returns typed Spanish errors', () => {
    const cases: Array<[string, string]> = [
      ['', 'empty'],
      ['300.1.1.1/24', 'invalid-ipv4'],
      ['10.0.0.1/33', 'invalid-prefix'],
      ['10.0.0.1 255.0.255.0', 'invalid-mask'],
    ];
    for (const [text, code] of cases) {
      const r = analyzeSubnet(text);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe(code);
        expect(r.error.message.length).toBeGreaterThan(5);
      }
    }
  });
});

describe('splitSubnet', () => {
  it('splits a /24 in /26', () => {
    const r = splitSubnet('192.168.1.0/24', 26);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.subnetCount).toBe(4);
      expect(r.value.hostsPerSubnet).toBe(62);
      expect(r.value.blockSize).toBe(64);
      expect(r.value.subnets[3].broadcast).toBe('192.168.1.255');
    }
  });
  it('rejects a shorter prefix', () => {
    const r = splitSubnet('192.168.1.0/24', 16);
    expect(r.ok).toBe(false);
  });
  it('pages large splits', () => {
    const r = splitSubnet('10.0.0.0/8', 24, { limit: 10 });
    expect(r.ok && r.value.subnetCount).toBe(65536);
    expect(r.ok && r.value.truncated).toBe(true);
    expect(r.ok && r.value.subnets.length).toBe(10);
  });
});

describe('VLSM', () => {
  it('allocates largest first', () => {
    const r = planVlsm('192.168.1.0/24', [
      { name: 'WAN', hosts: 2 },
      { name: 'Ventas', hosts: 100 },
      { name: 'IT', hosts: 50 },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.allocations.map((a) => [a.name, a.cidr])).toEqual([
      ['Ventas', '192.168.1.0/25'],
      ['IT', '192.168.1.128/26'],
      ['WAN', '192.168.1.192/30'],
    ]);
    expect(r.value.allocations[0].waste).toBe(126 - 100);
    expect(r.value.allocations[1].waste).toBe(62 - 50);
    expect(r.value.freeBlocks.map((b) => b.cidr)).toEqual(['192.168.1.196/30', '192.168.1.200/29', '192.168.1.208/28', '192.168.1.224/27']);
    expect(r.value.totals.addressesFree).toBe(4 + 8 + 16 + 32);
  });
  it('reports when it does not fit', () => {
    const r = planVlsm('192.168.1.0/24', [{ name: 'A', hosts: 200 }, { name: 'B', hosts: 100 }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('does-not-fit');
  });
  it('rejects invalid host counts', () => {
    expect(planVlsm('10.0.0.0/24', [{ name: 'x', hosts: 0 }]).ok).toBe(false);
    expect(planVlsm('10.0.0.0/24', []).ok).toBe(false);
    expect(planVlsm('nope', [{ name: 'x', hosts: 5 }]).ok).toBe(false);
  });
  it('/31 for point-to-point when asked', () => {
    const r = planVlsm('10.0.0.0/29', [{ name: 'p2p', hosts: 2 }], { pointToPoint31: true });
    expect(r.ok && r.value.allocations[0].prefix).toBe(31);
  });
});

describe('fixed-length subnetting', () => {
  it('by number of subnets', () => {
    const r = planFixedSubnets('172.16.0.0/16', { subnets: 6 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.newPrefix).toBe(19);
      expect(r.value.subnetCount).toBe(8);
      expect(r.value.spareSubnets).toBe(2);
      expect(r.value.hostsPerSubnet).toBe(8190);
    }
  });
  it('by hosts per subnet', () => {
    const r = planFixedSubnets('192.168.10.0/24', { hostsPerSubnet: 25 });
    expect(r.ok && r.value.newPrefix).toBe(27);
    expect(r.ok && r.value.subnetCount).toBe(8);
    expect(r.ok && r.value.hostsPerSubnet).toBe(30);
  });
  it('fails when impossible', () => {
    expect(planFixedSubnets('192.168.10.0/24', { hostsPerSubnet: 500 }).ok).toBe(false);
    expect(planFixedSubnets('192.168.10.0/24', { subnets: 0 }).ok).toBe(false);
  });
});

describe('summarize and overlaps', () => {
  it('exact summary of four /24', () => {
    const r = summarizeRoutes(['192.168.0.0/24', '192.168.1.0/24', '192.168.2.0/24', '192.168.3.0/24']);
    expect(r.ok && r.value.summary.cidr).toBe('192.168.0.0/22');
    expect(r.ok && r.value.exact).toBe(true);
    expect(r.ok && r.value.extraAddresses).toBe(0);
  });
  it('warns about extra space', () => {
    const r = summarizeRoutes(['192.168.0.0/24', '192.168.2.0/24']);
    expect(r.ok && r.value.summary.cidr).toBe('192.168.0.0/22');
    expect(r.ok && r.value.exact).toBe(false);
    expect(r.ok && r.value.extraAddresses).toBe(512);
    expect(r.ok && r.value.exactAggregates.length).toBe(2);
  });
  it('finds overlaps', () => {
    const r = checkOverlaps(['10.0.0.0/24', '10.0.0.128/25', '10.0.1.0/24']);
    expect(r.ok && r.value.hasOverlap).toBe(true);
    expect(r.ok && r.value.conflicts.length).toBe(1);
    expect(r.ok && r.value.conflicts[0].relation).toBe('first-contains-second');
    const clean = checkOverlaps(['10.0.0.0/24', '10.0.1.0/24']);
    expect(clean.ok && clean.value.hasOverlap).toBe(false);
  });
  it('validates lists', () => {
    expect(summarizeRoutes([]).ok).toBe(false);
    expect(summarizeRoutes(['10.0.0.0/24', 'garbage']).ok).toBe(false);
    expect(checkOverlaps(['10.0.0.0/24']).ok).toBe(false);
  });
});
