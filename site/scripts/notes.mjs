#!/usr/bin/env node
// 云顶之弈阵容笔记 · 命令行查询（只读）。用法：npm run notes -- <命令> [参数] [--json]
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { displayWidth } from "./notes/format.mjs";

export const commands = {
  guides: { usage: "guides [关键词]", summary: "列出攻略；可按名称、外号、拼音、棋子、羁绊、人口过滤" },
  search: { usage: "search <关键词> [--exclude 棋子]", summary: "网站顶栏同款搜索：棋子、羁绊、装备、海克斯、攻略" },
  guide: { usage: "guide <攻略>", summary: "一套攻略的全部棋盘、稳定 ID、短链和体系数据" },
  board: { usage: "board <棋盘> [--team 棋盘]", summary: "单个棋盘：站位图、棋子装备、羁绊、数据口径、首页入榜" },
  stats: { usage: "stats <攻略或棋盘> [--team 棋盘]", summary: "数据口径：体系 clusterId、核心样本、固定盘、MetaTFT 链接、sampleNote、均名场数" },
  home: { usage: "home", summary: "首页「本版推荐」实际入选的卡片、评级和样本" },
  changes: { usage: "changes [--days 7] [--since 2026-12-01]", summary: "最近新增或改动的攻略和棋盘（按 git 历史）" },
  health: { usage: "health [--online]", summary: "当前补丁构建、各模块采样时间、数据提醒和待复核清单" },
  review: { usage: "review", summary: "只看待复核清单" },
  hero: { usage: "hero <英雄>", summary: "英雄技能、羁绊、战绩、常用装备和相关攻略" },
  trait: { usage: "trait <羁绊>", summary: "羁绊各档效果、战绩、成员和相关攻略" },
  item: { usage: "item <装备或纹章>", summary: "装备、神器、光明装、纹章的效果、合成和实战使用者" },
  augment: { usage: "augment <海克斯>", summary: "海克斯（含英雄强化）效果和评级" },
};

export function helpText() {
  const width = Math.max(...Object.values(commands).map(command => displayWidth(command.usage)));
  return [
    "云顶之弈阵容笔记 · 命令行查询（只读，不改任何数据）",
    "",
    "用法：npm run notes -- <命令> [参数] [--json]",
    "",
    ...Object.values(commands).map(command => `  ${command.usage}${" ".repeat(width - displayWidth(command.usage))}  ${command.summary}`),
    "",
    "通用选项：",
    "  --json        输出 JSON，给脚本使用",
    "  --limit N     列表最多显示 N 行（默认 30）",
    "",
    "攻略和棋盘可以写：攻略 ID、英文短名（ocean-graves）、短链（ocean-graves?team=lv8 或完整网址）、棋盘 ID，或直接写名字外号。",
    "详细说明见 site/docs/命令行查询工具.md",
  ].join("\n");
}

class UsageError extends Error {}

export async function runNotes(argv, { write = text => process.stdout.write(text + "\n") } = {}) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      json: { type: "boolean" }, limit: { type: "string" }, team: { type: "string" }, exclude: { type: "string" },
      days: { type: "string" }, since: { type: "string" }, online: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  const [name, ...rest] = positionals;
  if (!name || values.help || name === "help") {
    write(helpText());
    return 0;
  }
  if (!Object.hasOwn(commands, name)) throw new UsageError(`不认识的命令「${name}」。运行 npm run notes -- help 查看全部命令`);
  const text = rest.join(" ").trim();
  const limit = values.limit === undefined ? 30 : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError("--limit 需要正整数");
  const needs = ["search", "guide", "board", "stats", "hero", "trait", "item", "augment"];
  if (needs.includes(name) && !text) throw new UsageError(`缺少参数。用法：npm run notes -- ${commands[name].usage}`);

  const [{ loadSite }, queries, format] = await Promise.all([
    import("./notes/site.mjs"), import("./notes/queries.mjs"), import("./notes/format.mjs"),
  ]);
  const site = await loadSite();
  const notFound = what => { throw new NotFoundError(`没找到${what}「${text}」。可以先用 npm run notes -- search ${text} 搜一下`); };
  let result;
  let render;
  switch (name) {
    case "guides":
      result = queries.findGuides(site, text);
      render = () => format.formatGuides(result, limit);
      break;
    case "search":
      result = await queries.siteSearch(site, text, values.exclude);
      render = () => format.formatSearch(result);
      break;
    case "guide":
      result = queries.guideDetail(site, text) ?? notFound("攻略");
      render = () => format.formatGuide(result);
      break;
    case "board":
      result = await queries.boardDetail(site, text, values.team) ?? notFound("棋盘");
      render = () => format.formatBoard(result);
      break;
    case "stats":
      result = await queries.boardStats(site, text, values.team) ?? notFound("攻略或棋盘");
      render = () => format.formatStats(result);
      break;
    case "home":
      result = await queries.homeRecommendations(site);
      render = () => format.formatHome(result);
      break;
    case "changes": {
      const days = values.days === undefined ? 7 : Number(values.days);
      if (!Number.isFinite(days) || days <= 0) throw new UsageError("--days 需要正数");
      result = queries.recentChanges(site, { days, since: values.since });
      render = () => format.formatChanges(result);
      break;
    }
    case "health":
    case "review":
      result = await queries.dataHealth(site, { online: values.online });
      if (name === "review") result = { patch: result.patch, alerts: { clues: result.alerts.clues }, review: result.review };
      render = () => format.formatHealth(result, { reviewOnly: name === "review", limit });
      break;
    case "hero":
      result = await queries.heroInfo(site, text) ?? notFound("英雄");
      render = () => format.formatHero(result);
      break;
    case "trait":
      result = await queries.traitInfo(site, text) ?? notFound("羁绊");
      render = () => format.formatTrait(result);
      break;
    case "item":
      result = await queries.itemInfo(site, text) ?? notFound("装备");
      render = () => format.formatItem(result);
      break;
    case "augment":
      result = queries.augmentInfo(site, text) ?? notFound("海克斯");
      render = () => format.formatAugment(result);
      break;
  }
  write(values.json ? JSON.stringify(result, null, 2) : render());
  return 0;
}

class NotFoundError extends Error {}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runNotes(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    const known = error instanceof UsageError || error instanceof NotFoundError || error?.code?.startsWith?.("ERR_PARSE_ARGS");
    console.error(known ? error.message : error?.stack ?? String(error));
    process.exitCode = error instanceof NotFoundError ? 3 : known ? 2 : 1;
  });
}
