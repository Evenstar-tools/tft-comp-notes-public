import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { boardGrid, displayWidth, table, truncate } from "../scripts/notes/format.mjs";
import { commands, helpText, runNotes } from "../scripts/notes.mjs";

const dataDir = new URL("../data/", import.meta.url);
const dataStamp = () => readdirSync(dataDir).filter(name => name.endsWith(".json"))
  .map(name => `${name}:${statSync(new URL(name, dataDir)).mtimeMs}`).join("|");
const stampBefore = dataStamp();

const [{ loadSite }, queries] = await Promise.all([import("../scripts/notes/site.mjs"), import("../scripts/notes/queries.mjs")]);
const site = await loadSite();
const { sectionTeams } = site.mod.documentFlow;
const { canonicalGuidePath } = site.mod.slugs;
const origin = "https://tftnotes.com";

async function cli(...args) {
  let output = "";
  const code = await runNotes(args, { write: text => { output += text; } });
  return { code, output };
}

test("text tables align Chinese text by display width", () => {
  assert.equal(displayWidth("薇恩2"), 5);
  assert.equal(truncate("九级 · 五海之歌三摇滚恶魔派克", 12), "九级 · 五海…");
  const rows = [{ name: "扎克", games: "3.7K" }, { name: "格雷福斯", games: "500" }];
  const lines = table(rows, [["棋子", row => row.name], ["场数", row => row.games]]).split("\n");
  const offsets = [["场数", lines[0]], ["3.7K", lines[2]], ["500", lines[3]]]
    .map(([value, line]) => displayWidth(line.slice(0, line.indexOf(value))));
  assert.deepEqual(offsets, [10, 10, 10]);
  assert.equal(table([], [["棋子", row => row]]), "（无）");
});

test("board diagram puts row 1 in front and offsets even rows", () => {
  const grid = boardGrid([
    { position: 3, name: "扎克", stars: 2 },
    { position: 21, name: "薇恩", stars: 3 },
    { position: 8, name: "奥拉夫", stars: 1 },
  ], [{ id: "maracas", position: 0 }]).split("\n");
  assert.match(grid[0], /^前排 1 \[砂槌\]/);
  assert.match(grid[0], /扎克2/);
  assert.match(grid[1], /^ {5}2 {7}·/);
  assert.match(grid[1], /奥拉夫(?!\d)/);
  assert.match(grid[3], /^后排 4 {7}薇恩3/);
  assert.equal(queries.boardCell(3), "1-4");
  assert.equal(queries.boardCell(21), "4-1");
  assert.equal(queries.boardCell(28), "—");
});

test("help lists every command and unknown commands are rejected", async () => {
  const { code, output } = await cli("help");
  assert.equal(code, 0);
  for (const command of Object.values(commands)) assert.ok(output.includes(command.usage), command.usage);
  assert.equal(output, helpText());
  await assert.rejects(cli("nope"), /不认识的命令/);
  await assert.rejects(cli("board"), /缺少参数/);
  await assert.rejects(cli("item", "不存在的装备名字"), /没找到装备/);
});

test("guide lookups accept IDs, English slugs, short links, URLs, board IDs and names", () => {
  const section = site.live.sections.find(entry => sectionTeams(entry).length > 1 && entry.kind === "guide");
  const team = sectionTeams(section)[1];
  const path = canonicalGuidePath(section, team.id);
  const slug = path.replace("/guides/", "");
  for (const ref of [path, origin + path, slug, team.id]) {
    const found = queries.resolveGuide(site, ref);
    assert.equal(found.section.id, section.id, ref);
    assert.equal(found.team.id, team.id, ref);
  }
  assert.equal(queries.resolveGuide(site, section.id).section.id, section.id);
  assert.equal(queries.resolveGuide(site, section.id, team.id).team.id, team.id);
  assert.equal(queries.resolveGuide(site, "不存在的攻略名字xyz"), undefined);
});

test("guide search matches nicknames and returns canonical short links", () => {
  const lucian = site.season.units.find(unit => unit.id === "lucian");
  assert.ok(site.mod.unitSearch.unitSearchNames(lucian).includes("奥巴马"));
  const result = queries.findGuides(site, "奥巴马");
  assert.ok(result.total > 0);
  for (const row of result.rows) {
    assert.ok(row.url.startsWith(origin + "/guides/"));
    assert.ok(row.matchedBoards.length > 0);
    const section = site.live.sections.find(entry => entry.id === row.sectionId);
    const hit = row.matchedBoards[0];
    assert.ok(sectionTeams(section).find(board => board.id === hit.teamId).pieces.some(piece => piece.unitId === "lucian"));
    assert.equal(hit.url, origin + canonicalGuidePath(section, hit.teamId));
  }
  const all = queries.findGuides(site, "");
  assert.ok(all.total >= result.total);
  assert.ok(all.rows.every(row => row.boards > 0));
});

test("board tiers match the site search categories", async () => {
  const search = await queries.siteSearch(site, "奥巴马");
  const guides = search.groups.find(group => group.kind === "guides");
  assert.ok(guides?.hits.length);
  for (const hit of guides.hits.filter(entry => entry.category !== "英雄强化")) {
    const found = queries.resolveGuide(site, hit.href);
    const board = await queries.boardDetail(site, found.section.id, found.team.id);
    assert.equal(board.tier, hit.category, hit.href);
  }
});

test("guide detail lists every board with stable IDs and short links", () => {
  const guide = queries.guideDetail(site, "ocean-graves");
  assert.ok(guide);
  const section = site.live.sections.find(entry => entry.id === guide.sectionId);
  assert.equal(guide.boards[0].teamId, guide.primaryTeamId);
  for (const board of guide.boards) {
    assert.ok(sectionTeams(section).some(team => team.id === board.teamId));
    assert.equal(board.url, origin + canonicalGuidePath(section, board.teamId));
    assert.ok(board.population > 0);
  }
  for (const system of guide.systems.filter(entry => entry.clusterId !== undefined)) {
    assert.ok(site.data.familyStats.rows.some(row => String(row.clusterId) === String(system.clusterId)));
    assert.equal(system.sampledAt, site.data.familyStats.updatedAt);
  }
});

test("board detail shows the authored board and only its own sample queries", async () => {
  const found = queries.resolveGuide(site, "ocean-graves?team=lv8-ashe");
  const board = await queries.boardDetail(site, "ocean-graves?team=lv8-ashe");
  assert.equal(board.teamId, found.team.id);
  assert.equal(board.pieces.length, found.team.pieces.length);
  for (const piece of board.pieces) assert.equal(piece.cell, queries.boardCell(piece.position));
  assert.ok(board.stats.records.every(record => record.boundTeamId === board.teamId));
  for (const record of board.stats.records) {
    assert.equal(record.gamesText, site.mod.gameCount.formatGameCount(record.games));
    assert.match(record.url, /^https:\/\/www\.metatft\.com\//);
  }
  const fixed = site.data.placement.records.find(record => record.conditions?.teamId === board.teamId &&
    site.mod.placement.placementEvidenceKind(record) === "fixed");
  if (fixed) assert.equal(board.stats.records.find(record => record.kind === "固定盘")?.sampleNote, fixed.sampleNote);
});

test("home recommendations come from the homepage selection and respect group limits", async () => {
  const home = await queries.homeRecommendations(site);
  assert.ok(home.total > 0);
  const groupIds = new Set(site.mod.familyStats.recommendationGroups.map(group => group.id));
  for (const group of home.groups) assert.ok(groupIds.has(group.id));
  const featured = home.groups.find(group => group.id === "featured");
  if (featured) assert.ok(featured.cards.length <= featured.autoLimit);
  const tiers = new Set(site.mod.familyStats.recommendationTiers);
  for (const card of home.cards) {
    if (card.tier) assert.ok(tiers.has(card.tier), card.tier);
    assert.ok(card.url.startsWith(origin + "/guides/"));
    if (card.games !== undefined) assert.equal(card.gamesText, site.mod.gameCount.formatGameCount(card.games));
  }
  const [first] = home.cards;
  const board = await queries.boardDetail(site, first.sectionId, first.teamId);
  assert.equal(board.home.onHome, true);
});

test("content diffs report added, changed and removed guides and boards", () => {
  const preview = structuredClone({ sections: site.live.sections.filter(section => sectionTeams(section).length).slice(0, 3) });
  const [first, second, third] = preview.sections;
  const after = structuredClone(preview);
  const changedTeam = sectionTeams(after.sections[0])[0];
  changedTeam.pieces = changedTeam.pieces.slice(1);
  after.sections[1].category = after.sections[1].category + "（改）";
  after.sections.splice(2, 1);
  after.sections.push({ id: "new-guide", title: "新攻略", category: "测试", blocks: [], team: { id: "new-board", name: "八级", pieces: [] } });
  const diff = queries.contentDiff(site, { preview }, { preview: after });
  assert.deepEqual(diff.addedGuides.map(row => row.sectionId), ["new-guide"]);
  assert.deepEqual(diff.removedGuides.map(row => row.sectionId), [third.id]);
  assert.ok(diff.changedGuides.some(row => row.sectionId === second.id));
  assert.deepEqual(diff.changedBoards.map(row => row.teamId), [changedTeam.id]);
  assert.deepEqual(diff.addedBoards.map(row => row.teamId), ["new-board"]);
  assert.deepEqual(new Set(diff.removedBoards.map(row => row.sectionId)), new Set([third.id]));
  assert.ok(diff.removedBoards.every(row => row.board));
  assert.equal(first.id, diff.changedBoards[0].sectionId);
});

test("health reuses data:status and the refresh alert summary", async () => {
  const health = await queries.dataHealth(site);
  assert.equal(health.patch.build, site.data.currentPatch.build);
  assert.ok(health.status.modules.some(module => module.id === "guide-family-stats"));
  assert.equal(health.alerts.online, false);
  assert.ok(Array.isArray(health.alerts.alerts));
  assert.ok(health.review.boards.every(board => board.url.startsWith(origin + "/guides/")));
});

test("reference lookups resolve heroes, traits, items and augments by everyday names", async () => {
  const hero = await queries.heroInfo(site, "奥巴马");
  assert.equal(hero.id, "lucian");
  if (hero.stats) assert.equal(hero.stats.games, site.data.heroStats.rows.lucian.games);
  const trait = await queries.traitInfo(site, "海之歌");
  assert.equal(trait.id, "beach-pop");
  assert.ok(trait.members.every(member => site.season.units.find(unit => unit.id === member.id).traits.includes("beach-pop")));
  const item = await queries.itemInfo(site, "鱼骨头");
  assert.equal(item.id, "DA_Artifact_Fishbones");
  const augment = queries.augmentInfo(site, "高级贷款");
  assert.equal(augment.id, "DA_AdvancedLoan");
  assert.equal(queries.augmentInfo(site, "完全不存在的海克斯名字"), undefined);
});

test("--json prints machine-readable output", async () => {
  const { output } = await cli("board", "ocean-graves?team=lv8-ashe", "--json");
  const board = JSON.parse(output);
  assert.equal(board.boardSlug, "lv8-ashe");
  assert.ok(Array.isArray(board.stats.records));
});

test("queries never write data files", () => {
  assert.equal(dataStamp(), stampBefore);
});
