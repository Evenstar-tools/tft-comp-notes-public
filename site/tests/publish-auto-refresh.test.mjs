import assert from "node:assert/strict";
import test from "node:test";
import { hasSuccessfulRequiredCheck, refreshPrBody } from "../scripts/publish-auto-refresh.mjs";
import { summarizeRefresh } from "../scripts/check-refresh-alerts.mjs";

const head = "candidate-head";
const run = {
  headSha: head,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  url: "https://github.com/Evenstar-tools/tft-comp-notes-public/actions/runs/99",
};
const check = {
  name: "domain-tests",
  status: "COMPLETED",
  conclusion: "SUCCESS",
  detailsUrl: `${run.url}/job/123`,
};
const pull = { headRefOid: head, statusCheckRollup: [check] };

test("auto-refresh requires a successful domain check from the candidate's PR workflow", () => {
  assert.equal(hasSuccessfulRequiredCheck(pull, run, head), true);
  assert.equal(hasSuccessfulRequiredCheck(pull, undefined, head), false);
  assert.equal(hasSuccessfulRequiredCheck(pull, { ...run, event: "workflow_dispatch" }, head), false);
  assert.equal(hasSuccessfulRequiredCheck(pull, { ...run, headSha: "earlier-head" }, head), false);
  assert.equal(hasSuccessfulRequiredCheck({ ...pull, headRefOid: "later-head" }, run, head), false);
  assert.equal(hasSuccessfulRequiredCheck({
    ...pull,
    statusCheckRollup: [{ ...check, detailsUrl: check.detailsUrl.replace("/99/", "/98/") }],
  }, run, head), false);
  assert.equal(hasSuccessfulRequiredCheck({
    ...pull,
    statusCheckRollup: [{ ...check, conclusion: "SKIPPED" }],
  }, run, head), false);
});

test("the published snapshot keeps isolation visible in alerts and the automatic PR without review.json", () => {
  const current = { build: "6072346", label: "19.1b", effectiveAt: "2026-12-03T03:54:11Z",
    metaTftPatch: { patch: "19.1", bPatch: "b" } };
  const entry = { clusterId: "430029", guide: "五海洋三离子男枪", reason: "代表棋盘与主C配装有变",
    roster: ["DA_Aurora19", "DA_Taliyah19"], sourceCarries: ["阿萝拉", "塔莉垭"] };
  const family = { model: 430, rows: [], updatedAt: "2026-12-06T01:00:00Z", isolatedBindings: [entry] };
  const bindings = { model: 430, rows: [{ clusterId: "430029", name: entry.guide, reviewHold: true }] };
  const report = summarizeRefresh({ current, trends: {}, family, bindings });
  assert.equal(report.needsAttention, true);
  assert.equal(report.alerts.length, 1);
  const body = refreshPrBody({ profile: "daily", current, family, bindings, receipt: { modules: ["guide-family-stats", "hero-stats"] } });
  for (const output of [report.alerts[0], body]) {
    assert.match(output, /站主暂缓 1 项，漂移隔离 0\/1/);
    assert.match(output.replaceAll("\\_", "_"), /430029 五海洋三离子男枪 待复核.*代表棋盘与主C配装有变.*DA_Aurora19.*阿萝拉、塔莉垭/);
  }
  assert.match(body, /本轮隔离体系/);
});
