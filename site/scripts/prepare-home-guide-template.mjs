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
  const { readableSection, sectionTeams } = await import("../domain/document-flow.ts");
  const { groupGuides } = await import("../domain/guide-families.ts");
  const { boardPublicSlugFor, guidePublicSlug, guideBoardSearchAliases, reservedGuideBoardSlugs } = await import("../domain/guide-slugs.ts");
  const { legacyBoardKeys, resolveGuideRequest } = await import("../domain/legacy-guide-redirects.ts");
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
  // EdgeOne can join duplicate Location headers on a cached redirect. Only
  // concrete public destinations may use ISR. An unqualified family link
  // can redirect to a sibling as rankings change, so resolve it live.
  const routes = [];
  const redirects = [];
  const guideTerms = [];
  for (const { sections } of groupGuides(publication.sections, publication.season, () => undefined)) {
    for (const section of sections) {
      if (!templates[section.id]) continue;
      const slug = guidePublicSlug(section.id);
      guideTerms.push(section.title);
      const resolve = team => resolveGuideRequest(slug, team, publication.sections);
      // Include previous short links and stable IDs only if Guide itself
      // redirects them to a concrete, published board in this build.
      const boards = sectionTeams(section);
      const keys = [...reservedGuideBoardSlugs(section.id), ...legacyBoardKeys(section.id), ...boards.map(team => team.id)];
      for (const key of new Set(keys)) {
        const target = resolve(key)?.redirectTo;
        if (target) redirects.push(["/guides/" + slug + "?team=" + key, target]);
      }
      if (sections.length === 1 && resolve()?.section === section) routes.push(slug);
      for (const { id } of boards) {
        const team = boardPublicSlugFor(section, id);
        if (resolve(team)?.teamId === id) {
          routes.push(slug + "/" + team);
          guideTerms.push(...guideBoardSearchAliases(section.id, id));
        }
      }
    }
  }
  // Only use published names and authored search aliases, never
  // search history or an author's editable guide index.
  const terms = [...new Set([...season.units, ...season.traits, ...season.items]
    .map(entry => entry.name).concat(guideTerms)
    .filter(name => typeof name === "string" && /^[\p{L}\p{N}· &＆]{1,32}$/u.test(name)))];
  // Keep the full trend archive out of the initial homepage and the request path.
  const { buildCompTrendModel, recentCompRises } = await import("../domain/comp-trends.ts");
  const [history, patch, families] = await Promise.all(["comp-trends", "current-patch", "guide-family-stats"]
    .map(async name => JSON.parse(await readFile("data/" + name + ".json", "utf8"))));
  const boards = new Map(publication.sections.filter(section => templates[section.id]).map(section => [
    section.id, new Set(sectionTeams(section).filter(team => !team.guideOnly).map(team => team.id)),
  ]));
  const rises = recentCompRises(history, buildCompTrendModel(history, season, boards, patch), families);
  const directory = ".home-guides";
  await mkdir(directory, { recursive: true });
  const published = new Set(routes.filter(route => route.includes("/")).map(route => "/guides/" + route.replace("/", "?team=")));
  // A redirect without a published destination must still reach Guide, not the unknown-level fallback.
  const moved = redirects.filter(([source]) => !published.has(source))
    .map(([source, target]) => [source, published.has(target) ? target : null]);
  for (const [name, value] of [["template", templates], ["terms", terms], ["routes", routes], ["rises", rises], ["redirects", moved]]) {
    const file = directory + "/" + name + ".json";
    const contents = JSON.stringify(value);
    if (contents !== await readFile(file, "utf8").catch(() => undefined)) await writeFile(file, contents, "utf8");
  }
}

await prepareHomeGuideTemplate();
