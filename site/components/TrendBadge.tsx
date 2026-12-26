import { TrendingUp } from "lucide-react";
import type { CompRise } from "@/domain/comp-trends";

export function riseDescription(rise: CompRise) {
  return `单日均名 ${rise.previousMean.toFixed(2)} → ${rise.mean.toFixed(2)}，前四率较昨日 +${rise.topFourGain.toFixed(1)} 个百分点`;
}

export function TrendBadge({ rise }: { rise: CompRise }) {
  const description = riseDescription(rise);
  return <span className="comp-rise" role="img" aria-label={"近期上升，" + description} title={description}>
    <TrendingUp size={14} aria-hidden />Trend
  </span>;
}
