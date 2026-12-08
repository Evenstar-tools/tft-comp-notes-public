export const rankedTiers = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
const names = ["黑铁", "青铜", "白银", "黄金", "白金", "翡翠", "钻石", "大师", "宗师", "王者"];

/** @param {string | string[]} rank */
export function normalizeRank(rank = "") {
  const tiers = Array.isArray(rank) ? rank : rank.split(",");
  return [...new Set(tiers.map(value => value.trim().toUpperCase()).filter(Boolean))].sort().join(",");
}

export function rankFromUrl(url) {
  return normalizeRank(URL.canParse(url) ? new URL(url).searchParams.get("rank") ?? "" : "");
}

export function rankLabel(rank = "") {
  const normalized = normalizeRank(rank);
  if (!normalized || normalized === normalizeRank(rankedTiers)) return "全段位";
  const tiers = new Set(normalized.split(","));
  const first = rankedTiers.findIndex(tier => tiers.has(tier));
  if (first >= 0 && tiers.size === names.length - first && rankedTiers.slice(first).every(tier => tiers.has(tier))) {
    return names[first] + "以上";
  }
  return names.filter((_, index) => tiers.has(rankedTiers[index])).join("、");
}

/** @param {{patchWindowDays?: number}} cohort */
export function cohortWindowDays(cohort) {
  return cohort.patchWindowDays ?? 3;
}

/** @param {{tierFilter?: string | string[], patchWindowDays?: number} | undefined} cohort */
export function homeCohortLabel(cohort) {
  if (!cohort) return;
  const rank = normalizeRank(cohort.tierFilter);
  if (rank && rank !== normalizeRank(rankedTiers)) return rankLabel(rank);
  return cohort.patchWindowDays === undefined ? `近 ${cohortWindowDays(cohort)} 天` : "当前补丁";
}
