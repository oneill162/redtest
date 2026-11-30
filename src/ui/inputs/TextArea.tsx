import { useLayoutEffect, useRef, type ChangeEvent, type Ref, type TextareaHTMLAttributes } from 'react';
import { cx } from '../internal/cx';
import { mergeRefs } from '../internal/dom';
import { useFieldControl } from './Field';
import control from './control.module.css';
import styles from './TextArea.module.css';

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  onValueChange?: (value: string) => void;
  invalid?: boolean;
  /** Monospace (configuration files, scripts). */
  mono?: boolean;
  /** Grow with the content instead of scrolling (up to `maxRows`). */
  autoGrow?: boolean;
  maxRows?: number;
  ref?: Ref<HTMLTextAreaElement>;
}

/** Multi-line text field. */
export function TextArea({
  onValueChange,
  onChange,
  invalid,
  mono = false,
  autoGrow = false,
  maxRows = 12,
  rows = 3,
  className,
  style,
  id,
  required,
  disabled,
  value,
  ref,
  ...rest
}: TextAreaProps) {
  const field = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': rest['aria-describedby'] });
  const inner = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || !autoGrow) return;
    el.style.height = 'auto';
    const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 24;
    el.style.height = `${Math.min(el.scrollHeight, line * maxRows + (el.offsetHeight - el.clientHeight) + 16)}px`;
  }, [autoGrow, maxRows, value]);

  return (
    <div
      className={cx(control.control, styles.wrap, field.invalid && control.invalid, field.disabled && control.disabled, className)}
      style={style}
    >
      <textarea
        autoCapitalize="none"
        spellCheck={false}
        {...rest}
        ref={mergeRefs(ref, inner)}
        id={field.id}
        rows={rows}
        value={value}
        className={cx(control.native, styles.textarea, mono && control.mono, autoGrow && styles.autoGrow)}
        required={field.required}
        disabled={field.disabled}
        aria-invalid={field.invalid || undefined}
        aria-describedby={field.describedBy}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => {
          onChange?.(event);
          onValueChange?.(event.target.value);
        }}
      />
    </div>
  );
}
