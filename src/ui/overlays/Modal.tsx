import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { cx } from '../internal/cx';
import { Portal } from '../internal/Portal';
import { usePresence } from '../internal/usePresence';
import { IconButton } from '../actions/IconButton';
import { createFocusTrap } from './focusTrap';
import { pushOverlay } from './overlayStack';
import { lockScroll } from './scrollLock';
import styles from './Modal.module.css';

export interface ModalProps {
  open: boolean;
  /** Called by the close button, Escape and a press on the backdrop. */
  onClose: () => void;
  title: ReactNode;
  /** Short supporting text under the title (linked with aria-describedby). */
  description?: ReactNode;
  children?: ReactNode;
  /** Bottom row, usually the action buttons. */
  footer?: ReactNode;
  /** Max width: sm 400px · md 560px (default) · lg 820px · full (edge to edge with margins). */
  size?: 'sm' | 'md' | 'lg' | 'full';
  /** false = the learner must choose one of the actions: no ×, backdrop or Escape. */
  dismissible?: boolean;
  /** Element to focus on open (default: `[data-autofocus]` or the first control). */
  initialFocus?: RefObject<HTMLElement | null>;
  /** 'alertdialog' for confirmations that interrupt. */
  role?: 'dialog' | 'alertdialog';
  className?: string;
}

/**
 * Modal dialog: traps focus, closes with Escape, locks the scroll behind and gives focus back to the
 * element that opened it. On phones it takes almost the whole width and its body scrolls.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  initialFocus,
  role = 'dialog',
  className,
}: ModalProps) {
  const presence = usePresence(open);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const pressedBackdrop = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const id = useId();

  useEffect(() => {
    if (!open || !dialogRef.current) return;
    const trap = createFocusTrap(dialogRef.current, {
      initialFocus: () => {
        if (initialFocus?.current) return initialFocus.current;
        const root = dialogRef.current;
        if (!root) return null;
        // Prefer a control in the content over the × button.
        return (
          root.querySelector<HTMLElement>('[data-autofocus]') ??
          root.querySelector<HTMLElement>(
            '[data-modal-body] :is(input, select, textarea, button, a[href]):not([disabled]), [data-modal-footer] :is(button, a[href]):not([disabled])',
          )
        );
      },
    });
    trap.activate();
    const unlock = lockScroll();
    const pop = pushOverlay({ onEscape: () => dismissible && onCloseRef.current() });
    return () => {
      pop();
      unlock();
      trap.deactivate();
    };
  }, [open, dismissible, initialFocus]);

  if (!presence.mounted) return null;

  return (
    <Portal>
      <div
        ref={presence.ref as RefObject<HTMLDivElement>}
        className={styles.root}
        data-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        <div
          className={styles.backdrop}
          onPointerDown={() => (pressedBackdrop.current = true)}
          onClick={() => {
            if (pressedBackdrop.current && dismissible) onClose();
            pressedBackdrop.current = false;
          }}
        />
        <div
          ref={dialogRef}
          role={role}
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={description !== undefined ? `${id}-desc` : undefined}
          className={cx(styles.dialog, styles[size], className)}
          onPointerDown={() => (pressedBackdrop.current = false)}
        >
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
            {dismissible && <IconButton icon="X" label="Cerrar" onClick={onClose} className={styles.close} tooltip={false} />}
          </header>
          {children !== undefined && children !== null && (
            <div className={styles.body} data-modal-body="">
              {children}
            </div>
          )}
          {footer !== undefined && (
            <footer className={styles.footer} data-modal-footer="">
              {footer}
            </footer>
          )}
        </div>
      </div>
    </Portal>
  );
}
