import { regularSchedules, selectDataRefreshPlan } from "./select-data-refresh-plan.mjs";

const minute = 60_000;
const day = 24 * 60 * minute;
const grace = { fast: 30, daily: 54 };
const profiles = { fast: "快更", daily: "完整日更" };
const verified = new Set(["candidate", "unchanged"]);
const time = value => Date.parse(value) || 0;

function scheduledSlots(now, current, family) {
  const midnight = now - now % day;
  const latest = new Map();
  for (const [cron, profile] of regularSchedules) {
    const [atMinute, atHour] = cron.split(" ").map(Number);
    const today = midnight + (atHour * 60 + atMinute) * minute;
    const due = today > now ? today - day : today;
    if (due > (latest.get(profile)?.due ?? 0)) {
      latest.set(profile, { cron, profile, due, deadline: due + grace[profile] * minute });
    }
  }
  return [...latest.values()].map(slot => {
    if (!current?.launchTransition || !family || slot.due < time(current.effectiveAt)) return slot;
    const plan = selectDataRefreshPlan({ dispatchProfile: slot.profile, regularSlot: true, current, family, now: slot.due });
    return plan.profile || plan.fallback?.profile ? slot : { ...slot, launchReason: plan.reason ?? "正式服开服档优先" };
  });
}

function runTitle(run) {
  const title = /^Data refresh · (.+) · (.+)$/.exec(run.display_title ?? "");
  if (run.event === "schedule" && title?.[2] === "schedule") return { schedule: title[1] };
  if (run.event === "workflow_dispatch" && title) {
    const value = title[2];
    return { profile: title[1], preview: value === "preview", auto: value === "auto",
      slot: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00(?:\.000)?)?Z$/.test(value) ? time(value) : 0 };
  }
  return {};
}

function logEnv(logs, name) {
  return new RegExp(`^\\S+ +${name}:[ \\t]*([^\\r\\n]*)`, "m").exec(logs)?.[1].trim();
}

async function inspectRun(run, read) {
  const title = runTitle(run);
  if (title.preview || title.profile === "launch" || (title.schedule && !regularSchedules.has(title.schedule))) return;
  const path = `/runs/${run.id}`;
  const { jobs } = await read(`${path}/attempts/${run.run_attempt}/jobs?per_page=100`);
  if (!Array.isArray(jobs)) throw new Error("运行步骤结构异常");
  if (jobs.some(job => job.name === "check-launch" && job.conclusion !== "skipped")) return;
  const job = jobs.find(job => job.name === "refresh");
  const steps = job?.steps ?? [];
  const step = name => steps.find(entry => entry.name === name);
  const preview = step("Preview conditional refresh");
  if (preview?.conclusion === "success" || (preview?.started_at && preview.conclusion !== "skipped")) return;
  const collect = step("Collect verified data for local review");
  const upload = step("Upload data candidate");
  const publish = step("Publish verified data through protected main");
  const marker = title.auto ? steps.find(entry => /^Regular refresh slot \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(entry.name)) :
    title.slot && step(`Regular refresh slot ${new Date(title.slot).toISOString().slice(0, 16)}Z`);
  const slot = title.auto ? time(marker?.name.slice("Regular refresh slot ".length)) : title.slot;
  if (title.auto && !slot && run.conclusion === "success") return;
  if (steps.some(entry => /^Verified launch data /.test(entry.name))) return;
  if (run.event === "schedule" && collect?.conclusion !== "success") return;

  const receipt = marker?.conclusion === "success" && collect?.conclusion === "success" &&
    step("记录常规档有效回执")?.conclusion === "success";
  // Historical or failed runs may only have details in their job logs.
  const logs = !receipt && run.status === "completed" && job?.id && job.conclusion !== "skipped"
    ? await read(`/jobs/${job.id}/logs`, "text") : "";
  if (logs.includes("已派采，同一档仅执行一次") || logs.includes("该档已由其他触发完成")) return;
  if (logs.includes("采集未完成的开服档")) return;
  const schedule = logEnv(logs, "SCHEDULE") || title.schedule;
  const planProfile = logEnv(logs, "PROFILE") || logEnv(logs, "DISPATCH_PROFILE");
  const profile = run.event === "schedule" ? regularSchedules.get(schedule) : planProfile || title.profile;
  if (!profile && !schedule && run.conclusion !== "success") throw new Error("旧格式运行没有可核实的档位");
  if ((!Object.hasOwn(profiles, profile) && profile !== "all") || (planProfile && profile !== planProfile)) return;

  const clock = Boolean(slot && (run.status !== "completed" || marker?.conclusion === "success"));
  const evidence = { profile, schedule,
    ...(profile === "all" && { archive: step("手工全量归档")?.conclusion === "success" }),
    event: run.event, slot, clock, auto: title.auto, createdAt: time(run.created_at),
    startedAt: time(job?.started_at) || time(run.run_started_at) || time(run.created_at),
    finishedAt: time(upload?.completed_at) || time(collect?.completed_at) || time(run.updated_at), url: run.html_url };
  if (run.status !== "completed") return { ...evidence, state: "running" };
  if (run.conclusion !== "success" && upload?.conclusion !== "success") {
    const reason = /Error: (已绑定体系未对齐（[^\r\n]{1,150}）)/.exec(logs)?.[1] ??
      /丢档：已错过 [^\r\n]{1,100}/.exec(logs)?.[0];
    return { ...evidence, state: "failed", reason: reason ?? run.conclusion };
  }
  if (collect?.conclusion !== "success") return { ...evidence, state: "no-result" };
  if (upload?.conclusion === "success") {
    const { artifacts } = await read(`${path}/artifacts?per_page=100`);
    if (!Array.isArray(artifacts)) throw new Error("候选附件结构异常");
    const candidate = artifacts.find(artifact => artifact.name === `data-review-${run.id}-${run.run_attempt}` &&
      artifact.expired === false && artifact.size_in_bytes > 0);
    return candidate ? { ...evidence, finishedAt: time(candidate.created_at) || evidence.finishedAt,
      state: "candidate", artifact: candidate.name,
      publication: publish?.conclusion === "success" ?
        step("后继批次已覆盖")?.conclusion === "success" ? "superseded" : "verified" : publish ? "failed" : undefined } : { ...evidence, state: "missing-artifact" };
  }
  if (receipt || logs.includes("结果：所选模块已采集和核验，本轮快照未变化")) return { ...evidence, state: "unchanged" };
  if (/结果：[^\r\n]*(?:上游条件待核，本轮未采集|本轮保留生产批次)/.test(logs)) {
    const upstream = /上游补丁或构建待复核（([\d.]+[a-z]? \/ \d+，站内 [\d.]+[a-z]? \/ \d+)）/.exec(logs)?.[1];
    return { ...evidence, state: "blocked", reason: upstream };
  }
  return { ...evidence, state: "no-result" };
}

function summarizeSlot(slot, evidence, now) {
  const runs = evidence.filter(item => item.profile === slot.profile);
  const timed = runs.filter(item => item.event === "workflow_dispatch" && item.clock && item.slot === slot.due && item.createdAt >= slot.due)
    .sort((a, b) => b.createdAt - a.createdAt);
  const current = timed[0];
  const onTime = timed.find(item => verified.has(item.state) && item.startedAt < slot.due + 5 * minute &&
    item.finishedAt >= slot.due && item.finishedAt <= slot.deadline);
  const late = timed.find(item => verified.has(item.state));
  const collected = runs.filter(item => verified.has(item.state)).sort((a, b) => b.finishedAt - a.finishedAt)[0] ?? null;
  const manual = runs.filter(item => item.event === "workflow_dispatch" && !item.clock &&
    (item.slot === slot.due || (!item.slot && item.createdAt >= slot.due)))
    .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  const chosen = onTime ?? late ?? current ?? null;
  const awaiting = now < slot.deadline;
  const absent = slot.launchReason ? "launch" : awaiting ? "awaiting" : collected && collected.finishedAt < slot.due ? "stale" : "missing";
  return { ...slot, state: onTime?.state ?? (late ? "late" : current?.state ?? absent),
    scheduledRun: chosen, manual, latestCollection: collected };
}

const stamp = value => new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const descriptions = { candidate: "候选已上传", unchanged: "核验完成，快照无变化", late: "迟到后产出",
  failed: "运行失败", blocked: "未通过采集校验", "no-result": "无有效采集回执", "missing-artifact": "候选附件不可用",
  running: "运行中，尚未产出", awaiting: "等待本档结果", stale: "本档未见有效采集，上次结果已旧",
  missing: "本档缺少定时采集", launch: "按开服流程调度" };

export function formatGithubRefreshSlot(slot) {
  const trace = slot.scheduledRun;
  const outcome = trace?.publication === "superseded" ? "后继批次已覆盖" : trace?.publication === "verified" ? "正式站已回读" :
    trace?.publication === "failed" ? "采集已出包，发布待处理" : descriptions[slot.state];
  const last = slot.latestCollection;
  const manual = slot.manual;
  const trigger = trace?.auto ? "云定时派发" : "维护机派发";
  return `${profiles[slot.profile]} ${stamp(slot.due)} · ${outcome}` +
    (trace ? `（${trigger} · 启动 ${stamp(trace.startedAt)} · ${trace.reason ? `${trace.reason} · ` : ""}${trace.url}）` : "") +
    (slot.state === "late" ? `；产出于 ${stamp(trace.finishedAt)}` : "") +
    (slot.state === "launch" ? `（${slot.launchReason}）` : "") +
    (manual && manual.url !== last?.url ? `；另有${manual.slot ? "同档" : "同配置"}派发 ${descriptions[manual.state]}（${manual.url}）` : "") +
    (last && last.url !== trace?.url ? `；最近${last.event === "workflow_dispatch" && !last.clock ? "手动" : ""}有效采集 ${stamp(last.finishedAt)}（${last.url}）` : "");
}

export async function githubRefreshHealth(read, { now = Date.now(), current, family } = {}) {
  const slots = scheduledSlots(now, current, family);
  const created = new Date(Math.min(...slots.map(slot => slot.due)) - day).toISOString();
  const query = new URLSearchParams({ branch: "main", created: `>=${created}`, per_page: "100" });
  const listing = await read(`/workflows/data-refresh.yml/runs?${query}`);
  if (!Array.isArray(listing?.workflow_runs)) throw new Error("运行列表结构异常");
  const runs = listing.workflow_runs.filter(run => ["schedule", "workflow_dispatch"].includes(run.event));
  const warnings = [];
  if (listing.total_count > listing.workflow_runs.length) warnings.push("GitHub 运行窗口超过 100 条，旧记录未完全核实");
  const evidence = [];
  const unavailable = [];
  for (let offset = 0; offset < runs.length; offset += 6) {
    const group = runs.slice(offset, offset + 6);
    const results = await Promise.allSettled(group.map(run => inspectRun(run, read)));
    for (const [i, result] of results.entries()) {
      if (result.status === "fulfilled") {
        if (result.value) evidence.push(result.value);
      } else {
        unavailable.push(group[i].html_url);
      }
    }
  }
  if (unavailable.length) warnings.push(`GitHub 有 ${unavailable.length} 条步骤、日志或附件未核实（${unavailable[0]}）`);
  const refresh = slots.map(slot => summarizeSlot(slot, evidence, now));
  const alerts = [];
  for (const slot of refresh) {
    const failedPublish = [slot.scheduledRun, slot.manual].find(entry => entry?.publication === "failed");
    if (failedPublish) alerts.push(`已生成回执，数据发布待处理（${failedPublish.url}）`);
    if (verified.has(slot.state)) continue;
    const line = formatGithubRefreshSlot(slot);
    if (["awaiting", "launch"].includes(slot.state) || (slot.state === "running" && now < slot.deadline)) warnings.push(line);
    else alerts.push(line);
  }
  const fullRuns = evidence.filter(item => item.profile === "all").map(item => {
    const status = item.publication === "verified" ? "正式站已回读" : item.publication === "superseded" ? "后继批次已覆盖" :
      item.publication === "failed" ? "发布或回读待处理" : descriptions[item.state];
    const summary = `手工全量 · ${item.archive ? "选择归档" : "未选归档"} · ${status}（${item.url}）`;
    if (item.publication === "failed" || (!verified.has(item.state) && item.state !== "running")) alerts.push(summary);
    return { ...item, summary };
  });
  return { alerts, warnings, refresh, fullRuns };
}
