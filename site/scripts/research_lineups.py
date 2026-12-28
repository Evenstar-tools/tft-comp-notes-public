"""Recheck candidate rosters against the published board and current ranked patch, locally only."""
import argparse
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from research_lineups_source import (
    CATALOG, CN, DATA, MIN_GAMES, TIERS, Archive, Source, check, contrast, load, now, save, window,
)
from research_lineups_players import pick_players

# Extra questions for these routes. Other candidates get the same four pools and controls.
PROFILES = {
    "renegade-qiyana-evelynn": ("qiyana", "evelynn"),
    "showoff-draven": ("draven", "braum"),
    "true-damage-senna": ("senna", "amumu"),
}
# Additional probes are separate from both the main sample and the unfiltered comparison.
CREST_PROBES = {
    "ocean-graves": ("OceanSong", "海之歌纹章"),
    "pentakill-mordekaiser": ("Pentakill", "五杀乐队纹章"),
    "prodigy-baron": ("Prodigy", "天才纹章"),
}
ERRORS = (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError, OSError)


def bindings():
    script = Path(__file__).with_name("research_lineups_bindings.mjs")
    result = subprocess.run(["node", "--experimental-strip-types", str(script)], cwd=DATA.parent,
                            capture_output=True, encoding="utf-8", timeout=120)
    check(result.returncode == 0, "未能读取攻略体系，请检查 Node 和工作树依赖")
    return json.loads(result.stdout)


def validate_input(data, cohort):
    check(isinstance(data, dict) and isinstance(data.get("results"), list) and data["results"], "候选名单为空或格式错误")
    for field, expected in (("patch", cohort.version), ("build", cohort.build), ("scope", cohort.window)):
        check(field not in data or data[field] == expected, f"候选的 {field} 与当前正式服不符")
    return data["results"]


def boards(source, catalog, routes):
    check(catalog["seasonId"] == routes["seasonId"] == source.edition and catalog["build"] == source.c.build
          and catalog.get("boards"), "线上攻略与当前构建不同")
    result = []
    for board in catalog["boards"]:
        if board["edition"] != source.edition:
            continue
        route = routes["links"].get(board["teamId"])
        if route and (route["sectionId"] != board["sectionId"]
                      or set(source.units(route["units"])) != set(board["units"])):
            route = None
        result.append(dict(board, route=route))
    check(result and len({b["teamId"] for b in result}) == len(result), "公开目录缺盘或棋盘 ID 重复")
    return result


def find_board(row, pool, original, roster, level):
    guide = row.get("guideUrl")
    section, team = row.get("sectionId") or row.get("slug"), row.get("teamId") or row.get("teamSlug")
    if guide:
        url = urlsplit(guide)
        check(url.scheme == "https" and url.netloc == "tftnotes.com" and
              re.fullmatch(r"/guides/[\w-]+", url.path), "原攻略直链不合法")
        section = section or url.path.rsplit("/", 1)[1]
        team = team or parse_qs(url.query).get("team", [None])[0]
    if not (original or section or team or row.get("guide") or row.get("kind") == "variant"):
        return None
    matches = []
    for board in pool:
        link = board["route"] or {}
        if section and section not in (board["sectionId"], link.get("slug")):
            continue
        if team and team not in (board["teamId"], link.get("teamSlug")):
            continue
        if row.get("guide") and not section and row["guide"] != board["guide"]:
            continue
        units = board["units"]
        if original and set(units) != set(original):
            continue
        if len(units)+("baron-nashor" in units) == level and not board["stage"]:
            matches.append((len(set(units) & set(roster)), board))
    check(matches, "未找到匹配的同级原盘，可能已改盘")
    matches.sort(key=lambda pair: -pair[0])
    check(len(matches) == 1 or matches[0][0] != matches[1][0], "同级原盘不唯一，请指定 teamId")
    board = matches[0][1]
    check(board["route"], "线上原盘与当前分支不一致，待核对")
    return board


def examples(entry, roster):
    """Use the public scout's examples only for traceability, never as a denominator."""
    output = []
    for ex in entry.get("examples", [])[:3]:
        match = ex["matchId"]
        url = urlsplit(ex["url"])
        check(re.fullmatch(r"[A-Z0-9]+_[0-9]+", match) and url.scheme == "https" and
              url.netloc == "www.metatft.com" and url.path.startswith("/player/") and url.query == "match="+match
              and type(ex["placement"]) is int and 1 <= ex["placement"] <= 8
              and sorted(u["id"] for u in ex["units"]) == sorted(roster), "公开战绩与候选名单不符")
        data = {k: ex.get(k) for k in ("url", "name", "region", "rank", "at", "matchId", "placement", "units", "emblems")}
        output.append(dict(data, rawUrl="https://matches3.metatft.com/"+match+".json"))
    return output


def prepare(source, entry, pool):
    roster = source.units(entry.get("rosterIds") or entry["roster"])
    level = len(roster)+("baron-nashor" in roster)
    check(type(entry.get("level", level)) is int and entry.get("level", level) == level and 5 <= level <= 10,
          "结算等级与名单人数不符")
    original = source.units(entry.get("originalIds") or entry.get("original") or [])
    board = find_board(entry, pool, original, roster, level)
    route = (board or {}).get("route") or {}
    if board:
        original = board["units"]
        check(set(original) != set(roster), "候选与原盘相同")
    incoming = sorted(set(roster)-set(original)) if board else []
    outgoing = sorted(set(original)-set(roster))
    for key, expected in (("out", outgoing), ("into", incoming)):
        if key in entry:
            check(sorted(source.units(entry[key])) == expected, "候选换牌与名单不一致")
    requested = entry.get("coreIds") or entry.get("core") or (entry.get("stats") or {}).get("core", {}).get("units")
    if not requested and board:
        requested = list(dict.fromkeys(uid for r in board["roles"] if r["label"] in ("主C", "主坦", "副C")
                                       for uid in r["units"] if uid in roster and source.cost[uid] < 5))[:3]
    core = source.units(requested or [])
    check(set(core) <= set(roster), "宽核心含不在候选盘的棋子")
    if len(core) < 2:
        core = []
    shared = [u for u in core if u in original]
    names = lambda units: [source.names[u] for u in units]
    profile = PROFILES.get(route.get("slug"), ())
    pair = source.units(entry.get("starPair", list(profile)))
    if not set(pair) <= set(shared) and "starPair" not in entry:
        pair = []
    check(not pair or (len(pair) == 2 and set(pair) <= set(shared)), "星级对照需指定两名共同核心")
    key = ".".join(sorted(roster))
    slug, team_slug = route.get("slug"), route.get("teamSlug")
    identifier = entry.get("id") or key
    check(isinstance(identifier, str) and re.fullmatch(r"[\w.-]{1,512}", identifier), "候选 ID 格式不符")
    traits = list(source.trait_changes(original, roster)) if board else []
    original_url = f"https://tftnotes.com/guides/{slug}?team={team_slug}&rum_ignore=1" if board else None
    label = ((board["guide"]+" · ") if board else "")+"、".join(names(incoming or core or roster))
    name = entry.get("name") or label
    check(isinstance(name, str), "候选名称无效")
    provenance = entry.get("sourceKind", "discovery" if "stats" in entry else "manual")
    high = provenance == "players"
    candidate = dict(id=identifier, name=name, kind="variant" if board else "new", level=level, candidateSlug=key,
                     sourceKind=provenance, sourceId=entry.get("sourceId", identifier),
                     sourceIds=entry.get("sourceIds", []), playerEvidence=entry.get("playerEvidence"),
                     detectionScope="高分玩家宽核心" if high else "候选固定盘",
                     sectionId=board["sectionId"] if board else None, teamId=board["teamId"] if board else None,
                     slug=slug, teamSlug=team_slug, guide=board["guide"] if board else None, guideUrl=original_url,
                     board=board["board"] if board else None, roster=names(roster), original=names(original),
                     into=names(incoming), out=names(outgoing), core=names(core), rosterIds=roster,
                     originalIds=original, intoIds=incoming, outIds=outgoing, coreIds=core, sharedCoreIds=shared,
                     starPair=pair, traitChanges=traits, firstDetected=entry.get("firstDetected"),
                     firstSeen=entry.get("firstSeen"), latestSeen=entry.get("latestSeen"),
                     source=source.link(roster, "master" if high else "grandmaster").replace("tab=comps", "tab=recent_matches"),
                     examples=examples(entry, roster), risks=[], tiers=[])
    partners = entry.get("partners")
    if partners:
        ids = source.units(partners["ids"])
        check(not board and high and len(core) >= 2 and 1 <= len(ids) <= 3
              and set(ids) <= set(roster)-set(core) and len(core)+len(ids) <= min(6, len(roster)-2)
              and all(type(partners[k]) is int for k in ("games", "together"))
              and 7 <= partners["games"] <= 28 and 4*partners["games"] <= 5*partners["together"] <= 5*partners["games"]
              and isinstance(partners["name"], str) and isinstance(partners["region"], str),
              "复玩搭档与宽核心或样板不匹配")
        candidate["partners"] = dict(partners, ids=ids, names=names(ids))
    if entry.get("compareSwapStars") is True and len(incoming) == len(outgoing) == 1:
        # Only control shared four-cost cores. Leave three-star reroll and legendary finishers unconstrained.
        candidate["swapStars"] = [u for u in shared if source.cost[u] == 4][:2]
    return candidate, route


def trait_scope(source, row):
    """A registered full-board filter can be narrower than the list alone."""
    for entry in source.records:
        cond = entry.get("conditions") or {}
        if (cond.get("kind") != "full" or cond.get("teamId") != row["teamId"] or entry.get("sourcePeriod")
                or sorted(entry["roster"]) != sorted(row["originalIds"])):
            continue
        gates = parse_qs(urlsplit(entry["url"]).query).get("trait", [])
        if len(gates) == 1 and cond.get("trait"):
            trait = cond["trait"]
            info = source.trait_info[trait["id"]]
            return dict(name=info["name"], api=info["apiName"], threshold=trait["level"],
                        tiers=gates[0].split(","), url=entry["url"])
    return None


def verify_trait(source, row, gate):
    """A counterexample with a raw participant and trait count defeats an ambiguous tier mapping."""
    proofs = []
    for ex in row["examples"]:
        raw = source.archive.get(ex["rawUrl"])["data"]
        info = raw["info"]
        players = sorted(info["participants"], key=lambda x: x["placement"])
        check(raw["metadata"]["match_id"] == ex["matchId"] and str(info["queue_id"]) == source.c.match_queue
              and info["tft_set_core_name"] == source.c.set_name and [p["placement"] for p in players] == list(range(1, 9)),
              "原始对局或八席不符")
        me = players[ex["placement"]-1]
        check(me["level"] == row["level"] and sorted(u["character_id"] for u in me["units"]) ==
              sorted(source.api[uid] for uid in row["rosterIds"]), "对局本人名单或等级不符")
        for trait in me["traits"]:
            if trait["name"] != gate["api"]:
                continue
            key = f"{gate['api']}_{trait['tier_current']}"
            if trait["num_units"] >= gate["threshold"] and key not in gate["tiers"]:
                proofs.append(dict(matchId=ex["matchId"], placement=ex["placement"], url=ex["rawUrl"],
                                   players=trait["num_units"], trait=gate["name"], tier=key))
    return proofs


def compare(key, label, variant, original, note):
    return dict(key=key, label=label, variant=variant, original=original,
                note=note, **contrast(original, variant))


def new_route_checks(source, row, tier):
    """Remove expensive finishers, then measure lower-level results and cross-route contamination."""
    core = row["coreIds"]
    if not core:
        return []
    checks = []
    def add(code, title, units, filters=(), **kwargs):
        stat = source.study(units, tier, title, fixed=False, filters=filters, **kwargs)
        checks.append(dict(stat, key=code))
    level = row["level"]
    low = [("level", ",".join(str(i) for i in range(1, level)))]
    add("low", f"宽核心 · {level-1}级及以下", core, low)
    add("same", f"宽核心 · {level}级", core, [("level", str(level))])
    if level < 10:
        add("higher", f"宽核心 · {level+1}级及以上", core, [("level", ",".join(map(str, range(level+1, 11))))])
    if row.get("partners"):
        extra = row["partners"]
        linked = core + extra["ids"]
        add("partners", "加"+"、".join(extra["names"])+" · 全人口", linked)
        add("partnersLow", f"同组 · {level-1}级及以下", linked, low)
        add("partnersSame", f"同组 · {level}级", linked, [("level", str(level))])
        if level < 10:
            add("partnersHigh", f"同组 · {level+1}级及以上", linked,
                [("level", ",".join(map(str, range(level+1, 11))))])
    if set(core) != {"yasuo", "ekko", "jax"} or not {"bard", "galio"} <= set(row["rosterIds"]):
        return checks
    cheap = [*core, "bard", "galio"]
    jazz = [("trait", "DA_Jazz19_2,DA_Jazz19_3")]
    not_smeech = [("unit", "!"+source.api["smeech"]+"-1")]
    removed = [("unit", "!"+source.api[u]+"-1") for u in sorted(row["rosterIds"]) if source.cost[u] >= 5]
    add("held", "三核 · 亚索有装备", core, equipped=["yasuo"])
    add("jazz", "三核 · 至少三爵士", core, jazz)
    add("cheap", "三核加巴德、加里奥 · 其余位置不限", cheap)
    add("cheapLow", f"五核 · {level-1}级及以下", cheap, low)
    add("cheapHeld", "五核 · 亚索有装备", cheap, equipped=["yasuo"])
    add("cheapTwoJazz", "五核 · 二爵士档", cheap, [("trait", "DA_Jazz19_1")])
    add("cheapJazz", "五核 · 至少三爵士", cheap, jazz)
    add("cheapJazzLow", f"五核 · 至少三爵士 · {level-1}级及以下", cheap, jazz+low)
    add("noSmeech", "五核 · 明确排除史密奇", cheap, not_smeech)
    add("noFinishers", "五核 · 排除样板全部五费及以上棋子", cheap, removed)
    return checks


def crest_probes(source, row):
    """A recurrent crest is a question, never an implicit filter on the lineup."""
    target = CREST_PROBES.get(row.get("slug"))
    if target:
        return [target]
    matches = row.get("examples") or []
    if len(matches) < 2:
        return []
    # An emblem received at the end of a Smeech game says little about the opener.
    if "smeech" in row["rosterIds"]:
        return []
    common = set.intersection(*(set(match.get("emblems", [])) for match in matches))
    return [(name, name) for name in sorted(common) if name in source.items][:2]


def tier_result(source, row, route, key, label):
    after, before, core = row["rosterIds"], row["originalIds"], row["coreIds"]
    fixed = source.study(after, key, "同级候选固定盘")
    original = source.study(before, key, "同级原盘") if before else None
    broad = source.study(core, key, "宽核心同场 · 不限人口、星级、装备", fixed=False) if core else None
    system = source.system(route, key)
    result = dict(key=key, label=label, scope=window(source.c, key), variant=fixed, original=original, core=broad,
                  system=system, comparisons=[], coreBreakdown=[], **contrast(original, fixed))
    if not before:
        if row["sourceKind"] == "players" or set(core) == {"yasuo", "ekko", "jax"}:
            result["coreBreakdown"] = new_route_checks(source, row, key)
            low = next((s for s in result["coreBreakdown"] if s["key"] == "cheapLow"), None)
            if low and key == "master" and low["games"]:
                result["lowExamples"] = source.low_examples(low, key)
        return result
    studies = result["comparisons"]
    shared = row["sharedCoreIds"]
    add, remove = row["intoIds"], row["outIds"]
    if len(shared) >= 2:
        a = source.flex(shared, add, remove, row["level"], key, "同级换入组")
        b = source.flex(shared, remove, add, row["level"], key, "同级原组")
        studies.append(compare("flex", "放宽其他补位", a, b, "锁同级和"+"、".join(source.names[u] for u in shared)
                               +"，各组必上本组换牌并排除对侧换牌，其他位置可变。"))
    def split(code, title, note, swap_star=None, **kwargs):
        def sample(roster, side, change):
            if swap_star is None:
                return source.study(roster, key, title+side, **kwargs)
            stars = {uid: 2 for uid in row["swapStars"]}
            stars[change[0]] = swap_star
            return source.study(roster, key, title+side, stars=stars)
        left = sample(after, " · 候选", add)
        right = sample(before, " · 原盘", remove)
        for filtered, base in ((left, fixed), (right, original)):
            check(filtered["games"] <= base["games"] + max(2, base["games"] * .015),
                  "子样本多于同级固定盘，需核对条件与采样时间")
        studies.append(compare(code, title, left, right, note))
    if "swapStars" in row and min(fixed["games"], original["games"]) >= MIN_GAMES:
        held = "、".join(source.names[u] for u in row["swapStars"])
        scope_text = f"{held}两星，" if held else ""
        for star in (1, 2):
            split("slot"+str(star), f"{scope_text}换卡位同为{star}星", "两边补位星级相同，未列出的棋子星级不限。", swap_star=star)
    for trait in row["traitChanges"]:
        name = trait["name"]
        split("trait-"+trait["id"], f"{trait['threshold']}{name}及以上",
              f"天然成员由 {trait['before']} 变为 {trait['after']}，按结算激活档复核。", projection=trait["values"])
    if row.get("registeredTrait"):
        gate = row["registeredTrait"]
        split("registered", "原攻略登记的羁绊筛选", "对照登记档位，需另核结算人数。", projection=gate["tiers"])
    if row["starPair"] or row.get("sourceKind") == "players" or row.get("slug") in CREST_PROBES:
        split("noEmblem", "全队无纹章", "按结算装备筛选，人口装不限。", filters=[("emblem_count", "0")])
    for suffix, name in crest_probes(source, row):
        item = source.items[name]+"-1"
        for prefix, sign, label in (("no", "!", "无"), ("has", "", "有")):
            split(prefix+suffix, label+name, "仅筛结算有无"+name+"，其他纹章不限。", filters=[("item", sign+item)])
    if not row["starPair"]:
        return result
    main, second = row["starPair"]
    for star in (2, 3):
        result["coreBreakdown"].append(source.study(core, key, source.names[main]+str(star)+"星 · 宽核心全人口",
                                                     fixed=False, stars={main: star}))
    high_volume = key in ("diamond", "master")
    if high_volume:
        for star in (2, 3):
            split(f"pair3{star}", f"{source.names[main]}3星、{source.names[second]}{star}星",
                  "同级固定盘，两张核心分别锁星，其他棋子不限。", stars={main: 3, second: star})
    if main == "draven":
        emblem = source.items["大触打击乐纹章"]+"-1"
        for prefix, code, title in (("", "illbeats", "带大触纹章"), ("!", "noIllbeats", "无大触纹章")):
            split(code, title, "仅筛结算有无该纹章，其他纹章不限。", filters=[("item", prefix+emblem)])
    if main != "draven" and (main != "senna" or high_volume):
        bins = [("0-3", "至多三张三星"), ("4-any", "至少四张三星")]
        if high_volume:
            bins.extend([("0-2", "至多两张三星"), ("3", "恰好三张三星")])
        for count, title in bins:
            split("stars-"+count, title, "按全盘三星总数独立查数，各视角有重叠。", filters=[("3_star_count", count)])
    return result


def study_at(tier, key):
    return next((x for x in tier["comparisons"] if x["key"] == key), None)


def review_controls(row, verdict, note):
    """Re-check the editorial decision without changing the measured populations."""
    primary = row["tiers"][0]
    opposite = any(t["delta"] is not None and t["delta"] < 0 for t in row["tiers"][1:])
    if verdict == "值得复核" and opposite:
        verdict = "继续观察"
        note = "提高段位后出现反向结果，保留原盘。"
    master = next((t for t in row["tiers"] if t.get("key") == "master"), None)
    if verdict == "值得复核" and "swapStars" in row and master and (
            not master.get("interval") or master["interval"][0] <= 0):
        n = master["variant"]["games"]
        verdict = "继续观察"
        note = f"钻石以上换人组均名较好。大师以上样板 {n:,} 席，差距仍不明确，保留原盘。"
    if verdict == "核对羁绊" or not row["originalIds"]:
        return verdict, note
    flex = study_at(primary, "flex")
    for item in primary["comparisons"]:
        if not item["key"].startswith("has"):
            continue
        plain = study_at(primary, "no"+item["key"][3:])
        total = primary["variant"]["games"]
        found = item["variant"]["games"]
        if not plain or total < MIN_GAMES or found < .90 * total:
            continue
        title = item["label"][1:]
        low = plain["variant"]["games"]
        text = f"钻石以上样板 {total:,} 席，{found:,} 席有{title}，{low:,} 席没有。"
        if "smeech" in row["rosterIds"]:
            return "继续观察", text+"史密奇可发纹章，无法据此判定开局条件。"
        if flex and flex["delta"] is not None and flex["delta"] < 0:
            return "继续观察", text+"放宽其他补位后，原组均名更好。"
        if item.get("interval") and item["interval"][0] > 0 and not opposite:
            return "有转复核", text+"两组都带该纹章时，换人组均名较好。仅复核有转分支。"
        return "继续观察", text+"同纹章对照尚不充分，保留原盘。"
    return verdict, note


def decide(row):
    """Keep tentative findings separate from the regular guide and its recommendation pipeline."""
    primary = row["tiers"][0]
    risks = row["risks"]
    flex = study_at(primary, "flex")
    levels = [tier for tier in row["tiers"] if tier["delta"] is not None]
    if not primary["system"]:
        risks.append("没有可核定的攻略体系，宽核心也可能包含其他打法。")
    elif (primary["system"]["kind"] == "approved" and primary["core"] and
          set(primary["system"]["units"]) == set(primary["core"]["units"]) and
          primary["system"]["counts"] == primary["core"]["counts"]):
        risks.append("核定体系与宽核心筛选相同，不能重复计作两份证据。")
    if row["level"] >= 9:
        risks.append("高人口成型局会漏掉提前出局的玩家。")
    if row["traitChanges"]:
        risks.append("换卡后天然羁绊变化，"+"、".join(
            f"{t['name']}{t['before']}变{t['after']}" for t in row["traitChanges"])+"。")
    if row.get("traitExceptions"):
        risks.append("对局实际达标却落在登记筛选之外，暂不按档位推断触发率。")
    if any(t["variant"]["games"] < MIN_GAMES for t in row["tiers"]):
        risks.append("部分段位固定盘不足百席，仅报席位数。")
    if primary["delta"] and any(t["delta"]*primary["delta"] < 0 for t in levels):
        risks.append("不同段位的同级对照方向不一致。")
    if primary["delta"] is not None and flex and flex["delta"] and primary["delta"]*flex["delta"] < 0:
        risks.append("放宽其他补位后，均名差方向改变。")
    if "smeech" in row["rosterIds"]:
        risks.append("史密奇可提供纹章，结算携带不能倒推出开局条件。")
    verdict = "继续观察"
    if not row["originalIds"]:
        note = "独立候选缺少同级原盘。先核主力、低人口出局和同类攻略，再判断是否单开。"
        breakdown = {s["key"]: s for s in primary["coreBreakdown"]}
        low = breakdown.get("low")
        if low and low["mean"] is not None:
            note = f"放开补位后，{row['level']-1}级及以下有 {low['games']} 席，均名 {low['mean']:.2f}。"
        if "noSmeech" in breakdown and breakdown["noSmeech"]["mean"] is not None:
            note += f"加巴德、加里奥并排除史密奇后均名 {breakdown['noSmeech']['mean']:.2f}。"
            mix = next((tier["lowExamples"] for tier in row["tiers"] if tier.get("lowExamples")), None)
            if mix and mix["games"]:
                note += f"大师以上池可核的 {mix['games']} 席低人口五核里，{mix['otherUnits'].get('永恩', 0)} 席有永恩，可能混入其他路线。"
        if row.get("partners") and "partnersSame" in breakdown:
            partners = row["partners"]
            counts = []
            for code, title in [("partnersSame", f"{row['level']}级"),
                                ("partnersHigh", f"{row['level']+1}级"+("及以上" if row["level"] < 9 else ""))]:
                item = breakdown.get(code)
                if item and item["mean"] is not None:
                    counts.append(f"{title} {item['games']:,} 席均名 {item['mean']:.2f}")
            if counts:
                carried = (f"{partners['games']} 局都带" if partners["games"] == partners["together"]
                           else f"{partners['games']} 局中有 {partners['together']} 局带")
                note = ("这位玩家 "+carried+"、".join(partners["names"])+"。"
                        + "钻石以上同样带齐这几张牌，"+"，".join(counts)+"。"
                        + (f"只看{'、'.join(row['core'])}，{row['level']-1} 级及以下均名 {low['mean']:.2f}，可能混有其他路线。"
                           if low and low["mean"] is not None else ""))
        if row.get("playerEvidence") and row["playerEvidence"]["exactPlayers"] == 1:
            risks.append("采到的高分玩家里只有一人使用该完整盘，重复战绩不代表多人复现。")
    elif primary["delta"] is None:
        note = "同级原盘或候选不足百席，放宽补位的结果只作线索。"
    elif primary["delta"] <= 0:
        note = "该次同级换牌未观察到均名改善，保留原盘。"
    elif primary["interval"][0] <= 0 or not flex or flex["delta"] is None or flex["delta"] <= 0:
        note = "固定盘均名略好，样本波动或补位差异仍能解释这部分差距。"
    else:
        verdict, note = "值得复核", "同级固定盘与放宽补位的样本方向一致，继续核对成型条件。"
    low, three = study_at(primary, "stars-0-2"), study_at(primary, "stars-3")
    if (low and three and low["variant"]["games"] < MIN_GAMES and three["delta"] is not None
            and three["delta"] > 0 and primary["delta"] and primary["delta"] > 0):
        note = f"恰好三张三星时仍观察到改善，至多两张三星仅 {low['variant']['games']} 席。只作追三成型后的补位。"
    crest, plain = study_at(primary, "illbeats"), study_at(primary, "noIllbeats")
    if crest and plain and plain["variant"]["games"] >= MIN_GAMES and study_at(primary, "trait-illbeats"):
        count = plain["variant"]["games"]
        note = f"无大触纹章也有 {count} 席。换人后天然三大触，冲四大触需另补羁绊。"
        if plain["interval"] and plain["interval"][1] < 0:
            note += "无转组表现落后于原盘。"
        elif plain["interval"] and plain["interval"][0] <= 0:
            note += "无转组未见稳定改善。"
    if row.get("traitExceptions"):
        verdict = "核对羁绊"
        note += "原攻略的羁绊筛选漏掉了已核对的达标战绩。"
    verdict, note = review_controls(row, verdict, note)
    if verdict == "值得复核":
        same_star = [study_at(primary, k) for k in ("slot1", "slot2")]
        comparable = [s for s in same_star if s and s["delta"] is not None]
        if any(s["delta"] <= 0 for s in comparable):
            verdict, note = "继续观察", "同星对照出现不同方向，先保留原盘。"
        elif len(comparable) == 2:
            slot_one, slot_two = comparable
            crossing = contrast(slot_one["variant"], slot_two["original"])
            if crossing["interval"] and crossing["interval"][0] > 0:
                row["holdForTwo"] = True
                note = "同星换卡组均名更好。已有两星"+row["out"][0]+"时，等"+row["into"][0]+"两星再换。"
    row.update(status="complete", verdict=verdict, note=note)
    return row


def research(source, entry, pool):
    row, route = prepare(source, entry, pool)
    gate = trait_scope(source, row) if route else None
    if gate:
        row["registeredTrait"] = gate
        row["traitExceptions"] = verify_trait(source, row, gate)
    for key, label in TIERS:
        row["tiers"].append(tier_result(source, row, route, key, label))
    for higher, lower in zip(row["tiers"][1:], row["tiers"]):
        for name in ("original", "variant", "core", "system"):
            if higher[name] and lower[name]:
                check(higher[name]["games"] <= lower[name]["games"], "高段位样本多于包含它的段位池")
    return decide(row)


def run(source, data, routes):
    entries = validate_input(data, source.c)
    archive = source.archive
    catalog = archive.get(CATALOG)["data"]
    pool = boards(source, catalog, routes)
    results, errors, seen = [], [], set()
    for i, entry in enumerate(entries):
        try:
            row = research(source, entry, pool)
            check(row["id"] not in seen, "重复的候选 ID")
            seen.add(row["id"])
            results.append(row)
            print(f"{i+1}/{len(entries)} {row['name']} · {row['verdict']}", flush=True)
        except ERRORS as exc:
            errors.append(dict(index=i, reason=str(exc) if type(exc) is ValueError else type(exc).__name__))
            if archive.stop:
                break
    check(archive.stop or archive.get(CATALOG, refresh=True)["data"] == catalog, "期间线上原盘有变化，请重新采集")
    times = [archive.cache[k]["asOf"] for k in archive.used if k in archive.cache]
    return dict(version=1, batch=archive.folder.name, patch=source.c.version, build=source.c.build, scope=source.c.window,
                source="MetaTFT Explorer / Comps · 国际服单人排位", catalogUrl=CATALOG,
                catalogAt=catalog["publishedAt"], discoveryAt=data.get("asOf"), startedAt=min(times), asOf=max(times),
                minGames=MIN_GAMES, complete=not errors, results=results, errors=errors, playerSelection=data.get("playerSelection"),
                limitations=["四档均为 MetaTFT 段位池，逐级包含，与玩家本人当局段位可能不同。固定盘不代表开局成功率。",
                             "原盘均名减候选均名，正数表示候选更靠前。小样本只报席位数。",
                             "95% 区间按独立席位近似估算，未校正同桌、复玩和候选初筛偏差，不证明换卡收益。",
                             "原始分桶各自取数，上游滚动更新，分组不跨查询相减或强行配平。"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="手工、阵容发现或已导出的研究名单")
    parser.add_argument("--players", type=Path, help="高分玩家研究 report.json，可独立运行或追加到 --input")
    parser.add_argument("--limit", type=int, default=4, help="仅限制新选取的玩家路线数量")
    parser.add_argument("--priority", action="append", default=[], help="优先纳入的玩家路线 ID，可重复")
    parser.add_argument("--export-input", type=Path, help="保存独立可重放的合并候选名单")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--offline", action="store_true", help="用上一个成功批次或 --batch 指定的缓存复核")
    parser.add_argument("--batch", help="原始批次名。在线仅在当前批次范围内接续")
    args = parser.parse_args()
    output = args.output.resolve()
    check(args.input or args.players, "至少提供 --input 或 --players")
    inputs = {p.resolve() for p in (args.input, args.players) if p}
    outputs = [output] + ([args.export_input.resolve()] if args.export_input else [])
    check(len(set(outputs)) == len(outputs) and all(not p.is_relative_to(DATA.parents[1])
          and p not in inputs and p.suffix == ".json" for p in outputs), "请指定仓库外的独立 JSON 输出路径")
    data = load(args.input) if args.input else {}
    batch = args.batch or (load(output)["batch"] if args.offline else datetime.now(CN).strftime("%Y%m%d-%H%M%S-%f"))
    check(re.fullmatch(r"[A-Za-z0-9_-]+", batch), "批次名无效")
    folder = output.parent/"raw"/batch
    archive = Archive(folder, args.offline)
    try:
        source = Source(archive)
        if args.input:
            validate_input(data, source.c)
        if archive.cache and not args.offline:
            earliest = min(datetime.fromisoformat(r["asOf"]) for r in archive.cache.values())
            check(0 <= (datetime.now(CN)-earliest).total_seconds() <= 1800, "批次超过 30 分钟，请另开一批")
        if args.players:
            data = pick_players(source, data, load(args.players), archive.get(CATALOG)["data"], args.limit, args.priority)
        identity = folder.parent/(batch+"-bindings.json")
        routes = load(identity) if args.offline else bindings()
        if not args.offline:
            save(identity, routes)
        report = run(source, data, routes)
        if report["complete"] and args.export_input:
            save(args.export_input.resolve(), data)
        target = output if report["complete"] else output.parent/"partial"/(batch+".json")
        save(target, report)
        print(f"{target} · {len(report['results'])} 条 · 失败 {len(report['errors'])} 条 · 取数 {archive.calls} 次")
        return 0 if report["complete"] else 1
    finally:
        archive.close()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ERRORS + (subprocess.SubprocessError,) as exc:
        print(f"停止本批并保留旧报告 · {exc}", file=sys.stderr)
        sys.exit(1)
