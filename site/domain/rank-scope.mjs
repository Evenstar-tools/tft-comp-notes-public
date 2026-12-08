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

/**
 * @param {{tierFilter?: string | string[], patchWindowDays?: number} | undefined} cohort
 * @param {{statsUrl?: string, days: number}} [sample]
 */
export function homeCohortLabel(cohort, sample) {
  if (!cohort && !sample) return;
  const rank = sample ? rankFromUrl(sample.statsUrl ?? "") : normalizeRank(cohort?.tierFilter);
  if (rank && rank !== normalizeRank(rankedTiers)) return rankLabel(rank);
  if (cohort?.patchWindowDays !== undefined && (!sample || sample.days === cohort.patchWindowDays)) return "当前补丁";
  return `近 ${sample?.days ?? cohortWindowDays(cohort ?? {})} 天`;
}
