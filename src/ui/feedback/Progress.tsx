import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import { cx } from '../internal/cx';
import type { Tone } from '../internal/types';
import tones from './tone.module.css';
import styles from './Progress.module.css';

function ratioOf(value: number, max: number, min = 0): number {
  if (!(max > min)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

export interface ProgressBarProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Current value; omit for an indeterminate bar (unknown duration). */
  value?: number;
  max?: number;
  /** Visible label above the bar (also the accessible name). Without it pass aria-label. */
  label?: ReactNode;
  /** Shows "40 %" (or the result of formatValue) at the right of the label. */
  showValue?: boolean;
  formatValue?: (value: number, max: number) => string;
  tone?: Tone;
  size?: 'sm' | 'md' | 'lg';
}

/** Linear progress of a task or of the learner (lesson 3 of 8, lab 60 %). */
export function ProgressBar({
  value,
  max = 100,
  label,
  showValue = false,
  formatValue,
  tone = 'primary',
  size = 'md',
  className,
  style,
  ...rest
}: ProgressBarProps) {
  const indeterminate = value === undefined;
  const ratio = indeterminate ? 0 : ratioOf(value, max);
  const text = indeterminate ? undefined : formatValue ? formatValue(value, max) : `${Math.round(ratio * 100)} %`;
  const vars: CSSProperties = { ['--progress' as string]: String(ratio) };
  return (
    <div className={cx(styles.progress, tones[tone], className)} style={{ ...vars, ...style }}>
      {(label !== undefined || (showValue && text)) && (
        <div className={styles.head}>
          {label !== undefined && <span className={styles.label}>{label}</span>}
          {showValue && text && <span className={styles.value}>{text}</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={indeterminate ? undefined : value}
        aria-valuetext={text}
        aria-label={typeof label === 'string' ? label : undefined}
        className={cx(styles.track, styles[size])}
        {...rest}
      >
        <div className={cx(styles.fill, indeterminate && styles.indeterminate)} />
      </div>
    </div>
  );
}

export interface ProgressRingProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  value: number;
  max?: number;
  /** Diameter in px (default 64). */
  size?: number;
  /** Stroke width in px (default 6). */
  thickness?: number;
  tone?: Tone;
  /** Accessible name ("Progreso del módulo Switching"). */
  label: string;
  /** Centre content; default is the percentage. Pass null to leave it empty. */
  children?: ReactNode;
}

/** Circular progress for compact summaries (course completion, score). */
export function ProgressRing({
  value,
  max = 100,
  size = 64,
  thickness = 6,
  tone = 'primary',
  label,
  children,
  className,
  style,
  ...rest
}: ProgressRingProps) {
  const ratio = ratioOf(value, max);
  const radius = (size - thickness) / 2;
  const percent = Math.round(ratio * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${percent} %`}
      className={cx(styles.ring, tones[tone], className)}
      style={{ width: size, height: size, ...style }}
      {...rest}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className={styles.ringSvg} aria-hidden="true" focusable="false">
        <circle className={styles.ringTrack} cx={size / 2} cy={size / 2} r={radius} strokeWidth={thickness} />
        <circle
          className={styles.ringFill}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={thickness}
          pathLength={100}
          strokeDasharray={`${ratio * 100} 100`}
        />
      </svg>
      <span className={styles.ringCenter}>{children === undefined ? `${percent}%` : children}</span>
    </div>
  );
}

export interface MeterProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Measured value (CPU %, disk used, temperature…). */
  value: number;
  min?: number;
  max?: number;
  label: ReactNode;
  /** Unit appended to the value ("%", "°C", "GB"). */
  unit?: string;
  formatValue?: (value: number) => string;
  /** From this value the meter turns to warning / danger (and says so in words). */
  warnAt?: number;
  dangerAt?: number;
  /** Set true when LOW values are the problem (free space, battery). */
  invert?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

/** Pure helper: which level a reading falls in. */
export function meterLevel(value: number, opts: { warnAt?: number; dangerAt?: number; invert?: boolean }): 'ok' | 'warn' | 'danger' {
  const { warnAt, dangerAt, invert = false } = opts;
  const beyond = (limit: number | undefined) => limit !== undefined && (invert ? value <= limit : value >= limit);
  if (beyond(dangerAt)) return 'danger';
  if (beyond(warnAt)) return 'warn';
  return 'ok';
}

const LEVEL_TONE = { ok: 'success', warn: 'warning', danger: 'danger' } as const;
const LEVEL_WORD = { ok: 'normal', warn: 'alto', danger: 'crítico' } as const;
const LEVEL_WORD_INVERTED = { ok: 'normal', warn: 'bajo', danger: 'crítico' } as const;

/**
 * Gauge for a reading inside a known range (unlike ProgressBar, it is not "work done").
 * With thresholds it changes colour AND shows the level in words.
 */
export function Meter({
  value,
  min = 0,
  max = 100,
  label,
  unit,
  formatValue,
  warnAt,
  dangerAt,
  invert = false,
  size = 'md',
  className,
  style,
  ...rest
}: MeterProps) {
  const ratio = ratioOf(value, max, min);
  const level = meterLevel(value, { warnAt, dangerAt, invert });
  const hasLevels = warnAt !== undefined || dangerAt !== undefined;
  const word = (invert ? LEVEL_WORD_INVERTED : LEVEL_WORD)[level];
  const text = formatValue ? formatValue(value) : `${value}${unit ? ` ${unit}` : ''}`;
  const vars: CSSProperties = { ['--progress' as string]: String(ratio) };
  return (
    <div className={cx(styles.progress, tones[hasLevels ? LEVEL_TONE[level] : 'primary'], className)} style={{ ...vars, ...style }}>
      <div className={styles.head}>
        <span className={styles.label}>{label}</span>
        <span className={styles.value}>
          {text}
          {hasLevels && level !== 'ok' && <span className={styles.level}> · {word}</span>}
        </span>
      </div>
      <div
        role="meter"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={hasLevels ? `${text}, ${word}` : text}
        aria-label={typeof label === 'string' ? label : undefined}
        className={cx(styles.track, styles[size])}
        {...rest}
      >
        <div className={styles.fill} />
      </div>
    </div>
  );
}
