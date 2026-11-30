import { useSettings } from '@/lib/settings';
import { useMediaQuery } from './useMediaQuery';

/**
 * True when motion should be minimised: the system asks for it OR the learner turned it on in Ajustes.
 * CSS transitions/animations are already neutralised globally; use this for JS-driven motion
 * (packet animations, motion/react sequences, auto-scroll).
 */
export function useReducedMotion(): boolean {
  const system = useMediaQuery('(prefers-reduced-motion: reduce)');
  const app = useSettings((state) => state.reducedMotion);
  return system || app;
}

/** Non-hook variant for imperative code (timers, rAF loops). */
export function prefersReducedMotion(): boolean {
  const system = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return system || useSettings.getState().reducedMotion;
}
