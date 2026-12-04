import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const dataModule = source => "data:text/javascript," + encodeURIComponent(source);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers") return next(dataModule(
      "export const cookies = () => new Map(Object.entries(globalThis.webGuideTestCookies ?? {}).map(([k, v]) => [k, { value: v }]));",
    ), context);
    const target = specifier.startsWith("@/") ? new URL("../" + specifier.slice(2), import.meta.url).href : specifier;
    const relative = (target.startsWith(".") || target.startsWith("file:")) && !context.parentURL?.includes("/node_modules/");
    if (relative && !/\.[cm]?[jt]sx?$|\.json$/.test(target)) {
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        try { return next(target + suffix, context); } catch (error) { if (!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code)) throw error; }
      }
    }
    return next(target, context);
  },
  load(url, context, next) {
    return next(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
  },
});

const { composeWebGuide, webGuideIssues } = await import("../domain/web-guide.ts");
const { readingNotes } = await import("../domain/guide-reading.ts");
const { publicationWithBoardRevision } = await import("../domain/publication-record.ts");

const season = read("season");
const preview = read("public-preview");
const source = preview.sections.find(section => section.id === "ocean-ashe-lulu").teams[0];
const fresh = () => crypto.randomUUID();
// A reviewed repository board under new ids, the way an author would copy it into the editor.
function board(name = "六级追三", extra = {}) {
  return { ...structuredClone(source), id: fresh(), name, sectionId: undefined, notes: "六级卡 50 金追三。",
    pieces: source.pieces.map(piece => ({ ...piece, instanceId: fresh() })), ...extra };
}
function draft(boards = [{ team: board(), carry: ["ashe"], tank: ["annie"], second: ["lulu"] }]) {
  return { slug: "web-ashe-lulu", title: "网页冰露", category: "慢搜阵容", playstyle: "2费慢搜",
    summary: "艾希或安妮来得顺就进。", tips: ["六级卡 50 金追三"], credit: "阵容原创：测试", boards, primaryTeamId: boards[0].team.id };
}

test("a web guide composes into the same shape the reading pages use", () => {
  const guide = draft();
  const section = composeWebGuide(guide, season);
  assert.equal(section.id, "web-ashe-lulu");
  assert.equal(section.primaryTeamId, guide.boards[0].team.id);
  assert.equal(section.teams[0].sectionId, "web-ashe-lulu");
  assert.deepEqual(section.blocks.map(block => block.text.split("\n")[0]), [
    "艾希或安妮来得顺就进。", "打法：2费慢搜", "阵容原创：测试", "通用运营", "六级卡 50 金追三", "各棋盘配装", "棋盘配装 · 六级追三",
  ]);
  const roles = readingNotes(section, section.teams[0], season).roles;
  assert.deepEqual(roles.map(role => [role.label, role.units]), [["主C", ["ashe"]], ["主坦", ["annie"]], ["副C", ["lulu"]]]);
  assert.deepEqual(webGuideIssues(guide, season, () => undefined), []);
});

test("web guides must pass the repository audit and the handbook's guide rules", () => {
  const noRoles = draft([{ team: board(), carry: [], tank: [] }]);
  assert.ok(webGuideIssues(noRoles, season, () => undefined).some(issue => /主C和主坦/.test(issue.message)));
  const bare = board();
  bare.pieces.find(piece => piece.unitId === "ashe").items = ["TFT_Item_InfinityEdge"];
  assert.ok(webGuideIssues(draft([{ team: bare, carry: ["ashe"], tank: ["annie"] }]), season, () => undefined)
    .some(issue => issue.severity === "error" && /3 件成装/.test(issue.message)));
  assert.ok(webGuideIssues(draft(), season, slug => slug === "web-ashe-lulu" ? "冰露" : undefined)
    .some(issue => /已被「冰露」使用/.test(issue.message)));
  const copy = draft();
  copy.summary = "站位为示意，仅供参考。";
  assert.ok(webGuideIssues(copy, season, () => undefined).some(issue => /防御性套话|免责声明/.test(issue.message)));

  const fiveCost = season.units.find(unit => unit.cost === 5);
  const withFive = board("八级", { pieces: [...board().pieces, { unitId: fiveCost.id, instanceId: fresh(), stars: 1, items: [], position: 25 }] });
  assert.ok(webGuideIssues(draft([{ team: withFive, carry: ["ashe"], tank: ["annie"] }]), season, () => undefined)
    .some(issue => issue.severity === "warning" && /9 人口/.test(issue.message)));
});

test("web guides sit on top of the repository bundle until the repository has the same guide", () => {
  const section = composeWebGuide(draft(), season);
  const base = { ...preview, id: "bundle", publishedAt: "2026-12-01T00:00:00Z" };
  const live = publicationWithBoardRevision(base, { kind: "repository-board-revision", id: "rev", previousId: "bundle",
    publishedAt: "2026-12-04T00:00:00Z", boardOverrides: [], webGuides: [section] });
  assert.equal(live.sections.length, preview.sections.length + 1);
  assert.equal(live.sections.at(-1).title, "网页冰露");
  const absorbed = { ...base, sections: [...base.sections, { ...section, title: "仓库版冰露" }] };
  const after = publicationWithBoardRevision(absorbed, { kind: "repository-board-revision", id: "rev", previousId: "bundle",
    publishedAt: "2026-12-04T00:00:00Z", boardOverrides: [], webGuides: [section] });
  assert.equal(after.sections.length, absorbed.sections.length);
  assert.equal(after.sections.find(entry => entry.id === section.id).title, "仓库版冰露");
});

test("the editor publish reads main C and main tank off the gear and suggests a short name", async () => {
  const { detectWebGuideRoles, suggestWebGuideSlug } = await import("../domain/web-guide.ts");
  const team = board();
  const roles = detectWebGuideRoles(team, season);
  const equipped = team.pieces.filter(piece => piece.items.length >= 3).map(piece => piece.unitId);
  assert.deepEqual([...roles.carry, ...roles.tank].sort(), [...new Set(equipped)].sort());
  assert.ok(roles.tank.includes("annie"), "a piece with two defensive items is the main tank");
  assert.ok(roles.carry.includes("ashe"));
  const tank = { ...team, pieces: team.pieces.map(piece => piece.unitId === "ashe"
    ? { ...piece, items: ["TFT_Item_WarmogsArmor", "TFT_Item_BrambleVest", "TFT_Item_InfinityEdge"] } : piece) };
  assert.ok(detectWebGuideRoles(tank, season).tank.includes("ashe"));
  assert.match(suggestWebGuideSlug(["ashe", "lulu"], season), /^ashe-lulu$/);
  assert.match(suggestWebGuideSlug([], season), /^guide-/);
});

test("nicknames find a web guide and its boards join the daily stats by fixed roster", async () => {
  const { guideBoardBySearchAlias } = await import("../domain/guide-search.ts");
  const { publishedBoardRefreshPlan } = await import("../domain/owner-board-query.ts");
  const stage = board("八级", { pieces: [...board().pieces] });
  const guide = { ...draft([{ team: board(), carry: ["ashe"], tank: ["annie"] }, { team: stage, carry: ["ashe"], tank: ["annie"], stats: false }]),
    aliases: ["网冰", "网冰"] };
  const section = composeWebGuide(guide, season);
  assert.deepEqual(section.searchAliases, ["网冰"]);
  assert.equal(guideBoardBySearchAlias(section.id, section.teams, "网 冰", section.searchAliases)?.id, guide.primaryTeamId);
  assert.equal(guideBoardBySearchAlias(section.id, section.teams, "冰露", section.searchAliases), undefined);
  assert.deepEqual(section.statsTeamIds, [guide.primaryTeamId]);

  const live = publicationWithBoardRevision({ ...preview, id: "bundle", publishedAt: "2026-12-01T00:00:00Z" },
    { kind: "repository-board-revision", id: "rev", previousId: "bundle", publishedAt: "2026-12-04T00:00:00Z", boardOverrides: [], webGuides: [section] });
  const unitIds = Object.fromEntries(season.units.map(unit => [unit.id, "TFT19_" + unit.id]));
  const plan = publishedBoardRefreshPlan(live, { build: "b", records: [] }, "b", unitIds);
  assert.deepEqual(plan.boards.map(entry => [entry.sectionId, entry.teamId, entry.webGuide]), [[section.id, guide.primaryTeamId, true]]);
  const sampled = { querySignature: plan.boards[0].signature, build: "b", conditions: { kind: "full", teamId: guide.primaryTeamId } };
  assert.deepEqual(publishedBoardRefreshPlan(live, { build: "b", records: [sampled] }, "b", unitIds).boards, []);
});

test("publishing a web guide keeps the site on the repository and Feishu whole-section publishing is refused", async () => {
  const saved = { url: process.env.DATABASE_URL, token: process.env.DATABASE_AUTH_TOKEN, code: process.env.OWNER_ACCESS_CODE };
  process.env.DATABASE_URL = "file::memory:";
  process.env.DATABASE_AUTH_TOKEN = "web-guides-1";
  process.env.OWNER_ACCESS_CODE = "web-guide-test";
  const { getDatabaseClient } = await import("../server/runtime-db.ts");
  const client = await getDatabaseClient();
  try {
    const { newOwnerSession, ownerCookieName } = await import("../server/owner-session.ts");
    const { GET, POST } = await import("../app/api/web-guides/route.ts");
    const { publishedSnapshotSource, publishSections } = await import("../server/publication.ts");
    const { publishBoardPositions } = await import("../server/publish-board.ts");
    globalThis.webGuideTestCookies = { [ownerCookieName]: newOwnerSession() };
    const post = body => POST(new Request("http://127.0.0.1/api/web-guides", {
      method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1" }, body: JSON.stringify(body),
    }));

    const team = board();
    await client.execute({ sql: "INSERT INTO teams (id, owner_id, body, revision, updated_at) VALUES (?,?,?,1,?)",
      args: [team.id, "edgeone-owner", JSON.stringify(team), "2026-12-04T00:00:00Z"] });
    const guide = { slug: "web-ashe-lulu", title: "网页冰露", category: "慢搜阵容", playstyle: "2费慢搜", summary: "艾希或安妮来得顺就进。",
      tips: [], boards: [{ teamId: team.id, carry: [], tank: [] }], primaryTeamId: team.id };
    const first = await (await post({ action: "save", revision: null, guide })).json();
    assert.equal(first.revision, 1);
    assert.ok(first.issues.some(issue => issue.severity === "error"));
    assert.equal((await post({ action: "publish", slug: guide.slug, revision: 1, confirmWarnings: true })).status, 400);
    assert.equal((await post({ action: "save", revision: null, guide })).status, 409, "a second new guide cannot take the same slug");

    const fixed = await (await post({ action: "save", revision: 1,
      guide: { ...guide, boards: [{ teamId: team.id, carry: ["ashe"], tank: ["annie"], second: ["lulu"] }] } })).json();
    assert.deepEqual(fixed, { revision: 2, issues: [] });
    const published = await post({ action: "publish", slug: guide.slug, revision: 2, confirmWarnings: false });
    assert.equal(published.status, 200);

    const live = await publishedSnapshotSource();
    assert.equal(live.repository, true, "the live site still follows the repository bundle");
    const webSection = live.publication.sections.find(section => section.id === "web-ashe-lulu");
    assert.equal(webSection.title, "网页冰露");
    assert.match(webSection.blocks.at(-1).text, /\n副C：璐璐。/);
    const list = await (await GET(new Request("http://127.0.0.1/api/web-guides"))).json();
    assert.equal(list.guides[0].status, "live");
    assert.deepEqual(list.guides[0].teamIds, [team.id], "the editor finds the guide a board is already in");
    const suggested = await (await GET(new Request("http://127.0.0.1/api/web-guides?suggest=web-ashe-lulu"))).json();
    assert.equal(suggested.slug, "web-ashe-lulu-2", "a taken short name gets the next free number");

    // A later position edit on any board keeps the web guide live.
    const { boardContentVersion } = await import("../domain/published-board-layout.ts");
    const repoBoard = live.publication.sections.find(section => section.id === "ocean-ashe-lulu").teams[0];
    const taken = new Set([...repoBoard.pieces.map(piece => piece.position), ...Object.values(repoBoard.instrumentPositions ?? {})]);
    const free = [...Array(28).keys()].find(position => !taken.has(position));
    const moved = repoBoard.pieces.map((piece, index) => index === 0 ? { ...piece, position: free } : piece);
    await publishBoardPositions(live.publication.id, "ocean-ashe-lulu",
      { id: repoBoard.id, pieces: moved, instrumentPositions: repoBoard.instrumentPositions }, boardContentVersion(repoBoard));
    const afterEdit = await publishedSnapshotSource();
    assert.notEqual(afterEdit.publication.id, live.publication.id);
    assert.ok(afterEdit.publication.sections.some(section => section.id === "web-ashe-lulu"));

    await assert.rejects(publishSections("draft", ["x"], []), { status: 409 });

    assert.equal((await post({ action: "delete", slug: guide.slug })).status, 409, "a live guide is taken offline first");
    assert.equal((await post({ action: "unpublish", slug: guide.slug })).status, 200);
    assert.ok(!(await publishedSnapshotSource()).publication.sections.some(section => section.id === "web-ashe-lulu"));
    assert.equal((await (await GET(new Request("http://127.0.0.1/api/web-guides"))).json()).guides[0].status, "offline");
    assert.equal((await post({ action: "delete", slug: guide.slug })).status, 200);
  } finally {
    client.close();
    globalThis.webGuideTestCookies = undefined;
    for (const [key, value] of [["DATABASE_URL", saved.url], ["DATABASE_AUTH_TOKEN", saved.token], ["OWNER_ACCESS_CODE", saved.code]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
