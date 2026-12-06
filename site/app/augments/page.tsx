import { season } from "@/data";
import { sameEdition } from "@/domain/version-updates";
import { AugmentLibrary } from "@/components/AugmentLibrary";
import { publishedSnapshot } from "@/server/publication";
import { displayGuideName } from "@/domain/trait-names.mjs";
import { heroAugmentForGuide } from "@/domain/hero-augments";
import { sectionTeams } from "@/domain/document-flow";
import { guideBoardName, guideStrategyLabel, primaryFirst } from "@/domain/guide-reading";
import { currentAugmentEdition, isAugmentStatsView, rankedAugmentBatchMatches, type AugmentGuide } from "@/domain/augment-library";
import { augmentBoardSamples, type PlacementBatch } from "@/domain/guide-placement";
import placements from "@/data/guide-placement.json";
import current from "@/data/current-patch.json";
import "./augments.css";

export const metadata = { title: "海克斯" };
export const dynamic = "force-dynamic";

export default async function AugmentsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query: Record<string, string | undefined> = Object.fromEntries(Object.entries(params).map(([key, value]) =>
    [key, Array.isArray(value) ? value[0] : value]));
  const edition = currentAugmentEdition(current);
  const statsView = isAugmentStatsView(query, edition.season);
  const publication = statsView ? null : await publishedSnapshot().catch(() => null);
  const guides: Record<string, AugmentGuide> = {};
  const activeTeams = new Set<string>();
  const sections = publication && sameEdition(current.seasonId, publication.season.id) ? publication.sections : [];
  for (const section of sections) {
    if (section.gameData && !sameEdition(current.seasonId, section.gameData.id)) continue;
    const augment = heroAugmentForGuide(section);
    if (augment) {
      const teams = primaryFirst(sectionTeams(section), section.primaryTeamId);
      const primary = teams[0];
      const boardNames = Object.fromEntries(teams.map(team => [
        team.id, displayGuideName(team === primary
          ? guideStrategyLabel(section, team, section.gameData ?? season, primary) ?? guideBoardName(team)
          : guideBoardName(team)),
      ]));
      guides[augment.id] = { title: displayGuideName(section.title), sectionId: section.id, primaryTeamId: primary?.id, boardNames };
      teams.forEach(team => activeTeams.add(team.id));
    }
  }
  const batch = placements as PlacementBatch;
  const batchMatches = edition.realm === "live" ? rankedAugmentBatchMatches(placements, current) :
    sameEdition(current.seasonId, batch.edition ?? "") && batch.patch === "PBE " + edition.patch &&
    (!batch.build || batch.build === current.build);
  const samples = activeTeams.size > 0 && batchMatches
    ? augmentBoardSamples(batch.records.filter(record => record.augmentBuild && activeTeams.has(record.augmentBuild.teamId) &&
      !record.sourcePeriod && (!record.build || record.build === current.build)), batch.date ?? "")
    : {};
  return <AugmentLibrary guides={guides} samples={samples} edition={edition} initial={query} statsView={statsView} />;
}
