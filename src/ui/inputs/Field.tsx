import { createContext, useContext, useId, useMemo, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from '../internal/cx';
import { Icon } from '../domain/Icon';
import styles from './Field.module.css';

export interface FieldControl {
  /** id for the control (the label points at it). */
  id: string;
  labelId: string;
  /** ids of hint/error to put in aria-describedby. */
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
}

const FieldContext = createContext<FieldControl | null>(null);

/**
 * Used by every input of the kit: merges the surrounding <Field> wiring (id, aria-describedby,
 * aria-invalid, required) with the control's own props. Works without a Field too.
 */
export function useFieldControl(props: {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling';
  invalid?: boolean;
  required?: boolean;
  disabled?: boolean;
}): { id: string | undefined; describedBy: string | undefined; invalid: boolean; required: boolean; disabled: boolean; labelId?: string } {
  const field = useContext(FieldContext);
  const describedBy = [props['aria-describedby'], field?.describedBy].filter(Boolean).join(' ') || undefined;
  return {
    id: props.id ?? field?.id,
    labelId: field?.labelId,
    describedBy,
    invalid: props.invalid ?? (props['aria-invalid'] === true || props['aria-invalid'] === 'true' || !!field?.invalid),
    required: props.required ?? !!field?.required,
    disabled: props.disabled ?? !!field?.disabled,
  };
}

export interface FieldProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  label: ReactNode;
  /** Help text under the control (what to type, an example…). */
  hint?: ReactNode;
  /** Error message; when present the control is marked invalid and the message is announced. */
  error?: ReactNode;
  /** Shows the required mark and sets `required` on the control. */
  required?: boolean;
  disabled?: boolean;
  /** Small text at the right of the label ("opcional", a counter, a <Term>). */
  labelAside?: ReactNode;
  /** Label beside the control instead of above it (switch rows, compact forms) from 640px. */
  layout?: 'stacked' | 'inline';
  /** Override the generated control id. */
  htmlFor?: string;
  /** One control of the kit (TextInput, Select, RadioGroup…). */
  children: ReactNode;
}

/**
 * Label + control + hint/error, wired for accessibility. The control inside picks up
 * id / aria-describedby / aria-invalid / required automatically.
 *
 *   <Field label="Hostname" hint="Sin espacios" error={error}><TextInput value={v} onValueChange={setV} /></Field>
 */
export function Field({
  label,
  hint,
  error,
  required = false,
  disabled = false,
  labelAside,
  layout = 'stacked',
  htmlFor,
  className,
  children,
  ...rest
}: FieldProps) {
  const auto = useId();
  const id = htmlFor ?? `${auto}-control`;
  const hintId = `${auto}-hint`;
  const errorId = `${auto}-error`;
  const hasError = error !== undefined && error !== null && error !== false && error !== '';
  const hasHint = hint !== undefined && hint !== null && hint !== '';

  const control = useMemo<FieldControl>(
    () => ({
      id,
      labelId: `${auto}-label`,
      describedBy: [hasError ? errorId : null, hasHint ? hintId : null].filter(Boolean).join(' ') || undefined,
      invalid: hasError,
      required,
      disabled,
    }),
    [auto, id, errorId, hintId, hasError, hasHint, required, disabled],
  );

  return (
    <div className={cx(styles.field, styles[layout], disabled && styles.disabled, className)} {...rest}>
      <div className={styles.labelRow}>
        <label id={control.labelId} htmlFor={id} className={styles.label}>
          {label}
          {required && (
            <span className={styles.required} aria-hidden="true">
              {' '}
              *
            </span>
          )}
        </label>
        {labelAside !== undefined && <span className={styles.aside}>{labelAside}</span>}
      </div>
      <div className={styles.control}>
        <FieldContext.Provider value={control}>{children}</FieldContext.Provider>
        {hasHint && (
          <p id={hintId} className={styles.hint}>
            {hint}
          </p>
        )}
        {/* Always in the DOM so the live region announces the error when it appears. */}
        <p id={errorId} className={styles.error} role="alert" hidden={!hasError}>
          {hasError && (
            <>
              <Icon name="CircleAlert" size="sm" />
              <span>{error}</span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
