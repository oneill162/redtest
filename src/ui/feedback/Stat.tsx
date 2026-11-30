import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../internal/cx';
import { VisuallyHidden } from '../internal/VisuallyHidden';
import { Icon, renderIcon, type IconLike } from '../domain/Icon';
import styles from './Stat.module.css';

export interface StatDelta {
  /** Change as text ("+12 %", "−3 ms"). */
  value: ReactNode;
  direction: 'up' | 'down' | 'flat';
  /** Whether the change is good or bad for this metric (default neutral: up is not always good). */
  tone?: 'success' | 'danger' | 'neutral';
  /** Context read after the value ("respecto a la última hora"). */
  label?: string;
}

export interface StatProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  value: ReactNode;
  /** Unit after the value ("ms", "%", "XP"). */
  unit?: ReactNode;
  delta?: StatDelta;
  icon?: IconLike;
  /** Small text under the value. */
  hint?: ReactNode;
  /** Slot at the right/bottom for a <Sparkline> or <ProgressRing>. */
  chart?: ReactNode;
  size?: 'md' | 'lg';
  ref?: Ref<HTMLDivElement>;
}

const DIRECTION_ICON = { up: 'TrendingUp', down: 'TrendingDown', flat: 'Minus' } as const;
const DIRECTION_WORD = { up: 'sube', down: 'baja', flat: 'sin cambio' } as const;

/** One figure with its label: KPIs on dashboards, monitoring readouts, progress summaries. */
export function Stat({ label, value, unit, delta, icon, hint, chart, size = 'md', className, ref, ...rest }: StatProps) {
  return (
    <div ref={ref} className={cx(styles.stat, styles[size], className)} {...rest}>
      <div className={styles.main}>
        <div className={styles.label}>
          {icon !== undefined && renderIcon(icon, { size: 'sm' })}
          <span>{label}</span>
        </div>
        <div className={styles.valueRow}>
          <span className={styles.value}>{value}</span>
          {unit !== undefined && <span className={styles.unit}>{unit}</span>}
          {delta && (
            <span className={cx(styles.delta, styles[`delta-${delta.tone ?? 'neutral'}`])}>
              <Icon name={DIRECTION_ICON[delta.direction]} size="xs" />
              <VisuallyHidden>{DIRECTION_WORD[delta.direction]} </VisuallyHidden>
              {delta.value}
              {delta.label && <VisuallyHidden> {delta.label}</VisuallyHidden>}
            </span>
          )}
        </div>
        {hint !== undefined && <div className={styles.hint}>{hint}</div>}
      </div>
      {chart !== undefined && <div className={styles.chart}>{chart}</div>}
    </div>
  );
}
