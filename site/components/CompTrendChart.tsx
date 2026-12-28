"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { dailyTrendTimes, formatTrendMetric, type TrendMetric, type TrendReading } from "@/domain/comp-trends";
import { beijingDateTime } from "@/lib/beijing-time";

type TrendCurve = {
  id: string; name: string; image?: string; color: string;
  readings: TrendReading[];
};

// Equal day spacing lets us use the harmonic mean of adjacent slopes.
// A flat tangent at a reversal keeps every segment within its two readings.
function tangent(delta: number, adjacent?: number) {
  if (adjacent === undefined) return delta;
  return delta * adjacent <= 0 ? 0 : 2 * delta * adjacent / (delta + adjacent);
}

function trendPath(readings: TrendReading[], metric: TrendMetric, x: (at: string) => number, y: (v: number) => number, raw: boolean) {
  const points = readings.map(row => row[metric] === null ? null : { x: x(row.at), y: y(row[metric]) });
  return points.map((p, i) => {
    if (!p) return "";
    const prev = points[i - 1], before = points[i - 2], next = points[i + 1];
    if (!prev || raw) return [prev ? "L" : "M", p.x, p.y].join(" ");
    const dx = (p.x - prev.x) / 3, dy = p.y - prev.y;
    const start = tangent(dy, before ? prev.y - before.y : undefined);
    const end = tangent(dy, next ? next.y - p.y : undefined);
    return ["C", prev.x + dx, prev.y + start / 3, p.x - dx, p.y - end / 3, p.x, p.y].join(" ");
  }).join(" ");
}

// All curves use exactly the same time and value axes. A better placement
// is a smaller number, so only that axis runs in the opposite direction.
function chartLayout(curves: TrendCurve[], metric: TrendMetric, width: number, height: number, raw: boolean) {
  const samples = [...new Set(curves.flatMap(curve => curve.readings.map(p => p.at)))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const times = raw ? samples : dailyTrendTimes(samples);
  // Keep the value scale fixed when switching between days and individual samples.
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
  const x = (at: string) => {
    if (times.length === 1) return right;
    const fraction = raw ? (Date.parse(at) - start) / (end - start) : times.indexOf(at) / (times.length - 1);
    return left + fraction * (right - left);
  };
  const y = (value: number) => yTop + (yEnd - yTop) * (mean ? value - low : high - value) / (high - low);
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  const short = raw && end - start < 86400000;
  const compact = !raw && (right - left) < 42 * (times.length - 1);
  const dateLabel = (at: string) => {
    const stamp = beijingDateTime.format(new Date(at));
    if (compact && at !== times[0] && stamp.slice(3, 5) !== "01") return stamp.slice(3, 5) + "日";
    return short ? stamp.slice(-5) : stamp.slice(0, 5);
  };
  const dates = raw ? [times.at(-1)!] : times;
  if (raw && times.length > 1) {
    const distance = Math.max(50, (right - left) / 7 - 1);
    for (let time = end - 86400000; time > start; time -= 86400000) {
      const at = new Date(time).toISOString();
      if (x(dates.at(-1)!) - x(at) >= distance && x(at) - left >= 48) dates.push(at);
    }
    dates.push(times[0]);
    if (short && right - left >= 120) dates.push(new Date((start + end) / 2).toISOString());
  }
  const lines = curves.map(curve => {
    const readings = raw ? curve.readings : curve.readings.filter(p => times.includes(p.at));
    return { ...curve, readings, path: trendPath(readings, metric, x, y, raw) };
  });
  // Keep portraits apart even if several lines end at the same value.
  const ends = curves.map(curve => ({ id: curve.id, pos: y(curve.readings.at(-1)![metric]!) })).sort((a, b) => a.pos - b.pos);
  const gap = Math.min(width < 500 ? 29 : 38, (yEnd - yTop) / Math.max(1, curves.length - 1));
  for (let i = 1; i < ends.length; i++) ends[i].pos = Math.max(ends[i].pos, ends[i - 1].pos + gap);
  for (let i = ends.length - 1; i >= 0; i--) ends[i].pos = Math.min(ends[i].pos, ends[i + 1] ? ends[i + 1].pos - gap : yEnd);
  return { lines, times, ticks, dates, x, y, dateLabel, left, right, yTop, yEnd, gap, ends };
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
  const { lines, times, ticks, dates, x, y, left, right, yTop, yEnd, gap, ends, dateLabel } =
    useMemo(() => chartLayout(curves, metric, width, height, raw), [curves, metric, width, height, raw]);
  const active = cursor;
  const selected = lines.find(curve => curve.id === focus);
  const marked = selected?.readings.find(row => row.at === cursor);
  const labelX = marked && x(marked.at);
  const labelY = marked && marked[metric] !== null ? y(marked[metric]) : undefined;
  const sorted = selected ? [...lines.filter(line => line !== selected), selected] : lines;
  function inspect(clientX: number) {
    const pos = clientX - frame.current!.getBoundingClientRect().left;
    setCursor(times.reduce((a, b) => Math.abs(x(a) - pos) < Math.abs(x(b) - pos) ? a : b));
  }

  return <div className="trend-canvas" ref={frame} data-dense={curves.length > 6}
    onPointerLeave={event => { if (event.pointerType === "mouse") setCursor(undefined); onFocus(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setCursor(undefined); }}>
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" role="slider"
      tabIndex={0} aria-label={raw ? "对比阵容走势，左右键查看各时点" : "对比阵容走势，左右键逐日查看"} aria-valuemin={1} aria-valuemax={times.length}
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
        const path = curve.path;
        return <g key={curve.id} className="trend-curve" opacity={focus && !selected ? .16 : 1} color={curve.color}>
          <path d={path} fill="none" stroke="currentColor" strokeWidth={selected ? 3.8 : 2.5} strokeLinejoin="round" strokeLinecap="round" />
          <path d={path} stroke="transparent" strokeWidth="12" fill="none" pointerEvents="stroke"
            onPointerMove={e => { if (e.pointerType === "mouse") onFocus(curve.id); }} onPointerLeave={() => onFocus()}
            onClick={event => {
              if ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch") return;
              onToggle(curve.id);
            }} />
          <line x1={right} x2={width - 22} y1={y(last[metric]!)} y2={ends.find(end => end.id === curve.id)!.pos}
            stroke="currentColor" strokeWidth="1.3" strokeDasharray="2 3" opacity=".85" pointerEvents="none" />
          {curve.readings.map(p => p[metric] !== null &&
            <circle key={p.at} cx={x(p.at)} cy={y(p[metric])} r={date === p ? 5 : p === last ? 4.5 : raw ? 2.8 : 3.5}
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
    {times.length === 1 && !raw && curves.some(curve => curve.readings.length > 1) &&
      <span className="trend-first">仅一天数据，切到分时查看</span>}
    {curves.map((curve, i) => <button type="button" key={curve.id}
      className="trend-end" aria-label={"查看" + curve.name + "走势"} title={curve.name}
      data-dim={!!focus && focus !== curve.id} data-lit={focus === curve.id}
      style={{ top: ends.find(end => end.id === curve.id)!.pos, color: curve.color, height: gap }}
      onPointerMove={event => {
        if (event.pointerType !== "mouse") return;
        setCursor(undefined);
        onFocus(curve.id);
      }}
      onPointerLeave={() => onFocus()} onClick={() => onToggle(curve.id)}>
      <span>{curve.image ? <img src={curve.image} alt="" /> : i + 1}</span>
    </button>)}
  </div>;
}
