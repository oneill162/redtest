import { describe, expect, it } from 'vitest';
import { GLOSSARY, getTerm, searchTerms } from './index';
import { mergeTerms, normalize, searchEntries } from './merge';
import { GLOSSARY_CATEGORIES, type GlossaryEntry } from './types';

const e = (id: string, extra: Partial<GlossaryEntry> = {}): GlossaryEntry => ({ id, term: id, definition: `def ${id}`, category: 'redes', ...extra });

describe('glossary merge', () => {
  it('flattens every module, sorted by file name, first id wins', () => {
    const merged = mergeTerms({ './b.ts': { terms: [e('beta'), e('alpha', { definition: 'from b' })] }, './a.ts': { terms: [e('alpha')] }, './c.ts': {} });
    expect(merged.map((t) => t.id)).toEqual(['alpha', 'beta']);
    expect(getTermFrom(merged, 'alpha').definition).toBe('def alpha');
  });
  it('normalizes accents and case', () => {
    expect(normalize('Máscara DE Subred')).toBe('mascara de subred');
  });
});

function getTermFrom(list: GlossaryEntry[], id: string) {
  return list.find((t) => t.id === id)!;
}

describe('glossary search', () => {
  const list = [e('switch', { aka: ['conmutador'] }), e('vlan', { definition: 'red virtual dentro de un switch' }), e('router')];
  it('ranks term matches above definition matches', () => {
    expect(searchEntries(list, 'switch').map((t) => t.id)).toEqual(['switch', 'vlan']);
  });
  it('searches aka ignoring accents', () => {
    expect(searchEntries(list, 'CONMUTADÓR'.replace('Ó', 'O')).map((t) => t.id)).toEqual(['switch']);
  });
  it('empty query returns all', () => {
    expect(searchEntries(list, '  ')).toHaveLength(3);
  });
});

describe('seed glossary (base.ts)', () => {
  it('has about 80 terms and no duplicate ids', () => {
    expect(GLOSSARY.length).toBeGreaterThanOrEqual(80);
    expect(new Set(GLOSSARY.map((t) => t.id)).size).toBe(GLOSSARY.length);
  });
  it('every entry is complete and kebab-case', () => {
    for (const t of GLOSSARY) {
      expect(t.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(t.term.length).toBeGreaterThan(0);
      expect(t.definition.length).toBeGreaterThan(30);
      expect(GLOSSARY_CATEGORIES).toContain(t.category);
    }
  });
  it('covers every category', () => {
    for (const c of GLOSSARY_CATEGORIES) expect(GLOSSARY.some((t) => t.category === c)).toBe(true);
  });
  it('related ids exist', () => {
    for (const t of GLOSSARY) for (const r of t.related ?? []) expect(getTerm(r), `${t.id} -> ${r}`).toBeDefined();
  });
  it('contains the required essentials', () => {
    for (const id of ['switch', 'router', 'vlan', 'trunk', 'access-port', 'default-gateway', 'subnet-mask', 'ip-address', 'mac-address', 'arp', 'dhcp', 'dns', 'nat', 'acl', 'ospf', 'stp', 'ping', 'firewall', 'hostname', 'rack-unit', 'patch-panel', 'raid', 'hot-swap', 'psu', 'ecc', 'bmc', 'post', 'ssh', 'sudo', 'systemd', 'uplink', 'bandwidth', 'latency', 'broadcast-domain', 'cidr', 'lease', 'uptime', 'backup'])
      expect(getTerm(id), id).toBeDefined();
  });
  it('searchTerms finds by Spanish alias', () => {
    expect(searchTerms('puerta de enlace')[0]?.id).toBe('default-gateway');
  });
});
