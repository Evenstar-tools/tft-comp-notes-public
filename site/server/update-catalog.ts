import season from "@/data/season.json";
import currentPatch from "@/data/current-patch.json";
import { patchReferences } from "@/data/patch-notes";
import type { Publication } from "@/domain/document";
import type { AnnouncementFields } from "@/domain/owner-content";
import { chapterMatchesPatch, currentBuildReference, publishedPatchCallouts, splitHighlightLine, type PatchGuideImpact } from "@/domain/patch-reference";
import { readablePatchIntroduction } from "@/domain/patch-recommendations";
import { isPatchIntroduction, publishedVersionUpdates, sameEdition } from "@/domain/version-updates";

export function updateCatalog(publication: Publication) {
  const references = patchReferences.filter(patch => sameEdition(patch.edition, season.id));
  const currentBuild = sameEdition(currentPatch.seasonId, season.id)
    ? currentBuildReference(currentPatch, references) : undefined;
  const chapters = publishedVersionUpdates(season.id, publication);
  const intro = chapters.find(isPatchIntroduction);
  const published = references.map(reference => {
    const chapter = chapters.find(section => section !== intro && chapterMatchesPatch(section, reference));
    return { id: chapter?.id ?? reference.id, title: chapter?.title ?? reference.title, chapter, reference };
  });
  const introReference = intro && references.find(patch => chapterMatchesPatch(intro, patch));
  const versions = [
    ...chapters.filter(chapter => !(chapter === intro && introReference) && !published.some(version => version.chapter === chapter))
      .map(chapter => ({ id: chapter.id, title: chapter === intro ? "更新预览与环境观察" : chapter.title, chapter, reference: undefined })),
    ...published,
  ];
  const currentBuildEntry = currentBuild && !references.includes(currentBuild)
    ? { id: currentBuild.id, title: currentBuild.title, chapter: undefined, reference: currentBuild }
    : undefined;
  return { intro, introReference, versions, currentBuild, currentBuildEntry };
}

type UpdateCatalog = ReturnType<typeof updateCatalog>;
type UpdateEntry = UpdateCatalog["versions"][number];

// Preserve the same edit when a generated build entry receives a curated announcement.
export function announcementId(entry: UpdateEntry) {
  const build = entry.reference?.build.split(".").at(-1);
  if (build && /^\d{7,}$/.test(build)) return "build:" + build;
  return entry.reference ? "patch:" + entry.reference.id : "chapter:" + entry.id;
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

export function announcementBaseline(entry: UpdateEntry, intro: UpdateCatalog["intro"]): AnnouncementFields {
  const patch = entry.reference;
  const callouts = patch && publishedPatchCallouts(intro && readablePatchIntroduction(intro), patch);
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
