import type { ChangeEvent, ReactNode, Ref, SelectHTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import type { Size } from '../internal/types';
import { Icon } from '../domain/Icon';
import { useFieldControl } from './Field';
import control from './control.module.css';
import styles from './Select.module.css';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'value' | 'multiple'> {
  /** Options as data; alternatively pass <option>/<optgroup> children. */
  options?: ReadonlyArray<SelectOption<T>>;
  value?: T | '';
  onValueChange?: (value: T) => void;
  /** Disabled first entry shown while nothing is chosen ("Elige una interfaz…"). */
  placeholder?: string;
  size?: Size;
  invalid?: boolean;
  mono?: boolean;
  ref?: Ref<HTMLSelectElement>;
  children?: ReactNode;
}

/**
 * Native select with the kit's look: on phones and tablets it opens the system picker, which is the
 * most comfortable way to choose from a list with a finger.
 */
export function Select<T extends string = string>({
  options,
  value,
  onValueChange,
  onChange,
  placeholder,
  size = 'md',
  invalid,
  mono = false,
  className,
  style,
  id,
  required,
  disabled,
  children,
  ref,
  ...rest
}: SelectProps<T>) {
  const field = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'] });
  return (
    <div
      className={cx(control.control, control[size], styles.wrap, field.invalid && control.invalid, field.disabled && control.disabled, className)}
      style={style}
    >
      <select
        {...rest}
        ref={ref}
        id={field.id}
        value={value}
        className={cx(control.native, styles.select, mono && control.mono, value === '' && styles.placeholder)}
        required={field.required}
        disabled={field.disabled}
        aria-invalid={field.invalid || undefined}
        aria-describedby={field.describedBy}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => {
          onChange?.(event);
          onValueChange?.(event.target.value as T);
        }}
      >
        {placeholder !== undefined && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options?.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <Icon name="ChevronDown" size="sm" className={styles.chevron} />
    </div>
  );
}
