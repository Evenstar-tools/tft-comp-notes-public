// Read the same route and system selection as the public guide. Never open a private draft.
import { guideDetail } from "./notes/queries.mjs";
import { loadSite } from "./notes/site.mjs";

const site = await loadSite();
const links = {};
for (const section of site.live.sections) {
  if (!site.mod.documentFlow.sectionTeams(section).length ||
      (section.gameData ?? site.live.season).id !== site.season.id) continue;
  const guide = guideDetail(site, section.id);
  if (!guide || guide.sectionId !== section.id) continue;
  for (const board of guide.boards) {
    const matches = guide.systems.filter(s => s.boardIds.includes(board.teamId));
    const system = matches.length === 1 ? matches[0] : undefined;
    links[board.teamId] = {
      sectionId: section.id, slug: board.guideSlug, teamSlug: board.boardSlug, units: board.units,
      source: system?.source, clusterId: system?.clusterId, url: system?.url, title: system?.title,
      systemTeamId: system?.teamId,
    };
  }
}
process.stdout.write(JSON.stringify({ seasonId: site.season.id, links }));
