// notes 命令行的中文文本输出：表格按中文双宽对齐，棋盘按 4 排 × 7 格画出。

const wide = /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

export function displayWidth(text) {
  let width = 0;
  for (const char of String(text)) width += wide.test(char) ? 2 : 1;
  return width;
}

export function truncate(text, max) {
  const value = String(text ?? "");
  if (displayWidth(value) <= max) return value;
  let out = "";
  for (const char of value) {
    if (displayWidth(out + char) > max - 1) break;
    out += char;
  }
  return out + "…";
}

function pad(text, width) {
  const value = String(text);
  return value + " ".repeat(Math.max(0, width - displayWidth(value)));
}

/** columns: [[表头, 取值函数, 最大宽度?]] */
export function table(rows, columns) {
  if (!rows.length) return "（无）";
  const cells = rows.map(row => columns.map(([, get, max]) => {
    const value = get(row);
    const text = value === undefined || value === null || value === "" ? "—" : String(value).replace(/\s+/g, " ");
    return max ? truncate(text, max) : text;
  }));
  const widths = columns.map(([title], index) => Math.max(displayWidth(title), ...cells.map(row => displayWidth(row[index]))));
  const line = values => values.map((value, index) => pad(value, widths[index])).join("  ").trimEnd();
  return [line(columns.map(([title]) => title)), line(widths.map(width => "-".repeat(width))), ...cells.map(line)].join("\n");
}

const mean = value => typeof value === "number" ? value.toFixed(2) : "—";
const rate = value => typeof value === "number" ? `${(value * 100).toFixed(1)}%` : "—";
const join = (values, separator = "、") => (values ?? []).filter(Boolean).join(separator);
const time = value => {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date).replaceAll("/", "-") + "（北京）";
};

/** 4 排 × 7 格六边形棋盘：第 1 排是最前排，偶数排向右错半格；名字后的数字是星级。 */
export function boardGrid(pieces, instruments = []) {
  const cellWidth = 12;
  const byPosition = new Map(pieces.map(piece => [piece.position, piece]));
  const marks = new Map(instruments.map(entry => [entry.position, { maracas: "砂槌", rainstick: "雨棍", infernalIdol: "偶像" }[entry.id] ?? "乐器"]));
  const lines = [];
  for (let row = 0; row < 4; row++) {
    const cells = [];
    for (let column = 0; column < 7; column++) {
      const position = row * 7 + column;
      const piece = byPosition.get(position);
      const label = piece ? truncate(piece.name, 8) + (piece.stars > 1 ? String(piece.stars) : "")
        : marks.get(position) ? `[${marks.get(position)}]` : "·";
      cells.push(pad(label, cellWidth));
    }
    const name = ["前排 1", "     2", "     3", "后排 4"][row];
    lines.push(`${name} ${row % 2 ? " ".repeat(cellWidth / 2) : ""}${cells.join("").trimEnd()}`);
  }
  return lines.join("\n");
}

function linkLines(entries) {
  return entries.filter(([, value]) => value).map(([label, value]) => `  ${label}：${value}`).join("\n");
}

// ---------- 各命令的文本输出 ----------

export function formatGuides(result, limit) {
  const rows = result.rows.slice(0, limit);
  const head = result.query ? `「${result.query}」找到 ${result.total} 套攻略` : `共 ${result.total} 套攻略`;
  const body = table(rows, [
    ["攻略", row => row.title, 24],
    ["分档", row => join(row.tiers, "/"), 14],
    ["盘数", row => row.boards],
    ["人口", row => join(row.populations, "/")],
    [result.query ? "命中棋盘" : "主盘", row => row.matchedBoards[0] && (row.matchedBoards[0].name + (row.matchedBoards[0].context ? `（${row.matchedBoards[0].context}）` : "")), 40],
    ["短链", row => row.matchedBoards[0]?.url ?? row.url],
  ]);
  const more = result.total > rows.length ? `\n……还有 ${result.total - rows.length} 套，加 --limit ${result.total} 查看全部` : "";
  return `${head}\n${body}${more}`;
}

export function formatSearch(result) {
  if (!result.groups?.length) return `「${result.query}」没有结果`;
  const out = [`「${result.query}」搜索结果（与网站顶栏搜索一致）`];
  for (const group of result.groups) {
    out.push("", `■ ${group.title}`);
    for (const hit of group.hits) {
      out.push(`- ${hit.name}${hit.detail ? ` · ${hit.detail}` : ""}${hit.category ? ` · ${hit.category}` : ""}  ${hit.url}`);
      const gear = hit.gear;
      if (gear?.holders?.length) out.push(`  实战使用者：${gear.holders.map(row => `${row.name} ${mean(row.mean)}（${row.games} 场）`).join("，")}`);
      if (gear?.examples?.length) out.push(`  实戴阵容：${gear.examples.map(row => `${row.name}${row.category ? `【${row.category}】` : ""}`).join("，")}`);
    }
  }
  return out.join("\n");
}

export function formatGuide(guide) {
  const out = [
    `${guide.title}（${guide.category}）`,
    linkLines([["攻略 ID", guide.sectionId], ["英文短名", guide.guideSlug], ["短链", guide.url], ["数据版本", guide.edition]]),
    "",
    "棋盘：",
    table(guide.boards, [
      ["棋盘", row => row.name, 26],
      ["类型", row => row.kind],
      ["人口", row => row.population],
      ["分档", row => row.tier],
      ["体系", row => join(row.systems, "/")],
      ["棋盘短名", row => row.boardSlug, 22],
      ["棋盘 ID", row => row.teamId],
    ]),
  ];
  if (guide.systems.length) {
    out.push("", "体系数据（攻略页「体系」栏）：", table(guide.systems, [
      ["体系", row => row.title, 22],
      ["来源", row => row.source],
      ["clusterId", row => row.clusterId],
      ["均名", row => mean(row.mean)],
      ["前四", row => rate(row.topFourRate)],
      ["夺冠", row => rate(row.winRate)],
      ["场数", row => row.games],
      ["采样时间", row => time(row.sampledAt)],
    ]));
  }
  out.push("", "看单个棋盘：npm run notes -- board <棋盘短链或棋盘 ID>");
  return out.join("\n");
}

function sampleLines(label, sample) {
  if (!sample) return [`${label}：无`];
  return [
    `${label}：均名 ${mean(sample.mean)} · 前四 ${rate(sample.topFourRate)} · 夺冠 ${rate(sample.winRate)} · ${sample.gamesText} 场（${sample.games}）`,
    sample.sampleScope && `  口径：${sample.sampleScope}`,
    sample.sampleNote && `  说明（sampleNote）：${sample.sampleNote}`,
    sample.observedOn && `  采样：${sample.observedOn}`,
    sample.url && `  MetaTFT：${sample.url}`,
    ...(sample.queryParts ?? []).filter(part => part.excludeUrl).map(part => `  排除查询：${part.excludeUrl}`),
  ].filter(Boolean);
}

export function formatBoardStats(board) {
  const { stats, home } = board;
  const out = [`分档：${stats.tier ?? "—"}`];
  if (stats.systems.length) {
    for (const system of stats.systems) {
      out.push(`体系：${system.title} · ${system.source}${system.clusterId ? ` · clusterId ${system.clusterId}（${system.clusterName}）` : ""}`,
        `  均名 ${mean(system.mean)} · 前四 ${rate(system.topFourRate)} · 夺冠 ${rate(system.winRate)} · ${system.games ?? "—"} 场 · ${system.sampleScope ?? ""}`,
        `  采样时间：${time(system.sampledAt)}`, system.url ? `  链接：${system.url}` : "");
    }
  } else {
    out.push("体系：未绑定当期体系");
  }
  if (stats.core || !stats.systems.some(system => system.clusterId !== undefined)) out.push(...sampleLines("核心样本（无体系聚类时的目录均名）", stats.core));
  out.push(...sampleLines("固定盘", stats.fixed));
  if (stats.promotion) out.push(...sampleLines("上人口核心分层", stats.promotion));
  if (stats.records.length) {
    out.push("", "本盘绑定的全部查询（data/guide-placement.json）：", table(stats.records, [
      ["类型", row => row.kind + (row.systemSample ? "·体系样本" : "") + (row.promotionCore ? "·上人口" : "")],
      ["人口", row => row.population],
      ["均名", row => mean(row.mean)],
      ["场数", row => row.gamesText],
      ["采样", row => row.observedOn],
      ["口径", row => row.sampleScope, 60],
      ["sampleNote", row => row.sampleNote, 40],
    ]));
    for (const record of stats.records) out.push(`  ${record.kind}：${record.url}`);
  }
  if (stats.carries.length) {
    out.push("", "主C配装样本：", table(stats.carries, [
      ["主C", row => `${row.carry}${row.stars}星`], ["装数", row => row.slots], ["主坦", row => row.tank],
      ["场数", row => row.gamesText], ["条件", row => row.scope, 40],
    ]));
  }
  const batches = stats.batches;
  out.push("", `数据批次：体系 ${batches.family.patch}/${batches.family.build}（模型 ${batches.family.model}）更新于 ${time(batches.family.updatedAt)}；` +
    `逐盘 ${batches.placement.patch}/${batches.placement.build} ${batches.placement.window} 采样 ${batches.placement.date}；主C配装更新于 ${time(batches.carries.updatedAt)}`);
  out.push("", home.onHome
    ? `首页推荐：已入榜 · ${home.cards.map(card => `${card.group} 组${card.tier ? ` · ${card.tierSource === "data" ? "数据" : "站主"}评级 ${card.tier}` : ""} · ${card.sample} · 均名 ${card.meanText ?? "—"} · ${card.gamesText ?? "—"} 场`).join("；")}`
    : "首页推荐：未入榜");
  if (home.decision) {
    const decision = home.decision;
    out.push(`  站主推荐记录：${decision.status}${decision.group ? ` · ${decision.group} 组` : ""}${decision.tier ? ` · 评级 ${decision.tier}` : ""}${decision.override ? ` · 手动 ${decision.override}` : ""}`);
    if (decision.note) out.push(`  推荐语：${decision.note}`);
  }
  return out.join("\n");
}

export function formatBoard(board) {
  const out = [
    `${board.guide} · ${board.name}`,
    linkLines([["攻略 ID", board.sectionId], ["棋盘 ID", board.teamId], ["短链", board.url],
      ["类型", `${board.kind} · ${board.population} 人口${board.style ? ` · ${board.style}` : ""}`],
      ["最近修改", board.updatedAt ? `${time(board.updatedAt)}（第 ${board.revision} 版）` : undefined]]),
    "",
    boardGrid(board.pieces, board.instruments),
    "",
    table(board.pieces, [
      ["格", row => row.cell], ["棋子", row => row.name], ["星", row => row.stars], ["分工", row => row.role],
      ["装备", row => join(row.items.map(item => item.name))],
      ["同格替补", row => row.alternate && `${row.alternate.name}${row.alternate.stars}星 ${join(row.alternate.items.map(item => item.name))}`],
    ]),
    "",
    `羁绊：${board.traits.filter(trait => trait.active).map(trait => `${trait.name}${trait.count}`).join(" ")}` +
      (board.traits.some(trait => !trait.active) ? `（未激活：${board.traits.filter(trait => !trait.active).map(trait => `${trait.name}${trait.count}`).join(" ")}）` : ""),
  ];
  if (board.opening) out.push(`打法：${board.opening}`);
  out.push("", "── 数据口径 ──", formatBoardStats(board));
  if (board.otherBoards.length) {
    out.push("", "同攻略其他棋盘：", table(board.otherBoards, [
      ["棋盘", row => row.name, 26], ["人口", row => row.population], ["分档", row => row.tier], ["短链", row => row.url],
    ]));
  }
  return out.join("\n");
}

export function formatStats(result) {
  return result.boards.map(board => `■ ${board.guide} · ${board.name}（${board.population} 人口）\n  ${board.url}\n` +
    formatBoardStats(board).split("\n").map(line => "  " + line).join("\n")).join("\n\n");
}

export function formatHome(home) {
  const out = [`本版推荐（${home.patch.label} · 构建 ${home.patch.build}；体系数据 ${home.familyBatch.patch} 更新于 ${time(home.familyBatch.updatedAt)}）`];
  if (home.previousBuild) out.push("注意：当前批次还没就绪，首页正在用上一版数据。");
  for (const group of home.groups) {
    out.push("", `■ ${group.label}（${group.cards.length} 张）`, table(group.cards, [
      [home.mode === "auto" ? "数据评级" : "站主评级", row => row.tier], ["阵容", row => row.title, 24], ["棋盘", row => row.board, 22], ["均名", row => row.meanText],
      ["场数", row => row.gamesText], ["样本", row => row.sample], ["短链", row => row.url],
    ]));
  }
  return out.join("\n");
}

export function formatChanges(result) {
  if (!result.commits.length) return `${result.since}没有攻略内容改动`;
  const out = [`攻略内容改动（${result.since}，共 ${result.commits.length} 次提交，按 git 历史对比 public-preview.json 与 s19-reroll-boards.json）`];
  for (const commit of result.commits) {
    out.push("", `■ ${commit.date.slice(0, 10)} ${commit.short}${commit.pr ? ` PR #${commit.pr}` : ""} ${commit.subject}`);
    const list = (label, rows, render) => rows.length && out.push(`  ${label}：${rows.map(render).join("；")}`);
    list("新攻略", commit.addedGuides, row => `${row.title}（${row.sectionId}）`);
    list("改正文/分类", commit.changedGuides, row => row.title);
    list("新棋盘", commit.addedBoards, row => `${row.guide ?? row.sectionId} · ${row.board ?? row.teamId}`);
    list("改棋盘", commit.changedBoards, row => `${row.guide ?? row.sectionId} · ${row.board ?? row.teamId}`);
    list("下线攻略", commit.removedGuides, row => row.title);
    list("下线棋盘", commit.removedBoards, row => `${row.guide ?? row.sectionId} · ${row.board ?? row.teamId}`);
    if (![commit.addedGuides, commit.changedGuides, commit.addedBoards, commit.changedBoards, commit.removedGuides, commit.removedBoards].some(rows => rows.length)) {
      out.push("  （只改了快照元数据）");
    }
  }
  return out.join("\n");
}

const alignment = { aligned: "已对齐", pending: "待采集", lagging: "独立批次", error: "错误", unchecked: "待核对" };

export function formatHealth(health, { reviewOnly = false, limit = 30 } = {}) {
  const out = [];
  if (!reviewOnly) {
    out.push(`当前版本：${health.patch.label} · 构建 ${health.patch.build} · ${health.patch.seasonId} · 生效 ${time(health.patch.effectiveAt)}`, "",
      "各模块采样（同 npm run data:status）：", table(health.status.modules, [
        ["模块", row => row.id], ["补丁", row => row.patch], ["构建", row => row.build],
        ["采样时间", row => row.updatedAtUtc8 ? time(row.updatedAtUtc8) : row.sampledAt ? `${row.sampledAt}（仅日期）` : "—"],
        ["记录", row => row.records], ["对齐", row => alignment[row.alignment] ?? row.alignment],
      ]));
    for (const warning of health.status.warnings) out.push(`警告 · ${warning}`);
    for (const error of health.status.errors) out.push(`错误 · ${error}`);
    out.push(`数据门禁（data:verify）：${health.status.exitCode === 0 ? "通过" : `未通过（退出码 ${health.status.exitCode}）`}`, "",
      `提醒（同 npm run data:alerts${health.alerts.online ? "，已查上游与 GitHub" : " 的本地部分；加 --online 查上游与 GitHub"}）：`);
    if (!health.alerts.alerts.length && !health.alerts.warnings.length) out.push("  ○ 正常，无待核对事项");
    for (const alert of health.alerts.alerts) out.push(`  ● ${alert}`);
    for (const warning of health.alerts.warnings) out.push(`  ○ ${warning}`);
    out.push(`  最新样本：${time(health.alerts.latestSample)} · 上游：${health.alerts.upstream}`, "");
  }
  out.push("待复核清单：");
  if (health.alerts.clues.length) {
    out.push("未收录的强势体系：", table(health.alerts.clues, [
      ["clusterId", row => row.id], ["代表棋子", row => row.name, 24], ["均名", row => mean(row.mean)], ["场数", row => row.games], ["原因", row => row.reason],
    ]));
  }
  const familyReview = health.review.familyReview;
  if (familyReview?.items.length) {
    out.push(`体系复核（outputs/family-review/review.json，${time(familyReview.updatedAt)}）：`, table(familyReview.items, [
      ["clusterId", row => row.id], ["攻略", row => row.guide, 24], ["原因", row => row.reason, 40],
    ]));
  } else {
    out.push("体系复核：本机没有 outputs/family-review/review.json（数据采集后才生成）");
  }
  const boards = health.review.boards;
  out.push(`分档为「待复核」的棋盘（${boards.length} 盘${boards.length > limit ? `，先列 ${limit} 盘，加 --limit ${boards.length} 看全部` : ""}）：`, table(boards.slice(0, limit), [
    ["攻略", row => row.guide, 22], ["棋盘", row => row.board, 26], ["短链", row => row.url],
  ]));
  return out.join("\n");
}

export function formatHero(hero) {
  const stats = hero.stats;
  return [
    `${hero.name}（${hero.english}）· ${hero.cost} 费 · ${join(hero.traits, " / ")}`,
    `外号与拼音：${join(hero.aliases, "、")}`,
    hero.abilityName && `技能「${hero.abilityName}」${hero.mana ? `（法力 ${hero.mana}）` : ""}：${hero.ability}`,
    hero.unlock && `解锁：${hero.unlock}`,
    stats ? `战绩：均名 ${mean(stats.mean)} · 前四 ${rate(stats.topFourRate)} · 夺冠 ${rate(stats.winRate)} · ${stats.gamesText} 场${stats.costRank ? ` · 同费第 ${stats.costRank.place}/${stats.costRank.total}` : ""}` +
      `\n  来源：${stats.source}，更新于 ${time(stats.updatedAt)}` : "战绩：暂无",
    "", "常用成装（按场数）：", table(hero.commonItems, [
      ["装备", row => row.item], ["场数", row => row.gamesText], ["均名", row => mean(row.mean)], ["比平均", row => typeof row.placementDelta === "number" ? (row.placementDelta > 0 ? "+" : "") + row.placementDelta.toFixed(2) : "—"],
    ]),
    "", "出现在这些攻略：", table(hero.guides, [
      ["攻略", row => row.title, 24], ["分档", row => join(row.tiers, "/"), 14], ["棋盘", row => row.board, 24], ["角色", row => row.context, 28], ["短链", row => row.url],
    ]),
    "", `图鉴：${hero.url}`,
  ].filter(line => line !== undefined && line !== false).join("\n");
}

export function formatTrait(trait) {
  return [
    `${trait.name}（${trait.id}）· 档位 ${join(trait.thresholds, " / ")}${trait.emblem ? ` · 有${trait.emblem}` : ""}`,
    trait.summary,
    "", "各档效果与战绩：", table(trait.tiers, [
      ["档位", row => row.count], ["均名", row => mean(row.mean)], ["前四", row => rate(row.topFourRate)], ["场数", row => row.gamesText], ["效果", row => row.description],
    ]),
    `  战绩来源：${trait.statsSource}，更新于 ${time(trait.statsUpdatedAt)}`,
    "", `成员：${trait.members.map(unit => `${unit.name}(${unit.cost})`).join(" ")}`,
    ...(trait.memberBonuses?.length ? ["本命加成：", ...trait.memberBonuses.map(bonus => `  ${bonus.unit ?? ""}：${bonus.effect}${bonus.condition ? `（${bonus.condition}）` : ""}`)] : []),
    "", "相关攻略：", table(trait.guides, [["攻略", row => row.title, 24], ["分档", row => join(row.tiers, "/"), 14], ["短链", row => row.url]]),
    "", `羁绊速查：${trait.url}`,
  ].join("\n");
}

export function formatItem(item) {
  return [
    `${item.name}（${item.type}）`,
    item.description,
    item.components.length ? `合成：${join(item.components, " + ")}` : undefined,
    item.sample ? `总样本：${item.sample.gamesText} 场 · ${item.sample.source}\n  ${item.sample.url}` : "总样本：未达展示门槛或暂无",
    "", `实战使用者（按${item.holderOrder === "mean" ? "均名" : "场数"}，与网站同门槛）：`, table(item.holders, [
      ["棋子", row => row.name], ["均名", row => mean(row.mean)], ["场数", row => row.gamesText], ["链接", row => row.url],
    ]),
    ...(item.carries.length ? ["", "主C实战：", table(item.carries, [
      ["棋子", row => row.name], ["均名", row => mean(row.mean)], ["场数", row => row.gamesText], ["说明", row => row.note], ["链接", row => row.url],
    ])] : []),
    "", "实戴这件装备的攻略：", item.guides.length ? table(item.guides, [
      ["棋盘", row => row.name, 26], ["分档", row => row.tier], ["说明", row => row.detail, 20], ["均名", row => mean(row.mean)], ["场数", row => row.games], ["短链", row => row.url],
    ]) : `  ${item.routeNote ?? "（无）"}`,
    "", `装备页：${item.url}`,
  ].filter(line => line !== undefined).join("\n");
}

export function formatAugment(augment) {
  return [
    `${augment.name}（${augment.english}）· ${augment.rarity} · ${join(augment.rounds, " / ")}`,
    augment.effect,
    augment.heroAugment && `英雄强化：${augment.heroAugment.unit}（${augment.heroAugment.role}）` +
      (augment.heroAugment.gear ?? []).map(entry => `\n  ${entry.label}：${join(entry.items)}${entry.note ? `（${entry.note}）` : ""}`).join(""),
    augment.stats ? `评级：${augment.stats.grade ?? "—"}${augment.stats.mean !== undefined ? ` · 均名 ${mean(augment.stats.mean)}` : ""}${augment.stats.topFourRate !== undefined ? ` · 前四 ${rate(augment.stats.topFourRate)}` : ""}` +
      `\n  来源：${augment.stats.source}（${augment.stats.date}）${augment.stats.scope}` : `评级：${augment.statsNote ?? "暂无"}`,
    `海克斯页：${augment.url}`,
  ].filter(Boolean).join("\n");
}
