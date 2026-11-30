import { useId, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import { useFieldControl } from './Field';
import styles from './choice.module.css';

export interface RadioOption<T extends string = string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string = string> extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  options: ReadonlyArray<RadioOption<T>>;
  value: T | null;
  onValueChange: (value: T) => void;
  /** Form field name (generated when omitted). */
  name?: string;
  orientation?: 'vertical' | 'horizontal';
  /** 'card' draws each option as a bordered row: bigger targets for quizzes and choices with descriptions. */
  variant?: 'plain' | 'card';
  disabled?: boolean;
  invalid?: boolean;
  required?: boolean;
  ref?: Ref<HTMLDivElement>;
}

/** One choice among a few visible options (native radios: arrow keys move the selection). */
export function RadioGroup<T extends string = string>({
  options,
  value,
  onValueChange,
  name,
  orientation = 'vertical',
  variant = 'plain',
  disabled,
  invalid,
  required,
  className,
  id,
  ref,
  ...rest
}: RadioGroupProps<T>) {
  const auto = useId();
  const field = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'] });
  return (
    <div
      {...rest}
      ref={ref}
      id={field.id}
      role="radiogroup"
      aria-labelledby={rest['aria-labelledby'] ?? (rest['aria-label'] ? undefined : field.labelId)}
      aria-describedby={field.describedBy}
      aria-invalid={field.invalid || undefined}
      aria-required={field.required || undefined}
      className={cx(styles.group, styles[orientation], className)}
    >
      {options.map((option) => {
        const isDisabled = field.disabled || option.disabled;
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            className={cx(styles.row, variant === 'card' && styles.card, checked && styles.checked, isDisabled && styles.disabled)}
          >
            <span className={styles.control}>
            <input
              type="radio"
              className={styles.native}
              name={name ?? auto}
              value={option.value}
              checked={checked}
              disabled={isDisabled}
              onChange={() => onValueChange(option.value)}
            />
            <span className={cx(styles.box, styles.radio, field.invalid && styles.invalid)} aria-hidden="true">
              <span className={styles.dot} />
            </span>
            </span>
            <span className={styles.text}>
              <span className={styles.label}>{option.label}</span>
              {option.description !== undefined && <span className={styles.description}>{option.description}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}
