import { useCallback, useEffect, useRef, useState } from 'react';
import { navigate, useLocation } from '@/app/router';

function pick<T extends Record<string, string>>(defaults: T, source: Record<string, string>): T {
  const out: Record<string, string> = {};
  for (const key of Object.keys(defaults)) out[key] = source[key] ?? defaults[key];
  return out as T;
}

function serialize(values: Record<string, string>, defaults: Record<string, string>): string {
  return Object.keys(defaults)
    .map((k) => `${k}=${values[k] ?? ''}`)
    .join('&');
}

/**
 * Tool state that lives in the URL query (`#/herramientas/subnet?ip=10.0.0.1&prefix=24`).
 * Local state is the source of truth while typing; the URL is updated with `replace`.
 * If the URL changes from outside (a lesson link), the new values are adopted.
 */
export function useToolQuery<T extends Record<string, string>>(
  query: Record<string, string>,
  defaults: T,
): [T, (patch: Partial<T>) => void] {
  const { segments } = useLocation();
  const defaultsRef = useRef(defaults);
  const [values, setValues] = useState<T>(() => pick(defaults, query));
  const written = useRef(serialize(values, defaults));
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;

  useEffect(() => {
    const incoming = pick(defaultsRef.current, query);
    const ser = serialize(incoming, defaultsRef.current);
    if (ser !== written.current) {
      written.current = ser;
      setValues(incoming);
    }
  }, [query]);

  const update = useCallback((patch: Partial<T>) => {
    setValues((prev) => {
      const next = { ...prev, ...patch } as T;
      written.current = serialize(next, defaultsRef.current);
      const q: Record<string, string> = {};
      for (const k of Object.keys(defaultsRef.current)) if (next[k] !== '' && next[k] !== defaultsRef.current[k]) q[k] = next[k];
      queueMicrotask(() => navigate(segmentsRef.current.join('/'), { replace: true, query: q }));
      return next;
    });
  }, []);

  return [values, update];
}
