import { readFile } from "node:fs/promises";
import { manuscript, checkedSheet } from "../domain/pilot-content.ts";
import { currentGuideSeason, prepareFamilyPublication } from "../scripts/export-family-catalog.mjs";
import { boardLayout } from "../domain/published-board-layout.ts";
import { pilot, scope, checkedLayout } from "../domain/position-pilot.ts";
import { editionScope } from "../domain/version-updates.ts";
import { sectionTeams } from "../domain/document-flow.ts";
import { boardPublicSlugFor, guidePublicSlug } from "../domain/guide-slugs.ts";

export async function candidate(snapshot) {
  const data = snapshot ?? JSON.parse(await readFile("data/public-preview.json", "utf8"));
  const publication = prepareFamilyPublication(data);
  const section = publication.sections.find(item => item.id === pilot.section);
  const team = section && sectionTeams(section).find(t => t.id === pilot.team);
  if (!team || editionScope((section.gameData ?? publication.season).id) !== pilot.season ||
      (team.mainStage ?? "late") !== pilot.stage || team.pieces.length !== 8 ||
      "/guides/" + guidePublicSlug(section.id) + "?team=" + boardPublicSlugFor(section, team.id) !== pilot.href) {
    throw Error("试点底稿已换季、退役或改名，暂停接入。");
  }
  const base = boardLayout(team);
  checkedLayout(base, base);
  const catalog = { units: currentGuideSeason.units.map(u => u.id),
    items: Object.fromEntries(currentGuideSeason.items.map(i => [i.id, i.category])) };
  const raw = manuscript(section, team);
  const sheet = checkedSheet(raw, raw, catalog);
  return { scope, title: section.title, team, base, sheet, catalog,
    baseline: JSON.stringify([scope, publication.season.id, team.revision, sheet]) };
}
