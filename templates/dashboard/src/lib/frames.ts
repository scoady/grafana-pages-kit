import type { Frame } from '@grafana/pages';

/** Numeric values of the first numeric field of the first frame (a single series). */
export function series(frames: Frame[]): number[] {
  const field = frames[0]?.fields.find((f) => f.type === 'number');
  return field ? (field.values as unknown[]).map(Number).filter((n) => Number.isFinite(n)) : [];
}

/** Latest value of every series, labelled by `service_name` (or the frame name). */
export function latestByLabel(frames: Frame[]): { label: string; value: number }[] {
  return frames.flatMap((frame) => {
    const field = frame.fields.find((f) => f.type === 'number');
    if (!field || !field.values.length) return [];
    const label = field.labels?.service_name ?? frame.name ?? field.name;
    return [{ label, value: Number(field.values[field.values.length - 1]) }];
  });
}

export const last = (xs: number[]) => (xs.length ? xs[xs.length - 1] : undefined);

/** Change from the first to the last point, as a fraction. */
export function change(xs: number[]): number | undefined {
  if (xs.length < 2 || xs[0] === 0) return undefined;
  return (xs[xs.length - 1] - xs[0]) / xs[0];
}

/** An SVG polyline `points` string for a sparkline of the given size. */
export function sparkPoints(xs: number[], w: number, h: number): string {
  if (xs.length < 2) return '';
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const span = hi - lo || 1;
  return xs
    .map((x, i) => `${((i / (xs.length - 1)) * w).toFixed(1)},${(h - ((x - lo) / span) * (h - 2) - 1).toFixed(1)}`)
    .join(' ');
}
