import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import capture from '../scripts/research_rounds_capture.cjs'

const { parseUrl, parseOptions, outputPath, allowedRequest, validateMatch, observation, reconcile, combine } = capture
const mid = 'NA1_777'
const url = 'https://www.metatft.com/player/na/Example%20One-AAA?match=' + mid
const alt = url.replace('Example%20One-AAA', 'Example%20Two-BBB')
const sources = [parseUrl(url), parseUrl(alt)]
const patch = { label: '19.7b', metaTftPatch: { patch: '19.7', bPatch: 'b' }, queue: '1100',
  seasonId: 's19-live', effectiveAt: '2020-01-01T00:00:00Z', build: '123' }

function fixture() {
  const seats = Array.from({ length: 8 }, (_, i) => ({
    puuid: 'seat' + i, riotIdGameName: ['Example One', 'Example Two'][i] ?? 'Other ' + i,
    riotIdTagline: i === 0 ? 'AAA' : 'BBB', placement: i + 1, level: 7, units: [{}],
  }))
  return {
    metadata: { match_id: mid },
    info: { participants: seats, endOfGameResult: 'GameComplete', queue_id: 1100, tft_game_type: 'standard',
      tft_set_core_name: 'TFTSet19', game_datetime: Date.parse('2020-01-02T00:00:00Z') },
    _metatft: { patch: '19.7', patch_resolution: { server: 'NA1', client_version: 'rls-19.7.0.123.Set19.Shipping.live' },
      participant_info: seats.map(s => ({ puuid: s.puuid, riot_id: s.riotIdGameName + '#' + s.riotIdTagline,
        is_profile_hidden: false, summoner_region: 'na1' })) },
  }
}

test('manual rounds accept one public match only, without arbitrary URL or page navigation', () => {
  const args = ['--url', url, '--rounds', '3-2,4-5', '--out', 'new']
  assert.deepEqual(parseOptions([...args, '--opponent-url', alt]).sources, sources)
  assert.equal(parseOptions(args).sources.length, 1)
  for (const wrong of [url.replace('https:', 'http:'), url.replace('.com/', '.com.evil/'),
    url.replace('www.', 'user@www.'), url.replace('www.', 'www.evil:404@www.'), url + '&token=0',
    url + '#bad', url + '&match=' + mid, url.replace('na/', 'kr/'), url.replace('777', '../board'),
    ...['%2f', '%5c', '%252f', '%0d', '%3Cscript%3E', '%xx', 'x%23a'].map(s => url.replace('One', s))])
    assert.throws(() => parseUrl(wrong))
  for (const extra of [['--url', alt], ['--auto'], ['--opponent-url', alt + '9'], ['--opponent-url', url]])
    assert.throws(() => parseOptions([...args, ...extra]))
  for (const phase of ['2-7', '5-3,5-3', 'all', '2-1;something'])
    assert.throws(() => parseOptions(['--url', url, '--rounds', phase, '--out', 'new']))
  assert.throws(() => outputPath(fileURLToPath(new URL('../inside-checkout', import.meta.url))), /仓库外/)
  assert.ok(allowedRequest(url, 'GET', true, sources))
  assert.ok(allowedRequest('https://cdn.metatft.com/icon.png', 'GET', false, sources))
  assert.ok(!allowedRequest('https://www.metatft.com/player/na/Other-AAA', 'GET', true, sources))
  assert.ok(!allowedRequest('https://evil.example/asset', 'GET', false, sources))
  assert.ok(!allowedRequest(url, 'POST', false, sources))
})

test('closed game, exact patch, region, queue, all placements and public identity are mandatory', () => {
  const match = validateMatch(fixture(), sources, patch)
  assert.equal(match.at, '2020-01-02T00:00:00.000Z')
  for (const mutate of [
    x => { x.metadata.match_id += '1' }, x => { x.info.queue_id = 1090 }, x => { x.info.queueId = 1090 },
    x => { x.info.tft_set_core_name = 'TFTSet18' }, x => { x.info.endOfGameResult = 'pending' },
    x => { x.info.game_datetime = 1 }, x => { x._metatft.patch = '19.6' },
    x => { x._metatft.patch_resolution.server = 'KR' }, x => { x._metatft.patch_resolution.client_version += '.other' },
    x => { x.info.participants[0].placement = 2 }, x => { x._metatft.participant_info[0].is_profile_hidden = true },
    x => { x._metatft.participant_info[1].riot_id = 'Other#BBB' },
  ]) {
    const raw = fixture()
    mutate(raw)
    assert.throws(() => validateMatch(raw, sources, patch))
  }
  assert.throws(() => validateMatch(fixture(), sources, { ...patch, build: '124' }))
  const blocked = fixture()
  blocked._metatft.participant_info[2].is_profile_hidden = true
  const limited = validateMatch(blocked, sources, patch)
  assert.equal(limited.fullPanel, false)
  assert.throws(() => limited.lookup('Other 2'), /未公开/)
})

function wave(index, target = 1 - index) {
  const match = validateMatch(fixture(), sources, patch)
  const opp = ['Example One', 'Example Two', 'Other 2', 'Other 3'][target]
  const raw = { stage: 'Stage: 4-5 vs ' + opp, opp, selected: '4-5', outcome: index ? 'Loss' : 'Win',
    damage: index ? -10 : 10, units: [true, false].map(own => ({ fill: 'url(#mask-unit-' + mid + ')', own })) }
  const sample = fields => observation({ ...raw, ...fields }, match.views[index], match, '4-5',
    (_, own, name) => ({ name, position: own ? 7 : 22 }))
  const image = index ? 'B-4-5.png' : 'A-4-5.png'
  return { sample, row: { ...sample({}), image }, damage: raw.damage, png: 'example' }
}

test('the visible match, round, actual result and damage must agree, even when the page opened', () => {
  const one = wave(0)
  for (const wrong of [{ selected: '4-6' }, { outcome: '92%' }, { damage: -10 }, { units: [] },
    { units: [{ fill: 'url(#mask-unit-KR_42)', own: true }] }]) assert.throws(() => one.sample(wrong))
  assert.equal(one.row.ghost, null)
  assert.equal(one.row.hpLoss, 0)
  assert.equal(wave(1).row.hpLoss, 10)
})

test('reciprocal views merge once with both own boards, non-reciprocal encounters never verify', () => {
  const a = wave(0), b = wave(1)
  const [pair] = reconcile(a, b)
  assert.equal(pair.verification, 'paired')
  assert.equal(pair.ghost, false)
  assert.equal(pair.b.position, 7)
  assert.equal(pair.reverseImage, b.row.image)
  assert.throws(() => reconcile(a, { ...b, damage: -11 }))
  assert.throws(() => reconcile(a, { ...b, row: { ...b.row, result: 'A' } }))
  assert.deepEqual(reconcile(a), [a.row])
  assert.deepEqual(reconcile(wave(0, 2), wave(1, 3)).map(r => r.ghost), [null, null])
  const views = [a, wave(1, 3)].map(o => ({ observed: new Map([['4-5', o]]), gaps: [] }))
  const { report, images } = combine(views, ['4-5'], patch)
  assert.equal(report.status, 'partial')
  assert.equal(report.rounds.length, 1)
  assert.equal(report.rounds[0].ghost, null)
  assert.equal(report.rounds[0].b.name, 'Other 3')
  assert.deepEqual([...images.keys()], [b.row.image])
})
