/** Pure geometry for <Sparkline>. */

export interface SparklineGeometry {
  /** Points in SVG user units. */
  points: Array<{ x: number; y: number }>;
  /** `M…L…` path through the points ('' when there is no data). */
  line: string;
  /** Closed path down to the baseline, for the filled area. */
  area: string;
  min: number;
  max: number;
}

export function sparklineGeometry(
  data: ReadonlyArray<number>,
  width: number,
  height: number,
  options: { min?: number; max?: number; padding?: number } = {},
): SparklineGeometry {
  const padding = options.padding ?? 2;
  const values = data.filter((value) => Number.isFinite(value));
  if (values.length === 0) return { points: [], line: '', area: '', min: 0, max: 0 };

  const min = options.min ?? Math.min(...values);
  const max = options.max ?? Math.max(...values);
  const span = max - min;
  const innerW = Math.max(0, width - padding * 2);
  const innerH = Math.max(0, height - padding * 2);
  const round = (n: number) => Math.round(n * 100) / 100;

  const points = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : padding + (index / (values.length - 1)) * innerW;
    // A flat series sits in the middle instead of on the floor.
    const ratio = span === 0 ? 0.5 : (Math.min(max, Math.max(min, value)) - min) / span;
    return { x: round(x), y: round(padding + (1 - ratio) * innerH) };
  });

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const area = points.length > 1 ? `${line} L${last.x} ${height} L${first.x} ${height} Z` : '';
  return { points, line, area, min, max };
}
