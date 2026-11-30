import type { ChangeEvent, InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import type { Size } from '../internal/types';
import { useFieldControl } from './Field';
import control from './control.module.css';

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> {
  /** Convenience change handler with just the text (native onChange also works). */
  onValueChange?: (value: string) => void;
  /** sm 36px · md 44px (default) · lg 52px. */
  size?: Size;
  invalid?: boolean;
  /** Monospace text for addresses, commands and config values. */
  mono?: boolean;
  /** Content before the text (icon, "http://"). */
  leading?: ReactNode;
  /** Content after the text (unit, "/24", an icon button). */
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

/** Single-line text field. Inside a <Field> it wires itself to the label, hint and error. */
export function TextInput({
  onValueChange,
  onChange,
  size = 'md',
  invalid,
  mono = false,
  leading,
  trailing,
  className,
  style,
  id,
  required,
  disabled,
  ref,
  ...rest
}: TextInputProps) {
  const field = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'] });
  return (
    <div
      className={cx(control.control, control[size], field.invalid && control.invalid, field.disabled && control.disabled, className)}
      style={style}
    >
      {leading !== undefined && <span className={cx(control.adornment, control.leading)}>{leading}</span>}
      <input
        type="text"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...rest}
        ref={ref}
        id={field.id}
        className={cx(control.native, mono && control.mono)}
        required={field.required}
        disabled={field.disabled}
        aria-invalid={field.invalid || undefined}
        aria-describedby={field.describedBy}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          onChange?.(event);
          onValueChange?.(event.target.value);
        }}
      />
      {trailing !== undefined && <span className={cx(control.adornment, control.trailing)}>{trailing}</span>}
    </div>
  );
}
