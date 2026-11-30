import { useCallback, useEffect, useRef, useState } from 'react';
import { loadJSON, removeKey, saveJSON } from '@/lib/storage';

type Listener = (value: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

function emit(key: string, value: unknown, source: Listener): void {
  for (const listener of listeners.get(key) ?? []) if (listener !== source) listener(value);
}

/**
 * useState persisted on the device through `@/lib/storage` (JSON-serialisable values only).
 * Every component using the same key stays in sync.
 *   const [tab, setTab, resetTab] = useLocalState('labs:last-tab', 'topologia');
 */
export function useLocalState<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void, () => void] {
  const initialRef = useRef(initial);
  const [value, setValue] = useState<T>(() => loadJSON<T>(key, initial));
  const valueRef = useRef(value);
  valueRef.current = value;

  // Re-read when the key changes and subscribe to other users of the same key.
  const listenerRef = useRef<Listener>(() => {});
  useEffect(() => {
    const listener: Listener = (next) => setValue(next as T);
    listenerRef.current = listener;
    let set = listeners.get(key);
    if (!set) listeners.set(key, (set = new Set()));
    set.add(listener);
    setValue(loadJSON<T>(key, initialRef.current));
    return () => {
      set.delete(listener);
      if (set.size === 0) listeners.delete(key);
    };
  }, [key]);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(valueRef.current) : next;
      valueRef.current = resolved;
      setValue(resolved);
      saveJSON(key, resolved);
      emit(key, resolved, listenerRef.current);
    },
    [key],
  );

  const reset = useCallback(() => {
    removeKey(key);
    valueRef.current = initialRef.current;
    setValue(initialRef.current);
    emit(key, initialRef.current, listenerRef.current);
  }, [key]);

  return [value, update, reset];
}
