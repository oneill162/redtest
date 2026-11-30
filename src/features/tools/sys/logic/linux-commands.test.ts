import { describe, expect, it } from 'vitest';
import { LINUX_CATEGORIES, LINUX_COMMANDS, getLinuxCommand, searchLinuxCommands } from './linux-commands';

describe('linux dataset', () => {
  it('has at least 120 commands, unique names', () => {
    expect(LINUX_COMMANDS.length).toBeGreaterThanOrEqual(120);
    expect(new Set(LINUX_COMMANDS.map((c) => c.name)).size).toBe(LINUX_COMMANDS.length);
  });
  it('every command is complete', () => {
    const cats = new Set(LINUX_CATEGORIES.map((c) => c.id));
    for (const c of LINUX_COMMANDS) {
      expect(cats.has(c.category), c.name).toBe(true);
      expect(c.purpose.length, c.name).toBeGreaterThan(8);
      expect(c.examples.length, c.name).toBeGreaterThanOrEqual(1);
      expect(c.examples.length, c.name).toBeLessThanOrEqual(3);
      for (const e of c.examples) expect(e.explanation.length, c.name).toBeGreaterThan(3);
      expect(c.related.length, c.name).toBeGreaterThan(0);
    }
  });
  it('related commands exist', () => {
    const names = new Set(LINUX_COMMANDS.map((c) => c.name));
    const missing = LINUX_COMMANDS.flatMap((c) => c.related.filter((r) => !names.has(r)).map((r) => `${c.name}->${r}`));
    expect(missing).toEqual([]);
  });
  it('destructive commands carry a danger warning', () => {
    for (const n of ['rm', 'dd', 'mkfs', 'fdisk', 'userdel', 'shred', 'iptables', 'kill']) expect(getLinuxCommand(n)?.danger, n).toBeTruthy();
    expect(getLinuxCommand('ls')?.danger).toBeUndefined();
  });
});

describe('searchLinuxCommands', () => {
  const names = (q: string) => searchLinuxCommands(q).map((r) => r.command.name);
  it('finds df and du for "espacio en disco"', () => {
    const r = names('espacio en disco').slice(0, 4);
    expect(r).toContain('df');
    expect(r).toContain('du');
  });
  it('finds by English query', () => {
    expect(names('disk space').slice(0, 4)).toContain('df');
    expect(names('open ports').slice(0, 3)).toContain('ss');
  });
  it('exact name ranks first and accents are ignored', () => {
    expect(names('grep')[0]).toBe('grep');
    expect(names('contraseña')).toContain('passwd');
    expect(names('contrasena')).toContain('passwd');
  });
  it('handles empty and nonsense queries', () => {
    expect(searchLinuxCommands('')).toEqual([]);
    expect(searchLinuxCommands('qqqzzzxx')).toEqual([]);
  });
  it('filters by category and limit', () => {
    const r = searchLinuxCommands('red', { category: 'networking', limit: 3 });
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r.every((x) => x.command.category === 'networking')).toBe(true);
  });
});
