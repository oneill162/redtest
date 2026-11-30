import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const noop = () => () => {};

/** Renders children at the end of <body> so overlays escape clipping and stacking contexts. */
export function Portal({ children }: { children: ReactNode }) {
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!ready) return null;
  return createPortal(children, document.body);
}
