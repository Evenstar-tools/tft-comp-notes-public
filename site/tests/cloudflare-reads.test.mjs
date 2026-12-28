import test from "node:test";
import assert from "node:assert/strict";
import { cloudflareGuideRoutes, gearRoute, libraryRead, searchRead, snapshot } from "../domain/cloudflare-reads.mjs";

test("public Worker snapshots serve the hero list and plain searches without swallowing filters", () => {
  const url = path => new URL(path, "https://example.test");
  const term = "/api/search/common/" + encodeURIComponent("金克丝");
  const searches = new Map([[term, 0]]);
  assert.equal(libraryRead(url("/?view=hero-augments&rum_ignore=1")), "hero-augments");
  assert.equal(libraryRead(url("/?view=hero-augments&stage=2")), undefined);
  assert.equal(libraryRead(url("/items?item=tear")), "items");
  assert.equal(searchRead(url(term), searches), 0);
  assert.equal(searchRead(url("/api/search?q=金克丝&rum_ignore=1"), searches), 0);
  assert.equal(searchRead(url("/api/search?q=金克丝&exclude=jinx"), searches), undefined);
  assert.equal(searchRead(url("/api/search?q=金克丝&q=其他"), searches), undefined);
});

const guides = cloudflareGuideRoutes(["hyperpop-ziggs/lv6", "bodyguard-tibbers/lv7"]);
const moved = new Map([["/guides/ocean-graves?team=4-jugg-graves", "/guides/juggernaut-graves?team=4-jugg-graves"]]);
function lookup(path, init, env = {}) {
  const request = new Request("https://example.test" + path, init);
  const result = snapshot(request, env, guides, new Map(), moved);
  assert.equal(request.url, new URL(path, "https://example.test").href);
  return result;
}

test("only public, unfiltered current gear reads bypass the page renderer", () => {
  const path = "/api/gear-builds/top/annie/2";
  const match = (url, init, env = {}) => gearRoute(new Request("https://example.test" + url, init), env);
  for (const method of ["GET", "HEAD"]) {
    assert.deepEqual(match(path + "?rum_ignore=1", { method }), { view: "top", unit: "annie", stars: "2" });
  }
  assert.deepEqual(match("/api/gear-builds/table/akali-kda/3"), { view: "table", unit: "akali-kda", stars: "3" });
  for (const extra of ["/extra", "?stats=past", "?item=x", "?view=table", "?ownerEdit=1", "?_rsc=x"]) {
    assert.equal(match(path + extra), undefined);
  }
  for (const invalid of ["top/annie/4", "top/annie%2Fother/2", "top/not-an-id/2", "other/annie/1"]) {
    assert.equal(match("/api/gear-builds/" + invalid), undefined);
  }
  for (const headers of [{ rsc: "1" }, { authorization: "token" }, { "next-action": "x" }, { accept: "text/x-component" }]) {
    assert.equal(match(path, { headers }), undefined);
  }
  assert.equal(match(path, { method: "POST" }), undefined);
  assert.equal(match(path, {}, { DATABASE_URL: "configured" }), undefined);
});

test("public guide reads retain the selected board when list filters or a timestamp leak into the link", () => {
  for (const [slug, board] of [["jazz-smeech", "lv8"], ["kda-seraphine", "lv8-akali"], ["pentakill-mordekaiser", "lv9"]]) {
    const routes = cloudflareGuideRoutes([slug + "/" + board]);
    const path = "/guides/" + slug;
    const read = suffix => snapshot(new Request("https://example.test" + path + suffix), {}, routes, new Map(), moved);
    assert.equal(read("?t=1798350400&view=all&q=x"), read(""));
    const team = "?team=" + board;
    const expected = "/_tft/read/guide/" + slug + "/" + board + ".html";
    for (const extra of ["_=1798350400123", "view=tier-wall&rating=S&sort=mean", "unit=annie&order=cost", "fromItem=tear&ts=1798350400"]) {
      assert.equal(read(team + "&" + extra), expected);
    }
    for (const extra of ["stage=mid", "flex=x", "poster=1", "stats=old", "ownerEdit=1", "_rsc=x", "t=custom", "view=a&view=b", "newFlag=1"]) {
      assert.equal(read(team + "&q=x&" + extra), undefined, extra);
    }
  }
});

test("a legacy team redirect preserves a validated home card without redirecting to user input", () => {
  const [path, target] = [...moved][0];
  const back = "/?q=火&view=tier-wall#guide-card-demo~board";
  const suffix = "&" + new URLSearchParams({ from: back });
  const res = lookup(path + suffix);
  assert.equal(res?.status, 308);
  assert.equal(res.headers.get("location"), target + suffix);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  for (const query of ["from=//evil.example", "from=%2F%5Cbad", "from=%2F&from=%2F", "from=%2F&stage=early", "from=%2F&poster=1"]) {
    assert.equal(lookup(path + "&" + query), undefined, query);
  }
});

test("known missing probes finish before SSR, without matching paths by prefix or query", () => {
  for (const method of ["GET", "HEAD"]) {
    const result = lookup("/assets/fire_admin/images/logo.png?ref=a", { method });
    assert.equal(result.status, 404);
    assert.equal(result.body, null);
    assert.equal(result.headers.get("cache-control"), "no-store");
  }
  assert.equal(lookup("/manyvoices/zh").status, 404);
  for (const path of ["/manyvoices/other", "/officialsite-new", "/assets/images/other.png", "/llms.txt",
    "/ai/guides.json", "/api/public/changes?edition=s19-live"]) assert.equal(lookup(path), undefined);
  assert.equal(lookup("/?q=/manyvoices"), lookup("/"));
  assert.equal(lookup("/officialsite", { method: "POST" }), undefined);
  assert.equal(lookup("/officialsite", {}, { DATABASE_URL: "configured" }), undefined);
});

test("visitor shares and copied guide filters keep their board without swallowing app state", () => {
  const board = "/guides/hyperpop-ziggs?team=lv6";
  for (const headers of [{}, { "User-Agent": "OAI-SearchBot" }, { "User-Agent": "Mozilla/5.0" }]) {
    assert.equal(lookup("/?ref=search&rec=auto&srsltid=x", { headers }), lookup("/"));
    for (const tags of ["amp;from=%2Fitems", "source=search&share_source=copy_link",
      "from=%2F%3Fq%3Da&rating=S&rec=auto&view=tier-wall&sort=category"]) {
      assert.equal(lookup(board + "&" + tags, { headers }), lookup(board));
    }
  }
  for (const query of ["team=lv6", "stage=late", "poster=1", "stats=3", "flex=x", "ownerEdit=1", "_rsc=x",
    "from=a&from=b", "from=a&rec=x&rec=y"]) assert.equal(lookup(board + "&ref=x&" + query), undefined, query);
  assert.equal(lookup("/api/trait-guides?ref=home"), undefined);
  assert.equal(lookup("/?ref=x&ref=y"), undefined);
  assert.equal(lookup(board + "&ref=x", {}, { OWNER_SESSION_SECRET: "configured" }), undefined);
});

test("an unknown level on a published guide uses its own first board only for a plain visitor link", () => {
  const next = "/guides/bodyguard-tibbers?team=lv8-future";
  assert.equal(lookup(next + "&rum_ignore=1"), "/_tft/read/unlisted/bodyguard-tibbers.html");
  assert.equal(lookup("/guides/bodyguard-tibbers?team=lv7"), "/_tft/read/guide/bodyguard-tibbers/lv7.html");
  for (const path of ["/guides/unknown?team=lv8", "/guides/bodyguard-tibbers/lv7?team=lv8", "/guides/bodyguard-tibbers?team=lv8%2F..",
    next + "&team=lv7", next + "&from=%2F", next + "&stage=late", next + "&ownerEdit=1"]) {
    assert.equal(lookup(path), undefined);
  }
  assert.equal(lookup(next, {headers:{rsc:"1"}}), undefined);
});

test("old board IDs use the build's exact redirect only for uncomplicated public reads", () => {
  const [path, target] = [...moved][0];
  for (const method of ["GET", "HEAD"]) {
    const result = lookup(path + "&rum_ignore=1", { method });
    assert.equal(result.status, 308);
    assert.equal(result.headers.get("location"), target);
  }
  for (const query of ["from=%2Fitems", "stage=mid", "team=bad", "ownerEdit=1", "poster=1", "stats=3"]) {
    assert.equal(lookup(path + "&" + query), undefined);
  }
  for (const headers of [{ authorization: "test" }, { rsc: "1" }, { accept: "text/x-component" }]) {
    assert.equal(lookup(path, { headers }), undefined);
  }
  assert.equal(lookup(path, {}, { DATABASE_URL: "configured" }), undefined);
});

test("guest-only reads survive stale cookies, HEAD probes and client-side selections", () => {
  const home = "/_tft/read/home/home.html";
  for (const cookie of ["tft_session=expired", "x=a; tft_owner_session=expired"]) {
    const init = { headers: { cookie } };
    assert.equal(lookup("/?rum_ignore=1", init), home);
    for (const key of ["DATABASE_URL", "OWNER_ACCESS_CODE", "OWNER_SESSION_SECRET"]) {
      assert.equal(lookup("/", init, { [key]: "configured" }), undefined);
    }
  }
  assert.equal(lookup("/", { method: "HEAD" }), home);
  assert.equal(lookup("/?q=金克丝&sort=mean&direction=asc"), home);
  assert.equal(lookup("/?rec=win&rating=A"), home);
  assert.equal(lookup("/?gear=%40SilvermereDawn&rum_ignore=1"), home);
  assert.equal(lookup("/?gear=GuinsoosRageblade.RecurveBow.RecurveBow&gearUnit=金克丝"), home);
  assert.equal(lookup("/?gear=pick&sort=category"), "/_tft/read/home/archive.html");
  assert.equal(lookup("/?gear=pick&gear=RecurveBow"), undefined);
  assert.equal(lookup("/?gear=pick&ownerEdit=1"), undefined);
  assert.equal(lookup("/?rec=manual&rec=top4"), undefined);
  assert.equal(lookup("/?sort=category&cost=4"), "/_tft/read/home/archive.html");
  assert.equal(lookup("/heroes?unit=jinx"), "/_tft/library/heroes.html");
  assert.equal(lookup("/traits?trait=hyperpop"), "/_tft/library/traits.html");
  assert.equal(lookup("/updates?entry=ranked-19-2&rum_ignore=1"), "/_tft/updates/ranked-19-2.html");
  assert.equal(lookup("/guides/hyperpop-ziggs?team=lv6&from=%2F%23guide-card-patch"),
    "/_tft/read/guide/hyperpop-ziggs/lv6.html");
  assert.equal(lookup("/guides/bodyguard-tibbers"), "/_tft/read/guide/bodyguard-tibbers.html");
  assert.equal(lookup("/api/session"), "/_tft/session.json");
  assert.equal(lookup("/api/session", {}, { DATABASE_URL: "configured" }), undefined);
  assert.equal(lookup("/api/trait-guides"), "/_tft/trait-guides.json");
  assert.equal(lookup("/read/guide/hyperpop-ziggs/lv6"), "/_tft/read/guide/hyperpop-ziggs/lv6.html");
  assert.equal(lookup("/api/item-guide-uses?item=TFT_Item_InfinityEdge"), "/_tft/source/uses-TFT_Item_InfinityEdge.json");
  assert.equal(lookup("/api/item-guide-uses/TFT_Item_InfinityEdge"), "/_tft/source/packed-TFT_Item_InfinityEdge.json");
  assert.equal(lookup("/api/hero-guides?unit=jinx"), "/_tft/source/hero-jinx.json");
});

test("share tags select the original public page without changing its URL or business parameters", () => {
  for (const [path, tags] of [
    ["/", "from=singlemessage"],
    ["/?view=tier-wall", "from=timeline&isappinstalled=0"],
    ["/?sort=category&q=金克丝", "vd_source=abc&spm_id_from=333.1"],
    ["/guides/hyperpop-ziggs?team=lv6", "from=timeline&isappinstalled=1"],
    ["/guides/hyperpop-ziggs?team=lv6&from=%2Fitems%3Fitem%3Dx", "fbclid=abc"],
    ["/guides/hyperpop-ziggs?team=lv6&from=%2F%3Fview%3Dtier-wall", "from=timeline&isappinstalled=0"],
    ["/guides/hyperpop-ziggs?team=lv6&from=groupmessage", "from=%2Fitems%3Fitem%3Dx"],
    ["/guides/hyperpop-ziggs?team=lv6", "from=singlemessage&fromItem=x&view=all"],
    ["/updates", "from=groupmessage&isappinstalled=0"],
    ["/updates?entry=ranked-19-2", "gclid=x&utm_source=test"],
  ]) {
    const original = lookup(path);
    assert.ok(original, path);
    const shared = path + (path.includes("?") ? "&" : "?") + tags;
    assert.equal(lookup(shared), original, shared);
    assert.equal(lookup(shared + "&rum_ignore=1", { method: "HEAD" }), original, shared);
  }
  for (const path of ["/?from=custom", "/?from=timeline&from=other", "/?from=timeline&ownerEdit=1",
    "/?from=singlemessage&_rsc=x", "/?from=timeline&view=unknown", "/updates?fbclid=x&q=abc",
    "/guides/hyperpop-ziggs?team=lv6&from=%2Fitems&from=%2Fheroes",
    "/guides/hyperpop-ziggs?team=lv6&from=timeline&from=other",
    "/guides/hyperpop-ziggs?team=lv6&stage=late&gclid=x", "/api/trait-guides?fbclid=abc"]) {
    assert.equal(lookup(path), undefined, path);
  }
});

test("retired boards and stray library filters keep their public reading paths", () => {
  const legacy = cloudflareGuideRoutes(["hyperpop-ziggs/lv6", "choreo-ahri/lv8-flex"]);
  for (const [slug, team] of [["hyperpop-ziggs", "lv5"], ["hyperpop-ziggs", "lv9-4-lead"],
    ["hyperpop-ziggs", "lv6-4-lead"], ["choreo-ahri", "95-lv9"]]) {
    const req = new Request("https://example.test/guides/" + slug + "?team=" + team + "&from=%2Fitems");
    assert.equal(snapshot(req, {}, legacy, new Map()), "/_tft/read/guide/" + slug + "/" + team + ".html");
    assert.ok(!cloudflareGuideRoutes([]).has(slug + "/" + team));
  }
  assert.equal(lookup("/?sort=category&view=component"), "/_tft/read/home/archive.html");
  assert.equal(lookup("/?fromItem=x&unit=jinx&sort=mean&view=all"), "/_tft/read/home/home.html");
  assert.equal(lookup("/guides/hyperpop-ziggs?team=lv6&from=%2Fitems&view=all&unit=jinx&fromItem=x"),
    "/_tft/read/guide/hyperpop-ziggs/lv6.html");
  assert.equal(lookup("/?view=component&view=tier-wall"), undefined);
  assert.equal(lookup("/guides/hyperpop-ziggs?team=lv5&stage=late"), undefined);
});

test("only the public editor shell accepts browser-owned combo parameters", () => {
  const editor = "/editor?combo=x&plan=y&from=%2Fcombos";
  assert.equal(lookup(editor), "/_tft/read/tools/editor.html");
  assert.equal(lookup(editor, {method: "HEAD"}), "/_tft/read/tools/editor.html");
  for (const key of ["team", "copy", "guideBoard", "combo", "_rsc", "ownerEdit", "unknown"]) {
    assert.equal(lookup(editor + "&" + key + "=a"), undefined, key);
  }
  assert.equal(lookup(editor, {headers: {rsc: "1"}}), undefined);
  assert.equal(lookup(editor, {}, {DATABASE_URL: "configured"}), undefined);
});

test("visitor comparison, roster preview and compact returns reuse only the matching public reads", () => {
  const editor = "/editor?import=roster";
  const preview = "/?sort=category&layout=compact&peek=sample-block-0407";
  const compare = "/api/guides/compare";
  for (const [path, asset] of [[editor, "/_tft/read/tools/roster.html"], [compare, "/_tft/compare.json"],
    [preview, "/_tft/read/home/archive.html"], [preview + "&stage=lv8", "/_tft/read/home/archive.html"]]) {
    assert.equal(lookup(path), asset);
    assert.equal(lookup(path + (path.includes("?") ? "&" : "?") + "rum_ignore=1", { method: "HEAD" }), asset);
    assert.equal(lookup(path, { method: "POST" }), undefined);
    assert.equal(lookup(path, { headers: { authorization: "owner" } }), undefined);
    assert.equal(lookup(path, { headers: { rsc: "1" } }), undefined);
    assert.equal(lookup(path, {}, { OWNER_SESSION_SECRET: "configured" }), undefined);
  }
  for (const path of [editor + "&team=x", editor + "&copy=x", editor + "&import=roster", "/editor?import=other",
    compare + "?edition=other", compare + "?_rsc=a", preview + "&peek=b", preview + "&stage=a&stage=b",
    preview + "&ownerEdit=1", "/?layout=compact&peek=..%2Fx", "/?peek=x", "/?layout=compact&stage=x"]) {
    assert.equal(lookup(path), undefined, path);
  }
});

test("actions, Flight, unrecognized and server-dependent parameters still reach the app", () => {
  for (const headers of [{ authorization: "test" }, { rsc: "1" }, { "next-router-state-tree": "[]" },
    { "next-action": "a" }, { accept: "text/x-component" }]) assert.equal(lookup("/", { headers }), undefined);
  assert.equal(lookup("/", { method: "POST" }), undefined);
  for (const path of ["/?ownerEdit=1", "/?q=a&q=b", "/?custom=1", "/?_rsc=1", "/augments?tier=1",
    "/updates?entry=ranked-19-2&q=x", "/updates?entry=..%2Fbad", "/api/trait-guides?guide=a",
    "/guides/hyperpop-ziggs?team=lv6&stage=2", "/guides/hyperpop-ziggs?team=lv6&from=a&from=b",
    "/guides/hyperpop-ziggs?team=other&from=%2F"]) assert.equal(lookup(path), undefined, path);
});
