import type { TrendMetric, TrendReading } from "@/domain/comp-trends";

export function CompTrendChart({ readings, metric }: { readings: TrendReading[]; metric: TrendMetric }) {
  // Keep rounding noise from filling the whole chart. Smaller means plot higher.
  const values = readings.map(row => row[metric]).filter(value => value !== null);
  if (values.length < 2) return <>—</>;
  const first = Date.parse(readings[0].at), last = Date.parse(readings.at(-1)!.at);
  const low = Math.min(...values), high = Math.max(...values);
  const span = Math.max(high - low, metric === "mean" ? .2 : metric === "pickRate" ? .01 : .04);
  const points = readings.map(row => {
    const value = row[metric];
    if (value === null) return;
    const x = 4 + 132 * (Date.parse(row.at) - first) / (last - first);
    const y = 16 + (metric === "mean" ? 1 : -1) * 24 * (value - (low + high) / 2) / span;
    return { x, y };
  });
  return <svg viewBox="0 0 140 32" width="140" height="32" aria-hidden="true">
    {points.map((point, i) => {
      if (!point) return null;
      const before = points[i - 1];
      return <g key={i}>
        {before && <line x1={before.x} y1={before.y} x2={point.x} y2={point.y} stroke="currentColor" strokeWidth={1.8} />}
        <circle cx={point.x} cy={point.y} r={i === points.length - 1 ? 3.2 : 2.2} fill="currentColor" />
      </g>;
    })}
  </svg>;
}
