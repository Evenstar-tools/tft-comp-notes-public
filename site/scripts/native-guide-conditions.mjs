const detailsEndpoint = "https://api-hc.metatft.com/tft-comps-api/comp_details";
const day = 24 * 60 * 60 * 1000;
const usableSample = sample => Number.isSafeInteger(sample?.games) && sample.games > 0 &&
  Number.isFinite(sample.mean) && sample.mean >= 1 && sample.mean <= 8;

function readSample(source) {
  const sample = { games: source?.count, mean: source?.avg };
  if (!usableSample(sample)) throw new Error("无效原生样本场次或均名");
  return sample;
}

function readDetails(response, { cohort, model, clusterId, sourceUnitId, unitId, itemIds, minTime, maxTime }) {
  const { results, updated, resolved_patch: patch } = response;
  if (response.tft_set !== cohort.set || !cohort.queueMatches(response.queue_id) ||
      response.cluster_id !== model || results?.cluster !== clusterId ||
      (patch && (patch.patch !== cohort.patch || (patch.b_patch_version ?? "") !== cohort.bPatch)) ||
      !Number.isSafeInteger(updated) || updated < minTime || updated > maxTime ||
      !Number.isSafeInteger(results.overall?.count) || results.overall.count < 0 ||
      !Array.isArray(results.unit_stats) || !Array.isArray(results.itemNames)) {
    throw new Error("原生装备详情与当前聚类或采样批次不一致");
  }
  const unit = results.unit_stats.find(row => row.unit === sourceUnitId);
  if (!unit) return undefined;
  const baseline = readSample(unit);
  if (baseline.games > results.overall.count) throw new Error("棋子样本场次超过聚类总量");
  const items = [];
  for (const itemId of itemIds) {
    const item = results.itemNames.find(row => row.itemNames === itemId);
    if (!item) continue;
    if (!Array.isArray(item.units)) throw new Error("装备缺少佩戴者明细");
    const wearer = item.units.find(row => row.units === sourceUnitId);
    if (!wearer) continue;
    const sample = readSample(wearer);
    if (!Number.isSafeInteger(item.count) || sample.games > item.count || sample.games > baseline.games) {
      throw new Error("装备样本场次超过同口径基准");
    }
    items.push({ unitId, itemId, ...sample });
  }
  return items.length ? { observedAt: new Date(updated).toISOString(), baseline, items } : undefined;
}

export async function refreshNativeGuideConditions({ plans, rows, priors, cohort, model, unitIds, seasonId,
  patchStart, fetchJson, now = Date.now(), batchTime = now, warn = console.warn }) {
  // comp_details serves its own fixed sample even if the request includes rank.
  if (cohort.pbe || cohort.rank) return [];
  const minTime = Math.max(patchStart, now - day, batchTime - day);
  const maxTime = Math.min(now + 5 * 60 * 1000, batchTime + day);
  const previous = priors.filter(batch => batch?.seasonId === seasonId && batch.set === cohort.set &&
    cohort.queueMatches(batch.queue) && batch.patch === cohort.version && batch.build === cohort.build && batch.model === model)
    .flatMap(batch => batch.conditionStats ?? []);
  const collected = await Promise.all(plans.map(async plan => {
    const { sectionId, teamId, unitId, sourceUnitId, itemIds } = plan;
    const binding = rows.find(row => row.sectionId === sectionId && row.teamId === teamId);
    if (!binding?.boardSignatures?.[teamId] || !binding.carryIds.includes(unitId) || unitIds.get(sourceUnitId) !== unitId) return undefined;
    const { clusterId } = binding;
    const sourceUrl = `${detailsEndpoint}?${new URLSearchParams({ comp: clusterId, cluster_id: model })}`;
    const retained = previous.filter(entry => entry?.sectionId === sectionId && entry.teamId === teamId &&
      entry.clusterId === clusterId && entry.sourceUrl === sourceUrl && Date.parse(entry.observedAt) >= minTime &&
      Date.parse(entry.observedAt) <= maxTime && usableSample(entry.baseline) && Array.isArray(entry.items) &&
      entry.items.length > 0 && entry.items.every(item => item?.unitId === unitId && itemIds.includes(item.itemId) &&
        usableSample(item) && item.games <= entry.baseline.games))
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
    try {
      const details = readDetails(await fetchJson(sourceUrl), { ...plan, cohort, model, clusterId, minTime, maxTime });
      if (retained && details && Date.parse(details.observedAt) < Date.parse(retained.observedAt)) return retained;
      return details && { sectionId, teamId, clusterId, observedAt: details.observedAt, sourceUrl,
        baseline: details.baseline, items: details.items };
    } catch (error) {
      warn(`原生装备详情 ${clusterId}：${error.message}${retained ? "，沿用上一批" : "，本批略过"}`);
      return retained;
    }
  }));
  return collected.filter(Boolean);
}
