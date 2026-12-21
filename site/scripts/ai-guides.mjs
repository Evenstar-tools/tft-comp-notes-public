// Build-only. Select individual fields from the same public boards and placement
// lookup used by the site. No D1, credentials, draft fields or live requests.
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { build } from "esbuild";

const origin = "https://tftnotes.com";

// Node's type stripping does not load the JSX placement component. Bundle its
// existing selector once, outside the deployed asset and Worker directories.
async function selectors() {
  const file = resolve(".home-guides/ai-read-" + process.pid + ".mjs");
  await build({
    stdin: { resolveDir: process.cwd(), contents: [
      'export { teamPlacement } from "./components/GuidePlacement.tsx";',
      'export { placementEvidenceKind } from "./domain/guide-placement.ts";',
      'export { boardInstruments } from "./domain/board-instruments.ts";',
      'export { boardPopulation } from "./domain/team.ts";',
    ].join("\n") },
    platform: "node", format: "esm", packages: "external", bundle: true, jsx: "automatic", outfile: file,
  });
  try { return await import(pathToFileURL(file).href); }
  finally { await unlink(file); }
}

export async function exportAiGuides(client, { pub, boards, meta }, season) {
  const { teamPlacement, placementEvidenceKind, boardInstruments, boardPopulation } = await selectors();
  const { seasonId, label, build: version, tierFilter } = meta.patch;
  const stats = JSON.parse(await readFile("data/guide-placement.json", "utf8"));
  const units = new Map(season.units.map(u => [u.id, u.name]));
  const items = new Map(season.items.map(i => [i.id, i.name]));
  const sections = new Map(pub.sections.map(s => [s.id, s]));
  const guides = new Map();
  function loadout(piece) {
    const { unitId, stars } = piece;
    if (!units.has(unitId) || piece.items.some(id => !items.has(id))) throw Error("Unknown public loadout");
    return { unitId, name: units.get(unitId), stars,
      items: piece.items.map(id => ({ id, name: items.get(id) })) };
  }
  function cell(position) {
    if (!Number.isInteger(position) || position < 0 || position >= 28) throw Error("Invalid board position");
    return { row: Math.floor(position / 7) + 1, column: position % 7 + 1 };
  }
  const current = stats.build === version && stats.sampleStatus !== "pending";
  for (const board of boards.values()) {
    const { section, id, team, title, name, primary, href } = board;
    const source = sections.get(section);
    if (!source || !/^\/guides\/[a-z0-9-]+\?team=[a-z0-9-]+$/.test(href)) throw Error("Invalid public board link");
    if (!guides.has(section)) guides.set(section, { id: section, title, boards: [] });
    const sample = current && teamPlacement(team, source, undefined, { includeEmpty: true });
    const placement = sample && !sample.sourcePeriod ? {
      kind: placementEvidenceKind(sample), scope: sample.sampleScope ?? sample.sampleLabel ?? null,
      games: sample.games, mean: sample.mean ?? null, observedOn: sample.date ?? null,
      window: sample.window, patch: sample.patch,
    } : null;
    const instruments = boardInstruments(team.pieces, season, team.instrumentPositions);
    guides.get(section).boards.push({
      id, name, primary, url: origin + href, updatedAt: team.updatedAt, population: boardPopulation(team),
      pieces: team.pieces.map(piece => ({
        ...cell(piece.position), ...loadout(piece),
        ...(piece.alternate && { alternate: loadout(piece.alternate) }),
      })),
      instruments: Array.from(instruments, ([position, instrument]) =>
        ({ ...cell(position), id: instrument.id, name: instrument.name })),
      flexSlots: (team.flexSlots ?? []).map(slot => ({ ...cell(slot.position), label: slot.label })),
      placement,
    });
  }
  if (!guides.size || [...guides.values()].some(g => g.boards.filter(b => b.primary).length !== 1))
    throw Error("Each public guide must have one main board");
  const data = {
    schemaVersion: 1, snapshotAt: new Date().toISOString(), seasonId, patch: label, build: version,
    ranked: { source: "MetaTFT", queue: stats.queue, tiers: tierFilter,
      lastFullUpdate: current ? stats.fullUpdatedAt ?? null : null },
    notice: "公开构建快照。即时修订见各盘 url。站位从上到下、从左到右，行列从 1 起算。战绩缺失与样本为零含义不同。",
    guideCount: guides.size, boardCount: boards.size, guides: [...guides.values()],
  };
  const guide = [
    "# 云顶笔记 | TFT Notes",
    "",
    "> 公开构建快照，适合批量查阅阵容与变阵。站主在构建后的即时修订请以各盘原页为准。",
    "",
    "## 公开数据",
    "",
    "- [攻略与棋盘 JSON](" + origin + "/ai/guides.json)（" + label + "，构建 " + version + "，" + data.guideCount + " 篇，" + data.boardCount + " 盘）",
    "- [最新攻略与即时修订](" + origin + "/)",
    "",
    "快照生成于 " + data.snapshotAt + "。战绩最近全量更新时间为 " + (data.ranked.lastFullUpdate ?? "暂无") + "，具体采样日见 observedOn。",
    "批量读取请优先下载一次 JSON，保存 ETag 并用 If-None-Match 复核，未变时复用已有数据。无需遍历装备页或逐盘调用动态接口。",
    "引用时请附上对应棋盘的 url、补丁与采样日。相同补丁可能有多个快照。",
    "",
    "## 字段说明",
    "",
    "- guides 按稳定攻略 id 分组。boards 内 primary 表示主盘，其他为变阵或过渡盘。updatedAt 是底稿棋盘记录时间。",
    "- pieces 包含英雄、星级、装备和同格替换 alternate。row 为自上向下 1–4 排，column 为自左向右 1–7 列。instruments 为乐器，flexSlots 为可选格。",
    "- placement 按原页取样。fixed 为固定名单，core 为核心条件，lineup 为共现，augment 为强化条件。具体限制见 scope，时间窗见 window。",
    "- games 是样本局数，mean 是平均名次。placement 为 null 表示没有匹配的当期统计，games 为 0 表示查到零局，mean 为 null 表示未展示均名。请勿把不同口径直接混算。",
    "",
  ].join("\n");
  await mkdir(client + "/ai", { recursive: true });
  await writeFile(client + "/ai/guides.json", JSON.stringify(data), "utf8");
  await writeFile(client + "/llms.txt", guide, "utf8");
  console.log("Static guide snapshot:", data.guideCount, "guides,", data.boardCount, "boards");
}
