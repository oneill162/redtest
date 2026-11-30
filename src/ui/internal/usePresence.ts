import { useCallback, useEffect, useRef, useState, type AnimationEvent } from 'react';

export interface Presence {
  /** Keep the element in the tree while this is true (stays true during the exit animation). */
  mounted: boolean;
  /** Put this in `data-state`; CSS plays the enter animation on "open" and the exit one on "closed". */
  state: 'open' | 'closed';
  /** Attach to the animated root element. */
  onAnimationEnd: (event: AnimationEvent<HTMLElement>) => void;
  ref: React.RefObject<HTMLElement | null>;
}

/** Safety net in case `animationend` never arrives (hidden tab, interrupted animation). */
const EXIT_FALLBACK_MS = 700;

/**
 * Mount/unmount with CSS exit animations and no animation library:
 * the element stays mounted with data-state="closed" until its exit animation ends.
 * If the element has no running animation (tests, reduced motion) it unmounts right away.
 */
export function usePresence(open: boolean): Presence {
  const [mounted, setMounted] = useState(open);
  const ref = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const el = ref.current;
    const style = el ? getComputedStyle(el) : null;
    const animated =
      !!style && !!style.animationName && style.animationName !== 'none' && Number.parseFloat(style.animationDuration || '0') > 0;
    if (!animated) {
      setMounted(false);
      return;
    }
    timer.current = setTimeout(() => setMounted(false), EXIT_FALLBACK_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [open, mounted]);

  const onAnimationEnd = useCallback(
    (event: AnimationEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (!open) setMounted(false);
    },
    [open],
  );

  return { mounted, state: open ? 'open' : 'closed', onAnimationEnd, ref };
}
