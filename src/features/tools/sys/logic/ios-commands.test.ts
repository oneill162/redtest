import { describe, expect, it } from 'vitest';
import { IOS_COMMANDS, IOS_GROUPS, IOS_MODES, iosCommandsByGroup, searchIosCommands } from './ios-commands';

describe('ios dataset', () => {
  it('has at least 80 commands covering every group', () => {
    expect(IOS_COMMANDS.length).toBeGreaterThanOrEqual(80);
    for (const g of IOS_GROUPS) expect(iosCommandsByGroup(g.id).length, g.id).toBeGreaterThanOrEqual(5);
  });
  it('is complete and consistent', () => {
    for (const c of IOS_COMMANDS) {
      expect(IOS_MODES[c.mode], c.command).toBeDefined();
      expect(c.purpose.length, c.command).toBeGreaterThan(10);
      expect(c.example.length, c.command).toBeGreaterThan(3);
      if (c.group !== 'show') expect(c.verify, c.command).not.toBe('');
    }
  });
  it('searches in Spanish and English', () => {
    expect(searchIosCommands('trunk')[0].command.command).toContain('trunk');
    expect(searchIosCommands('puerto de acceso vlan').length).toBeGreaterThan(0);
    expect(searchIosCommands('guardar configuración')[0].command.command).toBe('copy running-config startup-config');
    expect(searchIosCommands('')).toEqual([]);
    expect(searchIosCommands('trunk', { platform: 'router' }).every((r) => r.command.platform !== 'switch')).toBe(true);
  });
});
