/**
 * Keeps track of open overlays so Escape only closes the top-most one
 * (a popover inside a modal closes first; the modal stays).
 */
export interface OverlayLayer {
  onEscape: (event: KeyboardEvent) => void;
  /** When set, Escape only reaches this layer while focus is inside the element (non-modal panels). */
  scope?: () => Element | null;
}

const layers: OverlayLayer[] = [];
let listening = false;

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (layer.scope) {
      const el = layer.scope();
      if (!el || !el.contains(document.activeElement)) continue;
    }
    event.stopPropagation();
    layer.onEscape(event);
    return;
  }
}

/** Registers an open overlay; returns the function that removes it. */
export function pushOverlay(layer: OverlayLayer): () => void {
  layers.push(layer);
  if (!listening && typeof document !== 'undefined') {
    document.addEventListener('keydown', onKeyDown);
    listening = true;
  }
  return () => {
    const index = layers.indexOf(layer);
    if (index >= 0) layers.splice(index, 1);
    if (layers.length === 0 && listening) {
      document.removeEventListener('keydown', onKeyDown);
      listening = false;
    }
  };
}

export function overlayCount(): number {
  return layers.length;
}
