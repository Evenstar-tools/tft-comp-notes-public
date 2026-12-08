import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homeGuidePreview } from "../domain/home-guide-preview.ts";

// Only copy fields of published repository boards used by the homepage.
// Database content, including owner drafts, never enters the static bundle.
async function prepareHomeGuideTemplate() {
  const publication = JSON.parse(await readFile("data/public-preview.json", "utf8"));
  const templates = Object.create(null);
  for (const section of publication.sections) {
    if (!section.team && !section.teams?.length) continue;
    const preview = homeGuidePreview(section, publication.season);
    templates[section.id] = {
      blocks: preview.blocks,
      pieces: Object.fromEntries(preview.teams.map(team => [team.id, team.pieces])),
    };
  }
  const directory = ".home-guides";
  const file = directory + "/template.json";
  const contents = JSON.stringify(templates);
  if (contents !== await readFile(file, "utf8").catch(() => undefined)) {
    await mkdir(directory, { recursive: true });
    await writeFile(file, contents, "utf8");
  }
}

await prepareHomeGuideTemplate();
