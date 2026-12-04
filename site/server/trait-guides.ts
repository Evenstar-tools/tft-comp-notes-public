import type { Publication } from "@/domain/document";
import { GUIDE_SECTION_IDS } from "@/domain/guide-identities";
import { sectionTeams, readableSection } from "@/domain/document-flow";
import { guideLink, guideBoardName, primaryFirst, isEditorialSection } from "@/domain/guide-reading";
import { traitCounts, usedPopulation } from "@/domain/team";
import { compatibleTraitBatch, traitScopeKey, type TierCounts, type TraitBoardIndex, type TraitScope, type TraitContext, type TraitCrosscheck } from "@/domain/trait-performance";
import type { PlacementBatch } from "@/domain/guide-placement";
import { heroAugmentCategory } from "@/domain/hero-augments";
import { teamPlacement } from "@/components/GuidePlacement";
import { season, traitMap } from "@/data";
import rawBatch from "@/data/trait-stats.json";
import current from "@/data/current-patch.json";
import rawPlacements from "@/data/guide-placement.json";
import { isLiveLaunchTransition, sameEdition } from "@/domain/version-updates";

export type TraitGuideQuery = { q?: string; trait?: string; tier?: string; guide?: string; team?: string };
const batch: {
  season: number; queue: string; patch: string; days: number; asOf?: string | null; metaUrl?: string;
  scopes: Record<string, TraitScope>; sources: Record<string, Record<string, string[]>>;
  rows: TierCounts; comparison?: TraitCrosscheck | null;
} = rawBatch;
const placements: PlacementBatch = rawPlacements as PlacementBatch;

const duringLaunch = isLiveLaunchTransition(current);
const compatible = (edition: string) => compatibleTraitBatch(edition, batch.season, batch.queue, batch.patch);
const on = batch.asOf ?? "";
const sampledAt = Date.parse(on);
const version = current.metaTftPatch.patch + (current.metaTftPatch.bPatch ?? "");
const hasCurrent = compatible(season.id) && Number.isFinite(sampledAt) &&
  (!duringLaunch || (batch.patch === version && sampledAt >= Date.parse(current.effectiveAt)));
const allScopes = hasCurrent ? batch.scopes : {};

// Build-time trait statistics shown on the prerendered traits page.
export function traitStaticProps() {
  const overall = hasCurrent ? duringLaunch
    ? Object.fromEntries(Object.entries(batch.rows).map(([id, tiers]) => [id,
      Object.fromEntries(Object.entries(tiers).filter(([, counts]) => counts.reduce((sum, value) => sum + value, 0) >= 100))]))
    : batch.rows : {};
  return {
    meta: { patch: batch.patch, queue: batch.queue, on, days: batch.days, url: batch.metaUrl, current: hasCurrent },
    overall,
    comparison: hasCurrent && batch.comparison?.patch === version ? batch.comparison : null,
  };
}

// Guide boards per trait tier, plus the comparison context when the page is
// opened from a guide board (?guide=&team=). Depends on the live publication,
// so /api/trait-guides serves it at request time.
export function traitGuideIndex(live: Publication | null, query: Pick<TraitGuideQuery, "guide" | "team">) {
  const links: TraitBoardIndex = {};
  let context: TraitContext | undefined;
  for (const section of live?.sections ?? []) {
    const data = section.gameData ?? live!.season;
    if (!(duringLaunch ? sameEdition(data.id, season.id) : compatible(data.id)) || !readableSection(section) || isEditorialSection(section)) continue;
    for (const board of primaryFirst(sectionTeams(section), section.primaryTeamId)) {
      const boardName = guideBoardName(board);
      const url = guideLink(section.id, board.id);
      for (const entry of traitCounts(board.pieces, data.units, data.traits, data.items)) {
        if (!entry.active || !entry.level) continue;
        const group = links[entry.id] ??= {};
        (group[entry.level] ??= []).push({ sectionId: section.id, title: section.title, board: boardName, url });
      }
      if (section.id !== query.guide || board.id !== query.team) continue;
      const roster = board.pieces.map(p => p.unitId).sort();
      const level = usedPopulation(board.pieces);
      const heroAugment = section.category === heroAugmentCategory;
      const rating = hasCurrent ? teamPlacement(board, section) : undefined;
      const fallback = hasCurrent && !duringLaunch && !heroAugment && placements.edition && compatible(placements.edition) ? placements.records.find(r =>
        r.population === level && r.roster.join(",") === roster.join(",") && !r.conditions && !r.referencesAugment && !r.sampleScope) : undefined;
      const source = rating?.url ?? fallback?.url;
      const key = traitScopeKey(source);
      const compared: Record<string, TraitScope> = {};
      const pins: string[] = [];
      for (const pin of source ? new URL(source).searchParams.getAll("trait") : []) {
        for (const [id, thresholds] of Object.entries(batch.sources)) {
          const match = Object.entries(thresholds).find(([, ids]) => ids.includes(pin));
          if (!match) continue;
          const released = traitScopeKey(source, Object.values(thresholds).flat());
          if (released && allScopes[released]) compared[id] = allScopes[released];
          pins.push(match[0] + (traitMap.get(id)?.name ?? id));
        }
      }
      // Both eight-unit Renata branches share the guide's documented tank/carry comparison.
      if (hasCurrent && section.id === GUIDE_SECTION_IDS.bodyguardRenata && level === 8 && roster.includes("renata-glasc") && roster.includes("nasus")) {
        compared.bodyguard = allScopes["8,DA_Nasus19-1,DA_RenataGlasc19-1_3_3"];
      }
      context = { title: section.title + " · " + boardName, back: url, stats: key ? allScopes[key] : undefined, pins, compared, heroAugment };
    }
  }
  return { links, context: context ?? null };
}
