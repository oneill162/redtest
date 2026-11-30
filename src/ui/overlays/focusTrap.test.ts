// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createFocusTrap } from './focusTrap';

function setup() {
  document.body.innerHTML = `<button id="outside">fuera</button><div id="box" tabindex="-1"><button id="a">A</button><button id="b">B</button></div>`;
  const q = (id: string) => document.getElementById(id) as HTMLElement;
  return { outside: q('outside'), box: q('box'), a: q('a'), b: q('b') };
}
const tab = (el: Element, shiftKey = false) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));

afterEach(() => (document.body.innerHTML = ''));

describe('focus trap', () => {
  it('moves focus inside on activate and restores it on deactivate', () => {
    const { outside, box, a } = setup();
    outside.focus();
    const trap = createFocusTrap(box);
    trap.activate();
    expect(document.activeElement).toBe(a);
    trap.deactivate();
    expect(document.activeElement).toBe(outside);
  });
  it('wraps Tab from the last control to the first and Shift+Tab backwards', () => {
    const { box, a, b } = setup();
    const trap = createFocusTrap(box);
    trap.activate();
    b.focus();
    tab(b);
    expect(document.activeElement).toBe(a);
    tab(a, true);
    expect(document.activeElement).toBe(b);
    trap.deactivate();
  });
  it('pulls back focus that escapes', () => {
    const { outside, box, a } = setup();
    const trap = createFocusTrap(box);
    trap.activate();
    outside.focus();
    expect(box.contains(document.activeElement)).toBe(true);
    expect([a].length).toBe(1);
    trap.deactivate();
  });
});
