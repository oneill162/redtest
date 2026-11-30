import { describe, expect, it } from 'vitest';
import { href, parseHash } from './router';
import { matchRoute } from './routes';

describe('router', () => {
  it('parses segments and query', () => {
    expect(parseHash('#/herramientas/subnet?ip=10.0.0.1&x=a%20b')).toEqual({ segments: ['herramientas', 'subnet'], query: { ip: '10.0.0.1', x: 'a b' } });
    expect(parseHash('')).toEqual({ segments: [], query: {} });
    expect(parseHash('#/')).toEqual({ segments: [], query: {} });
  });
  it('builds hrefs', () => {
    expect(href('labs/vlan')).toBe('#/labs/vlan');
    expect(href('/labs', { a: 1, b: undefined })).toBe('#/labs?a=1');
  });
  it('matches routes, the hidden kit and falls back to home', () => {
    expect(matchRoute(['labs', 'x']).route.id).toBe('labs');
    expect(matchRoute(['labs', 'x']).path).toEqual(['x']);
    expect(matchRoute(['_ui']).route.id).toBe('ui-kit');
    expect(matchRoute(['nope']).route.id).toBe('home');
    expect(matchRoute([]).route.id).toBe('home');
  });
});
