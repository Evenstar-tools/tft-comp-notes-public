import { existsSync } from "node:fs";
import { join } from "node:path";
import { packedHomeGuideIndex } from "@/server/home-guide-index";
import homeGuideTemplate from "@/.home-guides/template.json";
import compRises from "@/.home-guides/rises.json";
import type { HomeGuideTemplate } from "@/lib/home-guide-index";
import type { Publication } from "@/domain/document";
import { homeGuidePreview, type GuideRecordingDates } from "@/domain/home-guide-preview";
import recordedGuideDates from "@/data/guide-recorded-at.json";
import { heroAugmentCategory } from "@/domain/hero-augments";
import { currentPatchRecommendations, homepageCardCopies } from "@/server/patch-recommendations";
import guideFamilyStats from "@/data/guide-family-stats.json";
import { buildCompOverview, type CompOverview } from "@/domain/comp-overview";
import { placeOverviewComps, placedTierByBoard } from "@/domain/tier-placements";
import { currentArtifactRanking } from "@/server/artifact-trend";
import { guideDirectoryCorePlacements, guideFeaturesForSystem, guideUnrankedSample } from "@/components/GuidePlacement";
import type { Season } from "@/domain/types";
import type { Section } from "@/domain/document";
import type currentPatch from "@/data/current-patch.json";

const guideDates: Record<string, GuideRecordingDates> = recordedGuideDates;
const homeOverviews = new WeakMap<Publication, CompOverview>();

// The page applies owner placements itself; only the board tags it shows elsewhere need the published result.
function publicOverview({ boardsById: _boards, ...overview }: CompOverview, tierByBoard?: CompOverview["tierByBoard"]): CompOverview {
  return { ...overview, tierByBoard: tierByBoard ?? overview.tierByBoard };
}

// Both the public renderer and the manager read the same public projection.
export function homePageIndex(live: Publication, homeSeason: Season, guides: Section[], patch?: typeof currentPatch) {
  const heroGuides = guides.filter(section => section.category === heroAugmentCategory);
  const regularGuides = guides.filter(section => section.category !== heroAugmentCategory);
  const recommendations = currentPatchRecommendations(live);
  let overview = live && homeOverviews.get(live);
  if (live && homeSeason && !overview) {
    overview = buildCompOverview(guideFamilyStats, patch, homeSeason, guides, recommendations,
      path => existsSync(join(process.cwd(), "public", path.slice(1))),
      (section, teams) => guideDirectoryCorePlacements(section, teams, guideFamilyStats, recommendations?.reviewedRollingPatch,
        { systemOnly: true }), guideFeaturesForSystem, guideUnrankedSample, compRises);
    homeOverviews.set(live, overview);
  }
  return packedHomeGuideIndex(live, () => {
    const placements = live.ownerHome?.tierPlacements;
    const placed = overview ? placeOverviewComps(overview.comps, overview.unranked, placements) : undefined;
    const placedTiers = overview && placed ? placedTierByBoard(overview.tierByBoard, placed, overview.boardsById, placements) : undefined;
    return {
      sections: regularGuides.map(section => homeGuidePreview(section, homeSeason, guideDates[section.id])),
      heroSections: heroGuides.map(section => homeGuidePreview(section, homeSeason, guideDates[section.id])),
      recommendations,
      baseRecommendations: live.ownerHome?.recommendations ? currentPatchRecommendations({ ...live, ownerHome: undefined }) : undefined,
      cardCopies: homepageCardCopies(live),
      ownerHome: live.ownerHome,
      retainedHomeSelections: live.retainedHomeSelections,
      overview: overview ? publicOverview(overview, placedTiers) : undefined,
      // Families keep their features when the owner takes them off the wall; only the tier label follows the placement.
      overviewFamilies: overview && placed ? Object.fromEntries(overview.comps.filter(comp => comp.appearances !== null)
        .map(({ id, features, rise }) => [id, { tier: placed.comps.find(comp => comp.id === id)?.tier ?? "unranked", features, rise }])) : undefined,
      artifactRanking: currentArtifactRanking(live.season.id),
    };
  }, homeGuideTemplate as HomeGuideTemplate);
}
