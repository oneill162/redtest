import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToastStore } from './toastStore';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('toast queue', () => {
  it('shows up to maxVisible and queues the rest', () => {
    const s = createToastStore({ maxVisible: 2 });
    s.show('info', 'a');
    s.show('info', 'b');
    s.show('info', 'c');
    expect(s.getSnapshot().visible).toHaveLength(2);
    expect(s.getSnapshot().queued).toBe(1);
  });
  it('promotes a queued toast when one is removed', () => {
    const s = createToastStore({ maxVisible: 1, exitMs: 10 });
    const first = s.show('success', 'a');
    s.show('success', 'b');
    s.dismiss(first);
    vi.advanceTimersByTime(20);
    const snap = s.getSnapshot();
    expect(snap.visible.map((t) => t.message)).toEqual(['b']);
    expect(snap.queued).toBe(0);
  });
  it('auto-dismisses after its duration', () => {
    const s = createToastStore({ exitMs: 10 });
    s.show('success', 'hola', { duration: 1000 });
    vi.advanceTimersByTime(1000 + 20);
    expect(s.getSnapshot().visible).toHaveLength(0);
  });
  it('pause stops the timer and resume restarts it', () => {
    const s = createToastStore({ exitMs: 10 });
    const id = s.show('info', 'x', { duration: 1000 });
    s.pause(id);
    vi.advanceTimersByTime(5000);
    expect(s.getSnapshot().visible).toHaveLength(1);
    s.resume(id);
    vi.advanceTimersByTime(1100);
    expect(s.getSnapshot().visible).toHaveLength(0);
  });
  it('reusing an id updates in place instead of stacking', () => {
    const s = createToastStore();
    s.show('info', 'uno', { id: 'k' });
    s.show('info', 'dos', { id: 'k' });
    expect(s.getSnapshot().visible).toHaveLength(1);
    expect(s.getSnapshot().visible[0].message).toBe('dos');
  });
  it('clear empties visible and queued', () => {
    const s = createToastStore({ maxVisible: 1 });
    s.show('info', 'a');
    s.show('info', 'b');
    s.clear();
    expect(s.getSnapshot()).toMatchObject({ queued: 0 });
    expect(s.getSnapshot().visible).toHaveLength(0);
  });
});
