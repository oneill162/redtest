/**
 * React bindings for the simulator: `useSyncExternalStore` on `sim.subscribe` / `sim.version`.
 *
 *   const version = useSimVersion(sim);                               // re-render on every change
 *   const ids = useSimSelector(sim, selectDeviceIds, shallowEqual);   // re-render only when the list changes
 *   const node = useSimSelector(sim, (s) => selectDeviceNode(s, id), shallowEqual, [id]);
 *
 * Selectors must return fresh data derived from `sim` (never references into `sim.state`, which is mutated in
 * place). Pass in `deps` everything the selector closes over besides the simulator.
 */
import { useMemo, useRef, useSyncExternalStore } from 'react';
import type { Simulator } from '@/sim/api';

/** Minimal part of the simulator these helpers need (handy for tests). */
export type SimSource = Pick<Simulator, 'version' | 'subscribe'>;

/**
 * Memoised snapshot reader: runs `selector` at most once per simulator version and keeps returning the previous
 * object while the new result is equal, so `useSyncExternalStore` sees a stable value.
 */
export function createSelectorSnapshot<S extends SimSource, T>(sim: S, selector: (sim: S) => T, isEqual: (a: T, b: T) => boolean = Object.is): () => T {
  let has = false;
  let version = -1;
  let value!: T;
  return () => {
    if (has && sim.version === version) return value;
    const next = selector(sim);
    version = sim.version;
    if (!has || !isEqual(value, next)) value = next;
    has = true;
    return value;
  };
}

/** Re-renders on every observable simulator change. Prefer `useSimSelector` in anything that is drawn often. */
export function useSimVersion(sim: Simulator): number {
  return useSyncExternalStore(
    sim.subscribe.bind(sim),
    () => sim.version,
    () => sim.version,
  );
}

const NO_DEPS: readonly unknown[] = [];

/** Subscribes to a derived value; the component re-renders only when `isEqual` says it changed. */
export function useSimSelector<T>(
  sim: Simulator,
  selector: (sim: Simulator) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
  deps: readonly unknown[] = NO_DEPS,
): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const equalRef = useRef(isEqual);
  equalRef.current = isEqual;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const subscribe = useMemo(() => sim.subscribe.bind(sim), [sim]);
  const getSnapshot = useMemo(
    () =>
      createSelectorSnapshot(
        sim,
        (s) => selectorRef.current(s),
        (a: T, b: T) => equalRef.current(a, b),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, ...deps],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
