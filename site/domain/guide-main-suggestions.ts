import type { Publication, Section } from "./document.ts";
import { sectionTeams } from "./document-flow.ts";
import { guideFamilyMinGames, type GuideFamilyBatch } from "./guide-family-stats.ts";
import { findPlacement, placementEvidenceKind, type PlacementBatch, type PlacementRecord } from "./guide-placement.ts";
import { guideLink, guideMainLevel, guideMainTeam, isEditorialSection } from "./guide-reading.ts";
import { approvedGuideSystemCore, guideSystems, selectGuideSystem, type GuideSystem } from "./guide-variant-strip.ts";
import { heroAugmentCategory, heroAugmentForGuide } from "./hero-augments.ts";
import { guidePrimaryOption } from "./owner-guide-overlays.ts";
import { isArchivedRerollBoard } from "./reroll-stages.ts";
import { boardPopulation, traitCounts } from "./team.ts";
import type { Season, Team } from "./types.ts";
import { sameEdition } from "./version-updates.ts";

type Patch = NonNullable<Parameters<typeof guideSystems>[3]> & { metaTftPatch?: { patch: string; bPatch?: string } };
type Scope = "体系均名" | "核心均名" | "名单共现";
type Evidence = { mean: number; games: number; scope: Scope; method: string };
type Route = { id: string; title: string; href: string; evidence: Evidence[] };
export type GuideMainSuggestion = {
  sectionId: string; title: string;
  main: Omit<Route, "evidence"> & { sample?: Evidence };
  candidate: Omit<Route, "evidence"> & { sample: Evidence };
} & ({ reason: "better"; delta: number } | { reason: "missing"; delta?: never });

const suggestionGames = 1_000;
const suggestionImprovement = .05;

function orderEvidence(a: Evidence, b: Evidence) {
  return a.mean - b.mean || b.games - a.games;
}

function queryShape(href: string) {
  if (!URL.canParse(href)) return;
  const url = new URL(href);
  if (url.origin !== "https://www.metatft.com" || url.pathname !== "/explorer" || url.searchParams.get("tab") !== "units") return;
  const entries = [...url.searchParams].map(([name, value]) => [name, name === "unit"
    ? value.replace(/DA_[A-Za-z0-9_]+?(?=-\d)/g, "unit") : value].join("="));
  return entries.sort().join("&");
}

export function guideMainSampleMethod(record: PlacementRecord) {
  const query = queryShape(record.url);
  if (!query) return;
  const parts: string[] = [];
  for (const part of record.queryParts ?? []) {
    const included = queryShape(part.url);
    const excluded = part.excludeUrl && queryShape(part.excludeUrl);
    if (!included || (part.excludeUrl && !excluded)) return;
    parts.push(JSON.stringify([included, excluded]));
  }
  return JSON.stringify([placementEvidenceKind(record), query, parts.sort()]);
}

export function suggestMainRoute(sectionId: string, title: string, main: Route, variants: Route[]): GuideMainSuggestion | undefined {
  const mainSample = main.evidence[0];
  const suggestions = variants.flatMap<GuideMainSuggestion>(({ evidence, ...route }) => {
    const samples = evidence.filter(sample => sample.games >= suggestionGames);
    const matched = samples.flatMap(sample => {
      const reference = main.evidence.find(candidate => candidate.method === sample.method);
      return reference ? [{ sample, reference, delta: reference.mean - sample.mean }] : [];
    });
    const better = matched.filter(({ delta }) => delta >= suggestionImprovement - Number.EPSILON * 8)
      .sort((a, b) => orderEvidence(a.sample, b.sample))[0];
    if (better) return [{ sectionId, title, main: mainWith(better.reference), candidate: { ...route, sample: better.sample },
      reason: "better" as const, delta: better.delta }];
    // A conflicting filter still merits review when no sample for this branch shares a method with the main route.
    const sample = !matched.length ? samples.toSorted(orderEvidence)[0] : undefined;
    return sample ? [{ sectionId, title, main: mainWith(mainSample), candidate: { ...route, sample }, reason: "missing" as const }] : [];
  });
  return suggestions.sort((a, b) => Number(a.reason === "missing") - Number(b.reason === "missing") ||
    orderEvidence(a.candidate.sample, b.candidate.sample))[0];

  function mainWith(sample?: Evidence) {
    return { id: main.id, title: main.title, href: main.href, sample };
  }
}

function sampleFor(record: PlacementRecord, batch: PlacementBatch, board: Team, data: Season): {
  evidence: Evidence; approvedCore: GuideSystem["approvedCore"];
} | undefined {
  const kind = placementEvidenceKind(record);
  const levelScoped = record.conditions?.population !== undefined || (URL.canParse(record.url) && new URL(record.url).searchParams.has("level"));
  if ((kind !== "core" && kind !== "lineup") || levelScoped || record.featureOf || record.detailOnly || record.promotionCore || record.sourcePeriod ||
      record.windowHours !== undefined || board.publishedRosterNeedsReview || (record.build ?? batch.build) !== batch.build ||
      (record.observedOn ?? batch.date) !== batch.date || record.games < batch.minGames ||
      record.mean === undefined || !Number.isFinite(record.mean) || record.mean < 1 || record.mean > 8) return;
  const method = guideMainSampleMethod(record);
  if (!method) return;
  const traitLevels = Object.fromEntries(traitCounts(board.pieces, data.units, data.traits, data.items).map(({ id, level }) => [id, level]));
  const matched = findPlacement({ ...batch, records: [record] }, board.pieces.map(piece => piece.unitId), boardPopulation(board), {
    edition: data.id, teamId: board.id, traitLevels, pieces: board.pieces,
  });
  if (matched?.mean === undefined) return;
  return { evidence: { mean: matched.mean, games: matched.games, scope: kind === "core" ? "核心均名" : "名单共现", method },
    approvedCore: approvedGuideSystemCore(matched, board.id, batch.build) };
}

export function guideMainSuggestions(publication: Publication, family: GuideFamilyBatch, placement: PlacementBatch,
  patch: Patch, reviewedRollingPatch?: string) {
  const version = patch.metaTftPatch?.patch && patch.metaTftPatch.patch + (patch.metaTftPatch.bPatch ?? "");
  const expectedPlacementPatch = (patch.seasonId?.endsWith("-live") ? "Ranked " : "PBE ") + version;
  const currentPlacement = !!version && placement.sampleStatus !== "pending" && placement.build === patch.build &&
    placement.patch === expectedPlacementPatch && !!placement.edition && !!patch.seasonId && sameEdition(placement.edition, patch.seasonId);
  const records = new Map<string, PlacementRecord[]>();
  if (currentPlacement) for (const record of placement.records) {
    const teamId = record.conditions?.teamId;
    if (teamId) records.set(teamId, [...(records.get(teamId) ?? []), record]);
  }
  function summarize(section: Section) {
    const data = section.gameData ?? publication.season;
    if (!patch.seasonId || !sameEdition(data.id, patch.seasonId) || isEditorialSection(section) ||
        section.category === heroAugmentCategory || heroAugmentForGuide(section)) return;
    const teams = sectionTeams(section).filter(board => !isArchivedRerollBoard(section, board.id));
    if (teams.length < 2) return;
    const mainTeam = guideMainTeam(section, teams);
    const systems = guideSystems(section, family, data.id, patch, guideFamilyMinGames, reviewedRollingPatch);
    if (!mainTeam || systems.length < 2) return;
    const byId = new Map(teams.map(team => [team.id, team]));
    const route = (system: GuideSystem) => {
      const { stat, title, teamId } = system;
      const samples: Evidence[] = [];
      let approvedCore: GuideSystem["approvedCore"];
      if (stat?.mean !== null && stat?.mean !== undefined && family.build === patch.build && family.patch === version) {
        samples.push({ mean: stat.mean, games: stat.games, scope: "体系均名", method: "family" });
      }
      for (const id of [teamId, ...system.boardIds.filter(boardId => boardId !== teamId)]) {
        const board = byId.get(id);
        if (!board) continue;
        for (const sample of records.get(id) ?? []) {
          const rating = sampleFor(sample, placement, board, data);
          if (rating) {
            samples.push(rating.evidence);
            approvedCore ??= rating.approvedCore;
          }
        }
      }
      const mainSample = samples.find(sample => sample.scope === "体系均名") ??
        samples.find(sample => sample.scope === "核心均名") ?? samples[0];
      const best = new Map<string, Evidence>();
      for (const sample of samples) if (!best.has(sample.method)) best.set(sample.method, sample);
      if (mainSample) best.set(mainSample.method, mainSample);
      const evidence = mainSample ? [mainSample, ...[...best.values()].filter(sample => sample.method !== mainSample.method)] : [];
      return { system: { ...system, approvedCore }, route: { id: teamId, title, href: guideLink(section, teamId), evidence } };
    };
    const routes = systems.map(route);
    const selection = section.ownerPrimaryTeamId ?? selectGuideSystem(routes.map(entry => entry.system),
      { sectionId: section.id, teamId: mainTeam.id, level: guideMainLevel(section, teams) }, false).teamId;
    const main = routes.find(entry => selection && entry.system.boardIds.includes(selection));
    if (!main) return;
    return suggestMainRoute(section.id, section.title, main.route, routes.filter(entry =>
      entry !== main && entry.system.boardIds.some(id => guidePrimaryOption(section, id))).map(entry => entry.route));
  }
  return publication.sections.flatMap(section => {
    const suggestion = summarize(section);
    return suggestion ? [suggestion] : [];
  });
}
