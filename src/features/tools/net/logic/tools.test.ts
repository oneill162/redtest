import { describe, expect, it } from 'vitest';
import { convertBase, ipv4BitwiseAnd, ipv4OctetView } from './bases';
import { describeWildcardMatch, maskToWildcard, testWildcardMatch, wildcardForAddresses, wildcardForRange, wildcardToMask } from './wildcard';
import { analyzeIpv6, classifyIpv6, compressIpv6, convertIpv6Notation, eui64Address, expandIpv6, ipv6PrefixInfo, isValidIpv6, listIpv6Subnets, solicitedNodeAddress } from './ipv6';
import { analyzeMac, convertMacFormat, macToEui64 } from './mac-tools';
import { convertRate, convertSize, requiredBandwidth, transferTime } from './transfer';
import { formatDuration, formatInteger, formatNumber } from './format';

function val<T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe('bases', () => {
  it('converts decimal 192 everywhere', () => {
    const c = val(convertBase('192', 10));
    expect(c.binary).toBe('11000000');
    expect(c.hex).toBe('C0');
    expect(c.octal).toBe('300');
  });
  it('auto-detects prefixes and handles big numbers', () => {
    expect(val(convertBase('0xFF')).decimal).toBe('255');
    expect(val(convertBase('0b1010')).decimal).toBe('10');
    expect(val(convertBase('1111 1111', 2)).decimal).toBe('255');
    const big = val(convertBase('18446744073709551616', 10));
    expect(big.hex).toBe('10000000000000000');
    expect(big.bitLength).toBe(65);
  });
  it('rejects bad input', () => {
    expect(convertBase('', 10).ok).toBe(false);
    expect(convertBase('12', 2).ok).toBe(false);
    expect(convertBase('-5', 10).ok).toBe(false);
    expect(convertBase('GG', 16).ok).toBe(false);
  });
  it('octet view with bit weights', () => {
    const v = val(ipv4OctetView('192.168.1.10'));
    expect(v.octets.map((o) => o.binary)).toEqual(['11000000', '10101000', '00000001', '00001010']);
    expect(v.octets[0].sum).toBe('128 + 64 = 192');
    expect(v.octets[0].hex).toBe('C0');
    expect(ipv4OctetView('1.2.3').ok).toBe(false);
  });
  it('bitwise AND', () => {
    const a = val(ipv4BitwiseAnd('192.168.1.77', 26));
    expect(a.result).toBe('192.168.1.64');
    expect(a.prefix).toBe(26);
    expect(val(ipv4BitwiseAnd('192.168.1.77', '255.255.255.192')).result).toBe('192.168.1.64');
    expect(ipv4BitwiseAnd('192.168.1.77', 40).ok).toBe(false);
  });
});

describe('wildcard', () => {
  it('mask <-> wildcard', () => {
    expect(val(maskToWildcard('255.255.240.0')).wildcard).toBe('0.0.15.255');
    expect(val(maskToWildcard(26)).wildcard).toBe('0.0.0.63');
    const back = val(wildcardToMask('0.0.15.255'));
    expect(back.mask).toBe('255.255.240.0');
    expect(back.prefix).toBe(20);
    expect(maskToWildcard('255.0.255.0').ok).toBe(false);
  });
  it('non-contiguous wildcard (odd addresses)', () => {
    const m = val(describeWildcardMatch('10.1.1.1', '0.0.254.0'));
    expect(m.contiguous).toBe(false);
    expect(m.kind).toBe('non-contiguous');
    expect(m.matchCount).toBe(128);
    const odd = val(describeWildcardMatch('192.168.0.1', '0.0.0.254'));
    expect(odd.matchCount).toBe(127 + 1);
    expect(odd.first).toBe('192.168.0.1');
    expect(odd.last).toBe('192.168.0.255');
  });
  it('host and any', () => {
    expect(val(describeWildcardMatch('10.0.0.1', '0.0.0.0')).aclNotation).toBe('host 10.0.0.1');
    expect(val(describeWildcardMatch('0.0.0.0', '255.255.255.255')).aclNotation).toBe('any');
    expect(val(describeWildcardMatch('192.168.1.0', '0.0.0.255')).cidr).toBe('192.168.1.0/24');
  });
  it('tests an address', () => {
    expect(val(testWildcardMatch('192.168.1.77', '192.168.1.0', '0.0.0.63')).matches).toBe(false);
    expect(val(testWildcardMatch('192.168.1.40', '192.168.1.0', '0.0.0.63')).matches).toBe(true);
  });
  it('wildcard for N addresses', () => {
    const four = val(wildcardForAddresses(['10.0.0.0', '10.0.0.1', '10.0.0.2', '10.0.0.3']));
    expect(four.possible).toBe(true);
    expect(four.single.wildcard).toBe('0.0.0.3');
    expect(four.single.extraCount).toBe(0);
    const three = val(wildcardForAddresses(['10.0.0.0', '10.0.0.1', '10.0.0.2']));
    expect(three.possible).toBe(false);
    expect(three.single.extraCount).toBe(1);
    const range = val(wildcardForRange('192.168.4.0', '192.168.7.255'));
    expect(range.single.wildcard).toBe('0.0.3.255');
  });
});

describe('IPv6', () => {
  it('compress / expand (RFC 5952)', () => {
    expect(compressIpv6('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::1');
    expect(expandIpv6('2001:db8::1')).toBe('2001:0db8:0000:0000:0000:0000:0000:0001');
    expect(compressIpv6('2001:db8:0:1:1:1:1:1')).toBe('2001:db8:0:1:1:1:1:1'); // single zero group not compressed
    expect(compressIpv6('2001:0:0:1:0:0:0:1')).toBe('2001:0:0:1::1'); // longest run wins
    expect(compressIpv6('2001:db8:0:0:1:0:0:1')).toBe('2001:db8::1:0:0:1'); // tie: leftmost
    expect(compressIpv6('2001:DB8::A')).toBe('2001:db8::a');
    expect(compressIpv6('0:0:0:0:0:0:0:0')).toBe('::');
    expect(compressIpv6('0:0:0:0:0:0:0:1')).toBe('::1');
    expect(isValidIpv6('::ffff:192.168.1.1')).toBe(true);
    expect(convertIpv6Notation('::ffff:192.168.1.1').ok).toBe(true);
  });
  it('rejects invalid', () => {
    for (const bad of ['', '2001:db8::1::2', '12345::1', 'g::1', '1:2:3:4:5:6:7:8:9', '1:2:3', ':::']) {
      expect(isValidIpv6(bad)).toBe(false);
    }
    const r = convertIpv6Notation('2001:db8::1::2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('invalid-ipv6');
  });
  it('types', () => {
    const id = (a: string) => val(classifyIpv6(a)).id;
    expect(id('::1')).toBe('loopback');
    expect(id('::')).toBe('unspecified');
    expect(id('fe80::1')).toBe('link-local');
    expect(id('fd12:3456:789a::1')).toBe('unique-local');
    expect(id('ff02::1')).toBe('multicast');
    expect(id('2001:db8::1')).toBe('documentation');
    expect(id('2a00:1450:4001::1')).toBe('global-unicast');
    expect(id('::ffff:10.0.0.1')).toBe('ipv4-mapped');
  });
  it('prefix math', () => {
    const p = val(ipv6PrefixInfo('2001:db8::/32'));
    expect(p.network).toBe('2001:db8::');
    expect(p.first).toBe('2001:db8::');
    expect(p.last).toBe('2001:db8:ffff:ffff:ffff:ffff:ffff:ffff');
    expect(p.slash64Count?.value).toBe(2n ** 32n);
    const q = val(ipv6PrefixInfo('2001:db8:abcd:12::5/48'));
    expect(q.cidr).toBe('2001:db8:abcd::/48');
    expect(q.slash64Count?.value).toBe(65536n);
    expect(ipv6PrefixInfo('2001:db8::/129').ok).toBe(false);
    expect(val(analyzeIpv6('fe80::1')).type.id).toBe('link-local');
  });
  it('lists subnets', () => {
    const l = val(listIpv6Subnets('2001:db8::/48', 64, { limit: 3 }));
    expect(l.subnets.map((s) => s.cidr)).toEqual(['2001:db8::/64', '2001:db8:0:1::/64', '2001:db8:0:2::/64']);
    expect(l.subnetCount.value).toBe(65536n);
    expect(l.truncated).toBe(true);
  });
  it('EUI-64 and solicited node', () => {
    const e = val(eui64Address('00:1a:2b:3c:4d:5e', '2001:db8:1:1::/64'));
    expect(e.interfaceId).toBe('021a:2bff:fe3c:4d5e');
    expect(e.address).toBe('2001:db8:1:1:21a:2bff:fe3c:4d5e');
    expect(e.linkLocal).toBe('fe80::21a:2bff:fe3c:4d5e');
    expect(eui64Address('00:1a:2b:3c:4d:5e', '2001:db8::/48').ok).toBe(false);
    const s = val(solicitedNodeAddress('2001:db8::21a:2bff:fe3c:4d5e'));
    expect(s.solicitedNode).toBe('ff02::1:ff3c:4d5e');
    expect(s.multicastMac).toBe('33:33:ff:3c:4d:5e');
  });
});

describe('MAC', () => {
  it('normalises formats', () => {
    expect(val(convertMacFormat('00-1A-2B-3C-4D-5E', 'colon'))).toBe('00:1a:2b:3c:4d:5e');
    expect(val(convertMacFormat('001a.2b3c.4d5e', 'hyphen'))).toBe('00-1A-2B-3C-4D-5E');
    expect(val(convertMacFormat('001A2B3C4D5E', 'cisco'))).toBe('001a.2b3c.4d5e');
    expect(convertMacFormat('00:1a:2b:3c:4d', 'colon').ok).toBe(false);
    expect(convertMacFormat('zz:1a:2b:3c:4d:5e', 'colon').ok).toBe(false);
  });
  it('bits and OUI', () => {
    const a = val(analyzeMac('00:1a:2b:3c:4d:5e'));
    expect(a.oui).toBe('00:1a:2b');
    expect(a.nic).toBe('3c:4d:5e');
    expect(a.igBit).toBe(0);
    expect(a.ulBit).toBe(0);
    expect(a.isUnicast && a.isUniversal).toBe(true);
    const m = val(analyzeMac('01:00:5e:00:00:fb'));
    expect(m.isMulticast).toBe(true);
    expect(m.igBit).toBe(1);
    const l = val(analyzeMac('02:00:00:00:00:01'));
    expect(l.isLocal).toBe(true);
    expect(val(analyzeMac('ff:ff:ff:ff:ff:ff')).isBroadcast).toBe(true);
  });
  it('EUI-64 flips the U/L bit', () => {
    const e = val(macToEui64('00:1a:2b:3c:4d:5e'));
    expect(e.bytes.join('')).toBe('021a2bfffe3c4d5e');
    expect(e.firstOctetAfter.hex.toLowerCase()).toBe('02');
  });
});

describe('transfer', () => {
  it('700 MB at 100 Mbps = 56 s', () => {
    const t = val(transferTime({ size: 700, sizeUnit: 'MB', rate: 100, rateUnit: 'Mbps' }));
    expect(t.seconds).toBeCloseTo(56, 6);
    expect(t.warnings.length).toBeGreaterThan(0);
  });
  it('overhead and utilization', () => {
    const t = val(transferTime({ size: 1, sizeUnit: 'GB', rate: 1, rateUnit: 'Gbps', overheadPercent: 10 }));
    expect(t.seconds).toBeCloseTo(8 / 0.9, 6);
    expect(t.idealSeconds).toBeCloseTo(8, 6);
    const h = val(transferTime({ size: 1, sizeUnit: 'GB', rate: 1, rateUnit: 'Gbps', utilizationPercent: 50 }));
    expect(h.seconds).toBeCloseTo(16, 6);
  });
  it('bytes rate versus bits size', () => {
    const t = val(transferTime({ size: 100, sizeUnit: 'MB', rate: 10, rateUnit: 'MB/s' }));
    expect(t.seconds).toBeCloseTo(10, 6);
  });
  it('rejects invalid input', () => {
    expect(transferTime({ size: -1, sizeUnit: 'MB', rate: 10, rateUnit: 'Mbps' }).ok).toBe(false);
    expect(transferTime({ size: 1, sizeUnit: 'MB', rate: 0, rateUnit: 'Mbps' }).ok).toBe(false);
    expect(transferTime({ size: 1, sizeUnit: 'XB' as never, rate: 1, rateUnit: 'Mbps' }).ok).toBe(false);
    expect(transferTime({ size: 1, sizeUnit: 'MB', rate: 1, rateUnit: 'Mbps', overheadPercent: 100 }).ok).toBe(false);
  });
  it('required bandwidth', () => {
    const r = val(requiredBandwidth({ size: 500, sizeUnit: 'GB', window: 8, windowUnit: 'h' }));
    expect(r.requiredBps).toBeCloseTo(4e12 / 28800, 3);
    expect(r.suggestedLink?.label).toBe('1 Gbps');
  });
  it('unit conversion', () => {
    const c = val(convertRate(100, 'Mbps'));
    expect(c.values['MB/s']).toBeCloseTo(12.5, 9);
    expect(c.values['MiB/s']).toBeCloseTo(12.5e6 / 1048576, 9);
    expect(val(convertSize(1, 'GiB')).values.MiB).toBeCloseTo(1024, 9);
    expect(convertRate(Number.NaN, 'Mbps').ok).toBe(false);
  });
});

describe('format', () => {
  it('numbers and durations', () => {
    expect(formatInteger(65534)).toBe('65 534');
    expect(formatNumber(12.5)).toBe('12.5');
    expect(formatDuration(3723).text).toBe('1 h 2 min 3 s');
    expect(formatDuration(3723).clock).toBe('01:02:03');
    expect(formatDuration(0.25).text).toBe('250 ms');
  });
});
