import { describe, expect, it } from 'vitest';
import { History } from './history';

describe('History', () => {
  it('walks back and forth and restores the line being typed', () => {
    const history = new History();
    history.add('enable');
    history.add('configure terminal');
    history.add('show running-config');

    expect(history.prev('sho')).toBe('show running-config');
    expect(history.prev('ignored')).toBe('configure terminal');
    expect(history.prev('ignored')).toBe('enable');
    expect(history.prev('ignored')).toBeNull(); // already at the oldest
    expect(history.next()).toBe('configure terminal');
    expect(history.next()).toBe('show running-config');
    expect(history.next()).toBe('sho'); // the stashed draft
    expect(history.next()).toBeNull();
  });

  it('collapses consecutive duplicates only', () => {
    const history = new History();
    history.add('ping 10.0.0.1');
    history.add('ping 10.0.0.1');
    history.add('show arp');
    history.add('ping 10.0.0.1');
    expect(history.list).toEqual(['ping 10.0.0.1', 'show arp', 'ping 10.0.0.1']);
  });

  it('ignores blank lines', () => {
    const history = new History();
    history.add('');
    history.add('   ');
    expect(history.list).toEqual([]);
    expect(history.prev('x')).toBeNull();
  });

  it('adding a line returns navigation to the newest position', () => {
    const history = new History();
    history.add('a');
    history.add('b');
    history.prev('');
    history.prev('');
    history.add('c');
    expect(history.prev('')).toBe('c');
  });

  it('keeps at most `max` entries', () => {
    const history = new History(3);
    for (const line of ['1', '2', '3', '4', '5']) history.add(line);
    expect(history.list).toEqual(['3', '4', '5']);
  });
});
