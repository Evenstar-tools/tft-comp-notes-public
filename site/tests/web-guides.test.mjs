import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";

const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
const dataModule = source => "data:text/javascript," + encodeURIComponent(source);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/cache") return next(dataModule("export const revalidatePath = () => {};"), context);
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
    if (url.endsWith(".tsx")) {
      const source = readFileSync(new URL(url), "utf8");
      return { format: "module", shortCircuit: true, source: ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext },
      }).outputText };
    }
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

test("web board links use their population and keep UUID links usable", async () => {
  const { boardPublicSlugFor, resolveBoardTeamIdFor, canonicalGuidePath } = await import("../domain/guide-slugs.ts");
  const { canonicalGuideHref } = await import("../domain/links.ts");
  const { resolveGuideRequest } = await import("../domain/legacy-guide-redirects.ts");
  const extra = season.units.filter(unit => !source.pieces.some(piece => piece.unitId === unit.id)).slice(0, 2)
    .map((unit, index) => ({ unitId: unit.id, position: 26 + index, stars: 1, items: [], instanceId: fresh() }));
  const teams = [board(), board("八级", { pieces: [...source.pieces, ...extra] }),
    board("八级变阵", { pieces: [...source.pieces, ...extra] })];
  const guide = { ...draft(teams.map(team => ({ team, carry: [], tank: [] }))), primaryTeamId: teams[2].id };
  const section = composeWebGuide(guide, season);
  assert.deepEqual(section.boardSlugs, { [teams[0].id]: "lv6", [teams[1].id]: "lv8", [teams[2].id]: "lv8-2" });
  for (const [teamId, slug] of Object.entries(section.boardSlugs)) {
    assert.equal(boardPublicSlugFor(section, teamId), slug);
    assert.equal(resolveBoardTeamIdFor(section, slug), teamId);
    assert.equal(resolveBoardTeamIdFor(section, teamId), teamId);
    const path = `/guides/${section.id}?team=${slug}`;
    assert.equal(canonicalGuidePath(section, teamId), path);
    assert.equal(canonicalGuideHref(`/guides/${section.id}?team=${teamId}`, section), path);
    assert.equal(resolveGuideRequest(section.id, slug, [section]).teamId, teamId);
    assert.equal(resolveGuideRequest(section.id, teamId, [section]).teamId, teamId);
  }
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

test("extra units on a declared web-guide board only add a confirmable warning", () => {
  const guide = draft();
  const team = guide.boards[0].team;
  const unit = season.units.find(unit => unit.cost < 5 && !team.pieces.some(piece => piece.unitId === unit.id));
  const position = Array.from({ length: 28 }, (_, index) => index).find(index => !team.pieces.some(piece => piece.position === index));
  team.pieces.push({ unitId: unit.id, instanceId: fresh(), position, stars: 1, items: [] });
  const issues = webGuideIssues(guide, season, () => undefined);
  assert.deepEqual(issues.map(({ severity, board }) => [severity, board]), [["warning", team.name]]);
  assert.match(issues[0].message, /6级主盘.*7 个棋子.*灵活位/);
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
  const defensive = ["TFT_Item_Redemption", "TFT_Item_Crownguard", "TFT_Item_WarmogsArmor"];
  const withGear = items => ({ pieces: [{ ...team.pieces[0], unitId: "ashe", items }] });
  assert.deepEqual(detectWebGuideRoles(withGear(defensive), season), { tank: ["ashe"], carry: [] });
  assert.deepEqual(detectWebGuideRoles(withGear(defensive.slice(0, 2)), season), { tank: ["ashe"], carry: [] });
  assert.deepEqual(detectWebGuideRoles(withGear([
    "TFT_Item_ChainVest", "TFT_Item_InfinityEdge", "TFT_Item_Guardbreaker",
  ]), season), { tank: [], carry: ["ashe"] });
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
  const legacy = { ...section, statsTeamIds: undefined };
  const legacyBoards = publishedBoardRefreshPlan({ ...live, sections: [legacy], webGuides: [legacy] },
    { build: "b", records: [sampled] }, "b", unitIds).boards;
  assert.deepEqual(legacyBoards.map(entry => entry.teamId), [stage.id]);
});

test("home guide search finds a guide nickname that is also a unit name", async () => {
  const { matchHomeGuide } = await import("../domain/home-guide-search.ts");
  const guide = draft();
  const query = "卡尔萨斯";
  assert.ok(!guide.boards[0].team.pieces.some(piece => piece.unitId === "karthus"));
  const section = composeWebGuide({ ...guide, aliases: [query] }, season);
  const input = { section, data: season, catalog: season, teams: section.teams, isTransition: () => false };
  assert.equal(matchHomeGuide(query, input)[0]?.board.id, guide.primaryTeamId);
  assert.deepEqual(matchHomeGuide(query, { ...input, scope: "unit" }), []);
});

test("site search returns a guide nickname first and retains a title with the same name", async () => {
  const { performSiteSearch } = await import("../server/site-search.ts");
  const query = "北境试阵";
  const aliasGuide = composeWebGuide({ ...draft(), aliases: [query], title: query + "变阵" }, season);
  const namedGuide = composeWebGuide({ ...draft(), slug: "north-test", title: query }, season);
  const response = await performSiteSearch(query, undefined, { ...preview, sections: [namedGuide, aliasGuide] });
  assert.deepEqual(response.groups.find(group => group.kind === "guides")?.hits.map(hit => hit.href), [
    `/guides/${aliasGuide.id}?team=lv6`, `/guides/${namedGuide.id}?team=lv6`,
  ]);
});

test("home and global search require the queried wearer and item on the same piece", async () => {
  const { performSiteSearch } = await import("../server/site-search.ts");
  const { matchHomeGuide } = await import("../domain/home-guide-search.ts");
  const { makeItemSearchTerms } = await import("../domain/item-search.ts");
  const itemTerms = makeItemSearchTerms(season.items, item => [item.name]);
  const local = (section, query) => matchHomeGuide(query, {
    section, data: section.gameData ?? season, catalog: season, teams: section.teams, itemTerms, isTransition: () => false,
  });
  const query = "金克丝携带羊刀";
  const single = await performSiteSearch(query, undefined, preview);
  const narrowed = await performSiteSearch("八级 + " + query, undefined, preview);
  assert.deepEqual(single.groups.map(group => group.kind), ["guides", "heroes", "gear"]);
  const allIds = new Set(single.groups[0].hits.flatMap(hit => [hit.id, ...(hit.variants ?? []).map(board => board.id)]));
  for (const slug of ["jazz-jinx", "ionic-jinx", "bodyguard-tibbers"]) {
    const hit = narrowed.groups[0].hits.find(board => board.href === "/guides/" + slug + "?team=lv8");
    assert.ok(hit && allIds.has(hit.id), slug);
    const section = structuredClone(preview.sections.find(row => row.teams?.some(team => team.id === hit.id)));
    const board = section.teams.find(team => team.id === hit.id);
    section.teams = [board];
    section.team = board;
    section.primaryTeamId = board.id;
    assert.equal(local(section, query)[0]?.board.id, board.id);
    const blade = "TFT_Item_GuinsoosRageblade";
    for (const piece of board.pieces) if (piece.unitId === "jinx") piece.items = piece.items.filter(id => id !== blade);
    board.pieces.find(piece => piece.unitId !== "jinx").items.push(blade);
    assert.equal(local(section, query).length, 0);
    const split = await performSiteSearch(query, undefined, { ...preview, sections: [section] });
    assert.ok(!split.groups.some(group => group.kind === "guides"));
  }
});

test("opening aliases link to the matching stage and retain the source sentence", async () => {
  const { performSiteSearch } = await import("../server/site-search.ts");
  const { matchHomeGuide } = await import("../domain/home-guide-search.ts");
  const section = preview.sections.find(row => row.id === "bodyguard-jax-seraphine");
  for (const query of ["免费 D", "免费刷新"]) {
    const result = await performSiteSearch(query, undefined, preview);
    const hit = result.groups[0].hits.find(row => row.href === "/guides/bodyguard-jax-seraphine?team=lv6");
    assert.match(hit.advice, /免费(?:刷新|\s*d)/i);
    const home = matchHomeGuide(query, { section, data: season, catalog: season, teams: section.teams, isTransition: () => false });
    assert.equal(home[0].board.id, hit.id);
    assert.match(home[0].context, /免费(?:刷新|\s*d)/i);
  }
  const result = await performSiteSearch("八级 + 免费D", undefined, preview);
  assert.equal(result.groups.length, 0);
  assert.ok(result.relaxed.some(row => row.query === "免费D" && row.count > 0));
});

test("published search keeps all boards, validates shared followups and distinguishes a source outage", async () => {
  const { performSiteSearch } = await import("../server/site-search.ts");
  const { readSearchContext } = await import("../server/search-request.ts");
  const search = (query, previous) => performSiteSearch(query, undefined, preview, { previous });
  const shared = result => readSearchContext(JSON.stringify(result.context));
  let result = await search("八级");
  assert.ok(result.groups[0].hits.length > 6 && result.groups[0].hits.some(hit => hit.variants?.length));
  const terms = ["排除艾希", "排除琴女", "排除天使", "排除阿狸", "排除金克丝"];
  for (const term of terms) result = await search("那" + term + "呢", shared(result));
  const direct = await search(["八级", ...terms].join(" + "));
  assert.deepEqual(shared(result), shared(direct));
  assert.deepEqual(result.groups, direct.groups);
  assert.deepEqual(result.context.boardLookup.terms, terms);
  const jinx = new Set(preview.sections.flatMap(section => (section.teams ?? []).filter(team =>
    team.pieces.some(piece => piece.unitId === "jinx")).map(team => team.id)));
  assert.ok(result.groups[0].hits.every(hit => [hit, ...(hit.variants ?? [])].every(board => !jinx.has(board.id))));
  const gear = await search("那八级呢", shared(await search("我合了羊刀")));
  assert.equal(gear.context.item, "TFT_Item_GuinsoosRageblade");
  assert.equal(gear.context.level, 8);
  assert.equal(readSearchContext('{"level":999}'), undefined);
  const down = await performSiteSearch("84 + 八级 + 金克丝", undefined, null);
  assert.equal(down.unavailable, true);
  assert.deepEqual(down.groups.map(group => group.kind), ["heroes"]);
  assert.doesNotMatch(down.answer, /暂无|没有匹配/);
  assert.ok((await search(down.query)).groups[0].hits.length);
  const partial = await performSiteSearch("金克丝", undefined, null);
  assert.equal(partial.unavailable, true);
  assert.ok(partial.groups.some(group => group.kind === "heroes"));
  assert.ok(!partial.groups.some(group => group.kind === "guides"));
});

test("web guide board stats use the current bound fixed-board sample and its display threshold", async () => {
  const { allowsWebGuideStats, currentFixedBoardStats } = await import("../domain/guide-placement.ts");
  const { webGuideBoardStatsText } = await import("../domain/web-guide.ts");
  const team = board();
  const row = { build: "current", population: 6, roster: team.pieces.map(piece => piece.unitId),
    url: "https://www.metatft.com/explorer?tab=comps", games: 1200, mean: 4.25, webGuide: true,
    conditions: { kind: "full", teamId: team.id, population: 6 } };
  const batch = { build: "current", minGames: 100, records: [row] };
  const stats = currentFixedBoardStats(batch, "current", season.id, team);
  assert.equal(stats.mean, 4.25);
  assert.equal(currentFixedBoardStats(batch, "other", season.id, team), undefined);
  assert.equal(currentFixedBoardStats(batch, "current", season.id, board()), undefined);
  assert.equal(currentFixedBoardStats({ ...batch, records: [{ ...row, games: 5 }] }, "current", season.id, team).mean, undefined);
  assert.equal(allowsWebGuideStats({}, team.id), true);
  assert.equal(allowsWebGuideStats({ statsTeamIds: [] }, team.id), false);
  assert.equal(webGuideBoardStatsText([
    { name: "六级", stats }, { name: "八级", stats: "pending" }, { name: "九级", stats: "off" },
  ]), "六级：均名 4.25 · 1.2K 场 · 八级：等待首次统计（每日更新后出现） · 九级：未接入战绩");
});

test("publishing a web guide keeps the site on the repository and Feishu whole-section publishing is refused", async t => {
  const saved = { url: process.env.DATABASE_URL, token: process.env.DATABASE_AUTH_TOKEN, code: process.env.OWNER_ACCESS_CODE };
  process.env.DATABASE_URL = "file::memory:";
  process.env.DATABASE_AUTH_TOKEN = "web-guides-1";
  process.env.OWNER_ACCESS_CODE = "web-guide-test";
  const { getDatabaseClient } = await import("../server/runtime-db.ts");
  const client = await getDatabaseClient();
  try {
    const { newOwnerSession, ownerCookieName } = await import("../server/owner-session.ts");
    const { GET, POST } = await import("../app/api/web-guides/route.ts");
    const { installPublication, publishedSnapshotSource, publishSections } = await import("../server/publication.ts");
    const actor = { userId: "edgeone-owner", displayName: "站主" };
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
    for (const slug of ["ocean-ashe-lulu", "sample-block-1055"]) {
      const collision = await post({ action: "save", revision: null, guide: { ...guide, slug } });
      assert.equal(collision.status, 409);
      assert.match((await collision.json()).error, /请换一个/);
      assert.equal((await GET(new Request("http://127.0.0.1/api/web-guides?slug=" + slug))).status, 404);
    }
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
    await t.test("owner export keeps the text revision captured with the board when another editor publishes", async () => {
      const { GET: readExport } = await import("../app/api/owner/export/route.ts");
      const execute = client.execute.bind(client);
      const hook = t.mock.method(client, "execute", async query => {
        const result = await execute(query);
        if (query.sql?.includes("WITH revisions AS")) {
          await execute("INSERT INTO owner_content VALUES ('s19-live','web-ashe-lulu',2,1,'{\"title\":\"另一个版本\"}','{\"private\":true}')");
        }
        return result;
      });
      try {
        const result = await (await readExport(new Request("http://127.0.0.1/api/owner/export"))).json();
        assert.equal(result.publicationId, live.publication.id);
        assert.equal(result.ownerRevision, 0);
        assert.equal(result.content.guides.length, 0);
        assert.equal((await execute("SELECT count(*) AS n FROM owner_content")).rows[0].n, 1);
      } finally {
        hook.mock.restore();
        await execute("DELETE FROM owner_content WHERE target='web-ashe-lulu'");
      }
    });
    const webSection = live.publication.sections.find(section => section.id === "web-ashe-lulu");
    assert.equal(webSection.title, "网页冰露");
    assert.match(webSection.blocks.at(-1).text, /\n副C：璐璐。/);
    const list = await (await GET(new Request("http://127.0.0.1/api/web-guides"))).json();
    assert.equal(list.guides[0].status, "live");
    assert.deepEqual(list.guides[0].teamIds, [team.id], "the editor finds the guide a board is already in");
    assert.deepEqual(list.guides[0].boards, [{ teamId: team.id, name: team.name, population: 6, stats: "pending" }]);
    const suggested = await (await GET(new Request("http://127.0.0.1/api/web-guides?suggest=web-ashe-lulu"))).json();
    assert.equal(suggested.slug, "web-ashe-lulu-2", "a taken short name gets the next free number");

    // A later position edit on any board keeps the web guide live.
    const { boardContentVersion } = await import("../domain/published-board-layout.ts");
    const repoBoard = live.publication.sections.find(section => section.id === "ocean-ashe-lulu").teams[0];
    const taken = new Set([...repoBoard.pieces.map(piece => piece.position), ...Object.values(repoBoard.instrumentPositions ?? {})]);
    const free = [...Array(28).keys()].find(position => !taken.has(position));
    const moved = repoBoard.pieces.map((piece, index) => index === 0 ? { ...piece, position: free } : piece);
    await publishBoardPositions(live.publication.id, "ocean-ashe-lulu",
      { id: repoBoard.id, pieces: moved, instrumentPositions: repoBoard.instrumentPositions }, actor, boardContentVersion(repoBoard));
    const afterEdit = await publishedSnapshotSource();
    assert.notEqual(afterEdit.publication.id, live.publication.id);
    assert.ok(afterEdit.publication.sections.some(section => section.id === "web-ashe-lulu"));

    await assert.rejects(publishSections("draft", ["x"], [], actor), { status: 409 });

    const summary = async () => (await (await GET(new Request("http://127.0.0.1/api/web-guides"))).json()).guides[0];
    const change = (action, { slug, revision, publicationId, updatedAt }) => post({ action, slug, revision, publicationId, updatedAt });
    const before = await summary();
    assert.equal((await change("delete", before)).status, 409, "a live guide is taken offline first");
    assert.equal((await change("unpublish", list.guides[0])).status, 409, "old snapshot cannot take a guide offline");
    const revisedGuide = { ...guide, title: "新版冰露", boards: [{ teamId: team.id, carry: ["ashe"], tank: ["annie"] }] };
    assert.equal((await post({ action: "save", revision: 2, guide: revisedGuide })).status, 200);
    assert.equal((await change("unpublish", before)).status, 409, "even an unpublished edit invalidates withdrawal");
    assert.equal((await post({ action: "publish", slug: guide.slug, revision: 3, confirmWarnings: true })).status, 200);
    assert.equal((await change("unpublish", before)).status, 409);
    const newer = await summary();
    assert.equal(newer.liveRevision, 3);
    const { restorePublication } = await import("../server/publication.ts");
    await restorePublication(before.publicationId, newer.publicationId);
    const rolledBack = await summary();
    assert.equal(rolledBack.liveRevision, 2);
    assert.equal(rolledBack.revision, 3);
    assert.equal(rolledBack.status, "changed");
    assert.equal((await change("unpublish", rolledBack)).status, 200);
    assert.ok(!(await publishedSnapshotSource()).publication.sections.some(section => section.id === "web-ashe-lulu"));
    const offline = await summary();
    assert.equal(offline.status, "offline");
    assert.equal((await post({ action: "save", revision: 3, guide: revisedGuide })).status, 200);
    assert.equal((await change("delete", offline)).status, 409);
    const latest = await summary();
    assert.equal(latest.revision, 4);
    assert.equal((await change("delete", latest)).status, 200);

    const variant = board("另一路线");
    await client.execute({ sql: "INSERT INTO teams (id, owner_id, body, revision, updated_at) VALUES (?,?,?,1,?)",
      args: [variant.id, "edgeone-owner", JSON.stringify(variant), "2026-12-04T00:00:00Z"] });
    const withVariant = { ...guide, aliases: ["冰露"], boards: [
      { teamId: team.id, carry: ["ashe"], tank: ["annie"] },
      { teamId: variant.id, carry: ["ashe"], tank: ["annie"], stats: false },
    ] };
    const initial = await (await post({ action: "save", revision: null, guide: withVariant })).json();
    assert.deepEqual(initial.issues, [{ severity: "warning", message: "外号「冰露」和「主宰寒冰」重名，搜索时两篇都会出现" }]);
    for (const entry of [team, variant]) {
      await client.execute({ sql: "UPDATE teams SET body=?, revision=revision+1 WHERE id=?",
        args: [JSON.stringify({ ...entry, notes: "阵容库新笔记。" }), entry.id] });
    }
    const update = await (await post({ action: "save", revision: initial.revision,
      guide: { ...withVariant, refreshTeamIds: [team.id] } })).json();
    assert.equal(update.revision, 2);
    const updated = await (await GET(new Request("http://127.0.0.1/api/web-guides?slug=" + guide.slug))).json();
    assert.equal(updated.revision, update.revision);
    assert.equal(updated.draft.refreshTeamIds, undefined);
    assert.deepEqual(updated.draft.boards.map(({ team }) => team.notes), ["阵容库新笔记。", variant.notes]);
    const updatedList = await (await GET(new Request("http://127.0.0.1/api/web-guides"))).json();
    assert.deepEqual(updatedList.guides[0].boards.map(board => board.stats), ["pending", "off"]);
    assert.equal((await post({ action: "publish", slug: guide.slug, revision: initial.revision, confirmWarnings: true })).status, 409);

    await t.test("web guide history is isolated by short name and restore only changes the draft", async () => {
      const history = () => GET(new Request("http://127.0.0.1/api/web-guides?history=" + guide.slug));
      const firstHistory = await (await history()).json();
      assert.deepEqual(firstHistory.entries.map(row => row.kind), ["draft", "draft"]);
      assert.equal(firstHistory.entries[0].authorName, actor.displayName);
      assert.equal((await post({ action: "save", revision: updated.revision, guide: withVariant })).status, 200);
      assert.equal((await (await history()).json()).entries.length, 2);
      const current = await (await GET(new Request("http://127.0.0.1/api/web-guides?slug=" + guide.slug))).json();
      const published = await post({ action: "publish", slug: guide.slug, revision: current.revision, confirmWarnings: true });
      assert.equal(published.status, 200);
      const beforeRestore = await publishedSnapshotSource();
      const versions = await (await history()).json();
      assert.deepEqual(versions.entries.map(row => row.kind), ["publish", "draft", "draft"]);
      assert.equal(versions.current.lastPublishedBy, actor.displayName);
      const old = versions.entries.at(-1);
      const restore = { action: "restore", slug: guide.slug, id: old.id, revision: current.revision };
      assert.equal((await post({ ...restore, revision: current.revision - 1 })).status, 409);

      const { createSession, sessionCookieName } = await import("../server/auth/session.ts");
      const ownerCookie = globalThis.webGuideTestCookies;
      try {
        await client.batch([
          "INSERT INTO users (id,display_name,created_at) VALUES ('history-member','小编',1)",
          "INSERT INTO memberships (user_id,role,granted_by,granted_at) VALUES ('history-member','viewer','edgeone-owner',1)",
        ], "write");
        globalThis.webGuideTestCookies = { [sessionCookieName]: await createSession("history-member", null) };
        assert.equal((await history()).status, 200);
        assert.equal((await post(restore)).status, 403);
        await client.execute("UPDATE memberships SET role='editor' WHERE user_id='history-member'");
        const restored = await post(restore);
        assert.equal(restored.status, 200);
        assert.deepEqual((await restored.json()).draft, old.fields);
        assert.equal((await post(restore)).status, 409);
        assert.equal((await post({ ...restore, action: "publish", id: undefined, confirmWarnings: true })).status, 403);
        const latest = await (await history()).json();
        assert.equal(latest.entries[0].kind, "restore");
        assert.equal(latest.current.lastEditedBy, "小编");
        assert.equal(latest.current.lastPublishedBy, "站主");
        assert.equal((await publishedSnapshotSource()).publication.id, beforeRestore.publication.id);
        const staleSnapshotId = fresh();
        await assert.rejects(installPublication({
          kind: "repository-board-revision", id: staleSnapshotId, previousId: beforeRestore.publication.id,
          publishedAt: new Date().toISOString(), boardOverrides: [], webGuides: beforeRestore.storedWebGuides,
        }, actor, { webGuide: { draft: versions.entries[0].fields, revision: current.revision } }), { status: 409 });
        const stale = await client.execute({
          sql: "SELECT id FROM snapshots WHERE id=? UNION ALL SELECT id FROM snapshot_meta WHERE id=?",
          args: [staleSnapshotId, staleSnapshotId],
        });
        assert.deepEqual(stale.rows, []);
        assert.equal((await publishedSnapshotSource()).publication.id, beforeRestore.publication.id);
        const audit = await client.execute("SELECT actor_id FROM audit_log WHERE action='content.restore'");
        assert.deepEqual(audit.rows.map(row => row.actor_id), ["history-member"]);
      } finally {
        globalThis.webGuideTestCookies = ownerCookie;
      }
    });

    await t.test("whole-site publishing records note and parent; rollback only changes the live pointer", async () => {
      const { GET: publicationHistory, POST: publicationAction } = await import("../app/api/publication/route.ts");
      const previousId = fresh();
      const draftId = fresh();
      const previous = { ...preview, id: previousId };
      const selected = previous.sections.find(section => section.id === "ocean-ashe-lulu");
      const draft = { ...previous, id: draftId, revision: 123, sections: [{ ...selected, title: "新标题" }] };
      await client.batch([
        { sql: "INSERT INTO snapshots (id, body, created_at) VALUES (?,?,?)", args: [previousId, JSON.stringify(previous), previous.publishedAt] },
        { sql: "UPDATE settings SET value=? WHERE key='published_id'", args: [previousId] },
        { sql: "INSERT INTO settings (key,value) VALUES ('document_draft',?)", args: [JSON.stringify(draft)] },
      ], "write");
      const url = "http://127.0.0.1/api/publication";
      const submit = body => publicationAction(new Request(url, {
        method: "POST", headers: { "Content-Type": "application/json", origin: "http://127.0.0.1" }, body: JSON.stringify(body),
      }));
      const env = { FEISHU_DOCUMENT_ID: "test-document", FEISHU_APP_ID: "test-app", FEISHU_APP_SECRET: "test-secret" };
      const oldEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      const fetch = globalThis.fetch;
      globalThis.fetch = async url => {
        if (url === "https://accounts.feishu.cn/oauth/v3/token") return Response.json({ code: 0, access_token: "test-token", expires_in: 3600 });
        assert.equal(url, "https://open.feishu.cn/open-apis/docx/v1/documents/test-document");
        return Response.json({ code: 0, data: { document: { revision_id: draft.revision, title: "阵容笔记" } } });
      };
      try {
        const body = { action: "publish", draftId, sectionIds: [selected.id] };
        assert.equal((await submit({ ...body, note: "字".repeat(81) })).status, 400);
        const result = await submit({ ...body, note: " 本轮更新 " });
        assert.equal(result.status, 200);
        const { live } = await result.json();
        const meta = (await client.execute({ sql: "SELECT * FROM snapshot_meta WHERE id=?", args: [live.id] })).rows[0];
        assert.deepEqual({ ...meta }, { id: live.id, created_by: actor.userId, created_by_name: actor.displayName, note: "本轮更新", parent_id: previousId });
        const list = await (await publicationHistory(new Request(url))).json();
        assert.deepEqual(list.history.find(row => row.id === live.id), { id: live.id, created_at: live.publishedAt,
          created_by_name: actor.displayName, note: "本轮更新", parent_id: previousId });
        assert.equal(list.history.find(row => row.id === previousId).created_by_name, null);
        const counts = async () => (await client.execute("SELECT (SELECT count(*) FROM snapshots) AS snapshots, (SELECT count(*) FROM snapshot_meta) AS metadata")).rows;
        const before = await counts();
        assert.equal((await submit({ action: "rollback", id: previousId, expectedCurrentId: live.id })).status, 200);
        assert.deepEqual(await counts(), before);
        assert.equal((await publishedSnapshotSource()).publication.id, previousId);
        const audit = await client.execute("SELECT actor_id FROM audit_log WHERE action='publication.rollback'");
        assert.deepEqual(audit.rows.map(row => row.actor_id), [actor.userId]);
      } finally {
        globalThis.fetch = fetch;
        for (const [key, value] of Object.entries(oldEnv)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  } finally {
    client.close();
    globalThis.webGuideTestCookies = undefined;
    for (const [key, value] of [["DATABASE_URL", saved.url], ["DATABASE_AUTH_TOKEN", saved.token], ["OWNER_ACCESS_CODE", saved.code]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
