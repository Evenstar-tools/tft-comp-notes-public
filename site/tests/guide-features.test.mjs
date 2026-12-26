import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { featureReviewReason } from "../domain/guide-features.mjs";
import { summarizeRefresh } from "../scripts/check-refresh-alerts.mjs";
import featureFixture from "./fixtures/partitioned-feature-core-sample.json" with { type: "json" };

test("feature badges and alerts share the exact sample and improvement boundaries", () => {
  const sample = { games: 1000, mean: 4.05, winRate: 0.2, feature: { kind: "emblem", name: "K/DA转", holder: "seraphine" },
    featureOf: { sectionId: "guide", teamId: "board" } };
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
  assert.deepEqual(alerts({ ...sample, games: 999 }), ["guide · K/DA转：样本不足"]);
  assert.deepEqual(alerts({ ...sample, mean: 4.051 }), ["guide · K/DA转：特色条件未加分"]);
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
# Keep exercising the archived star-partition checks after the live sample was widened.
fixture = json.loads(pathlib.Path('tests', 'fixtures', 'partitioned-feature-core-sample.json').read_bytes())
for key, recorded in fixture.items():
    current = next(row for row in batch['records'] if row.get('sectionId') == recorded['sectionId']
                   and row.get('conditions', {}).get('teamId') == recorded['conditions']['teamId']
                   and not row.get('sourcePeriod')
                   and (row.get('systemSample') if key == 'core' else row.get('detailOnly') and row.get('conditions', {}).get('units') == [{'unitId':'seraphine','items':3,'itemIds':['emblem-k-da']}]))
    batch['records'][batch['records'].index(current)] = recorded
families = read('guide-family-map')
def check(change=None):
    data = copy.deepcopy(batch)
    by_holder = {row['feature']['holder']: row for row in data['records'] if row.get('featureOf') and row['feature'].get('holder')}
    a, b = by_holder['seraphine'], by_holder['amumu']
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
assert any('类型或名称' in error for error in check(lambda a, b, _: a['feature'].update(name='有转')))
assert any('指定棋子本人' in error for error in check(lambda a, b, _: b['feature'].update(holder='malzahar')))
assert any('装备特色须指定' in error for error in check(lambda a, b, _: a['feature'].pop('holder')))
assert any('类型或名称' in error for error in check(lambda a, b, _: a['feature'].update(kind='radiant')))
assert any('结构化条件' in error for error in check(lambda a, b, _: a.update(featureLabel='旧标签')))
catalog, holders = verify.feature_catalog([])
base = 'https://www.metatft.com/explorer?tab=units&set=TFTSet19&queue=1100&patch=19.1&b_patch=b&days=30'
for kind, name, holder, item in [('radiant', '光蓝霸服', 'ezreal', 'DA_BlueBuffRadiant'),
                                ('artifact', '秘银黎明', 'senna', 'DA_Artifact_SilvermereDawn')]:
    unit = holders[holder] + '-1'
    sample = base + '&unit=' + unit
    pair = ('sf[0][and][0][unit_item_unique]', unit+'&'+item+'-1')
    query = sample + '&' + urlencode([pair])
    verify.check_feature_condition(dict(kind=kind,name=name,holder=holder), query,
        verify.feature_query_delta(sample,query)[0], catalog, holders)
    try:
        verify.check_feature_condition(dict(kind=kind,name=name,holder=holder), query, {}, catalog, holders)
    except ValueError as error:
        assert '指定棋子本人' in str(error)
    else:
        raise AssertionError('an item name was accepted without the matching added filter')
augment = dict(kind='augment', name='高级贷款')
augment_url = base + '&augment=DA_AdvancedLoan'
verify.check_feature_condition(augment, augment_url, verify.feature_query_delta(base,augment_url)[0], catalog, holders)
assert ('augment','DA_AdvancedLoan') in verify.explorer_request(augment_url,'TFTSet19')[1]
for candidate, query, message in [(dict(augment, holder='amumu'), augment_url, '海克斯特色须省略携带者'),
        (augment, base+'&augment=DA_AdvancedLoanPlus', '新增对应海克斯')]:
    try:
        verify.check_feature_condition(candidate, query, verify.feature_query_delta(base,query)[0], catalog, holders)
    except ValueError as error:
        assert message in str(error)
    else:
        raise AssertionError('an invalid augment feature was accepted')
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

test("an early board's lineup sample cannot hide the approved system and feature for its guide", async t => {
  const { loadSite, readSiteJson } = await import("../scripts/notes/site.mjs");
  const { installSiteLoader, siteRoot } = await import("../scripts/notes/site-loader.mjs");
  const { sectionId, conditions: { teamId } } = featureFixture.core;
  const firstId = "00000000-0000-4000-8000-000000000055";
  const preview = readSiteJson("data/public-preview.json");
  const roster = preview.sections.find(row => row.id === sectionId).teams.find(team => team.id === firstId)
    .pieces.map(piece => piece.unitId);
  const placementPath = "data/guide-placement.json";
  const batch = readSiteJson(placementPath);
  const core = batch.records.find(row => !row.sourcePeriod && row.sectionId === sectionId &&
    row.conditions?.teamId === teamId && row.systemSample);
  // The live emblem is now a route condition. Exercise optional bonuses with the archived pair.
  const feature = { ...featureFixture.feature, observedOn: core.observedOn };
  assert.ok(core && feature);

  // Keep the current query scope and use verified counts that clear the feature threshold.
  const withSample = (row, { games, mean, topFourRate, winRate, placementCounts }) =>
    ({ ...row, games, mean, topFourRate, winRate, placementCounts });
  const lineup = { sectionId, population: roster.length, roster, conditions: { kind: "full", teamId: firstId },
    games: 1200, mean: 4.7, url: core.url };
  const source = JSON.stringify({ ...batch, records: [lineup, withSample(core, featureFixture.core),
    withSample(feature, featureFixture.feature)] });
  const placementUrl = new URL(placementPath, siteRoot).href;
  installSiteLoader();
  const hooks = registerHooks({ load(url, context, next) {
    return url === placementUrl ? { format: "json", source, shortCircuit: true } : next(url, context);
  } });
  t.after(() => hooks.deregister());

  const { live, mod, season } = await loadSite();
  const section = live.sections.find(row => row.id === sectionId);
  const boards = mod.documentFlow.sectionTeams(section);
  const first = boards.find(board => board.id === firstId);
  assert.ok(first);
  const { guideCorePlacement, guideFeaturesForSystem } = mod.guidePlacement;
  const early = guideCorePlacement(section, [first], first.id);
  assert.equal(early?.games, lineup.games);
  assert.equal(mod.placement.placementEvidenceKind(early), "lineup");
  const system = guideCorePlacement(section, boards, first.id);
  assert.equal(system?.systemSample, true);
  assert.equal(system.conditions.teamId, teamId);
  const reference = { sectionId, teamId };
  const features = guideFeaturesForSystem(reference, system.mean, season.id);
  assert.deepEqual(features.map(({ name, holderName }) => ({ name, holderName })), [{ name: "K/DA转", holderName: "芬妮" }]);
  assert.deepEqual(guideFeaturesForSystem(reference, featureFixture.feature.mean, season.id), []);
});

test("feature display requires catalog names, their exact filters, and a holder only for gear", async () => {
  const { loadSite } = await import("../scripts/notes/site.mjs");
  const { data } = await loadSite();
  const { resolveGuideFeature } = await import("../domain/guide-feature-condition.ts");
  const kda = featureFixture.feature;
  const prodigy = data.placement.records.find(row => row.feature?.holder === "amumu");
  const horizon = data.placement.records.find(row => row.feature?.holder === "taliyah");
  assert.deepEqual(resolveGuideFeature(horizon), { name: "视界专注", holderName: "塔莉垭" });
  assert.deepEqual(resolveGuideFeature(prodigy), { name: "天才转", holderName: "阿木木" });
  assert.equal(resolveGuideFeature({ ...kda, feature: { ...kda.feature, name: "有转" } }), undefined);
  assert.equal(resolveGuideFeature({ ...prodigy, feature: { ...prodigy.feature, holder: "malzahar" } }), undefined);
  const base = "https://www.metatft.com/explorer?tab=units&set=TFTSet19";
  for (const [feature, source, item, holderName] of [
    [{ kind: "radiant", name: "光蓝霸服", holder: "ezreal" }, "DA_Ezreal19", "DA_BlueBuffRadiant", "伊泽瑞尔"],
    [{ kind: "artifact", name: "秘银黎明", holder: "senna" }, "DA_Senna19", "DA_Artifact_SilvermereDawn", "赛娜"],
  ]) {
    const url = base + "&" + new URLSearchParams({unit: source + "-1", "sf[0][and][0][unit_item_unique]": `${source}-1&${item}-1`});
    assert.deepEqual(resolveGuideFeature({ feature, url }), { name: feature.name, holderName });
    assert.equal(resolveGuideFeature({ feature, url, queryParts: [{ url: base }] }), undefined);
  }
  const feature = { kind: "augment", name: "高级贷款" };
  assert.deepEqual(resolveGuideFeature({ feature, url: base + "&augment=DA_AdvancedLoan" }), { name: "高级贷款" });
  assert.equal(resolveGuideFeature({ feature: { ...feature, holder: "senna" }, url: base + "&augment=DA_AdvancedLoan" }), undefined);
  assert.equal(resolveGuideFeature({ feature, url: base + "&augment=DA_AdvancedLoanPlus" }), undefined);
});
