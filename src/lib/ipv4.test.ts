import { describe, expect, it } from 'vitest';
import {
  addToIpv4,
  broadcastAddress,
  formatIpv4,
  inSubnet,
  ipv4Scope,
  ipv4ToBinary,
  maskToPrefix,
  matchesWildcard,
  networkAddress,
  parseCidr,
  parseIpv4,
  prefixToMask,
  usableHosts,
  wildcardFromMask,
} from './ipv4';

describe('ipv4', () => {
  it('parses and formats', () => {
    expect(parseIpv4('192.168.1.10')).toBe(0xc0a8010a);
    expect(formatIpv4(0xc0a8010a)).toBe('192.168.1.10');
    expect(parseIpv4('255.255.255.255')).toBe(0xffffffff);
    expect(parseIpv4('256.1.1.1')).toBeNull();
    expect(parseIpv4('1.2.3')).toBeNull();
    expect(parseIpv4('a.b.c.d')).toBeNull();
  });

  it('converts masks and prefixes', () => {
    expect(maskToPrefix('255.255.255.0')).toBe(24);
    expect(maskToPrefix('255.255.255.252')).toBe(30);
    expect(maskToPrefix('0.0.0.0')).toBe(0);
    expect(maskToPrefix('255.255.255.255')).toBe(32);
    expect(maskToPrefix('255.0.255.0')).toBeNull();
    expect(prefixToMask(26)).toBe('255.255.255.192');
    expect(prefixToMask(0)).toBe('0.0.0.0');
    expect(prefixToMask(32)).toBe('255.255.255.255');
  });

  it('computes network, broadcast and membership', () => {
    expect(networkAddress('192.168.1.77', '255.255.255.192')).toBe('192.168.1.64');
    expect(broadcastAddress('192.168.1.77', '255.255.255.192')).toBe('192.168.1.127');
    expect(inSubnet('10.1.2.3', '10.1.0.0', '255.255.0.0')).toBe(true);
    expect(inSubnet('10.2.2.3', '10.1.0.0', '255.255.0.0')).toBe(false);
    expect(usableHosts(24)).toBe(254);
    expect(usableHosts(30)).toBe(2);
    expect(usableHosts(31)).toBe(2);
  });

  it('handles wildcards, cidr and helpers', () => {
    expect(wildcardFromMask('255.255.255.0')).toBe('0.0.0.255');
    expect(matchesWildcard('192.168.5.9', '192.168.5.0', '0.0.0.255')).toBe(true);
    expect(matchesWildcard('192.168.6.9', '192.168.5.0', '0.0.0.255')).toBe(false);
    expect(parseCidr('172.16.5.4/20')).toEqual({ address: '172.16.5.4', prefix: 20, mask: '255.255.240.0' });
    expect(parseCidr('172.16.5.4/33')).toBeNull();
    expect(addToIpv4('10.0.0.255', 1)).toBe('10.0.1.0');
    expect(ipv4ToBinary('192.168.1.10')).toBe('11000000.10101000.00000001.00001010');
    expect(ipv4Scope('172.20.1.1')).toBe('private');
    expect(ipv4Scope('8.8.8.8')).toBe('public');
    expect(ipv4Scope('169.254.3.3')).toBe('link-local');
  });
});
