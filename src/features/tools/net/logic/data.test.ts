import { describe, expect, it } from 'vitest';
import { ADMIN_DISTANCES, ETHERNET_STANDARDS, ICMP_TYPES, PREFIX_CHEAT_SHEET, PREFIX_TABLE } from './data/misc';
import { OSI_LAYERS, TCPIP_LAYERS } from './data/layers';
import { PORT_ENTRIES, findPort, portRangeOf, searchPorts } from './data/ports';
import { IPV4_SPECIAL_RANGES, PRIVATE_IPV4_RANGES } from './data/reserved';

describe('reference datasets', () => {
  it('ports: at least 60 unique entries with required fields', () => {
    expect(PORT_ENTRIES.length).toBeGreaterThanOrEqual(60);
    const keys = new Set(PORT_ENTRIES.map((e) => `${e.port}/${e.transport}`));
    expect(keys.size).toBe(PORT_ENTRIES.length);
    for (const e of PORT_ENTRIES) {
      expect(e.port).toBeGreaterThan(0);
      expect(e.port).toBeLessThanOrEqual(65535);
      expect(e.name).not.toBe('');
      expect(e.purpose.length).toBeGreaterThan(10);
      expect(e.tags.length).toBeGreaterThan(0);
    }
  });
  it('ports: well-known values', () => {
    const check = (port: number, name: string, transport: string) => {
      const e = PORT_ENTRIES.find((p) => p.port === port && p.name === name);
      expect(e?.transport).toBe(transport);
    };
    check(22, 'SSH', 'tcp');
    check(53, 'DNS', 'tcp/udp');
    check(80, 'HTTP', 'tcp');
    check(443, 'HTTPS', 'tcp');
    check(123, 'NTP', 'udp');
    check(161, 'SNMP', 'udp');
    check(3389, 'RDP', 'tcp');
    check(67, 'DHCP server', 'udp');
    check(68, 'DHCP client', 'udp');
    check(25, 'SMTP', 'tcp');
    check(5432, 'PostgreSQL', 'tcp');
    expect(findPort(23)[0].secureAlternative).toContain('SSH');
    expect(findPort(53, 'udp').length).toBe(1);
    expect(searchPorts('ssh').some((e) => e.port === 22)).toBe(true);
    expect(portRangeOf(443)?.id).toBe('well-known');
    expect(portRangeOf(8080)?.id).toBe('registered');
    expect(portRangeOf(50000)?.id).toBe('dynamic');
    expect(portRangeOf(70000)).toBeNull();
  });
  it('OSI layers 1..7 are complete and TCP/IP covers them', () => {
    expect(OSI_LAYERS.map((l) => l.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (const l of OSI_LAYERS) {
      expect(l.typicalFaults.length).toBeGreaterThanOrEqual(3);
      expect(l.protocols.length).toBeGreaterThan(0);
      expect(l.devices.length).toBeGreaterThan(0);
    }
    expect(OSI_LAYERS[1].pdu).toContain('Frame');
    expect(OSI_LAYERS[2].pdu).toContain('Packet');
    expect(OSI_LAYERS[3].pdu).toContain('Segment');
    expect(TCPIP_LAYERS.flatMap((l) => l.osiLayers).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it('prefix table is arithmetically right', () => {
    expect(PREFIX_TABLE.length).toBe(33);
    expect(PREFIX_CHEAT_SHEET[0].prefix).toBe(8);
    const row = (p: number) => PREFIX_TABLE[p];
    expect(row(24)).toMatchObject({ mask: '255.255.255.0', wildcard: '0.0.0.255', addresses: 256, hosts: 254 });
    expect(row(20)).toMatchObject({ mask: '255.255.240.0', wildcard: '0.0.15.255', addresses: 4096, hosts: 4094, blockSize: 16 });
    expect(row(26)).toMatchObject({ addresses: 64, hosts: 62, blockSize: 64 });
    expect(row(30).hosts).toBe(2);
    expect(row(31).hosts).toBe(2);
    expect(row(32).hosts).toBe(1);
    expect(row(8).addresses).toBe(16777216);
    expect(row(0).addresses).toBe(2 ** 32);
  });
  it('ICMP, admin distance and Ethernet', () => {
    expect(ICMP_TYPES.find((t) => t.type === 8)?.name).toBe('Echo Request');
    expect(ICMP_TYPES.find((t) => t.type === 0)?.name).toBe('Echo Reply');
    expect(ICMP_TYPES.find((t) => t.type === 11 && t.code === 0)).toBeDefined();
    const ad = (s: string) => ADMIN_DISTANCES.find((d) => d.source.startsWith(s))?.distance;
    expect(ad('Connected')).toBe(0);
    expect(ad('Static')).toBe(1);
    expect(ad('OSPF')).toBe(110);
    expect(ad('RIP')).toBe(120);
    expect(ad('Internal EIGRP')).toBe(90);
    expect(ad('External BGP')).toBe(20);
    expect(ETHERNET_STANDARDS.find((s) => s.name === '1000BASE-T')).toMatchObject({ speedMbps: 1000, reachMeters: 100 });
    expect(ETHERNET_STANDARDS.find((s) => s.name === '10GBASE-SR')?.speedMbps).toBe(10000);
  });
  it('reserved ranges include RFC 1918', () => {
    expect(PRIVATE_IPV4_RANGES.map((r) => r.cidr)).toEqual(expect.arrayContaining(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']));
    expect(IPV4_SPECIAL_RANGES.length).toBeGreaterThan(8);
  });
});
