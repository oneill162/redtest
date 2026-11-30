import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from 'react';
import { cx } from '../internal/cx';
import type { Size } from '../internal/types';
import { Icon } from '../domain/Icon';
import { useFieldControl } from './Field';
import { clampNumber, decimalsOf, parseNumber, roundToStep, stepNumber } from './numberMath';
import control from './control.module.css';
import styles from './NumberInput.module.css';

export interface NumberInputProps {
  /** Current number, or null while the field is empty. */
  value: number | null;
  /** Always receives a value inside [min, max] (or null when emptied). */
  onValueChange: (value: number | null) => void;
  min?: number;
  max?: number;
  /** Increment of the − / + buttons and arrow keys (default 1). Its decimals set the precision. */
  step?: number;
  /** Text after the number ("ms", "U", "/24"). */
  unit?: ReactNode;
  size?: Size;
  invalid?: boolean;
  disabled?: boolean;
  required?: boolean;
  /** Hide the − / + buttons (the keyboard arrows still work). */
  hideSteppers?: boolean;
  id?: string;
  name?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  className?: string;
  ref?: Ref<HTMLInputElement>;
}

const HOLD_DELAY_MS = 400;
const HOLD_REPEAT_MS = 70;

/**
 * Number field with big − / + buttons (hold to repeat) so values can be changed without the keyboard
 * on touch screens. Typing is free; the value is clamped to min/max.
 */
export function NumberInput({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  unit,
  size = 'md',
  invalid,
  disabled,
  required,
  hideSteppers = false,
  id,
  name,
  placeholder,
  className,
  ref,
  ...aria
}: NumberInputProps) {
  const field = useFieldControl({ id, invalid, required, disabled, 'aria-describedby': aria['aria-describedby'] });
  const format = (n: number | null) => (n === null ? '' : String(roundToStep(n, step)));
  const [draft, setDraft] = useState(() => format(value));
  const [focused, setFocused] = useState(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const hold = useRef<{ timeout?: ReturnType<typeof setTimeout>; interval?: ReturnType<typeof setInterval> }>({});

  // Follow external changes, but never fight the learner while typing.
  useEffect(() => {
    if (!focused) setDraft(format(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused, step]);

  const stopHold = () => {
    clearTimeout(hold.current.timeout);
    clearInterval(hold.current.interval);
    hold.current = {};
  };
  useEffect(() => stopHold, []);

  const commit = (next: number | null) => {
    valueRef.current = next;
    setDraft(format(next));
    onValueChange(next);
  };

  const stepBy = (direction: 1 | -1, multiplier = 1) => {
    commit(stepNumber(valueRef.current, direction, { step, min, max, multiplier }));
  };

  const startHold = (direction: 1 | -1) => (event: PointerEvent<HTMLButtonElement>) => {
    if (field.disabled || (event.pointerType === 'mouse' && event.button !== 0)) return;
    stepBy(direction);
    stopHold();
    hold.current.timeout = setTimeout(() => {
      hold.current.interval = setInterval(() => stepBy(direction), HOLD_REPEAT_MS);
    }, HOLD_DELAY_MS);
  };

  // Pointer presses are handled on pointerdown; this covers keyboard and assistive-technology clicks.
  const onStepperClick = (direction: 1 | -1) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) stepBy(direction);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const moves: Record<string, () => void> = {
      ArrowUp: () => stepBy(1),
      ArrowDown: () => stepBy(-1),
      PageUp: () => stepBy(1, 10),
      PageDown: () => stepBy(-1, 10),
    };
    if (event.key === 'Home' && min !== undefined) moves.Home = () => commit(min);
    if (event.key === 'End' && max !== undefined) moves.End = () => commit(max);
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  };

  const integer = decimalsOf(step) === 0;
  const atMin = min !== undefined && value !== null && value <= min;
  const atMax = max !== undefined && value !== null && value >= max;
  const stepperProps = { onPointerUp: stopHold, onPointerLeave: stopHold, onPointerCancel: stopHold, tabIndex: -1 } as const;

  return (
    <div
      className={cx(
        control.control,
        control[size],
        styles.wrap,
        field.invalid && control.invalid,
        field.disabled && control.disabled,
        className,
      )}
    >
      {!hideSteppers && (
        <button
          type="button"
          className={styles.stepper}
          aria-label="Disminuir"
          disabled={field.disabled || atMin}
          onPointerDown={startHold(-1)}
          onClick={onStepperClick(-1)}
          {...stepperProps}
        >
          <Icon name="Minus" size="sm" />
        </button>
      )}
      <input
        ref={ref}
        id={field.id}
        name={name}
        type="text"
        role="spinbutton"
        inputMode={min !== undefined && min >= 0 ? (integer ? 'numeric' : 'decimal') : 'text'}
        autoComplete="off"
        placeholder={placeholder}
        className={cx(control.native, control.mono, styles.input)}
        value={draft}
        required={field.required}
        disabled={field.disabled}
        aria-label={aria['aria-label']}
        aria-invalid={field.invalid || undefined}
        aria-describedby={field.describedBy}
        aria-valuenow={value ?? undefined}
        aria-valuemin={min}
        aria-valuemax={max}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          const parsed = parseNumber(draft);
          commit(parsed === null ? null : clampNumber(integer ? Math.round(parsed) : roundToStep(parsed, step), min, max));
        }}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          const parsed = parseNumber(text);
          if (text.trim() === '') {
            valueRef.current = null;
            onValueChange(null);
          } else if (parsed !== null) {
            const next = clampNumber(integer ? Math.round(parsed) : parsed, min, max);
            valueRef.current = next;
            onValueChange(next);
          }
        }}
        onKeyDown={onKeyDown}
      />
      {unit !== undefined && <span className={cx(control.adornment, styles.unit)}>{unit}</span>}
      {!hideSteppers && (
        <button
          type="button"
          className={styles.stepper}
          aria-label="Aumentar"
          disabled={field.disabled || atMax}
          onPointerDown={startHold(1)}
          onClick={onStepperClick(1)}
          {...stepperProps}
        >
          <Icon name="Plus" size="sm" />
        </button>
      )}
    </div>
  );
}
