import { gunzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { test } from "node:test";
import currentPatch from "../../data/current-patch.json" with { type: "json" };
import emblemStats from "../../data/emblem-stats.json" with { type: "json" };
import familyStats from "../../data/guide-family-stats.json" with { type: "json" };
import placement from "../../data/guide-placement.json" with { type: "json" };
import selectionHistory from "../../data/augment-results.json" with { type: "json" };
import { assertNoHorizontalOverflow, goto, mobile } from "./support/browser.mjs";
import { withSite } from "./support/server.mjs";

test("公开页面与常用搜索复用游客结果，编辑与筛选仍走原请求", async t => {
  await withSite(t, "public-reads", async site => {
    const { request } = await site.newPage("guest");
    const term = encodeURIComponent("艾希");
    const common = "/api/search/common/" + term;
    const live = await request.get("/api/search?q=" + term);
    assert.ok(live.ok());
    assert.deepEqual(await (await request.get(common)).json(), await live.json());
    const canonical = "/guides/juggernaut-graves?team=lv8-pentakill-rock";
    for (const old of ["/guides/ocean-graves?team=lv8-pentakill-rock", canonical + ",%20" + canonical]) {
      const result = await request.get(old, { maxRedirects: 0 });
      assert.equal(result.headers().location, canonical);
      assert.equal(result.headers()["x-nextjs-cache"], undefined, old);
    }
    for (const url of [common, "/", "/?view=tier-wall", "/?sort=category", "/guides/ocean-ashe-lulu", canonical,
      "/combos", "/traits/medley", "/updates"]) {
      const first = await request.get(url);
      assert.equal(first.status(), 200, url);
      const repeat = await request.get(url);
      assert.equal(repeat.headers()["x-nextjs-cache"], "HIT", url);
    }
    for (const url of ["/?ownerEdit=1", "/?q=" + term, "/guides/ocean-ashe-lulu?stats=previous"]) {
      assert.notEqual((await request.get(url)).headers()["x-nextjs-cache"], "HIT", url);
    }
  });
});

test("装备首屏坏图回退，列表末行滚近后才加载", async t => {
  await withSite(t, "gear-thumbnail-fallback", async site => {
    const guest = await site.newPage("thumbnail");
    const bow = "TFT_Item_RecurveBow.webp";
    let intercepted = false;
    await guest.route("**/assets/compact/items/" + bow, route => {
      intercepted = true;
      return route.fulfill({ contentType: "image/webp", body: "invalid" });
    });
    await goto(guest, "/items");
    await guest.waitForFunction(src => [...document.images].some(image =>
      image.getAttribute("src") === src && image.complete && image.naturalWidth > 0), "/assets/items/" + bow);
    assert.ok(intercepted);

    const list = guest.locator(".gear-index-list");
    const last = list.locator("img").last();
    assert.equal(await last.getAttribute("src"), null, "首屏不请求滚动列表最末行");
    await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await guest.waitForFunction(() => {
      const icons = document.querySelectorAll(".gear-index-list img");
      return icons[icons.length - 1]?.naturalWidth > 0;
    });
  });
});

test("装备页三件套首次展开加载，收起再开保留筛选，直链直接展开", async t => {
  await withSite(t, "items-builds-on-demand", async site => {
    const guest = await site.newPage("items-builds");
    const usesPath = "/api/item-guide-uses?item=TFT_Item_GuinsoosRageblade";
    const original = await (await guest.request.get(usesPath)).json();
    const packed = await (await guest.request.get(usesPath + "&packed=1")).json();
    assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(packed.packed, "base64"))), original.uses);
    assert.ok(JSON.stringify(packed).length < JSON.stringify(original).length);
    for (const stars of [2, 3]) {
      const path = "/api/gear-builds/table/katarina/" + stars;
      const result = await (await guest.request.get(path)).json();
      const live = await (await guest.request.get("/api/gear-builds?unit=katarina&view=table&stars=" + stars)).json();
      assert.deepEqual(result.rows, live.rows);
      assert.equal(result.rows[0].games, stars * 100);
      assert.equal((await guest.request.get(path)).headers()["x-nextjs-cache"], "HIT");
    }
    const itemUrl = "/items?item=TFT_Item_InfinityEdge&unit=katarina";
    const packedRequest = guest.waitForRequest("**/api/item-guide-uses/TFT_Item_InfinityEdge");
    await goto(guest, itemUrl);
    await packedRequest;
    const button = guest.getByRole("button", { name: "查三件套", exact: true });
    const panel = guest.locator(".conditional-gear");
    const stars = panel.getByRole("combobox", { name: "星级" });
    await button.waitFor();
    const example = guest.locator(".gear-board-uses a[href^='/guides/']").first();
    const board = await example.getAttribute("href");
    assert.equal(await panel.count(), 0);

    await button.click();
    await stars.selectOption("3");
    await button.click();
    await panel.waitFor({ state: "hidden" });
    await button.click();
    assert.equal(await stars.inputValue(), "3");

    await guest.addInitScript(() => { window.DecompressionStream = undefined; });
    const plainRequest = guest.waitForRequest("**/api/item-guide-uses?item=TFT_Item_InfinityEdge");
    await goto(guest, itemUrl + "&builds=1");
    await plainRequest;
    assert.equal(await example.getAttribute("href"), board);
    await panel.getByRole("combobox", { name: "英雄" }).waitFor();
    assert.equal(await panel.getByRole("combobox", { name: "英雄" }).inputValue(), "katarina");
  });
});

test("从全部装备点心之钢纹章直接显示达标使用者，锅铲直链保留剔除", async t => {
  const holders = emblemStats.emblems.heartsteel?.holders.filter(row => row.games >= 50) ?? [];
  if (currentPatch.seasonId !== "s19-live" || holders.length < 2) return t.skip("当前批次缺少可对照的心之钢样本");
  await withSite(t, "item-emblem-wearers", async site => {
    const guest = await site.newPage("emblem-guest");
    await goto(guest, "/items");
    await guest.locator('.gear-index-list a[title="心之钢纹章"]').click();
    const table = guest.getByRole("region", { name: "使用者战绩" });
    const rows = table.locator("tbody tr");
    await table.getByRole("columnheader", { name: "登顶率" }).waitFor();
    await rows.nth(holders.length - 1).waitFor({ state: "attached" });
    assert.equal(await rows.count(), holders.length);
    const best = holders.reduce((a, b) => a.mean < b.mean ? a : b);
    assert.equal(await rows.first().locator(".gear-wearer-mean").innerText(), best.mean.toFixed(2));

    await guest.setViewportSize(mobile);
    await goto(guest, "/items?view=craft&item=emblem-heartsteel&exclude=" + best.unitId);
    await guest.getByRole("heading", { name: "心之钢纹章", exact: true }).waitFor();
    await rows.nth(holders.length - 2).waitFor({ state: "attached" });
    assert.equal(await rows.count(), holders.length - 1);
    const ids = await table.locator(".gear-unit").evaluateAll(links => links.map(link => new URL(link.href).searchParams.get("unit")));
    assert.ok(!ids.includes(best.unitId));
    await assertNoHorizontalOverflow(guest);
  });
});

test("装备和纹章可以滚动剔除第六项之后的棋子", async t => {
  await withSite(t, "wearer-exclusion-scroll", async site => {
    const guest = await site.newPage("scroll-guest");
    for (const path of ["/items?view=special", "/emblems"]) {
      await goto(guest, path);
      await guest.waitForLoadState("networkidle");
      const input = guest.getByRole("combobox", { name: /^剔除棋子/ });
      await input.click();
      const list = guest.getByRole("listbox", { name: "可剔除棋子" });
      const option = list.getByRole("option").nth(11);
      await option.waitFor();
      const name = (await option.innerText()).trim();
      await list.hover();
      await guest.mouse.wheel(0, 360);
      await guest.waitForFunction(() => {
        const list = document.querySelector('[aria-label="可剔除棋子"]');
        return list && list.scrollTop > 0;
      });
      await option.click();
      await input.press("Escape");
      await guest.getByRole("button", { name: "恢复" + name, exact: true }).waitFor();
      assert.ok(new URL(guest.url()).searchParams.get("exclude"));
    }
  });
});

test("游客在最新分栏搜到编舞师阿狸拉露恩并看到原生体系均名", async t => {
  await withSite(t, "archive-family-mean", async site => {
    const guest = await site.newPage("archive-guest");
    await goto(guest, "/");
    await guest.getByRole("link", { name: "全部攻略", exact: true }).click();
    await guest.getByRole("navigation", { name: "攻略分类" }).getByRole("link", { name: "最新", exact: true }).click();
    await guest.getByRole("searchbox", { name: "搜索阵容" }).fill("编舞师阿狸拉露恩");
    const rating = guest.locator("#guide-card-choreo-ahri-alune .guide-placement");
    await rating.getByText("体系均名", { exact: true }).waitFor();
    assert.match(await rating.textContent(), /体系均名 \d\.\d{2}\s*[\d.]+K 场/);
    const source = await rating.getAttribute("title");
    assert.match(source, /游戏原生体系 · 构建 \d+/);
    assert.doesNotMatch(source, /白金以上|翡翠以上|钻石以上|近 \d+ 天/);
  });
});

test("攻略快览直接显示三星成型均名，同路线切换人口保留对照，独立分支不借用", {
  skip: currentPatch.seasonId !== "s19-live" || placement.sampleStatus === "pending",
}, async t => {
  const active = placement.records.filter(row => !row.sourcePeriod && row.conditions?.kind === "core" &&
    row.conditions.population === undefined && row.games >= placement.minGames);
  const main = active.find(row => row.sectionId === "renegade-qiyana-samira" && !row.detailOnly);
  const stars = active.find(row => row.sectionId === "renegade-qiyana-samira" && row.detailOnly &&
    row.conditions.units?.some(unit => unit.stars === 3));
  if (!main || !stars) return t.skip("当前批次没有同时达标的核心与三星样本");

  await withSite(t, "reroll-overview", async site => {
    const guest = await site.newPage("reroll");
    const overview = guest.getByRole("region", { name: "对局表现", exact: true });
    const comparisons = overview.getByRole("table", { name: "三星成型均名" });
    await goto(guest, "/guides/renegade-qiyana-samira?team=lv6");
    await guest.locator(".guide-title-mean").click();
    await comparisons.getByTitle(stars.sampleLabel, { exact: true }).waitFor();
    assert.deepEqual(await comparisons.getByRole("columnheader").allTextContents(), ["三星棋子", "均名", "场次"]);
    assert.equal(await comparisons.getByRole("rowheader").innerText(), stars.sampleLabel.replace(/均三星$/, ""));
    assert.equal(await overview.locator("details[open]").count(), 0);
    assert.equal(await comparisons.locator("strong").innerText(), stars.mean.toFixed(2));
    assert.equal((await overview.locator("dd").first().innerText()).trim(), main.mean.toFixed(2));

    await guest.setViewportSize(mobile);
    await guest.getByRole("button", { name: /^八级.*五非主流补齐/ }).first().click();
    await guest.waitForURL(url => url.searchParams.get("team") === "lv8");
    await comparisons.getByTitle(stars.sampleLabel, { exact: true }).waitFor();
    await assertNoHorizontalOverflow(guest);
    const bard = active.find(row => row.sectionId === "jazz-bard" && row.detailOnly && row.sampleLabel === "巴德三星三件 · 加里奥三星");
    if (bard) {
      await goto(guest, "/guides/jazz-bard?team=lv7");
      const pair = comparisons.getByRole("row", { name: /巴德（3件）＋加里奥/ });
      assert.equal(await pair.locator("strong").innerText(), bard.mean.toFixed(2));
      await assertNoHorizontalOverflow(guest);
    }
    const renata = active.find(row => row.sectionId === "sample-block-0122" && row.detailOnly && row.sampleLabel);
    if (renata) {
      await goto(guest, "/guides/bodyguard-renata?team=lv6-seraphine");
      await comparisons.getByTitle(renata.sampleLabel, { exact: true }).waitFor();
      await goto(guest, "/guides/bodyguard-renata?team=lv6");
      assert.equal(await comparisons.count(), 0);
    }
  });
});

test("骑熊安妮优先使用达标的七离子核心，不足时回退原生体系，旧棋盘直链仍可查", {
  skip: currentPatch.seasonId !== "s19-live",
}, async t => {
  const sectionId = "sample-block-0466";
  const mainId = "41eb2d7f-98a7-4ded-b81d-2f093efb6ec5";
  const legacyId = "00000000-0000-4000-8000-000000000035";
  const guide = "/guides/rider-annie";
  const core = placement.records.find(sample => sample.sectionId === sectionId && sample.systemSample &&
    !sample.sourcePeriod && sample.conditions?.teamId === mainId);
  const native = [...familyStats.rows, ...(familyStats.smallSamples ?? [])]
    .find(sample => sample.sectionId === sectionId && sample.heroAugment);
  assert.ok(core && native, "当前快照应同时有高离子核心和骑熊原生体系");
  // Fast updates can bring the native family over the display threshold before the daily core.
  const useCore = core.games >= placement.minGames;
  const sample = useCore ? core : native;
  const rated = sample.games >= placement.minGames;
  const mean = rated ? sample.mean.toFixed(2) : undefined;

  await withSite(t, "high-ionic-rider-annie", async site => {
    const guest = await site.newPage("rider-annie-guest");
    const hasBoard = id => guest.locator(`[data-guide-team-id="${id}"]`).waitFor();

    await goto(guest, "/?view=hero-augments");
    const archiveCard = guest.locator(`#guide-card-${sectionId}`);
    const archiveRating = archiveCard.locator(".guide-placement");
    await archiveCard.waitFor();
    if (rated) {
      await archiveRating.getByText(useCore ? "体系均名" : "均名", { exact: true }).waitFor();
      assert.equal(await archiveRating.locator("strong").textContent(), mean);
    } else {
      assert.equal(await archiveRating.locator("strong").count(), 0);
    }
    assert.equal(new URL(await archiveCard.locator(".guide-result-main").getAttribute("href"), site.origin)
      .searchParams.get("team"), "lv8-seven-ionic");

    await goto(guest, "/?view=tier-wall");
    const tierCard = guest.locator('.comp-tier-row[data-tier="hero-augment"] .comp-tier-tile')
      .filter({ has: guest.locator(`a[href^="${guide}?"]`) });
    const total = useCore ? core.totalFinishes : familyStats.totalFinishes;
    const belowFloor = total > 0 && sample.games * 8 / total < 0.01 && !(useCore && core.allowLowAppearance);
    if (!rated || belowFloor) {
      await guest.locator(".comp-tier-row .comp-tier-tile").first().waitFor();
      assert.equal(await guest.locator(`.comp-tier-tile a[href^="${guide}?"]`).count(), 0);
      await goto(guest, "/?view=hero-augments");
      await archiveCard.locator(".guide-result-main").click();
    } else {
      await tierCard.waitFor();
      assert.equal(await tierCard.locator(".comp-tier-mean").textContent(), mean);
      await tierCard.locator("a").click();
    }
    await hasBoard(mainId);

    const overview = guest.getByRole("region", { name: "对局表现", exact: true });
    if (rated) {
      await overview.getByText(useCore ? "体系均名" : "平均名次", { exact: true }).waitFor();
      assert.equal((await overview.locator(".guide-overview-metrics dd").first().innerText()).trim(), mean);
      assert.equal(await overview.locator(".guide-overview-head a").getAttribute("href"), sample.url);
    } else {
      assert.equal(await overview.locator(".guide-overview-metrics dd").count(), 0);
    }
    await overview.getByText("对局数据", { exact: true }).click();
    await overview.getByRole("button", { name: /^体系战绩/ }).click();
    if (native.games >= placement.minGames) {
      const source = overview.locator(".guide-family-result-head a");
      await source.waitFor();
      assert.equal(await source.getAttribute("href"), native.url);
      assert.equal(await overview.locator(".guide-family-metrics dd").first().textContent(), native.mean.toFixed(2));
    } else {
      const source = overview.getByRole("link", { name: /骑熊安妮/ });
      assert.equal(await source.getAttribute("href"), native.url);
      assert.ok((await source.innerText()).includes(native.games + " 场"));
      assert.equal(await overview.locator(".guide-family-metrics dd").count(), 0);
    }

    const comparison = guest.getByRole("region", { name: "上人口与补卡对照", exact: true });
    for (const [name, id] of [["梅尔", "3668cf87-59d4-444c-ac9a-c3da39ea816a"], ["斯维因", "5fbffcf8-a789-40e9-848c-7d039e389b20"]]) {
      if (name === "斯维因") {
        const reserve = comparison.locator("details").filter({ hasText: "梅尔没来" });
        assert.equal(await reserve.getByRole("button", { name: /斯维因/ }).count(), 0);
        await reserve.locator("summary").click();
      }
      await comparison.getByRole("button", { name: new RegExp(name) }).click();
      await hasBoard(id);
    }

    await goto(guest, guide + "?team=lv8");
    await hasBoard(legacyId);
    await goto(guest, guide);
    await hasBoard(mainId);
  });
});

test("S19 正式服可从合奏打开攻略并对照英雄强化，选取战绩只在有数据时显示", {
  skip: currentPatch.seasonId !== "s19-live",
}, async t => {
  await withSite(t, "ranked-reference", async site => {
    const guest = await site.newPage("ranked-reference-guest", { viewport: mobile });

    await goto(guest, "/traits/medley?group=28");
    const fit = guest.locator(".medley-fit-card").first();
    await fit.getByLabel("完整终盘阵容").waitFor();
    assert.match(await fit.locator(".medley-roster-items img").first().getAttribute("src"), /^\/assets\/items\//);
    await assertNoHorizontalOverflow(guest);
    await fit.getByRole("link", { name: /^查看阵容：/ }).click();
    await guest.waitForURL("**/guides/**");
    await guest.locator("[data-guide-team-id]").first().waitFor();

    await goto(guest, "/augments?id=DA_Annie19_HeroAugment");
    await guest.getByRole("link", { name: /正式服强化效果/ }).waitFor();
    await guest.getByRole("link", { name: "对照常规技能" }).click();
    await guest.waitForURL("**/heroes?**");
    const skills = guest.getByRole("group", { name: "技能形态" });
    const enhanced = skills.getByRole("button", { name: "强化后", exact: true, pressed: true });
    await enhanced.waitFor();
    const ability = guest.locator(".hero-skill .ability-text");
    const enhancedAbility = await ability.textContent();
    await skills.getByRole("button", { name: "常规", exact: true }).click();
    await skills.getByRole("button", { name: "常规", exact: true, pressed: true }).waitFor();
    assert.notEqual(await ability.textContent(), enhancedAbility);
    await assertNoHorizontalOverflow(guest);

    const patch = currentPatch.metaTftPatch.patch + (currentPatch.metaTftPatch.bPatch ?? "");
    const hasPicks = Object.values(selectionHistory).some(snapshot =>
      snapshot.season === 19 && snapshot.realm === "live" && snapshot.patch === patch &&
      snapshot.rows.some(row => row.games !== 0 && (!currentPatch.launchTransition || row.games >= 100) &&
        [row.mean, row.top4, row.win].some(Number.isFinite)));
    await goto(guest, "/augments");
    const tabs = guest.getByRole("navigation", { name: "海克斯查询" });
    if (hasPicks) {
      await tabs.getByRole("link", { name: "选取战绩", exact: true }).click();
      await guest.getByRole("navigation", { name: "赛季与服务器" })
        .locator('[aria-current="page"]').filter({ hasText: "S19 正式服" }).waitFor();
    } else {
      assert.equal(await tabs.count(), 0);
      await goto(guest, "/augments?view=stats&q=安妮");
      await guest.getByRole("searchbox", { name: "搜索海克斯" }).waitFor();
      assert.equal(await guest.getByRole("searchbox", { name: "搜索海克斯" }).inputValue(), "安妮");
      assert.equal(await guest.getByText(/暂无选取战绩/).count(), 0);
      await assertNoHorizontalOverflow(guest);
    }
    await goto(guest, "/augments?view=stats&season=18&realm=live");
    await tabs.getByText("选取战绩", { exact: true }).waitFor();
    await guest.getByRole("region", { name: "强化选取数据" }).getByRole("row").nth(1).waitFor();
    await assertNoHorizontalOverflow(guest);
  });
});

test("旧试算直链回到散件搜索、共同羁绊和合奏组详情", async t => {
  await withSite(t, "library-search-links", async site => {
    const page = await site.newPage("library-search", { viewport: mobile });
    await goto(page, "/items?view=component&parts=TFT_Item_RecurveBow,TFT_Item_NeedlesslyLargeRod");
    const gear = page.getByRole("combobox", { name: "搜装备、散件或英雄" });
    await page.locator('.gear-index-list > a[title="羊刀"]:only-child').waitFor();
    assert.equal(await gear.inputValue(), "反曲之弓 无用大棒");
    await assertNoHorizontalOverflow(page);

    await goto(page, "/traits?lineup=ashe.2,taric");
    const search = page.getByRole("searchbox", { name: "搜索羁绊或英雄" });
    await page.locator('.trait-lookup-members .matches-search[aria-label="塔里克"]').waitFor();
    assert.equal(await search.inputValue(), "艾希 塔里克");
    await search.fill("寒冰 宝石");
    await page.locator("#lookup-beach-pop").waitFor();
    assert.equal(await page.locator(".trait-lookup-entry").count(), 1);
    await assertNoHorizontalOverflow(page);

    const globalRows = await page.locator(".trait-tier-stat").allTextContents();
    await goto(page, "/guides/frontman-ashe?team=lv6");
    await page.locator('a[href^="/traits?trait=beach-pop&"]').first().click();
    const back = page.getByRole("link", { name: "返回棋盘" });
    await back.waitFor();
    assert.equal(await back.getAttribute("href"), "/guides/frontman-ashe?team=lv6");
    assert.equal(await page.locator('.trait-tier-stat[aria-expanded=true]').count(), 1);
    assert.deepEqual(await page.locator(".trait-tier-stat").allTextContents(), globalRows);
    await search.fill("寒冰 宝石");
    await back.waitFor({ state: "hidden" });
    assert.equal(await page.locator('.trait-tier-stat[aria-expanded=true]').count(), 0);
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { q: "寒冰 宝石" });

    await page.setViewportSize({ width: 320, height: 740 });
    await goto(page, "/traits/medley?group=28&hand=gnar,taric,illaoi");
    const tools = page.getByRole("navigation", { name: "羁绊工具" });
    await tools.getByRole("link", { name: "史密奇解锁" }).click();
    await page.getByRole("searchbox", { name: "搜棋子加手牌" }).waitFor();
    assert.equal(await page.locator(".smeech-hand button").count(), 0);
    assert.equal(new URL(page.url()).search, "");
    await page.goBack();
    await page.locator(".medley-pool-kicker").getByText("第 28 组").waitFor();
    await page.locator('.medley-pool-units a[href*="unit=taric"]').waitFor();
    const open = page.locator(".medley-opening").first();
    await open.locator("summary").click();
    await open.getByText(/过渡 .*张合奏 → 终盘/).waitFor();
    await assertNoHorizontalOverflow(page, 320);
    await tools.getByRole("link", { name: "羁绊速查" }).click();
    await search.waitFor();
    assert.equal(await search.inputValue(), "");
    assert.equal(await tools.getByRole("link", { name: "史密奇解锁" }).getAttribute("href"), "/combos");
    assert.equal(await tools.getByRole("link", { name: "合奏组合" }).getAttribute("href"), "/traits/medley");
  });
});
