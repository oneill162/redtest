import { useCallback, useRef, useState } from 'react';

export interface ElementSize {
  width: number;
  height: number;
}

const ZERO: ElementSize = { width: 0, height: 0 };

/**
 * Tracks the content-box size of an element with ResizeObserver.
 *   const [ref, size] = useElementSize<HTMLDivElement>();
 *   <div ref={ref}>…{size.width}</div>
 */
export function useElementSize<T extends Element = HTMLDivElement>(): [(node: T | null) => void, ElementSize] {
  const [size, setSize] = useState<ElementSize>(ZERO);
  const observer = useRef<ResizeObserver | null>(null);

  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    const update = (width: number, height: number) =>
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    const rect = node.getBoundingClientRect();
    update(rect.width, rect.height);
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) update(entry.contentRect.width, entry.contentRect.height);
    });
    observer.current.observe(node);
  }, []);

  return [ref, size];
}
