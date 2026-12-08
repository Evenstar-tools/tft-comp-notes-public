"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { GuideFeature } from "@/domain/guide-placement";
import { formatGameCount } from "@/lib/game-count";

export function guideFeatureText(feature: GuideFeature) {
  return {
    label: `${feature.name} ${feature.mean.toFixed(2)}`,
    description: `「${feature.name}」${feature.holderName ?? ""} · ${formatGameCount(feature.games)} 场 · 登顶 ${(feature.winRate * 100).toFixed(1)}%`,
  };
}

function GuideFeatureBadge({ feature, tooltip }: { feature: GuideFeature; tooltip: boolean }) {
  const { label, description } = guideFeatureText(feature);
  const badge = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<CSSProperties>();

  function show() {
    const rect = badge.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(284, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setPosition({ width, left, ...(window.innerHeight - rect.bottom >= 72
      ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }) });
  }

  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(undefined);
    const outside = (event: PointerEvent) => { if (!badge.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [position]);

  return <span ref={badge} className="guide-feature-badge" role="note" aria-label={`${label}，${description}`} title=""
    onPointerEnter={event => { if (tooltip && event.pointerType === "mouse") show(); }}
    onPointerLeave={event => { if (event.pointerType === "mouse") setPosition(undefined); }}
    onClick={event => {
      if (!tooltip || (!matchMedia("(hover: none)").matches && !("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch"))) return;
      event.preventDefault();
      event.stopPropagation();
      if (position) setPosition(undefined);
      else show();
    }}>
    {label}
    {position && createPortal(<span className="guide-feature-tooltip" role="tooltip" style={position}>{description}</span>, document.body)}
  </span>;
}

export function GuideFeatureBadges({ features, tooltip = true }: { features?: GuideFeature[]; tooltip?: boolean }) {
  return features?.map(feature => <GuideFeatureBadge key={`${feature.name}:${feature.holderName ?? ""}`} feature={feature} tooltip={tooltip} />);
}
