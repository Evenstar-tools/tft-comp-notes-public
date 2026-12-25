import test from "node:test";
import assert from "node:assert/strict";
import { cloudflareGuideRoutes, libraryRead, searchRead, snapshot } from "../domain/cloudflare-reads.mjs";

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
function lookup(path, init, env = {}) {
  const request = new Request("https://example.test" + path, init);
  const result = snapshot(request, env, guides, new Map());
  assert.equal(request.url, new URL(path, "https://example.test").href);
  return result;
}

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

test("actions, Flight, unrecognized and server-dependent parameters still reach the app", () => {
  for (const headers of [{ authorization: "test" }, { rsc: "1" }, { "next-router-state-tree": "[]" },
    { "next-action": "a" }, { accept: "text/x-component" }]) assert.equal(lookup("/", { headers }), undefined);
  assert.equal(lookup("/", { method: "POST" }), undefined);
  for (const path of ["/?ownerEdit=1", "/?q=a&q=b", "/?custom=1", "/?_rsc=1", "/augments?tier=1",
    "/updates?entry=ranked-19-2&q=x", "/updates?entry=..%2Fbad", "/api/trait-guides?guide=a",
    "/guides/hyperpop-ziggs?team=lv6&stage=2", "/guides/hyperpop-ziggs?team=lv6&from=a&from=b",
    "/guides/hyperpop-ziggs?team=other&from=%2F"]) assert.equal(lookup(path), undefined, path);
});
