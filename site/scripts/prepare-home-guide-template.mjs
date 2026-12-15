import { mkdir, readFile, writeFile } from "node:fs/promises";
import { installSiteLoader } from "./notes/site-loader.mjs";
import { homeGuidePreview } from "../domain/home-guide-preview.ts";

// Only copy fields of published repository boards used by the homepage.
// Database content, including owner drafts, never enters the static bundle.
async function prepareHomeGuideTemplate() {
  installSiteLoader();
  const { season } = await import("../data/index.ts");
  const { migrateS19GuideSnapshot } = await import("../server/s19-guide-cleanup.ts");
  const { includeRerollBoards } = await import("../server/reroll-guides.ts");
  const { guideSectionWithCurrentNames, isEditorialSection } = await import("../domain/guide-reading.ts");
  const { readableSection } = await import("../domain/document-flow.ts");
  const { isVersionUpdate } = await import("../domain/version-updates.ts");
  const snapshot = JSON.parse(await readFile("data/public-preview.json", "utf8"));
  const publication = includeRerollBoards(migrateS19GuideSnapshot(snapshot), season);
  const templates = Object.create(null);
  for (const section of publication.sections) {
    if (!readableSection(section) || isEditorialSection(section) || isVersionUpdate(section)) continue;
    if (!section.team && !section.teams?.length) continue;
    const current = (section.gameData?.id ?? publication.season.id).startsWith("s19-")
      ? guideSectionWithCurrentNames(section) : section;
    const preview = homeGuidePreview(current, publication.season);
    templates[section.id] = {
      blocks: preview.blocks,
      rerollJson: JSON.stringify(preview.reroll),
      boards: Object.fromEntries(preview.teams.map(team => [team.id, { pieces: team.pieces, notes: team.notes }])),
    };
  }
  // The client receives only a bounded set of public game names, never
  // search history or an author's editable guide index.
  const terms = [...new Set([...season.units, ...season.traits, ...season.items]
    .map(entry => entry.name).filter(name => /^[\p{L}\p{N}· ]{1,32}$/u.test(name)))];
  const directory = ".home-guides";
  await mkdir(directory, { recursive: true });
  for (const [name, value] of [["template", templates], ["terms", terms]]) {
    const file = directory + "/" + name + ".json";
    const contents = JSON.stringify(value);
    if (contents !== await readFile(file, "utf8").catch(() => undefined)) await writeFile(file, contents, "utf8");
  }
}

await prepareHomeGuideTemplate();
