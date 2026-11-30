import { cloneElement, useCallback, useId, useState, type MouseEvent, type ReactElement, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { mergeRefs } from '../internal/dom';
import { Floating } from './Floating';
import type { Placement } from './position';
import styles from './Popover.module.css';

type TriggerProps = {
  ref?: Ref<HTMLElement>;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'dialog';
  'aria-controls'?: string;
};

export interface PopoverProps {
  /** Trigger: one element that accepts `ref` and `onClick` (Button, IconButton, a native button…). */
  children: ReactElement<TriggerProps>;
  /** Popover body, or a function that receives `close`. */
  content: ReactNode | ((close: () => void) => ReactNode);
  /** Optional heading shown at the top. */
  title?: ReactNode;
  placement?: Placement;
  /** Controlled state (optional). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Accessible name when there is no `title`. */
  'aria-label'?: string;
  className?: string;
}

/**
 * Small non-modal panel attached to its trigger. Opens on tap/click (works the same with finger and
 * mouse), closes with Escape, an outside press or by tabbing away. Use it for secondary detail,
 * never as the only way to reach essential information.
 */
export function Popover({ children, content, title, placement = 'bottom', open, onOpenChange, className, ...aria }: PopoverProps) {
  const [internal, setInternal] = useState(false);
  const isOpen = open ?? internal;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const id = useId();
  const titleId = `${id}-title`;

  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternal(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );
  const close = useCallback(() => setOpen(false), [setOpen]);

  const trigger = cloneElement(children, {
    ref: mergeRefs(children.props.ref, setAnchor),
    onClick: (event: MouseEvent<HTMLElement>) => {
      children.props.onClick?.(event);
      if (!event.defaultPrevented) setOpen(!isOpen);
    },
    'aria-expanded': isOpen,
    'aria-haspopup': 'dialog',
    'aria-controls': isOpen ? id : undefined,
  });

  return (
    <>
      {trigger}
      <Floating
        id={id}
        open={isOpen}
        anchor={anchor}
        placement={placement}
        role="dialog"
        aria-label={aria['aria-label']}
        aria-labelledby={title !== undefined ? titleId : undefined}
        className={cx(styles.popover, className)}
        onClose={(reason) => {
          close();
          if (reason === 'escape') anchor?.focus();
        }}
      >
        {title !== undefined && (
          <div id={titleId} className={styles.title}>
            {title}
          </div>
        )}
        <div className={styles.body}>{typeof content === 'function' ? content(close) : content}</div>
      </Floating>
    </>
  );
}
