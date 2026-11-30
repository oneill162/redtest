import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import styles from './choice.module.css';

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'children' | 'role'> {
  onCheckedChange?: (checked: boolean) => void;
  /** Label text (omit it when the switch sits inside a <Field>, and pass aria-label or id instead). */
  children?: ReactNode;
  description?: ReactNode;
  /** Put the switch at the end of the row (settings lists). */
  align?: 'start' | 'end';
  ref?: Ref<HTMLInputElement>;
}

/** On/off toggle that applies immediately (settings, "interface shutdown"…). */
export function Switch({ onCheckedChange, onChange, children, description, align = 'start', className, style, disabled, ref, ...rest }: SwitchProps) {
  return (
    <label className={cx(styles.row, align === 'end' && styles.reverse, disabled && styles.disabled, className)} style={style}>
      <span className={styles.control}>
      <input
        {...rest}
        ref={ref}
        type="checkbox"
        role="switch"
        className={styles.native}
        disabled={disabled}
        onChange={(event) => {
          onChange?.(event);
          onCheckedChange?.(event.target.checked);
        }}
      />
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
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
