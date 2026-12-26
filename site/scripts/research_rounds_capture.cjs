// Manual, post-game evidence only. No background jobs, accounts or production writes.
'use strict'

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const { parseArgs } = process.getBuiltinModule('node:util')

const SITE = path.resolve(__dirname, '..')
const HELP = 'node scripts/research_rounds_capture.cjs --url <公开战绩> [--opponent-url <同局另一视角>] --rounds 4-5,5-3 --out <仓外新目录>'
const REGIONS = 'KR NA1 EUW1 VN2 JP1 TW2 BR1 EUN1 SG2 OC1 LA1 LA2 TR1 RU ME1'.split(' ')
const ALIASES = { NA: 'NA1', EUW: 'EUW1', EUNE: 'EUN1', VN: 'VN2', JP: 'JP1', TW: 'TW2',
  BR: 'BR1', SG: 'SG2', OCE: 'OC1', LAN: 'LA1', LAS: 'LA2', TR: 'TR1', ME: 'ME1' }
const read = file => JSON.parse(fs.readFileSync(path.join(SITE, 'data', file), 'utf8'))
const key = value => value.normalize('NFC').toLowerCase()

class Gap extends Error {}
function check(ok, reason) {
  if (!ok) throw new Gap(reason)
}
const explain = (error, fallback) => error instanceof Gap ? error.message : fallback

function parseUrl(input) {
  // Only a literal public player URL with one match parameter. Do not follow arbitrary links.
  const parts = /^https:\/\/www\.metatft\.com\/player\/([A-Za-z0-9]{2,4})\/([^/?#\\]{1,320})\/?\?match=([A-Z][A-Z0-9]{1,3})_([1-9]\d{0,18})$/.exec(input)
  check(parts && !/\p{C}/u.test(input), '仅接受 www.metatft.com 公开玩家战绩链接，且只带一个 match 参数')
  const [, alias, slug, region, number] = parts
  const server = alias.toUpperCase()
  check(REGIONS.includes(region) && (server === region || ALIASES[server] === region), '战区与局号不符')
  let decoded
  try { decoded = decodeURIComponent(slug) } catch { throw new Gap('玩家名称编码错误') }
  const handle = /^([\p{L}\p{N}\p{M} _.-]{1,32})-([\p{L}\p{N}]{1,8})$/u.exec(decoded)
  check(handle && handle[1] === handle[1].trim() && /[\p{L}\p{N}]/u.test(handle[1]), '战绩链接缺少合法的玩家名和标签')
  const matchId = region + '_' + number
  return { region, matchId, riotId: handle[1] + '#' + handle[2],
    url: 'https://www.metatft.com/player/' + alias.toLowerCase() + '/' + encodeURIComponent(decoded) + '?match=' + matchId }
}

function parseOptions(args) {
  let parsed
  try {
    parsed = parseArgs({ args, tokens: true, options: Object.fromEntries(
      ['url', 'opponent-url', 'rounds', 'out'].map(name => [name, { type: 'string' }])) })
  } catch { throw new Gap(HELP) }
  const { values: v, tokens } = parsed
  check(v.url && v.out && v.rounds && tokens.length === Object.keys(v).length, HELP)
  const sources = [parseUrl(v.url)]
  if (v['opponent-url'] !== undefined) {
    const other = parseUrl(v['opponent-url'])
    check(other.matchId === sources[0].matchId && key(other.riotId) !== key(sources[0].riotId), '第二视角须为同局不同玩家')
    sources.push(other)
  }
  const rounds = v.rounds.split(',')
  check(rounds.length <= 12 && new Set(rounds).size === rounds.length &&
    rounds.every(x => /^[2-9]-[12356]$/.test(x)), '请手选 1 至 12 个不重复的玩家交手回合，如 4-5,5-3')
  return { sources, rounds, out: v.out }
}

function outputPath(dest) {
  check(!/^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(dest) && !/[\p{C}]/u.test(dest), '仅接受本地输出目录')
  const full = path.resolve(dest)
  let parent
  try { parent = fs.realpathSync(path.dirname(full)) } catch { throw new Gap('输出目录上一级须已存在') }
  const leaf = path.basename(full)
  check(leaf && !/[<>:"|?*]|[. ]$/.test(leaf) && !parent.startsWith('\\\\'), '请使用本地新目录名称')
  // Resolve junctions before checking both this checkout and any other Git worktree.
  for (let dir = parent; ; dir = path.dirname(dir)) {
    check(dir !== path.dirname(SITE) && !fs.existsSync(path.join(dir, '.git')), '请使用 Git 仓库外的目录')
    if (dir === path.dirname(dir)) break
  }
  const out = path.join(parent, leaf)
  check(!fs.existsSync(out), '目录已存在，请换新目录，避免覆盖')
  return out
}

function validateMatch(raw, sources, patch) {
  const { matchId, region } = sources[0]
  const info = raw?.info
  const meta = raw?._metatft
  const resolution = meta?.patch_resolution
  const version = /^rls-(\d+\.\d+)\.\d+\.(\d+)\.Set19\.Shipping\.live$/.exec(resolution?.client_version)
  const base = patch.metaTftPatch.patch
  const queue = Number(patch.queue)
  check(raw?.metadata?.match_id === matchId && resolution?.server === region, '公开结算局号或战区不符')
  check(info?.endOfGameResult === 'GameComplete' && queue === 1100 && info.queue_id === queue &&
    (info.queueId === undefined || info.queueId === queue) && info.tft_game_type === 'standard' &&
    info.tft_set_core_name === 'TFTSet19' && patch.seasonId === 's19-live', '只接受 S19 正式服已结算的单人排位')
  check(version && version[1] === base && version[2] === patch.build && meta.patch === base &&
    patch.label === base + (patch.metaTftPatch.bPatch || ''), '对局补丁或客户端构建与本站不同')
  check(Number.isSafeInteger(info.game_datetime) && info.game_datetime >= Date.parse(patch.effectiveAt) &&
    info.game_datetime <= Date.now(), '对局时间无效或早于本次补丁')
  const players = info.participants
  check(Array.isArray(players) && players.length === 8 && players.map(p => p?.placement).sort().join() === '1,2,3,4,5,6,7,8' &&
    players.every(p => p?.level && p.units?.length && p.puuid) && new Set(players.map(p => p.puuid)).size === 8 &&
    Array.isArray(meta.participant_info), '公开结算席位不完整')
  const seats = players.map(p => {
    const found = meta.participant_info.filter(x => x?.puuid === p.puuid)
    const id = p.riotIdGameName + '#' + p.riotIdTagline
    const visible = found.length === 1 && found[0].is_profile_hidden === false &&
      found[0].summoner_region?.toUpperCase() === region && found[0].riot_id === id
    return { name: p.riotIdGameName, id, visible }
  })
  const lookup = name => {
    const matches = seats.filter(s => s.name && key(s.name) === key(name))
    check(matches.length === 1 && matches[0].visible, '视角或对手未公开、重名或无法核实')
    return matches[0]
  }
  const views = sources.map(source => {
    const seat = lookup(source.riotId.split('#')[0])
    check(source.matchId === matchId && key(seat.id) === key(source.riotId), '指定的玩家与结算名单不符')
    return { ...source, name: seat.name, riotId: seat.id }
  })
  return { views, lookup, fullPanel: seats.every(s => s.visible), at: new Date(info.game_datetime).toISOString() }
}

async function publicMatch(sources, patch) {
  try {
    const reply = await fetch('https://matches3.metatft.com/' + sources[0].matchId + '.json', {
      signal: AbortSignal.timeout(16000), redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' },
    })
    check(reply.ok && reply.headers.get('content-type')?.includes('application/json'), '找不到可读取的公开结算记录')
    return validateMatch(await reply.json(), sources, patch)
  } catch (error) { throw new Gap(explain(error, '公开结算暂时无法核验，已停止')) }
}

function allowedRequest(raw, method, navigation, sources) {
  let url
  try { url = new URL(raw) } catch { return false }
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !url.hostname.endsWith('.metatft.com') || !['GET', 'HEAD', 'OPTIONS'].includes(method)) return false
  return !navigation || sources.some(view => view.url === url.href)
}

function makeBoardReader(patch) {
  const season = read('season.json')
  const data = read('ranked-lookup/TFTSet19-' + patch.metaTftPatch.patch + '-' + patch.build + '-zh_cn.json')
  const names = new Map(season.units.filter(u => u.nameEn !== 'Akali').map(u => [u.nameEn, u]))
  const gear = new Map(data.items.map(i => [i.apiName.toLowerCase(), i.name]))
  return (row, own, name) => {
    const units = [], summons = [], occupied = new Set()
    for (const unit of row.units.filter(u => u.own === own)) {
      const position = own ? unit.hex - 28 : 27 - unit.hex
      check(Number.isInteger(position) && position >= 0 && position < 28 && !occupied.has(position), '棋格未知或发生冲突')
      occupied.add(position)
      if (unit.name === 'Infernal Idol') {
        summons.push({ name: '地狱偶像', position })
        continue
      }
      const known = unit.figure === 'da_akali_truedamage19.png' ? season.units.find(x => x.id === 'akali-true-damage') :
        unit.figure === 'da_akalikda19.png' ? season.units.find(x => x.id === 'akali-kda') :
        names.get(unit.name.replace(/ \((?:Superstar|Rising Star)\)$/, ''))
      check(known && [null, 1, 2, 3, 4].includes(unit.stars), '棋子或星级未识别')
      const items = unit.gear.map(([alt, code]) => gear.get(code) || alt || code)
      check(items.every(item => item && item.length < 100 && !/[<>\p{C}]/u.test(item)), '装备未识别')
      units.push({ id: known.id, name: known.name, position, screenHex: unit.hex, stars: unit.stars, items })
    }
    check(units.length, '缺少对战一方的棋子')
    return { name, level: own ? row.level : null, units, summons }
  }
}

// Executed on displayed labels and SVGs only. The win probability next to Outcome is not a result.
function visibleRound(el) {
  const visible = n => n && n.getBoundingClientRect().width > 0 && n.checkVisibility()
  const label = (css, scope = el) => scope?.querySelector(css)?.textContent?.trim() || ''
  const outcome = [...el.querySelectorAll('.StageDetailsWinChanceValue')].find(n =>
    visible(n) && /^Outcome\s*(Win|Loss)$/.test(n.parentElement.parentElement.textContent.trim()))
  const selected = [...document.querySelectorAll('.PlayerGameRoundListItem.selected')].find(visible)
  const value = label('.DamageNum', selected)
  const units = [...el.querySelectorAll('.StageDetailsMatchupBoards .teambuilder_hex_unit')].filter(visible)
  return {
    opp: label('.PlayerGameRoundDetailHeader .OpponentName'),
    stage: label('.PlayerGameRoundDetailHeader .StageDetails'),
    selected: label('.StageDetails', selected),
    outcome: outcome?.textContent.trim(),
    level: Number(label('.StageLevelInfoNumber').match(/\d+/)?.[0]) || null,
    damage: value ? Number(value) : null,
    units: units.map(n => {
      const group = n.parentElement
      const star = group.querySelector('.unit-stars-svg')?.getAttribute('alt') || ''
      return {
        name: label('.HexBoardText', group),
        figure: group.querySelector('.UnitHexImage')?.getAttribute('href')?.split('/').pop(),
        own: n.classList.contains('hex_player') ? true : n.classList.contains('hex_enemy') ? false : null,
        stars: Number(star.match(/\d+/)?.[0]) || null,
        fill: n.getAttribute('fill'),
        hex: Number(/^Hex_(\d+)$/.exec(n.id)?.[1]),
        gear: [...group.querySelectorAll('.draggable-unit-item')].filter(visible).map(item =>
          [item.getAttribute('alt'), item.getAttribute('href')?.split('/').pop()?.replace(/\.png$/, '')]),
      }
    }),
  }
}

function observation(row, view, match, round, board) {
  check(row.selected === round && row.stage === 'Stage: ' + round + ' vs ' + row.opp && row.opp &&
    ['Win', 'Loss'].includes(row.outcome), '缺少本回合的明确对手或实际胜负')
  // An expired deep link can silently open a different match. The displayed portraits must all reference this ID.
  check(row.units.length && row.units.every(u => u.own !== null && u.fill?.endsWith('-' + view.matchId + ')')),
    '棋盘缺失或显示的对局与局号不符')
  const other = match.lookup(row.opp)
  check(other.name !== view.name, '双方指向了同一玩家')
  const win = row.outcome === 'Win'
  check(row.damage === null || (Number.isInteger(row.damage) && (win ? row.damage >= 0 : row.damage <= 0)),
    '显示的掉血与胜负不符')
  return {
    matchId: view.matchId, at: match.at, url: view.url, round, result: win ? 'A' : 'B',
    hpLoss: win ? 0 : row.damage === null ? null : -row.damage, ghost: null, verification: 'single',
    a: board(row, true, view.name), b: board(row, false, other.name),
    evidence: '单视角 Outcome，未排除镜像。对方棋格由画面旋转还原，棋子可能不全。',
  }
}

async function captureView(context, view, match, rounds, board, tag) {
  const page = await context.newPage()
  const observed = new Map(), gaps = []
  page.setDefaultTimeout(7000)
  try {
    const res = await page.goto(view.url, { waitUntil: 'domcontentloaded', timeout: 38000 })
    check(res?.ok() && page.url() === view.url, '公开战绩不可见或已重定向')
    const tab = page.getByText('Round Detail', { exact: true }).filter({ visible: true }).first()
    await tab.waitFor({ timeout: 16000 })
    check(key((await page.title()).split(' TFT Match History')[0]) === key(view.riotId), '公开战绩页的玩家与结算不符')
    check(await tab.evaluate(e => !e.parentElement.classList.contains('disabled')), '该局未公开逐回合详情')
    await tab.click()
    const list = page.locator('.PlayerGameRoundList:visible')
    await list.first().waitFor()
    const detail = page.locator('.PlayerGameRoundDetail:visible')
    const panel = match.fullPanel ? page.locator('.PlayerGameRoundDetailContainer:visible') : detail
    for (const round of rounds) {
      try {
        const choice = list.locator('.StageDetails').filter({ hasText: new RegExp('^' + round + '\\s*$') })
        check(await choice.count() === 1, '该视角没有这一回合或条目不唯一')
        await choice.click()
        await detail.locator('.PlayerGameRoundDetailHeader .StageDetails').filter({ hasText: 'Stage: ' + round + ' vs' }).waitFor()
        await panel.evaluate(el => el.scrollIntoView({ block: 'center' }))
        await page.waitForTimeout(500)
        const visible = await detail.evaluate(visibleRound)
        const row = observation(visible, view, match, round, board)
        const png = await panel.screenshot({ animations: 'disabled' })
        check(page.url() === view.url && JSON.stringify(await detail.evaluate(visibleRound)) === JSON.stringify(visible),
          '拍摄时棋盘有变化，未采用')
        row.image = view.matchId + '-' + tag + '-' + round + '.png'
        observed.set(round, { row, png, damage: visible.damage })
      } catch (error) {
        gaps.push({ view: tag, round, reason: explain(error, '未能确认公开回合详情，可能已过期或页面布局变更') })
      }
    }
  } catch (error) {
    gaps.push({ view: tag, reason: explain(error, '公开战绩无法打开或缺少 Round Detail，请检查权限与历史可见性') })
  } finally { await page.close() }
  return { observed, gaps }
}

function reconcile(first, second) {
  if (!first || !second) return [first || second].filter(Boolean).map(e => e.row)
  const { row: a, damage: d1 } = first, { row: b, damage: d2 } = second
  check(a.matchId === b.matchId && a.at === b.at && a.round === b.round && a.a.name !== b.a.name,
    '两个视角未能对齐同局同回合')
  const forward = a.b.name === b.a.name
  const reverse = b.b.name === a.a.name
  if (!forward && !reverse) return [a, b]
  if (forward !== reverse) {
    // A targets B while B faces C. Do not count the suspected copy as a direct encounter.
    return [forward ? b : a]
  }
  check(a.result !== b.result && Number.isInteger(d1) && d1 !== 0 && d1 === -d2, '双方结果或伤害无法互证')
  return [{ ...a, b: b.a, damage: d1, reverseDamage: d2, ghost: false, verification: 'paired', reverseUrl: b.url, reverseImage: b.image,
    evidence: '同局同回合双方互指，Outcome 相反，伤害等量反向。各取本人一侧棋盘，画面采样时刻可能不同。' }]
}

function combine(views, phases, patch) {
  const rounds = [], gaps = views.flatMap(v => v.gaps), images = new Map()
  for (const round of phases) {
    const available = views.map(v => v.observed.get(round))
    try {
      const rows = reconcile(...available)
      if (available[0] && available[1] && rows.length === 1 && !rows[0].reverseUrl)
        gaps.push({ round, reason: '对手单向指认，排除疑似镜像，仅保留另一条单视角' })
      rounds.push(...rows)
      for (const item of available) {
        if (item && rows.some(r => r.image === item.row.image || r.reverseImage === item.row.image))
          images.set(item.row.image, item.png)
      }
    } catch (error) { gaps.push({ round, reason: explain(error, '回合核验失败') }) }
  }
  return { report: { patch: patch.label, build: patch.build, queue: Number(patch.queue),
    status: !rounds.length ? 'unavailable' : gaps.length ? 'partial' : 'complete', rounds, gaps }, images }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') return console.log(HELP)
  const options = parseOptions(args)
  const out = outputPath(options.out)
  const patch = read('current-patch.json')
  const match = await publicMatch(options.sources, patch)
  const board = makeBoardReader(patch)
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({
    channel: process.platform === 'win32' ? 'msedge' : undefined, headless: true,
  }).catch(() => { throw new Gap('无法启动无登录态的浏览器，请检查本机 Edge 或 Playwright Chromium') })
  const views = []
  try {
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1830, height: 1370 },
      deviceScaleFactor: 1.35, serviceWorkers: 'block', acceptDownloads: false })
    await context.routeWebSocket('**/*', ws => ws.close())
    await context.route('**/*', route => {
      const req = route.request()
      return allowedRequest(req.url(), req.method(), req.isNavigationRequest(), match.views) ? route.continue() : route.abort()
    })
    for (const [index, view] of match.views.entries())
      views.push(await captureView(context, view, match, options.rounds, board, index ? 'B' : 'A'))
  } finally { await browser.close() }
  const { report, images } = combine(views, options.rounds, patch)
  for (const gap of report.gaps) console.error([gap.view, gap.round, gap.reason].filter(Boolean).join(' '))
  check(report.rounds.length, '没有可用的公开逐波记录，未创建文件')
  try {
    fs.mkdirSync(out, { mode: 0o700 })
    const exclusive = { flag: 'wx', mode: 0o600 }
    for (const [image, png] of images) fs.writeFileSync(path.join(out, image), png, exclusive)
    fs.writeFileSync(path.join(out, 'rounds.json'), JSON.stringify(report, null, 2) + '\n', exclusive)
  } catch { throw new Gap('写入未完成，请检查输出目录，勿导入残缺文件') }
  const pairs = report.rounds.filter(r => r.reverseUrl).length
  console.log(report.status, '双视角', pairs, '单视角', report.rounds.length - pairs, '缺口', report.gaps.length)
  if (report.gaps.length) process.exitCode = 2
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(explain(error, '未能核验公开数据，请检查本地依赖与版本文件'))
  process.exitCode = 1
})

module.exports = { parseUrl, parseOptions, outputPath, allowedRequest, validateMatch, observation, reconcile, combine }
