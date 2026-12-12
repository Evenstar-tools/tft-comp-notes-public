import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const repo = fileURLToPath(new URL("../../", import.meta.url));
function git(...args) {
  return execFileSync("git", ["--no-optional-locks", "-c", "core.quotepath=false", ...args], {
    cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024,
    timeout: 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trimEnd();
}

const supported = new Set(["public-preview", "guide-recorded-at", "guide-reroll-targets",
  "s19-reroll-boards", "guide-placement", "patch-recommendations", "guide-family-map"]);
const object = value => value && typeof value === "object" && !Array.isArray(value);

// Compare stable identity, not array indices. A placement belongs to one board and a specific set of query conditions.
function rowKey(field, row) {
  if (!object(row)) return;
  if (field === "records") {
    const board = row.conditions?.teamId ?? row.roster?.slice().sort().join("+");
    if (board) return [row.sectionId ?? "shared", board, row.conditions?.kind, row.sampleScope, row.sourcePeriod?.patch].join("/");
  }
  if (field === "boardEdits" || field === "entries") return row.sectionId && [row.sectionId, row.teamId].join("/");
  return row.instanceId ?? row.id ?? row.clusterId ?? row.teamId ?? row.sectionId;
}

function keyedRows(field, rows) {
  const out = new Map();
  for (const row of rows) {
    const id = rowKey(field, row);
    if (!id || out.has(String(id))) return;
    out.set(String(id), row);
  }
  return out;
}

export function changedFields(before, after) {
  const changes = new Map();
  function visit(a, b, path) {
    if (isDeepStrictEqual(a, b)) return;
    if (object(a) && object(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) visit(a[key], b[key], [...path, key]);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const left = keyedRows(path.at(-1), a), right = keyedRows(path.at(-1), b);
      if (left && right) {
        for (const id of new Set([...left.keys(), ...right.keys()])) visit(left.get(id), right.get(id), [...path, id]);
        const surviving = [...left.keys()].filter(id => right.has(id));
        const reordered = [...right.keys()].filter(id => left.has(id));
        if (!isDeepStrictEqual(surviving, reordered)) changes.set(JSON.stringify([...path, "@order"]), reordered);
        return;
      }
    }
    // Keep new/deleted objects as atomic edits. They also overlap any changes under that object.
    changes.set(JSON.stringify(path), b);
  }
  visit(before, after, []);
  return changes;
}

export function compareFields(left, right) {
  const conflicts = new Map();
  function collect(first, second) {
    for (const [key, value] of first) {
      const path = JSON.parse(key);
      for (let length = path.length; length >= 0; length--) {
        const prefix = JSON.stringify(path.slice(0, length));
        if (!second.has(prefix)) continue;
        if (prefix === key && isDeepStrictEqual(value, second.get(key))) break;
        const field = path[length - 1] ?? "@file";
        const scope = path.slice(0, Math.max(0, length - 1)).join("/") || "@root";
        if (!conflicts.has(scope)) conflicts.set(scope, new Set());
        conflicts.get(scope).add(field);
        break;
      }
    }
  }
  collect(left, right);
  collect(right, left);
  return [...conflicts].map(([target, fields]) => ({ target, fields: [...fields].sort() }));
}

function snapshot(revision, file) {
  if (!git("ls-tree", "--name-only", revision, "--", file)) return;
  return JSON.parse(git("show", revision + ":" + file).replace(/^\uFEFF/, ""));
}

function compareRefs(a, b) {
  const ancestor = git("merge-base", a.commit, b.commit);
  if (ancestor === a.commit || ancestor === b.commit) return { left: a.ref, right: b.ref, overlap: [] };
  const files = ref => git("diff", "--no-renames", "--name-only", "-z", ancestor, ref, "--").split("\0").filter(Boolean);
  const right = new Set(files(b.commit));
  const overlap = [];
  for (const file of files(a.commit).filter(path => right.has(path))) {
    const name = /^site\/data\/([^/]+)\.json$/.exec(file)?.[1];
    if (!supported.has(name)) {
      overlap.push({ file, status: "inspect" });
      continue;
    }
    const baseline = snapshot(ancestor, file);
    const conflicts = compareFields(changedFields(baseline, snapshot(a.commit, file)),
      changedFields(baseline, snapshot(b.commit, file)));
    overlap.push({ file, status: conflicts.length ? "conflict" : "compatible", conflicts });
  }
  return { left: a.ref, right: b.ref, overlap };
}

function resolveRef(ref) {
  if (!ref || /[\s\0:]/.test(ref) || ref.startsWith("-")) throw new Error("候选引用格式无效");
  const commit = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
  return { ref, commit };
}

function baseline(base, ref) {
  const [behind, ahead] = git("rev-list", "--left-right", "--count", base.commit + "..." + ref.commit).split(/\s+/).map(Number);
  return { ref: ref.ref, ahead, behind, latest: git("log", "-1", "--format=%cI %s", ref.commit) };
}

function review(values) {
  const base = resolveRef(values.base);
  const candidates = [...new Set(values.candidate ?? [])].map(resolveRef);
  const checkouts = (values.checkout ?? []).map(directory => {
    const local = (...args) => git("-C", directory, ...args);
    if (local("rev-parse", "--path-format=absolute", "--git-common-dir") !==
        git("rev-parse", "--path-format=absolute", "--git-common-dir")) throw new Error("检出不属于当前公开工作区：" + directory);
    const ref = { ref: local("branch", "--show-current") || "detached", commit: local("rev-parse", "HEAD") };
    return { directory, ...baseline(base, ref), dirty: Boolean(local("status", "--porcelain", "--untracked-files=normal")) };
  });
  const comparisons = [];
  candidates.forEach((candidate, index) => {
    for (const other of [base, ...candidates.slice(0, index)]) comparisons.push(compareRefs(candidate, other));
  });
  const report = { base: baseline(base, base), checkouts, candidates: candidates.map(ref => baseline(base, ref)), comparisons };
  if (values.remote) {
    if (base.ref !== "origin/main") throw new Error("--remote 仅核对 origin/main");
    const origin = git("remote", "get-url", "origin");
    if (!/^(?:https:\/\/github\.com\/|git@github\.com:)Evenstar-tools\/tft-comp-notes-public(?:\.git)?$/i.test(origin)) {
      throw new Error("origin 未指向公开仓，未查询远端");
    }
    const [live] = git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(/\s+/);
    report.remote = live === base.commit ? "aligned" : "different";
  }
  return report;
}

function print(report) {
  console.log("基线", report.base.ref, report.base.latest, "· GitHub", report.remote ?? "未联网核验");
  for (const row of [...report.checkouts, ...report.candidates]) {
    console.log(row.ref, "· 领先", row.ahead, "落后", row.behind, "·", row.latest,
      row.directory ? (row.dirty ? "· 有未提交内容 " : "· 干净 ") + row.directory : "");
  }
  for (const pair of report.comparisons) {
    console.log(pair.left, "↔", pair.right, pair.overlap.length ? "" : "· 未改同一文件");
    for (const item of pair.overlap) {
      console.log(" ", item.file, { inspect: "需读差异", compatible: "未见同字段差异", conflict: "需对账" }[item.status]);
      for (const row of item.conflicts ?? []) console.log("   ", row.target, "·", row.fields.join("、"));
    }
  }
  console.log("仅比较已提交候选。未提交改动、站主覆盖和草稿另核，不据此判定可合并。");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      base: { type: "string", default: "origin/main" }, candidate: { type: "string", multiple: true },
      checkout: { type: "string", multiple: true }, remote: { type: "boolean" }, json: { type: "boolean" },
    } });
    const result = review(values);
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else print(result);
  } catch (error) {
    console.error("未完成候选对账：" + (error.stderr ? "Git 无法读取所选引用、检出或远端" : error.message));
    process.exitCode = 1;
  }
}
