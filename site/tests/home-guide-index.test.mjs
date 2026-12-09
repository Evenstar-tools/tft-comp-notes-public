import assert from "node:assert/strict";
import test from "node:test";
import { unpackPublicPagePayload } from "../lib/public-page-payload.ts";
import { decodeHomeGuideIndex } from "../lib/home-guide-index.ts";
import { packedHomeGuideIndex } from "../server/home-guide-index.ts";

test("the compressed index round-trips the public payload and invalidates with its publication", () => {
  const guide = {
    id: "sample-block-0051",
    title: "四古典乐烬 🎵",
    category: "高费阵容",
    blocks: [
      { id: "intro", type: "text", text: "保留中文、引号「沉醉」与换行\n先做装备。" },
      { id: "level", type: "text", text: "后上九。" }, { id: "obsolete", type: "text", text: "旧条件。" },
    ],
    reroll: { stages: [], advice: {}, added: [], corrected: [] },
    teams: [{ id: "main", notes: "打法", pieces: [{ instanceId: "0", position: 26, stars: 2, unitId: "jhin", items: ["rageblade"] }] }],
  };
  const index = { sections: [guide], heroSections: [], ownerHome: { intro: "已发布的首页短评" } };
  const trends = { ...index, trends: { scope: "测试服", days: [], tracks: [], patches: [], discoveries: [] } };
  const wall = { ...index, overview: { comps: [], tierByBoard: { main: "t0" }, featuresByBoard: {} } };
  const current = { id: "published", revision: 7 };
  const template = { [guide.id]: { blocks: guide.blocks, rerollJson: JSON.stringify(guide.reroll), boards: { main: guide.teams[0] } } };
  const packed = packedHomeGuideIndex(current, () => index, template);
  const [stored] = unpackPublicPagePayload(packed).sections;
  assert.equal(stored.reroll, null);
  assert.equal(stored.teams[0].notes, null);
  assert.equal(stored.teams[0].pieces, null);
  assert.deepEqual(decodeHomeGuideIndex(packed, template), index);
  assert.equal(packedHomeGuideIndex(current, () => assert.fail("same snapshot should reuse its payload"), template), packed);
  assert.deepEqual(decodeHomeGuideIndex(packedHomeGuideIndex(current, () => trends, template, "trends"), template), trends);
  assert.deepEqual(decodeHomeGuideIndex(packedHomeGuideIndex(current, () => wall, template, "tier-wall"), template), wall);
  assert.deepEqual(decodeHomeGuideIndex(packedHomeGuideIndex(current, () => assert.fail("library cache should stay separate"), template), template), index);

  const edited = { ...index, sections: [{ ...guide, title: "新版四古典乐烬",
    blocks: [guide.blocks[1], { ...guide.blocks[0], text: "站主刚更新的同 ID 正文" }, { id: "extra", type: "text", text: "新段落" }],
    reroll: { ...guide.reroll, advice: { main: "新节奏" } },
    teams: [{ id: "main", notes: "", pieces: [] }, { id: "new", notes: "新盘", pieces: guide.teams[0].pieces }],
  }], heroSections: [{ ...guide, id: "constructor", blocks: [] }], ownerHome: { intro: "刚发布的首页短评" } };
  const { reroll, ...guideWithoutReroll } = guide;
  edited.sections.push({ ...guideWithoutReroll, id: "removed-advice" });
  template["removed-advice"] = template[guide.id];
  const next = { ...current, revision: 8 };
  assert.deepEqual(decodeHomeGuideIndex(packedHomeGuideIndex(next, () => edited, template), template), edited);
});
