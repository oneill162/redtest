import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { cx } from '../internal/cx';
import { tokenPx } from '../internal/dom';
import { Portal } from '../internal/Portal';
import { usePresence } from '../internal/usePresence';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import { IconButton } from '../actions/IconButton';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { createFocusTrap } from './focusTrap';
import { pushOverlay } from './overlayStack';
import { lockScroll } from './scrollLock';
import type { SnapPoint } from './snap';
import { useSnapSheet } from './useSnapSheet';
import styles from './Sheet.module.css';

export interface SheetProps {
  open: boolean;
  /** Called by the × button, Escape, the backdrop and a drag/flick below the lowest snap point. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Fixed bottom row (actions). */
  footer?: ReactNode;
  /** Extra controls in the header, left of the × button. */
  headerActions?: ReactNode;
  /**
   * true (default): backdrop + focus trap, the rest of the screen is blocked.
   * false: no backdrop; whatever is behind stays visible and usable (inspector over a canvas).
   */
  modal?: boolean;
  /** 'auto' (default): bottom sheet on phones, side panel from 640px. Force one with 'bottom' | 'side'. */
  layout?: 'auto' | 'bottom' | 'side';
  /** Edge used by the side panel (default right). */
  side?: 'right' | 'left';
  /** Width of the side panel. */
  size?: 'sm' | 'md' | 'lg';
  /**
   * Bottom-sheet snap points, ascending: ≤ 1 is a fraction of the screen height, > 1 is px.
   * Default [0.5, 0.92].
   */
  snapPoints?: SnapPoint[];
  /** Controlled snap index (optional). */
  snap?: number;
  defaultSnap?: number;
  onSnapChange?: (index: number) => void;
  /** false = cannot be closed by backdrop, Escape or dragging down (still closes with ×). */
  dismissible?: boolean;
  className?: string;
}

const DEFAULT_SNAPS: SnapPoint[] = [0.5, 0.92];

function subscribeViewport(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  window.visualViewport?.addEventListener('resize', onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    window.visualViewport?.removeEventListener('resize', onChange);
  };
}

function useViewportHeight(): number {
  return useSyncExternalStore(
    subscribeViewport,
    () => Math.round(window.visualViewport?.height ?? window.innerHeight),
    () => 800,
  );
}

/**
 * Secondary surface that slides over the screen: a draggable bottom sheet with snap points on phones
 * and a side panel on tablet/desktop. Drag the handle (or the header) to resize, flick down to close;
 * the handle is also a button, so it works with a tap or the keyboard.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  headerActions,
  modal = true,
  layout = 'auto',
  side = 'right',
  size = 'md',
  snapPoints = DEFAULT_SNAPS,
  snap,
  defaultSnap = 0,
  onSnapChange,
  dismissible = true,
  className,
}: SheetProps) {
  const presence = usePresence(open);
  const breakpoint = useBreakpoint();
  const bottom = layout === 'bottom' || (layout === 'auto' && breakpoint === 'phone');
  const id = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [internalSnap, setInternalSnap] = useState(defaultSnap);
  const snapIndex = snap ?? internalSnap;
  const setSnap = (index: number) => {
    if (snap === undefined) setInternalSnap(index);
    onSnapChange?.(index);
  };

  // Every time it opens it starts from the default snap again.
  const wasOpen = useRef(open);
  if (open && !wasOpen.current && snap === undefined && internalSnap !== defaultSnap) setInternalSnap(defaultSnap);
  wasOpen.current = open;

  const viewportHeight = useViewportHeight();
  const inset = modal ? 0 : tokenPx('--shell-bottom-inset', 0);
  const available = Math.max(0, viewportHeight - inset - tokenPx('--space-5', 24));

  const sheet = useSnapSheet({
    enabled: bottom,
    snapPoints,
    available,
    snap: snapIndex,
    onSnapChange: setSnap,
    onDismiss: dismissible ? () => onCloseRef.current() : undefined,
  });

  useEffect(() => {
    if (!open) return;
    const el = sheet.sheetRef.current;
    if (!el) return;
    if (!modal) {
      // Non-modal: Escape only closes it while the learner is working inside the sheet.
      return pushOverlay({ onEscape: () => dismissible && onCloseRef.current(), scope: () => sheet.sheetRef.current });
    }
    const trap = createFocusTrap(el);
    trap.activate();
    const unlock = lockScroll();
    const pop = pushOverlay({ onEscape: () => dismissible && onCloseRef.current() });
    return () => {
      pop();
      unlock();
      trap.deactivate();
    };
  }, [open, modal, dismissible, sheet.sheetRef]);

  if (!presence.mounted) return null;

  const onHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      sheet.step(1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      sheet.step(-1);
    }
  };

  return (
    <Portal>
      <div
        ref={presence.ref as RefObject<HTMLDivElement>}
        className={cx(styles.root, modal ? styles.modal : styles.nonModal, bottom ? styles.bottom : styles.side, styles[side])}
        data-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        {modal && <div className={styles.backdrop} onClick={() => dismissible && onClose()} />}
        <div
          ref={sheet.sheetRef}
          role="dialog"
          aria-modal={modal ? 'true' : undefined}
          aria-labelledby={`${id}-title`}
          aria-describedby={description !== undefined ? `${id}-desc` : undefined}
          className={cx(styles.sheet, styles[`size-${size}`], className)}
          style={bottom ? { height: sheet.height } : undefined}
          tabIndex={-1}
        >
          <div className={styles.grab} {...(bottom ? sheet.grabProps : {})}>
            {bottom && (
              <button
                type="button"
                className={styles.handle}
                data-sheet-handle=""
                onClick={sheet.cycle}
                onKeyDown={onHandleKeyDown}
                aria-label="Cambiar el tamaño del panel"
              >
                <span className={styles.handleBar} aria-hidden="true" />
                <VisuallyHidden>
                  Tamaño {Math.min(snapIndex, sheet.heights.length - 1) + 1} de {sheet.heights.length}
                </VisuallyHidden>
              </button>
            )}
            <header className={styles.header}>
              <div className={styles.titles}>
                <h2 id={`${id}-title`} className={styles.title}>
                  {title}
                </h2>
                {description !== undefined && (
                  <p id={`${id}-desc`} className={styles.description}>
                    {description}
                  </p>
                )}
              </div>
              {headerActions}
              <IconButton icon="X" label="Cerrar" onClick={onClose} tooltip={false} />
            </header>
          </div>
          <div className={styles.body}>{children}</div>
          {footer !== undefined && <footer className={styles.footer}>{footer}</footer>}
        </div>
      </div>
    </Portal>
  );
}
