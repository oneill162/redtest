import type { SVGAttributes } from 'react';
import { cx } from '../internal/cx';
import type { Tone } from '../internal/types';
import tones from './tone.module.css';
import { sparklineGeometry } from './sparklineMath';
import styles from './Sparkline.module.css';

export interface SparklineProps extends Omit<SVGAttributes<SVGSVGElement>, 'min' | 'max'> {
  /** Series, oldest first. */
  data: ReadonlyArray<number>;
  /** Describes the trend in words ("Latencia de los últimos 30 s: entre 12 y 48 ms"). */
  'aria-label': string;
  /** Drawing size in px (default 120 × 32). With `fluid` the width stretches to the container. */
  width?: number;
  height?: number;
  fluid?: boolean;
  tone?: Tone;
  /** Fill under the line. */
  area?: boolean;
  /** Mark the latest value with a dot. */
  showLast?: boolean;
  /** Fix the vertical scale (e.g. 0–100 for percentages) instead of fitting the data. */
  min?: number;
  max?: number;
}

/** Tiny trend line in pure SVG (no axes, no interaction). Give the exact figures next to it as text. */
export function Sparkline({
  data,
  width = 120,
  height = 32,
  fluid = false,
  tone = 'primary',
  area = false,
  showLast = false,
  min,
  max,
  className,
  ...rest
}: SparklineProps) {
  const geometry = sparklineGeometry(data, width, height, { min, max, padding: 3 });
  const last = geometry.points[geometry.points.length - 1];
  return (
    <svg
      role="img"
      viewBox={`0 0 ${width} ${height}`}
      width={fluid ? undefined : width}
      height={height}
      preserveAspectRatio={fluid ? 'none' : undefined}
      className={cx(styles.sparkline, tones[tone], fluid && styles.fluid, className)}
      focusable="false"
      {...rest}
    >
      {area && geometry.area && <path d={geometry.area} className={styles.area} />}
      {geometry.line && <path d={geometry.line} className={styles.line} />}
      {showLast && last && !fluid && <circle cx={last.x} cy={last.y} r={3} className={styles.last} />}
    </svg>
  );
}
