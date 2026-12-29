import { buildCompTrendModel, recentCompRises } from "../domain/comp-trends.ts";
import { guideMainSuggestions } from "../domain/guide-main-suggestions.ts";
import { sectionTeams } from "../domain/document-flow.ts";
import { normalizeRank, rankFromUrl, rankLabel } from "../domain/rank-scope.mjs";

// Only published statistics and guide IDs. Conclusions, ranking and any owner
// changes stay in the authenticated Worker. Do not ship the history archive.
export function marketFacts({pub,season,patch,history,family,placement,curated}) {
  const boards = new Map(pub.sections.map(s =>
    [s.id,new Set(sectionTeams(s).filter(t => !t.guideOnly).map(t => t.id))]));
  const model = buildCompTrendModel(history,season,boards,patch);
  const latest = history.batches.find(b => b.capturedAt === model?.days.at(-1));
  if (!latest || !model || model.currentPatchPending || latest.windowDays !== 1 ||
      latest.patch !== patch.label || latest.build !== patch.build ||
      family.build !== patch.build || family.patch !== patch.label || family.model !== latest.model ||
      latest.familyUpdatedAt !== family.updatedAt || normalizeRank(patch.tierFilter) !== rankFromUrl(family.statsUrl)) return;

  const rises = recentCompRises(history,model,family);
  const isolated = new Set(family.isolatedBindings?.map(s => String(s.clusterId)));
  const comparisons = [];
  for (const track of model.tracks) {
    const id = track.recommendedKey, p = track.points.at(-1), q = p?.previous;
    const row = family.rows.find(r => String(r.clusterId) === id);
    if (!track.recommended || !id || isolated.has(id) || !track.href || !row || row.heroAugment || row.trendOnly ||
        !q || p.at !== latest.capturedAt || Math.min(q.games,p.games) < 1000) continue;
    const growth = p.games > q.games && q.pickRate != null && p.pickRate > q.pickRate;
    if (!growth && !rises[id]) continue;
    comparisons.push({section:row.sectionId,team:row.teamId,name:track.name,href:track.href,games:p.games,
      top4:p.topFourRate,mean:p.mean,was:q.mean,prior:q.games,previousAt:q.at,
      gain:rises[id]?.topFourGain,growth:growth ? p.games-q.games : 0});
  }
  const gaps = history.discoveries.filter(e => e.batchId === latest.id && e.kind === "new" &&
    !e.sectionId && !e.href && !e.teamId && e.games >= 1000 && !isolated.has(String(e.clusterId)) &&
    !family.rows.some(r => String(r.clusterId) === String(e.clusterId)));
  // A unique, current carry match is a comparison link, never an automatic binding.
  const compare = event => {
    const ids = event.carryIds;
    if (!ids?.length) return;
    const peers = family.rows.filter(r => r.carryIds?.length === ids.length && ids.every(id => r.carryIds.includes(id)) &&
      !r.trendOnly && !r.heroAugment && !isolated.has(String(r.clusterId)));
    if (peers.length !== 1) return;
    const row = peers[0];
    const link = model.tracks.find(t => t.recommended && t.href && t.recommendedKey === String(row.clusterId));
    if (link) return {section:row.sectionId,name:row.name,href:link.href};
  };
  const review = curated?.build === patch.build && curated.seasonId === patch.seasonId ? curated.reviewedRollingPatch : undefined;
  const variants = guideMainSuggestions(pub,family,placement,patch,review).flatMap(s => {
    if (s.reason !== "better" || !s.main.sample || s.main.sample.games < 1000) return [];
    const a = s.candidate.sample, b = s.main.sample;
    const at = a.method === "family" ? family.updatedAt : placement.fullUpdatedAt;
    if (!at || a.method !== b.method) return [];
    return [{section:s.sectionId,title:s.title,name:s.candidate.title,team:s.candidate.id,href:s.candidate.href,
      main:s.main.id,mainTitle:s.main.title,mainHref:s.main.href,games:a.games,mean:a.mean,was:b.mean,prior:b.games,
      scope:a.scope,at,delta:s.delta,top4:a.topFourRate,priorTop4:b.topFourRate}];
  });
  return {build:patch.build,version:patch.label,at:latest.capturedAt,rank:rankLabel(latest.rank),comparisons,variants,
    gaps:gaps.map(e => ({name:e.name,games:e.games,mean:e.mean,top4:e.topFourRate,compare:compare(e),
      source:["trend",latest.model,e.clusterId,"new"].join(".")}))};
}
