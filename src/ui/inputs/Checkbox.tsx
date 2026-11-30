import { useEffect, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { mergeRefs } from '../internal/dom';
import { Icon } from '../domain/Icon';
import styles from './choice.module.css';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'children'> {
  onCheckedChange?: (checked: boolean) => void;
  /** Mixed state (some children selected). */
  indeterminate?: boolean;
  /** Label text. */
  children?: ReactNode;
  /** Secondary line under the label. */
  description?: ReactNode;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Checkbox with its label; the whole row (≥ 44px) is the touch target. */
export function Checkbox({
  onCheckedChange,
  onChange,
  indeterminate = false,
  children,
  description,
  invalid,
  className,
  style,
  disabled,
  ref,
  ...rest
}: CheckboxProps) {
  const inner = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (inner.current) inner.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <label className={cx(styles.row, disabled && styles.disabled, className)} style={style}>
      <span className={styles.control}>
      <input
        {...rest}
        ref={mergeRefs(ref, inner)}
        type="checkbox"
        className={styles.native}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(event) => {
          onChange?.(event);
          onCheckedChange?.(event.target.checked);
        }}
      />
      <span className={cx(styles.box, styles.check, invalid && styles.invalid)} aria-hidden="true">
        <Icon name={indeterminate ? 'Minus' : 'Check'} size="sm" className={styles.mark} strokeWidth={3} />
      </span>
      </span>
      {(children !== undefined || description !== undefined) && (
        <span className={styles.text}>
          {children !== undefined && <span className={styles.label}>{children}</span>}
          {description !== undefined && <span className={styles.description}>{description}</span>}
        </span>
      )}
    </label>
  );
}
