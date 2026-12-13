import season from "@/data/season.json";
import currentPatch from "@/data/current-patch.json";
import { archivedPatchChapters, patchReferences } from "@/data/patch-notes";
import type { Publication } from "@/domain/document";
import type { AnnouncementFields } from "@/domain/owner-content";
import { chapterMatchesPatch, currentBuildReference, hasPatchUpdateContent, patchIndexLabel, publishedPatchCallouts, splitHighlightLine, type PatchGuideImpact } from "@/domain/patch-reference";
import { readablePatchIntroduction } from "@/domain/patch-recommendations";
import { editionScope, isOfficialEdition, isPatchIntroduction, pbeUpdateEdition, publishedVersionUpdates, sameEdition } from "@/domain/version-updates";

function updatesInEdition(edition: string, publication: Publication, archived = false) {
  const references = patchReferences.filter(patch => sameEdition(patch.edition, edition));
  const chapters = publishedVersionUpdates(edition, publication, { archived });
  const intro = chapters.find(isPatchIntroduction);
  const published = references.flatMap(reference => {
    const chapter = chapters.find(section => section !== intro && chapterMatchesPatch(section, reference));
    if (!chapter && !hasPatchUpdateContent(reference)) return [];
    return [{ id: chapter?.id ?? reference.id, title: chapter?.title ?? reference.title, chapter, reference }];
  });
  const introReference = intro && published.find(entry => chapterMatchesPatch(intro, entry.reference))?.reference;
  const versions = [
    ...chapters.filter(chapter => !(chapter === intro && introReference) && !published.some(version => version.chapter === chapter))
      .map(chapter => ({ id: chapter.id, title: chapter === intro ? "更新预览与环境观察" : chapter.title, chapter, reference: undefined })),
    ...published,
  ];
  const entries = versions.map(entry => {
    const archivedChapter = archivedPatchChapters[entry.id];
    const indexDate = entry.reference?.date ?? archivedChapter?.date;
    const indexLabel = entry.reference ? patchIndexLabel(entry.reference) : archivedChapter?.label ?? updateTitle(entry.title);
    return { ...entry, edition, intro, indexDate, indexLabel };
  });
  // Same-day notes keep publication order (newest first). Undated chapters come last.
  entries.sort((a, b) => (b.indexDate ?? "").localeCompare(a.indexDate ?? ""));
  return { intro, introReference, versions: entries, references };
}

export function updateCatalog(publication: Publication) {
  const active = updatesInEdition(season.id, publication);
  const archivedEdition = isOfficialEdition(season.id) && pbeUpdateEdition(season.id);
  const archived = archivedEdition ? updatesInEdition(archivedEdition, publication, true) : undefined;
  const currentBuild = sameEdition(currentPatch.seasonId, season.id)
    ? currentBuildReference(currentPatch, active.references) : undefined;
  const omittedBuildIds = [currentBuild, ...active.references, ...(archived?.references ?? [])]
    .flatMap(reference => reference && !hasPatchUpdateContent(reference) ? [reference.id] : []);
  const versions = [...active.versions, ...(archived?.versions ?? [])];
  const publishedIds = new Set(versions.map(entry => entry.reference?.id));
  const listedVersions = versions.filter(({ reference }) =>
    !reference?.supersededBy || !publishedIds.has(reference.supersededBy));
  return {
    activeVersions: active.versions,
    versions,
    listedVersions,
    intro: active.intro,
    introReference: active.introReference ?? (!active.intro ? archived?.introReference : undefined),
    currentBuild,
    omittedBuildIds,
  };
}

type UpdateCatalog = ReturnType<typeof updateCatalog>;
type UpdateEntry = UpdateCatalog["versions"][number];

// Preserve the same edit when a generated build entry receives a curated announcement.
export function announcementId(entry: UpdateEntry) {
  const build = entry.reference?.build.split(".").at(-1);
  if (build && /^\d{7,}$/.test(build)) return "build:" + build;
  return entry.reference ? "patch:" + entry.reference.id : "chapter:" + entry.id;
}

export function announcementKey(scope: string, id: string) {
  return (editionScope(scope) ?? scope) + "/" + id;
}

export function updateTitle(title: string, date?: string) {
  const cleaned = title.replace(/\s*·\s*\d{7,}\s*$/, "").trim();
  const dated = /^PBE (\d{1,2})\/(\d{1,2}) 更新\s*·\s*(.+)$/.exec(cleaned);
  if (!dated || !date) return cleaned;
  const [, month, day, subject] = dated;
  return date.slice(5) === `${month.padStart(2, "0")}-${day.padStart(2, "0")}` ? subject : cleaned;
}

export function impactNoteId(impact: PatchGuideImpact) {
  return impact.sectionId + "/" + (impact.teamId ?? "");
}

export function announcementBaseline(entry: UpdateEntry): AnnouncementFields {
  const patch = entry.reference;
  const callouts = patch && publishedPatchCallouts(entry.intro && readablePatchIntroduction(entry.intro), patch);
  const highlights = (callouts?.highlights.length ? callouts.highlights : patch?.highlights) ?? [];
  const observations = Array.isArray(patch?.observation) ? patch.observation : patch?.observation ? [patch.observation] : [];
  return {
    announcementTitle: updateTitle(entry.title, patch?.date),
    highlights: entry.chapter ? [] : highlights.map(line => {
      const { label, text } = splitHighlightLine(line);
      return { label: label ?? "", text };
    }),
    environment: entry.chapter ? [] : callouts?.observation.length ? callouts.observation : observations,
    lineupIntro: "",
    lineupNotes: Object.fromEntries((patch?.impacts ?? []).map(impact => [impactNoteId(impact), impact.note])),
  };
}
