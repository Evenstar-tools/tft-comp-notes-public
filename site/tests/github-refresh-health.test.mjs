import assert from "node:assert/strict";
import test from "node:test";
import { checkGithubAlerts, formatDotSummary } from "../scripts/check-refresh-alerts.mjs";
import { formatGithubRefreshSlot } from "../scripts/github-refresh-health.mjs";

const repo = "example/data";
const now = Date.parse("2026-12-02T04:00:00Z");
const old = "2026-12-01T01:20:00Z";
const fast = "2026-12-02T01:20:00Z";
const daily = "2026-12-02T02:56:00Z";
const unchanged = "结果：所选模块已采集和核验，本轮快照未变化";

function fixture(runs) {
  const response = records => Response.json(records);
  return async input => {
    const { pathname } = new URL(input);
    if (pathname.endsWith("/issues")) return response([]);
    if (pathname.endsWith("/workflows/data-refresh.yml/runs")) {
      return response({ workflow_runs: runs.map(({ id, started, schedule, title, failure, running, attempt = 1 }) => ({
        id, run_attempt: attempt, created_at: started, event: schedule ? "schedule" : "workflow_dispatch",
        display_title: title ?? "Data refresh", status: running ? "in_progress" : "completed",
        conclusion: running ? null : failure ? "failure" : "success", html_url: `https://github.com/${repo}/actions/runs/${id}`,
      })) });
    }
    const [, resource, id, kind] = /\/actions\/(jobs|runs)\/(\d+)\/(logs|attempts|artifacts)/.exec(pathname) ?? [];
    const data = runs.find(run => run.id === Number(id));
    assert.ok(data, pathname);
    const { schedule, profile, launchOnly, preview, upload, logs = "", finished = data.started, running, failure } = data;
    if (resource === "jobs" && kind === "logs") {
      assert.ok(!preview && !launchOnly, "预览和开服空跑不需读取采集日志");
      if (data.logsUnavailable) return new Response("Unavailable", { status: 403 });
      return new Response(`${finished}   SCHEDULE: ${schedule ?? ""}\n${finished}   PROFILE: ${profile ?? ""}\n${finished} ${logs}`);
    }
    if (kind === "artifacts") {
      return response({ artifacts: data.artifacts ?? [{ name: `data-review-${id}-1`, expired: false, size_in_bytes: 10, created_at: finished }] });
    }
    const plans = { name: "Select refresh plan", conclusion: "success" };
    const previewStep = { name: "Preview conditional refresh", conclusion: preview ? "success" : "skipped", started_at: data.started };
    const collect = { name: "Collect verified data for local review", completed_at: finished,
      conclusion: running ? null : preview ? "skipped" : failure && !upload ? "failure" : "success" };
    const candidate = { name: "Upload data candidate", completed_at: finished, conclusion: upload ? "success" : "skipped" };
    return response({ jobs: [
      { name: "check-launch", conclusion: launchOnly ? "success" : "skipped" },
      { id: Number(id), name: "refresh", conclusion: launchOnly ? "skipped" : "success",
        steps: launchOnly ? [] : [plans, ...(data.clockSlot ? [{ name: "Regular refresh slot " + data.clockSlot, conclusion: "success" }] : []), previewStep, collect, candidate, ...(data.publication ? [
          { name: "Publish verified data through protected main", conclusion: data.publication },
        ] : [])] },
    ] });
  };
}

test("opening preflight and daily previews cannot mask a missing fast slot or a blocked daily slot", async () => {
  const fetcher = fixture([
    { id: 15, started: "2026-12-02T03:37:00Z", schedule: "37 * * * *", launchOnly: true },
    { id: 14, started: "2026-12-02T03:15:00Z", profile: "daily", preview: true },
    { id: 13, started: daily, schedule: "53 2 * * *", profile: "daily", logs: "结果：上游条件待核，本轮未采集" },
    { id: 11, started: old, schedule: "17 1 * * *", profile: "fast", upload: true },
  ]);
  const report = await checkGithubAlerts(repo, fetcher, { now });
  assert.deepEqual(report.refresh.map(slot => [slot.profile, slot.state]), [["fast", "stale"], ["daily", "blocked"]]);
  assert.match(formatDotSummary(report), /快更.*上次结果已旧.*完整日更.*未通过采集校验/);
  assert.equal(report.refresh[0].latestCollection.artifact, "data-review-11-1");
});

test("the current attempt must have its own usable candidate, and verified unchanged is also a result", async () => {
  const report = await checkGithubAlerts(repo, fixture([
    { id: 7, started: fast, schedule: "17 1 * * *", profile: "fast", upload: true, attempt: 2,
      artifacts: [{ name: "data-review-7-1", expired: false, size_in_bytes: 10 }] },
    { id: 8, started: daily, schedule: "53 2 * * *", profile: "daily", logs: unchanged },
  ]), { now });
  assert.deepEqual(report.refresh.map(slot => slot.state), ["missing-artifact", "unchanged"]);
  assert.equal(report.alerts.length, 1);

  const confirmed = await checkGithubAlerts(repo, fixture([
    { id: 7, started: fast, schedule: "17 1 * * *", profile: "fast", upload: true },
    { id: 8, started: daily, schedule: "53 2 * * *", profile: "daily", logs: unchanged },
  ]), { now });
  assert.deepEqual(confirmed.refresh.map(slot => slot.state), ["candidate", "unchanged"]);
  assert.deepEqual(confirmed.alerts, []);
  assert.deepEqual(confirmed.warnings, []);
});

test("publish failure keeps a valid collection and reports a separate release problem", async () => {
  const report = await checkGithubAlerts(repo, fixture([
    { id: 22, started: fast, schedule: "17 1 * * *", profile: "fast", upload: true, failure: true, publication: "failure" },
    { id: 23, started: daily, schedule: "53 2 * * *", profile: "daily", upload: true, publication: "success" },
  ]), { now });
  assert.equal(report.refresh[0].state, "candidate");
  assert.equal(report.refresh[0].scheduledRun.publication, "failed");
  assert.equal(report.refresh[1].scheduledRun.publication, "verified");
  assert.equal(report.alerts.length, 1);
  assert.match(report.alerts[0], /数据发布待处理.*runs\/22/);
});

test("a late completion and a named manual recovery do not make natural scheduling healthy", async () => {
  const report = await checkGithubAlerts(repo, fixture([
    { id: 4, started: "2026-12-02T03:01:00Z", profile: "daily", upload: true,
      title: "Data refresh · daily · 2026-12-02T02:53Z" },
    { id: 3, started: daily, schedule: "53 2 * * *", profile: "daily", failure: true },
    { id: 2, started: fast, schedule: "17 1 * * *", profile: "fast", upload: true, finished: "2026-12-02T01:48:00Z" },
  ]), { now });
  assert.deepEqual(report.refresh.map(slot => slot.state), ["late", "failed"]);
  assert.equal(report.refresh[1].manual.artifact, "data-review-4-1");
  assert.match(report.alerts[1], /运行失败.*最近手动有效采集/);
});

test("a missing run, unavailable evidence and an in-flight run remain explicit", async () => {
  const report = await checkGithubAlerts(repo, fixture([
    { id: 4, started: fast, schedule: "17 1 * * *", profile: "fast", logsUnavailable: true },
    { id: 5, started: daily, schedule: "53 2 * * *", profile: "daily", running: true,
      title: "Data refresh · 53 2 * * * · schedule" },
  ]), { now: Date.parse("2026-12-02T03:15:00Z") });
  assert.deepEqual(report.refresh.map(slot => slot.state), ["missing", "running"]);
  assert.equal(report.alerts.length, 1);
  assert.match(report.warnings[0], /1 条步骤、日志或附件未核实/);
  assert.match(report.warnings[1], /运行中，尚未产出/);
});

test("punctual dispatch by the maintenance clock counts only with its own collection evidence", async () => {
  const slot = "2026-12-02T01:17Z";
  const clock = { id: 21, started: fast, profile: "fast", title: "Data refresh · fast · " + slot, clockSlot: slot };
  const collect = async (run) => (await checkGithubAlerts(repo, fixture([run]), { now })).refresh[0];
  assert.equal((await collect({ ...clock, upload: true })).state, "candidate");
  assert.equal((await collect({ ...clock, upload: true, started: "2026-12-02T01:29:00Z" })).state, "late");
  assert.equal((await collect(clock)).state, "no-result");
});

test("巡检按云定时领取步骤确认原档，忽略已由其他触发完成的迟到运行", async () => {
  const report = await checkGithubAlerts(repo, fixture([
    { id: 24, started: "2026-12-02T03:58:00Z", schedule: "17 1 * * *", profile: "fast",
      title: "Data refresh · 17 1 * * * · schedule", logs: "2026-12-02T01:17Z 该档已由其他触发完成" },
    { id: 25, started: fast, profile: "fast", title: "Data refresh · fast · auto",
      clockSlot: "2026-12-02T01:17Z", upload: true },
    { id: 26, started: daily, profile: "daily", title: "Data refresh · daily · auto", logs: "跳过本次派发" },
  ]), { now });
  assert.equal(report.refresh[0].state, "candidate");
  assert.match(report.refresh[0].scheduledRun.url, /runs\/25$/);
  assert.match(formatGithubRefreshSlot(report.refresh[0]), /云定时派发/);
  assert.equal(report.refresh[1].state, "missing");
  assert.equal(report.refresh[1].manual, null);
});

test("the confirmed ranked launch transition can intentionally hold a regular slot", async () => {
  const current = { seasonId: "s19-live", launchTransition: true, metaTftPatch: { patch: "19.2" },
    build: "6059170", effectiveAt: "2026-12-02T00:00:00Z" };
  const family = { set: "TFTSet19", queue: "RANKED", model: 429 };
  const report = await checkGithubAlerts(repo, fixture([]), { now, current, family });
  assert.deepEqual(report.refresh.map(slot => slot.state), ["launch", "launch"]);
  assert.deepEqual(report.alerts, []);
  assert.ok(report.warnings.every(item => item.includes("正式服开服档优先")));
});
