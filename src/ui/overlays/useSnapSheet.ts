import { useCallback, useEffect, useMemo, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { usePointerDrag } from '../hooks/usePointerDrag';
import { dragHeight, pickSnap, resolveSnapHeights, type SnapPoint } from './snap';

export interface UseSnapSheetOptions {
  /** Turn the drag behaviour on (phones) or off (side-panel layouts). */
  enabled: boolean;
  snapPoints: SnapPoint[];
  /** Height in px the sheet may use at most. */
  available: number;
  /** Current snap index. */
  snap: number;
  onSnapChange: (index: number) => void;
  /** When given, dragging/flicking below the lowest snap dismisses the sheet. */
  onDismiss?: () => void;
}

export interface SnapSheet {
  sheetRef: React.RefObject<HTMLDivElement | null>;
  /** Snap heights in px (ascending). */
  heights: number[];
  /** Height in px for the current snap; put it in the sheet's style. */
  height: number;
  /** Spread on the grab area (handle + header). */
  grabProps: { onPointerDown: (event: ReactPointerEvent) => void; style: CSSProperties };
  isDragging: boolean;
  /** Next snap point, wrapping to the first (handle click). */
  cycle: () => void;
  /** Move one snap up (+1) or down (-1); going below the first dismisses when allowed. */
  step: (direction: 1 | -1) => void;
}

const INTERACTIVE = 'a, button:not([data-sheet-handle]), input, select, textarea, [role="slider"], [data-no-drag]';

/** Drag-to-resize behaviour shared by <Sheet> and the phone panel of <Workspace>. */
export function useSnapSheet({ enabled, snapPoints, available, snap, onSnapChange, onDismiss }: UseSnapSheetOptions): SnapSheet {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const heights = useMemo(() => resolveSnapHeights(snapPoints, available), [snapPoints, available]);
  const index = Math.min(Math.max(0, snap), heights.length - 1);
  const height = heights[index];
  const startHeight = useRef(0);
  const latest = useRef({ heights, index, onSnapChange, onDismiss });
  latest.current = { heights, index, onSnapChange, onDismiss };

  const settle = useCallback((target: number) => {
    const el = sheetRef.current;
    if (!el) return;
    delete el.dataset.dragging;
    el.style.height = `${target}px`;
  }, []);

  const { dragProps, isDragging } = usePointerDrag({
    axis: 'y',
    disabled: !enabled,
    shouldStart: (event) => !(event.target as Element).closest?.(INTERACTIVE),
    onStart: () => {
      const el = sheetRef.current;
      if (!el) return;
      startHeight.current = el.getBoundingClientRect().height;
      el.dataset.dragging = 'true';
    },
    onMove: (info) => {
      const el = sheetRef.current;
      if (!el) return;
      const { heights: list, onDismiss: dismiss } = latest.current;
      el.style.height = `${Math.max(0, dragHeight(startHeight.current, info.dy, list, !!dismiss))}px`;
    },
    onEnd: (info) => {
      const el = sheetRef.current;
      if (!el) return;
      const { heights: list, onDismiss: dismiss, onSnapChange: change } = latest.current;
      const current = el.getBoundingClientRect().height;
      const target = pickSnap(list, current, info.vy, { dismissible: !!dismiss });
      if (target < 0) {
        delete el.dataset.dragging;
        dismiss?.();
        return;
      }
      settle(list[target]);
      change(target);
    },
    onCancel: () => settle(latest.current.heights[latest.current.index]),
  });

  // Keep the DOM in sync when the snap changes from outside or the available space changes.
  useEffect(() => {
    const el = sheetRef.current;
    if (el && !el.dataset.dragging) el.style.height = enabled ? `${height}px` : '';
  }, [enabled, height]);

  const cycle = useCallback(() => {
    const { heights: list, index: current, onSnapChange: change } = latest.current;
    change((current + 1) % list.length);
  }, []);

  const step = useCallback((direction: 1 | -1) => {
    const { heights: list, index: current, onSnapChange: change, onDismiss: dismiss } = latest.current;
    const next = current + direction;
    if (next < 0) dismiss?.();
    else if (next < list.length) change(next);
  }, []);

  return { sheetRef, heights, height, grabProps: dragProps, isDragging, cycle, step };
}
