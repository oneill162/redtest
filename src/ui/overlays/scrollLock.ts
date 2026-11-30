/** Reference-counted scroll lock for modal surfaces (see `:root[data-scroll-locked]` in global.css). */
let locks = 0;

export function lockScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  locks += 1;
  document.documentElement.setAttribute('data-scroll-locked', '');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks = Math.max(0, locks - 1);
    if (locks === 0) document.documentElement.removeAttribute('data-scroll-locked');
  };
}

export function scrollLockCount(): number {
  return locks;
}
