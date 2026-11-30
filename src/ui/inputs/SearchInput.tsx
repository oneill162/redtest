import { useRef, type InputHTMLAttributes, type KeyboardEvent, type Ref } from 'react';
import { cx } from '../internal/cx';
import { mergeRefs } from '../internal/dom';
import type { Size } from '../internal/types';
import { Icon } from '../domain/Icon';
import { useFieldControl } from './Field';
import control from './control.module.css';
import styles from './SearchInput.module.css';

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'value' | 'type'> {
  value: string;
  onValueChange: (value: string) => void;
  /** Called after the clear button (or Escape) empties the field. */
  onClear?: () => void;
  size?: Size;
  /** Accessible name when there is no visible label (default "Buscar"). */
  'aria-label'?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Search field with a magnifier and a clear button that appears when there is text. Escape clears. */
export function SearchInput({
  value,
  onValueChange,
  onClear,
  size = 'md',
  placeholder = 'Buscar…',
  className,
  style,
  id,
  disabled,
  onKeyDown,
  ref,
  ...rest
}: SearchInputProps) {
  const field = useFieldControl({ id, disabled, 'aria-describedby': rest['aria-describedby'] });
  const inner = useRef<HTMLInputElement | null>(null);

  const clear = () => {
    onValueChange('');
    onClear?.();
    inner.current?.focus();
  };

  return (
    <div className={cx(control.control, control[size], field.disabled && control.disabled, className)} style={style}>
      <span className={cx(control.adornment, control.leading)}>
        <Icon name="Search" size="sm" />
      </span>
      <input
        aria-label={field.labelId ? undefined : 'Buscar'}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        {...rest}
        ref={mergeRefs(ref, inner)}
        id={field.id}
        type="search"
        value={value}
        placeholder={placeholder}
        disabled={field.disabled}
        aria-describedby={field.describedBy}
        className={cx(control.native, styles.input)}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          onKeyDown?.(event);
          if (event.key === 'Escape' && value !== '') {
            event.preventDefault();
            event.stopPropagation();
            clear();
          }
        }}
      />
      {value !== '' && !field.disabled && (
        <button type="button" className={styles.clear} onClick={clear} aria-label="Borrar búsqueda">
          <Icon name="X" size="sm" />
        </button>
      )}
    </div>
  );
}
