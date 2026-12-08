import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { featureReviewReason } from "../domain/guide-features.mjs";
import { summarizeRefresh } from "../scripts/check-refresh-alerts.mjs";

test("feature badges and alerts share the exact sample and improvement boundaries", () => {
  const sample = { games: 1000, mean: 4.05, winRate: 0.2, featureLabel: "转", featureOf: { sectionId: "guide", teamId: "board" } };
  assert.equal(featureReviewReason(sample, 4.10), undefined);
  assert.equal(featureReviewReason({ ...sample, mean: 4.051 }, 4.10), "特色条件未加分");
  assert.equal(featureReviewReason({ ...sample, games: 999 }, 4.10), "样本不足");
  assert.equal(featureReviewReason({ ...sample, winRate: 2 }, 4.10), "样本不足");
  const observedOn = "2026-12-07";
  const featureReference = { games: 100, mean: 4.09, placementCounts: [0, 0, 0, 91, 9, 0, 0, 0], observedOn };
  const native = { ...sample, observedOn, featureOf: { ...sample.featureOf, clusterId: "123" }, featureReference };
  assert.equal(featureReviewReason(native, 4.30), "特色条件未加分");
  assert.equal(featureReviewReason({ ...native, mean: 4.04 }, 4.30), undefined);
  for (const invalidReference of [undefined, { ...featureReference, placementCounts: undefined },
    { ...featureReference, games: 0, mean: 7.99, placementCounts: Array(8).fill(0) },
    { ...featureReference, mean: 7.99 }, { ...featureReference, observedOn: "2026-12-03" }]) {
    assert.equal(featureReviewReason({ ...native, featureReference: invalidReference }, 4.30), "体系基准待复核");
  }
  const current = { build: "1", metaTftPatch: { patch: "19.1" } };
  const trends = { batches: [] };
  const family = { rows: [] };
  const system = { systemSample: true, sectionId: "guide", conditions: { teamId: "board" }, mean: 4.10 };
  const alerts = feature => summarizeRefresh({ current, trends, family, placement: { build: "1", records: [system, feature] } }).alerts;
  assert.deepEqual(alerts(sample), []);
  assert.deepEqual(alerts({ ...sample, games: 999 }), ["guide · 转：样本不足"]);
  assert.deepEqual(alerts({ ...sample, mean: 4.051 }), ["guide · 转：特色条件未加分"]);
});

test("feature integrity requires a valid parent and the same extra conditions in every replayed branch", () => {
  const [python, ...flags] = process.platform === "win32" ? ["py", "-3", "-X", "utf8"] : ["python3"];
  const script = `
import copy, importlib.util, json, pathlib, sys
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
sys.path.insert(0, 'scripts')
spec = importlib.util.spec_from_file_location('verifier', 'scripts/verify-data-integrity.py')
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)
read = lambda name: json.loads(pathlib.Path('data', name+'.json').read_bytes())
batch = read('guide-placement')
families = read('guide-family-map')
def check(change=None):
    data = copy.deepcopy(batch)
    a, b = [row for row in data['records'] if 'featureOf' in row]
    if change:
        change(a, b, data)
    errors = []
    verify.check_feature_samples(data, families, errors)
    return errors
def filter_url(url, key):
    s = urlsplit(url)
    pairs = [(k, v) for k, v in parse_qsl(s.query, keep_blank_values=True) if k != key]
    return urlunsplit(s._replace(query=urlencode(pairs)))
assert check() == []
verify.disallow_system_equipment('https://www.metatft.com/explorer?unit=DA_Qiyana19-1_3')
try:
    verify.disallow_system_equipment('https://www.metatft.com/explorer?unit=DA_Qiyana19-1_3_3')
except ValueError as error:
    assert '须放开装备件数' in str(error)
else:
    raise AssertionError('a three-item reroll sample entered system stats')
assert check(lambda a, b, _: b['featureOf'].update(clusterId='nonexistent'))
assert check(lambda a, b, batch: batch['records'].remove(next(r for r in batch['records'] if r.get('systemSample') and r['sectionId'] == a['sectionId'])))
assert check(lambda a, b, _: a.update(url=filter_url(a['url'], 'trait')))
assert check(lambda a, b, _: a['queryParts'].pop())
assert check(lambda a, b, _: a['queryParts'][0].update(url=filter_url(a['queryParts'][0]['url'], 'sf[0][and][0][unit_item_unique]')))
def wrong_system_win_rate(a, b, batch):
    system = next(r for r in batch['records'] if r.get('systemSample') and r['sectionId'] == a['sectionId'])
    system['winRate'] -= 0.05
assert any('winRate 与名次桶' in error for error in check(wrong_system_win_rate))
assert any('topFourRate 与名次桶' in error for error in check(lambda a, b, _: a.update(topFourRate=0.01)))
assert any('winRate 与名次桶' in error for error in check(lambda a, b, _: a.update(winRate=2)))
assert any('原生体系基准：需要' in error for error in check(lambda a, b, _: b['featureReference'].pop('placementCounts')))
assert any('须同日采样' in error for error in check(lambda a, b, _: b['featureReference'].update(observedOn='2026-12-03')))
def empty_baseline(a, b, _, keep_mean=False):
    baseline = b['featureReference']
    baseline.update(placementCounts=[0] * 8, games=0)
    for field in ['topFourRate', 'winRate']:
        baseline.pop(field)
    if keep_mean:
        baseline['mean'] = 7.99
    else:
        baseline.pop('mean')
assert any('空样本不能携带 mean' in error for error in check(lambda a, b, batch: empty_baseline(a, b, batch, True)))
assert check(empty_baseline) == []
def use_uncollectable_filter(a, b, _):
    for row in [a, *a['queryParts']]:
        row['url'] += '&unsupported=1'
assert any('Unrecognised query parameter' in error for error in check(use_uncollectable_filter))
`;
  const result = spawnSync(python, [...flags, "-B", "-c", script], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("an early board's lineup sample cannot hide the approved system and feature for its guide", async () => {
  const { loadSite } = await import("../scripts/notes/site.mjs");
  const { live, mod, season } = await loadSite();
  const section = live.sections.find(row => row.id === "sample-block-0367");
  const boards = mod.documentFlow.sectionTeams(section);
  const first = boards.find(board => board.id.endsWith("0055"));
  assert.ok(first);
  const { guideCorePlacement, guideFeaturesForSystem } = mod.guidePlacement;
  assert.equal(guideCorePlacement(section, [first], first.id)?.systemSample, undefined);
  const system = guideCorePlacement(section, boards, first.id);
  assert.equal(system?.systemSample, true);
  const features = guideFeaturesForSystem({ sectionId: section.id, teamId: system.conditions.teamId }, system.mean, season.id);
  assert.deepEqual(features.map(feature => feature.label), ["有转"]);
});
