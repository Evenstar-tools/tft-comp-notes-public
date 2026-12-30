import { useState, type ReactNode } from "react";
import { recommendationTiers, type RecommendationStrengthTier } from "@/domain/guide-family-stats";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

export function RecommendationTierEdit({ title, tier, onChange, children, resetLabel }: {
  title: string; tier?: RecommendationStrengthTier; onChange: (tier?: RecommendationStrengthTier) => void; children: ReactNode;
  resetLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  function select(next?: RecommendationStrengthTier) {
    setOpen(false);
    if (next !== tier) onChange(next);
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="home-rating-trigger" aria-label={`编辑${title}的评级`} title={tier ? `评级 ${tier}` : "设置评级"}>
        {children}
      </button>
    </PopoverTrigger>
    <PopoverContent className="home-rating-options" align="start" collisionPadding={8} aria-label={`${title}的强度评级`}>
      {recommendationTiers.map(option => <button type="button" key={option} data-tier={option} aria-label={option}
        aria-pressed={tier === option} onClick={() => select(option)}>{option.replace("-", "–")}</button>)}
      <button type="button" className={resetLabel ? "owner-rating-auto" : undefined} aria-pressed={!tier}
        onClick={() => select()}>{resetLabel ?? "无评级"}</button>
    </PopoverContent>
  </Popover>;
}
