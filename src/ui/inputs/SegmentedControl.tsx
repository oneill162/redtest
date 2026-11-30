import { useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import type { Size } from '../internal/types';
import { renderIcon, type IconLike } from '../domain/Icon';
import { useFieldControl } from './Field';
import styles from './SegmentedControl.module.css';

export interface SegmentOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: IconLike;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string = string> extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onValueChange: (value: T) => void;
  size?: Size;
  /** Stretch to the container width with equal segments. */
  fullWidth?: boolean;
  /** Show only the icons (labels stay available to screen readers). */
  iconOnly?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLDivElement>;
}

/**
 * Compact switch between 2–5 modes or views (Decimal | Binario, Topología | CLI).
 * Behaves as a radio group: arrow keys move the selection.
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  size = 'md',
  fullWidth = false,
  iconOnly = false,
  disabled,
  className,
  id,
  ref,
  ...rest
}: SegmentedControlProps<T>) {
  const field = useFieldControl({ id, disabled, 'aria-describedby': rest['aria-describedby'] });
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.filter((option) => !option.disabled);
    const index = enabled.findIndex((option) => option.value === value);
    let next = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % enabled.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + enabled.length) % enabled.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next];
    if (!target) return;
    onValueChange(target.value);
    buttons.current.get(target.value)?.focus();
  };

  return (
    <div
      {...rest}
      ref={ref}
      id={field.id}
      role="radiogroup"
      aria-labelledby={rest['aria-labelledby'] ?? (rest['aria-label'] ? undefined : field.labelId)}
      aria-describedby={field.describedBy}
      aria-disabled={field.disabled || undefined}
      className={cx(styles.group, styles[size], fullWidth && styles.fullWidth, className)}
      onKeyDown={move}
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node) buttons.current.set(option.value, node);
              else buttons.current.delete(option.value);
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={field.disabled || option.disabled}
            className={cx(styles.segment, checked && styles.checked)}
            onClick={() => !checked && onValueChange(option.value)}
          >
            {option.icon !== undefined && renderIcon(option.icon, { size: 'sm' })}
            {iconOnly && option.icon !== undefined ? <VisuallyHidden>{option.label}</VisuallyHidden> : <span>{option.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
