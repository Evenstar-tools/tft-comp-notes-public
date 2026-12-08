// Loaded before Next. Serve local Feishu and gear fixtures and block other external requests.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const file = process.env.FAKE_FEISHU_STATE;
const docId = process.env.FEISHU_DOCUMENT_ID;
const load = () => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {
  revision: 1,
  title: "S19 阵容笔记（本地模拟）",
  media: {},
  blocks: {
    [docId]: { block_id: docId, block_type: 1, page: { elements: [{ text_run: { content: "S19" } }] }, children: [] },
  },
};
const save = state => writeFileSync(file, JSON.stringify(state));
let seq = 0;
const newId = () => "blk" + Date.now().toString(36) + (++seq).toString(36);
const keys = { 2: "text", 3: "heading1", 4: "heading2", 5: "heading3", 12: "bullet", 13: "ordered" };

function insert(state, parent, index, specs) {
  const host = state.blocks[parent];
  const blocks = specs.map(spec => {
    const id = newId();
    const block = { block_id: id, block_type: spec.block_type, parent_id: parent, children: [] };
    const key = keys[spec.block_type];
    if (key) block[key] = spec[key] ?? { elements: [{ text_run: { content: spec.content ?? "" } }] };
    if (spec.block_type === 27) block.image = { token: "", width: 100, height: 100, align: 1 };
    state.blocks[id] = block;
    return block;
  });
  host.children.splice(index ?? host.children.length, 0, ...blocks.map(block => block.block_id));
  state.revision++;
  return blocks;
}

const success = data => Response.json({ code: 0, msg: "ok", data });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input));
  if (url.origin === process.env.SITE_ORIGIN) return realFetch(input, { ...init, redirect: "error" });
  const buildsPath = "/tft-explorer-api/unit_builds/";
  if (url.origin === "https://api-hc.metatft.com" && url.pathname.startsWith(buildsPath)) {
    const { metaTftPatch: patch, tierFilter = [], patchWindowDays = 3 } = JSON.parse(readFileSync(new URL("../../../data/current-patch.json", import.meta.url), "utf8"));
    const { units } = JSON.parse(readFileSync(new URL("../../../data/conditional-gear-unit-ids.json", import.meta.url), "utf8"));
    const unit = url.pathname.slice(buildsPath.length);
    const filters = url.searchParams;
    const stars = [1, 2, 3].find(star => filters.get("unit_tier_numitems_unique") === `${unit}-1_${star}_3`);
    if (!Object.values(units).includes(unit) || filters.get("queue") !== "1100" || filters.get("patch") !== patch.patch ||
        (filters.get("b_patch") ?? "") !== (patch.bPatch ?? "") || !stars ||
        filters.get("item_holder_unit") !== `${unit}-1` || filters.get("days") !== String(patchWindowDays) ||
        (filters.get("rank") ?? "") !== [...tierFilter].sort().join(",")) {
      return Response.json({ error: "wrong build cohort" }, { status: 400 });
    }
    if (unit !== "DA_Katarina19") return Response.json({ data: [] });
    return Response.json({ data: [{
      unit_builds: "DA_Katarina19&DA_EdgeOfNight|DA_HandOfJustice|DA_JeweledGauntlet",
      placement_count: [stars * 100, 0, 0, 0, 0, 0, 0, 0],
    }] });
  }
  if (url.origin === "https://api-hc.metatft.com" &&
      ["/tft-stat-api/unit_detail_overall", "/tft-stat-api/unit_detail_items"].includes(url.pathname)) {
    const { metaTftPatch: patch, tierFilter = [], patchWindowDays = 3 } = JSON.parse(readFileSync(new URL("../../../data/current-patch.json", import.meta.url), "utf8"));
    const filter = url.searchParams;
    const unit = filter.get("unit");
    const stars = Number(filter.get("tier"));
    const overall = url.pathname.endsWith("_overall");
    if (filter.get("queue") !== "1100" || filter.get("patch") !== patch.patch ||
        (filter.get("b_patch") ?? "") !== (patch.bPatch ?? "") || filter.get("days") !== String(patchWindowDays) ||
        (filter.get("rank") ?? "") !== [...tierFilter].sort().join(",") || filter.get("permit_filter_adjustment") !== "false" ||
        (!overall && (![1, 2, 3].includes(stars) || filter.get("num_items") !== "3"))) {
      return Response.json({ error: "wrong unit comparison cohort" }, { status: 400 });
    }
    const base = { unit, tft_set: "TFTSet19", queue_id: 1100 };
    const levels = unit === "DA_Katarina19" ? [
      { lvl_items: ["1", "3"], places: [60, 0, 0, 0, 0, 0, 0, 0] },
      { lvl_items: ["2", "3"], places: [200, 100, 100, 200, 0, 0, 0, 0] },
      { lvl_items: ["2", "2"], places: [0, 0, 0, 0, 0, 0, 0, 10000] },
      { lvl_items: ["3", "3"], places: [300, 0, 400, 0, 0, 0, 0, 0] },
    ] : [];
    if (overall) return Response.json({ ...base, levels });
    const wearers = {
      1: [60, 0, 0, 0, 0, 0, 0, 0],
      2: [50, 0, 0, 150, 0, 0, 0, 0],
      3: [300, 0, 0, 0, 0, 0, 0, 0],
    };
    const items = levels.length ? [{ itemName: "DA_EdgeOfNight-1", places: wearers[stars] }] : [];
    return Response.json({ ...base, tier: stars, num_items: 3, items });
  }
  if (url.host === "accounts.feishu.cn" && url.pathname === "/oauth/v3/token") {
    return Response.json({ code: 0, access_token: "fake", expires_in: 7200 });
  }
  if (url.host !== "open.feishu.cn") throw new Error("E2E blocked external fetch to " + url.origin);
  const path = url.pathname.replace("/open-apis", "");
  const document = "/docx/v1/documents/" + docId;
  const method = (init.method ?? "GET").toUpperCase();
  try {
    const state = load();
    if (method === "GET" && path === document) {
      state.documentReads = (state.documentReads ?? 0) + 1;
      save(state);
      return success({ document: { revision_id: state.revision, title: state.title } });
    }
    if (method === "GET" && path === document + "/blocks") {
      const items = [];
      const walk = id => {
        const block = state.blocks[id];
        if (!block) return;
        items.push(block);
        block.children.forEach(walk);
      };
      walk(docId);
      return success({ items, has_more: false });
    }
    const children = path.match(/^\/docx\/v1\/documents\/([^/]+)\/blocks\/([^/]+)\/children$/);
    if (method === "POST" && children?.[1] === docId) {
      const body = JSON.parse(init.body);
      const blocks = insert(state, children[2], body.index, body.children);
      save(state);
      return success({ children: blocks, document_revision_id: state.revision });
    }
    if (method === "POST" && path === "/drive/v1/medias/upload_all") {
      const blob = init.body.get("file");
      const content = Buffer.from(await blob.arrayBuffer()).toString("base64");
      const token = "img" + newId();
      // Reload after reading the blob so a simultaneous document change is preserved.
      const current = load();
      current.media[token] = content;
      save(current);
      return success({ file_token: token });
    }
    if (method === "PATCH" && path === document + "/blocks/batch_update") {
      for (const request of JSON.parse(init.body).requests) {
        const block = state.blocks[request.block_id];
        if (request.update_text_elements) block[keys[block.block_type]] = { elements: request.update_text_elements.elements };
        if (request.replace_image) block.image = { ...request.replace_image };
      }
      state.revision++;
      save(state);
      return success({});
    }
    const download = path.match(/^\/drive\/v1\/medias\/([^/]+)\/download$/);
    if (method === "GET" && download) {
      const data = state.media[decodeURIComponent(download[1])];
      return data ? new Response(Buffer.from(data, "base64"), { headers: { "content-type": "image/png" } })
        : new Response("missing", { status: 404 });
    }
    return Response.json({ code: 404, msg: "fake: " + method + " " + path }, { status: 404 });
  } catch (error) {
    return Response.json({ code: 500, msg: String(error) }, { status: 500 });
  }
};

// Local author console for test fixtures. Each Next process gets its own port.
if (process.argv[2] === "start") {
  const author = createServer(async (request, response) => {
    try {
      response.setHeader("content-type", "application/json");
      if (request.method === "GET" && request.url === "/doc") {
        response.end(JSON.stringify(load().blocks));
        return;
      }
      if (request.method === "POST" && request.url === "/append") {
        let body = "";
        for await (const chunk of request) body += chunk;
        const { parent = docId, index, blocks } = JSON.parse(body);
        const state = load();
        const added = insert(state, parent, index, blocks);
        save(state);
        response.end(JSON.stringify(added.map(block => block.block_id)));
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      response.writeHead(500).end(JSON.stringify({ error: String(error) }));
    }
  });
  author.listen(0, "127.0.0.1", () => {
    writeFileSync(file + ".author", "http://127.0.0.1:" + author.address().port);
  });
  author.unref();
}
