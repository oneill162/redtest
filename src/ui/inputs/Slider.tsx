import type { CSSProperties, InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import { useFieldControl } from './Field';
import styles from './Slider.module.css';

export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max' | 'step' | 'size'> {
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Shows the current value at the right. */
  showValue?: boolean;
  /** Formats the visible value and the one read by screen readers ("24 px", "50 %"). */
  formatValue?: (value: number) => string;
  /** Labels under the track, e.g. [{ value: 0, label: 'Lento' }, { value: 100, label: 'Rápido' }]. */
  marks?: ReadonlyArray<{ value: number; label: ReactNode }>;
  ref?: Ref<HTMLInputElement>;
}

/** Range slider with a large thumb. Native input: works with drag, tap on the track and arrow keys. */
export function Slider({
  value,
  onValueChange,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  showValue = false,
  formatValue,
  marks,
  className,
  style,
  id,
  disabled,
  ref,
  ...rest
}: SliderProps) {
  const field = useFieldControl({ id, disabled, 'aria-describedby': rest['aria-describedby'] });
  const ratio = max > min ? (Math.min(max, Math.max(min, value)) - min) / (max - min) : 0;
  const text = formatValue ? formatValue(value) : String(value);
  const vars: CSSProperties = { ['--slider-fill' as string]: `${ratio * 100}%` };

  return (
    <div className={cx(styles.slider, field.disabled && styles.disabled, className)} style={{ ...vars, ...style }}>
      <div className={styles.row}>
        <input
          {...rest}
          ref={ref}
          id={field.id}
          type="range"
          className={styles.input}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={field.disabled}
          aria-describedby={field.describedBy}
          aria-valuetext={formatValue ? text : undefined}
          onChange={(event) => {
            onChange?.(event);
            onValueChange(Number(event.target.value));
          }}
        />
        {showValue && <output className={styles.value}>{text}</output>}
      </div>
      {marks && marks.length > 0 && (
        <div className={styles.marks} aria-hidden="true">
          {marks.map((mark) => (
            <span
              key={mark.value}
              className={styles.mark}
              style={{ ['--mark-at' as string]: `${max > min ? ((mark.value - min) / (max - min)) * 100 : 0}%` }}
            >
              {mark.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
