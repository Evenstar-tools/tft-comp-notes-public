"use client";

import { useEffect, useRef, useState } from "react";
import type { TrendMetric, TrendReading } from "@/domain/comp-trends";
import { beijingDateTime } from "@/lib/beijing-time";

type TrendCurve = {
  id: string; name: string; image?: string; color: string;
  readings: TrendReading[];
};

// All curves use exactly the same time and value axes. A better placement
// is a smaller number, so only that axis runs in the opposite direction.
function chartLayout(curves: TrendCurve[], metric: TrendMetric, width: number, height: number) {
  const times = [...new Set(curves.flatMap(curve => curve.readings.map(p => p.at)))].sort((a, b) => Date.parse(a) - Date.parse(b));
  const values = curves.flatMap(curve => curve.readings.map(p => p[metric]).filter(v => v !== null));
  const start = Date.parse(times[0]), end = Date.parse(times.at(-1)!);
  const mean = metric === "mean";
  const min = Math.min(...values), max = Math.max(...values);
  const target = Math.max((max - min) / 5, mean ? .04 : metric === "pickRate" ? .002 : .005);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= target)!;
  const bottom = mean ? 1 : 0, top = mean ? 8 : 1;
  const low = Math.max(bottom, Math.floor((min - step * .18) / step) * step);
  const high = Math.min(top, Math.ceil((max + step * .18) / step) * step);
  const left = mean ? 40 : 52, right = width - (width < 500 ? 49 : 69);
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
  const gap = Math.min(width < 500 ? 27 : 35, (yEnd - yTop) / Math.max(1, curves.length - 1));
  for (let i = 1; i < ends.length; i++) ends[i].pos = Math.max(ends[i].pos, ends[i - 1].pos + gap);
  for (let i = ends.length - 1; i >= 0; i--) ends[i].pos = Math.min(ends[i].pos, ends[i + 1] ? ends[i + 1].pos - gap : yEnd);
  return { times, ticks, dates, x, y, dateLabel, left, right, yTop, yEnd, gap, ends };
}

export function CompTrendChart({ curves, metric, focus, onFocus, onToggle, cursor, setCursor }: {
  curves: TrendCurve[]; metric: TrendMetric; focus?: string;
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
  const { times, ticks, dates, x, y, left, right, yTop, yEnd, gap, ends, dateLabel } = chartLayout(curves, metric, width, height);
  const active = cursor;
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
        <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="var(--line)" strokeDasharray="3 4" />
        <text x={left - 8} y={y(value) + 4} textAnchor="end">
          {metric === "mean" ? value.toFixed(2) : Number((value * 100).toFixed(2)) + "%"}
        </text>
      </g>)}
      {dates.map(at => <text key={at} x={x(at)} y={height - 8} textAnchor="middle">{dateLabel(at)}</text>)}
      {active && <line x1={x(active)} x2={x(active)} y1={yTop} y2={yEnd} stroke="var(--muted)" strokeDasharray="4 3" />}
      {sorted.map(curve => {
        const last = curve.readings.at(-1)!;
        const selected = focus === curve.id;
        const date = active && curve.readings.find(p => p.at === active);
        const path = curve.readings.map((p, i) => {
          const value = p[metric];
          if (value === null) return "";
          return (i && curve.readings[i - 1][metric] !== null ? "L" : "M") + x(p.at) + " " + y(value);
        }).join(" ");
        return <g key={curve.id} className="trend-curve" opacity={focus && !selected ? .16 : 1} color={curve.color}>
          <path d={path} fill="none" stroke="currentColor" strokeWidth={selected ? 3.5 : 2.3} strokeLinejoin="round" strokeLinecap="round" />
          <path d={path} stroke="transparent" strokeWidth="12" fill="none" pointerEvents="stroke"
            onPointerEnter={e => { if (e.pointerType === "mouse") onFocus(curve.id); }} onPointerLeave={() => onFocus()}
            onClick={() => { onToggle(curve.id); setCursor(undefined); }} />
          <line x1={right} x2={width - 22} y1={y(last[metric]!)} y2={ends.find(end => end.id === curve.id)!.pos}
            stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 3" opacity=".8" pointerEvents="none" />
          {curve.readings.map((p, i) => p[metric] !== null && (p === last || date === p || !i || curve.readings[i - 1][metric] === null) &&
            <circle key={p.at} cx={x(p.at)} cy={y(p[metric]!)} r={date === p ? 5 : p === last ? 4.5 : 3.5}
              stroke="var(--panel)" strokeWidth={1.25} fill="currentColor" pointerEvents="none" />)}
        </g>;
      })}
    </svg>
    {times.length === 1 && <span className="trend-first">仅一次采样，暂无走势</span>}
    {curves.map((curve, i) => <button type="button" key={curve.id}
      className="trend-end" aria-label={"查看" + curve.name + "走势"} title={curve.name}
      data-dim={!!focus && focus !== curve.id}
      style={{ top: ends.find(end => end.id === curve.id)!.pos, color: curve.color, width: gap - 3, height: gap - 3 }}
      onPointerEnter={event => { setCursor(undefined); if (event.pointerType === "mouse") onFocus(curve.id); }}
      onPointerLeave={() => onFocus()} onClick={() => onToggle(curve.id)}>
      {curve.image ? <img src={curve.image} alt="" /> : i + 1}
    </button>)}
  </div>;
}
