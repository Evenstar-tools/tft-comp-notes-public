"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatTrendMetric, type TrendMetric, type TrendReading } from "@/domain/comp-trends";
import { beijingDateTime } from "@/lib/beijing-time";

type TrendCurve = {
  id: string; name: string; image?: string; color: string;
  readings: TrendReading[];
};

// A cubic B-spline rounds closely spaced observations in both axes. Clamp
// each run to its measured endpoints and never bridge a missing reading.
function trendPath(readings: TrendReading[], metric: TrendMetric, x: (at: string) => number, y: (v: number) => number, raw: boolean) {
  const points = readings.map(row => row[metric] === null ? null : { x: x(row.at), y: y(row[metric]) });
  return points.map((p, i) => {
    if (!p) return "";
    const prev = points[i - 1], next = points[i + 1];
    const vertex = p.x + " " + p.y;
    if (!prev) {
      const start = "M" + vertex;
      return raw || !next ? start : start + " L" + (5 * p.x + next.x) / 6 + " " + (5 * p.y + next.y) / 6;
    }
    if (raw) return "L" + vertex;
    const end = next ?? p;
    const segment = [
      "C", (2 * prev.x + p.x) / 3, (2 * prev.y + p.y) / 3,
      (prev.x + 2 * p.x) / 3, (prev.y + 2 * p.y) / 3,
      (prev.x + 4 * p.x + end.x) / 6, (prev.y + 4 * p.y + end.y) / 6,
    ].join(" ");
    return next ? segment : segment + " L" + vertex;
  }).join(" ");
}

// All curves use exactly the same time and value axes. A better placement
// is a smaller number, so only that axis runs in the opposite direction.
function chartLayout(curves: TrendCurve[], metric: TrendMetric, width: number, height: number) {
  const times = [...new Set(curves.flatMap(curve => curve.readings.map(p => p.at)))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const values = curves.flatMap(curve => curve.readings.map(p => p[metric]).filter(v => v !== null));
  const start = Date.parse(times[0]), end = Date.parse(times.at(-1)!);
  const mean = metric === "mean", score = metric === "score";
  const min = Math.min(...values), max = Math.max(...values);
  const target = Math.max((max - min) / 5, score ? 1 : mean ? .04 : metric === "pickRate" ? .002 : .005);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= target)!;
  const bottom = mean ? 1 : 0, top = score ? 220 : mean ? 8 : 1;
  const low = Math.max(bottom, Math.floor((min - step * .18) / step) * step);
  const high = Math.min(top, Math.ceil((max + step * .18) / step) * step);
  const left = mean ? 40 : score ? 43 : 54, right = width - (width < 500 ? 50 : 78);
  const yTop = 20, yEnd = height - 36;
  const x = (at: string) => start === end ? right : left + (Date.parse(at) - start) / (end - start) * (right - left);
  const y = (value: number) => yTop + (yEnd - yTop) * (mean ? value - low : high - value) / (high - low);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  const short = end - start < 86400000;
  const dateLabel = (at: string) => {
    const stamp = beijingDateTime.format(new Date(at));
    return short ? stamp.slice(-5) : stamp.slice(0, 5);
  };
  // Prefer the end of the selected period and step backwards by real days.
  const dates = [times.at(-1)!];
  const distance = Math.max(50, (right - left) / 7 - 1);
  for (let time = end - 86400000; time > start; time -= 86400000) {
    const at = new Date(time).toISOString();
    if (x(dates.at(-1)!) - x(at) >= distance && x(at) - left >= 48) dates.push(at);
  }
  if (times.length > 1) dates.push(times[0]);
  if (short && end > start) {
    const mid = new Date((start + end) / 2).toISOString();
    if (right - left >= 120) dates.push(mid);
  }
  // Keep portraits apart even if several lines end at the same value.
  const ends = curves.map(curve => ({ id: curve.id, pos: y(curve.readings.at(-1)![metric]!) })).sort((a, b) => a.pos - b.pos);
  const gap = Math.min(width < 500 ? 29 : 38, (yEnd - yTop) / Math.max(1, curves.length - 1));
  for (let i = 1; i < ends.length; i++) ends[i].pos = Math.max(ends[i].pos, ends[i - 1].pos + gap);
  for (let i = ends.length - 1; i >= 0; i--) ends[i].pos = Math.min(ends[i].pos, ends[i + 1] ? ends[i + 1].pos - gap : yEnd);
  return { times, ticks, dates, x, y, dateLabel, left, right, yTop, yEnd, gap, ends };
}

export function CompTrendChart({ curves, metric, raw, focus, onFocus, onToggle, cursor, setCursor }: {
  curves: TrendCurve[]; metric: TrendMetric; raw: boolean; focus?: string;
  cursor?: string; setCursor: (at?: string) => void;
  onFocus: (id?: string) => void; onToggle: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 760, height: 330 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  const { width, height } = size;
  const { times, ticks, dates, x, y, left, right, yTop, yEnd, gap, ends, dateLabel } =
    useMemo(() => chartLayout(curves, metric, width, height), [curves, metric, width, height]);
  const paths = useMemo(() => new Map(curves.map(curve => [curve.id, trendPath(curve.readings, metric, x, y, raw)])),
    [curves, metric, x, y, raw]);
  const active = cursor;
  const selected = curves.find(curve => curve.id === focus);
  const marked = selected?.readings.find(row => row.at === cursor);
  const labelX = marked && x(marked.at);
  const labelY = marked && marked[metric] !== null ? y(marked[metric]) : undefined;
  const sorted = focus ? [...curves.filter(c => c.id !== focus), ...curves.filter(c => c.id === focus)] : curves;
  function inspect(clientX: number) {
    const pos = clientX - frame.current!.getBoundingClientRect().left;
    setCursor(times.reduce((a, b) => Math.abs(x(a) - pos) < Math.abs(x(b) - pos) ? a : b));
  }

  return <div className="trend-canvas" ref={frame} data-dense={curves.length > 6}
    onPointerLeave={event => { if (event.pointerType === "mouse") setCursor(undefined); onFocus(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setCursor(undefined); }}>
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" role="slider"
      tabIndex={0} aria-label="对比阵容走势，左右键查看各时点" aria-valuemin={1} aria-valuemax={times.length}
      aria-valuenow={active ? times.indexOf(active) + 1 : times.length}
      aria-valuetext={beijingDateTime.format(new Date(active ?? times.at(-1)!))}
      onKeyDown={event => {
        if (event.key === "Escape") { setCursor(undefined); return; }
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const index = active ? times.indexOf(active) : times.length - 1;
        setCursor(times[Math.min(times.length - 1, Math.max(0, index + (event.key === "ArrowLeft" ? -1 : 1)))]);
      }}
      onPointerMove={event => { if (event.pointerType === "mouse" || event.buttons) inspect(event.clientX); }}
      onPointerDown={event => {
        if (event.pointerType !== "mouse") event.currentTarget.focus({ preventScroll: true });
        inspect(event.clientX);
      }}>
      {ticks.map(value => <g key={value}>
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke={metric === "score" && value === 100 ? "var(--muted)" : "var(--line)"} strokeDasharray="3 4" />
        <text x={left - 8} y={y(value) + 4} textAnchor="end">
          {metric === "score" ? value : metric === "mean" ? value.toFixed(2) : Number((value * 100).toFixed(2)) + "%"}
        </text>
      </g>)}
      {dates.map(at => <text key={at} x={x(at)} y={height - 8} textAnchor="middle">{dateLabel(at)}</text>)}
      {active && <line x1={x(active)} x2={x(active)} y1={yTop} y2={yEnd} stroke="var(--muted)" strokeDasharray="4 3" />}
      {sorted.map(curve => {
        const last = curve.readings.at(-1)!;
        const selected = focus === curve.id;
        const date = active && curve.readings.find(p => p.at === active);
        const path = paths.get(curve.id);
        return <g key={curve.id} className="trend-curve" opacity={focus && !selected ? .16 : 1} color={curve.color}>
          <path d={path} fill="none" stroke="currentColor" strokeWidth={selected ? 3.8 : 2.5} strokeLinejoin="round" strokeLinecap="round" />
          <path d={path} stroke="transparent" strokeWidth="12" fill="none" pointerEvents="stroke"
            onPointerEnter={e => { if (e.pointerType === "mouse") onFocus(curve.id); }} onPointerLeave={() => onFocus()}
            onClick={event => {
              if ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch") return;
              onToggle(curve.id);
            }} />
          <line x1={right} x2={width - 22} y1={y(last[metric]!)} y2={ends.find(end => end.id === curve.id)!.pos}
            stroke="currentColor" strokeWidth="1.3" strokeDasharray="2 3" opacity=".85" pointerEvents="none" />
          {curve.readings.map((p, i) => p[metric] !== null && (raw || date === p || curve.readings[i - 1]?.[metric] == null || curve.readings[i + 1]?.[metric] == null) &&
            <circle key={p.at} cx={x(p.at)} cy={y(p[metric]!)} r={date === p ? 5 : p === last ? 4.5 : raw ? 2.8 : 3.5}
              stroke="var(--panel)" strokeWidth={1.25} fill="currentColor" pointerEvents="none" />)}
        </g>;
      })}
    </svg>
    {selected && marked && labelX !== undefined && labelY !== undefined && <div className="trend-inspect" aria-hidden="true"
      style={{ color: selected.color, left: labelX, top: labelY,
        transform: "translate(" + (labelX > width / 2 ? "calc(-100% - 12px)" : "12px") + ", " +
          (labelY > height / 2 ? "calc(-100% - 12px)" : "12px") + ")" }}>
      {selected.name}　{formatTrendMetric(marked, metric)}
    </div>}
    {times.length === 1 && <span className="trend-first">仅一次采样，暂无走势</span>}
    {curves.map((curve, i) => <button type="button" key={curve.id}
      className="trend-end" aria-label={"查看" + curve.name + "走势"} title={curve.name}
      data-dim={!!focus && focus !== curve.id} data-lit={focus === curve.id}
      style={{ top: ends.find(end => end.id === curve.id)!.pos, color: curve.color, height: gap }}
      onPointerEnter={event => { setCursor(undefined); if (event.pointerType === "mouse") onFocus(curve.id); }}
      onPointerLeave={() => onFocus()} onClick={() => onToggle(curve.id)}>
      <span>{curve.image ? <img src={curve.image} alt="" /> : i + 1}</span>
    </button>)}
  </div>;
}
