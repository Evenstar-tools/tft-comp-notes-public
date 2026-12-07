import type { GuideFeature } from "@/domain/guide-placement";
import { formatGameCount } from "@/lib/game-count";

export function guideFeatureDescription(feature: GuideFeature) {
  return [feature.scope, formatGameCount(feature.games) + " 场", "登顶 " + (feature.winRate * 100).toFixed(1) + "%",
    feature.referenceMean === undefined ? undefined : "同口径基准 " + feature.referenceMean.toFixed(2)].filter(Boolean).join(" · ");
}

export function GuideFeatureBadges({ features }: { features?: GuideFeature[] }) {
  return features?.map(feature => <span key={feature.label} className="guide-feature-badge" title={guideFeatureDescription(feature)}>
    {feature.label} {feature.mean.toFixed(2)}
  </span>);
}
