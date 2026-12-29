import { buildCompTrendModel, recentCompRises } from "../domain/comp-trends.ts";
import { guideMainSuggestions } from "../domain/guide-main-suggestions.ts";
import { boardPublicSlugFor, guidePublicSlug } from "../domain/guide-slugs.ts";
import { representativeRoster } from "../domain/trend-roster.ts";
import { usedPopulation } from "../domain/team.ts";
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
  const names = new Map(season.units.map(u => [u.id,u.name]));
  const lineup = team => team && !team.flexSlots?.length && team.pieces.map(p => p.unitId);
  const catalog = pub.sections.flatMap(section => sectionTeams(section).flatMap(team => {
    const ids = lineup(team);
    return !ids?.length || team.guideOnly ? [] : [{section:section.id, team:team.id, name:section.title,
      board:team.name, ids, level:usedPopulation(team.pieces),
      href:"/guides/"+guidePublicSlug(section.id)+"?team="+boardPublicSlugFor(section,team.id)}];
  }));
  const published = row => catalog.find(b=>b.section===row.section && b.team===row.team)?.ids;
  // A link needs one unambiguous same-level match and a visible swap.
  // This does not bind a cluster or infer a missing guide from a carry.
  const compare = ids => {
    const level = usedPopulation(ids.map(unitId=>({unitId})));
    const same = catalog.filter(b => b.level===level && b.ids.length===ids.length);
    const missing = b => b.ids.filter(id=>!ids.includes(id));
    if (same.some(b=>!missing(b).length)) return null;
    const matches = same.filter(b => missing(b).length === 1);
    if (matches.length !== 1) return;
    const b = matches[0];
    return {section:b.section,name:b.name,board:b.board,href:b.href,
      out:names.get(missing(b)[0]),into:names.get(ids.find(id=>!b.ids.includes(id)))};
  };
  // Exact batch lookup also serves read-only legacy receipts. Never use a
  // newer roster for an older trend point with the same source identifier.
  const batches = new Map(history.batches.filter(b=>b.build===latest.build && b.patch===latest.patch &&
    b.model===latest.model && b.rank===latest.rank && b.windowDays===latest.windowDays)
    .map(b=>[b.id,Date.parse(b.capturedAt)]));
  const examples = history.discoveries.flatMap(e=>{
    const ids = representativeRoster(e.representativeIds,e.carryIds,id=>names.has(id));
    if (!ids || !batches.has(e.batchId) || isolated.has(String(e.clusterId))) return [];
    return [{source:["trend",latest.model,e.clusterId,e.kind].join("."),at:batches.get(e.batchId),ids}];
  });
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
  for (const row of [...variants,...comparisons]) row.roster=published(row);
  return {build:patch.build,examples,version:patch.label,at:latest.capturedAt,rank:rankLabel(latest.rank),comparisons,variants,
    gaps:gaps.flatMap(e => {
      const source=["trend",latest.model,e.clusterId,"new"].join(".");
      const ids=examples.find(r=>r.source===source && r.at===Date.parse(latest.capturedAt))?.ids;
      // Optional independent, same-day Explorer count. Never import means
      // or rates from a group into the exact lineup.
      const check=e.fixedCheck, time=Date.parse(check?.at), at=Date.parse(latest.capturedAt);
      const fixed=ids && check?.level===usedPopulation(ids.map(unitId=>({unitId}))) &&
        Number.isSafeInteger(check.games) && check.games>=0 &&
        Math.floor((time+28800000)/86400000)===Math.floor((at+28800000)/86400000)
        ? {at:time,games:check.games} : undefined;
      if (!ids) return [];
      const peer=compare(ids);
      if (peer===null) return []; // The whole lineup is already published.
      return [{source,fixed,name:e.name,games:e.games,mean:e.mean,top4:e.topFourRate,
        roster:ids,compare:peer}];
    })};
}
