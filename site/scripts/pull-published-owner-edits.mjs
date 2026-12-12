import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const productionOrigin = "https://tftnotes.com";

function exportOrigin(input) {
  const url = new URL(input);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.protocol === "http:";
  if (url.href !== url.origin + "/" || (!local && url.origin !== productionOrigin)) {
    throw new Error("导出入口只允许正式域名或本机隔离预览");
  }
  return { origin: url.origin, local };
}

export async function pullPublishedEdits(input, credentials, request = fetch) {
  const { origin, local } = exportOrigin(input);
  const send = (path, options) => request(origin + path, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000), ...options,
  });
  let cookie = credentials.cookie?.trim();
  if (!cookie) {
    const code = credentials.code?.trim();
    if (!code) throw new Error("缺少站主凭据。请通过运行环境配置导出会话或口令。");
    if (local && !credentials.local) throw new Error("本机导出请使用隔离库凭据");
    const login = await send("/api/session?rum_ignore=1", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    cookie = login.headers.get("set-cookie")?.split(";")[0];
    if (!login.ok || !cookie) throw new Error(`站主认证失败（HTTP ${login.status}）`);
  } else if (local && !credentials.local) {
    throw new Error("本机导出请使用隔离库凭据");
  }
  const response = await send("/api/owner/export?rum_ignore=1", { headers: { Cookie: cookie } });
  if (!response.ok) throw new Error(`正式已发布内容导出失败（HTTP ${response.status}）`);
  const data = await response.json();
  if (data?.schemaVersion !== 1 || !data.publicationId || !data.seasonId || !data.build ||
      !Array.isArray(data.boards) || !Array.isArray(data.content?.guides)) {
    throw new Error("站主导出格式错误，保留上次备份");
  }
  return data;
}

// Only report object identifiers and changed fields, never drafts, credentials or text bodies.
export function comparePublishedEdits(previous, current) {
  if (![previous, current].every(data => data?.schemaVersion === 1 && data.publicationId && data.seasonId &&
      data.build && Array.isArray(data.boards) && Array.isArray(data.content?.guides))) {
    throw new Error("对照文件缺少完整站主导出；游客目录只能做局部核对。");
  }
  const changes = [];
  function compare(path, a, b) {
    if (isDeepStrictEqual(a, b)) return;
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) compare(path + "." + key, a[key], b[key]);
    } else changes.push(path);
  }
  function indexed(data) {
    const rows = new Map([["首页", data.content.home]]);
    for (const row of data.boards) rows.set(`棋盘/${row.sectionId}/${row.teamId}`, row);
    for (const row of data.content.guides) rows.set(`攻略/${row.sectionId}`, row.fields);
    for (const row of data.content.guideOverlays ?? []) rows.set(`过渡与解锁/${row.sectionId}`, row);
    for (const row of data.webGuides ?? []) rows.set(`网页攻略/${row.id}`, row);
    for (const row of data.content.announcements ?? []) rows.set(`公告/${row.edition}/${row.announcement}`, row.fields);
    return rows;
  }
  const before = indexed(previous);
  const after = indexed(current);
  for (const key of new Set([...before.keys(), ...after.keys()])) compare(key, before.get(key), after.get(key));
  for (const key of ["seasonId", "build", "publicationId", "ownerRevision"]) compare(key, previous[key], current[key]);
  if (![previous, current].every(data => Number.isSafeInteger(data.ownerRevision))) changes.push("正文修订未确认");
  return changes;
}

async function main() {
  const { values } = parseArgs({ options: {
    origin: { type: "string", default: productionOrigin },
    output: { type: "string" }, compare: { type: "string" },
  } });
  if (!values.output && !values.compare) throw new Error("请用 --output 指定仓库外备份，或用 --compare 复核已有备份");
  if (values.compare && values.output && resolve(values.compare) === resolve(values.output)) throw new Error("请为新备份选择不同的文件。");
  const previous = values.compare && JSON.parse(await readFile(values.compare, "utf8"));
  const { local } = exportOrigin(values.origin);
  const data = await pullPublishedEdits(values.origin, local ? {
    local, code: process.env.TFTNOTES_LOCAL_OWNER_CODE,
  } : {
    cookie: process.env.TFTNOTES_EXPORT_COOKIE, code: process.env.TFTNOTES_PRODUCTION_OWNER_CODE,
  });
  if (values.compare) {
    const changes = comparePublishedEdits(previous, data);
    if (changes.length) {
      console.error("已发布内容或修订发生变化，请重新核对涉及项：" + changes.join("、"));
      process.exitCode = 2;
    } else console.log("棋盘和正文版本与已选备份一致。");
  }
  if (!values.output) return;
  const output = resolve(values.output);
  const temporary = output + "." + process.pid + ".tmp";
  await mkdir(dirname(output), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporary, output);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log(`已保存构建 ${data.build} 的已发布内容。棋盘 ${data.boards.length}，攻略 ${data.content.guides.length}，首页 ${data.content.home ? "有改动" : "无改动"}。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
