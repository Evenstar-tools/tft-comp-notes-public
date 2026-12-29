"""Find unlisted TFT boards from ranked finishes. Write public, verified examples only."""
import argparse
import json
import math
import threading
from concurrent.futures import ThreadPoolExecutor
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import quote, urlencode, urljoin, urlsplit

from guide_stats_window import current_cohort, explorer_request, EXPLORER_ITEM_ALIASES
from research_players_source import REGIONS

DATA = Path(__file__).resolve().parents[1] / "data"
OUTPUT = DATA / "lineup-discoveries.json"
SITE = "https://tftnotes.com"
META = "https://www.metatft.com"
API = "https://api-hc.metatft.com/tft-explorer-api/"
RANKS = {"CHALLENGER": "王者", "GRANDMASTER": "宗师"}
CN = timezone(timedelta(hours=8))
LIMIT = 10
AKALI = {"DA_Akali_TrueDamage19": "akali-true-damage", "DA_AkaliKDA19": "akali-kda"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def date(ms):
    return datetime.fromtimestamp(ms / 1000, CN).strftime("%Y-%m-%d %H:%M")


def distribution(rows, wanted=None):
    counts = [0] * 8
    for row in rows:
        if wanted and sorted(row["units_traits"].split("|")[0].split("&")) != sorted(wanted):
            continue
        ns = row["placement_count"]
        check(len(ns) == 8 and all(type(n) is int and n >= 0 for n in ns)
              and row.get("total_games", sum(ns)) == sum(ns), "名次分桶异常")
        counts = [x+y for x, y in zip(counts, ns)]
    n = sum(counts)
    return dict(games=n, mean=round(sum(i*v for i, v in enumerate(counts, 1))/n, 2) if n >= 100 else None,
                top4=sum(counts[:4])/n if n >= 100 else None)


def role(board, label):
    return {u for r in board["roles"] if r["label"] == label for u in r["units"]}


def nearest(units, boards):
    """Skip exact rosters and obvious level transitions. Do not force unrelated teams into a family."""
    us = set(units)
    candidates = []
    for b in boards:
        others = set(b["units"])
        common = len(us & others)
        if us == others or (us < others and len(others) == len(us)+1):
            return None
        if len(others) == len(us) and not b["stage"]:
            carry = bool(us & role(b, "主C"))
            tank = bool(us & role(b, "主坦"))
            candidates.append((common, carry, tank, b))
    if not candidates:
        return None
    n, carry, _, match = max(candidates, key=lambda x: x[:3])
    delta = len(us) - n
    if carry and delta <= 2:
        return ("single" if delta == 1 else "multi"), match, n
    if delta >= 3 and all(len(us & set(b["units"])) / max(len(us), len(b["units"])) <= 2/3 for b in boards):
        return "new", None, n
    return None


def filter_player(game, cohort, start, end):
    rank = (game.get("summoner_rating") or "").split()
    return (game["set"] == cohort.set_name and str(game["queue"]) == cohort.match_queue
            and game["patch"] == cohort.window["patch"] and game["b_patch_version"] == cohort.window["b_patch"]
            and start <= game["__time"] <= end and bool(rank) and rank[0] in RANKS
            and bool(re.fullmatch(r"[^#]+#[^#]+", game.get("riot_id") or ""))
            and re.fullmatch(r"[A-Z0-9]+_[0-9]+", game["match_id"]) is not None
            and game["match_id"].startswith(game["server"] + "_") and game["placement"] in range(1, 9))


def evidence_counts(rows):
    players = {(g["region"], g["name"]) for g in rows}
    seats = {(g["matchId"], g["placement"]) for g in rows}
    return dict(playerCount=len(players), games=len(seats), lobbies=len({m for m, _ in seats}))


def region_counts(rows, truncated):
    """Same seat window as row.games. A partial breakdown could misrepresent the region mix."""
    if truncated is not False:
        return []
    groups = defaultdict(list)
    for row in rows:
        region = row.get("region")
        if region not in REGIONS or not row["matchId"].startswith(region + "_"):
            return []
        groups[region].append(row)
    return [dict(region=region, **evidence_counts(groups[region])) for region in sorted(groups)]


def validate_regions(row):
    if "regions" not in row:
        return
    parts = row["regions"]
    check(row.get("truncated") is False and isinstance(parts, list) and parts, "区服统计缺少完整样本")
    fields = ("games", "lobbies", "playerCount")
    seen = set()
    for part in parts:
        check(isinstance(part, dict) and part.keys() == {"region", *fields}
              and part["region"] in REGIONS and part["region"] not in seen
              and all(type(part[k]) is int and 0 < part[k] <= part["games"] for k in fields),
              "区服统计字段异常")
        seen.add(part["region"])
    check(all(sum(part[k] for part in parts) == row[k] for k in fields), "区服统计与高分样本不符")


def absorb_history(results, prior, patch, now):
    first = {}
    if prior.get("patch") == patch:
        first.update(prior.get("history", {}))
        for item in prior.get("results", []):
            first["|".join(sorted(item["roster"]))] = [item["firstSeen"], item["firstDetected"]]
    for result in results:
        key = "|".join(sorted(result["roster"]))
        seen, detected = first.get(key, [result["firstSeen"], now])
        result["firstSeen"] = min(seen, result["firstSeen"])
        result["firstDetected"] = detected
        first.pop(key, None)
    return first


def broad_core(first, order, board, cost, boards):
    # Never require an optional 5/7-cost finisher just because it is fully equipped.
    affordable = [u for u in order if cost[u] < 5]
    if board:
        roles = role(board, "主坦") | role(board, "副C")
        pool = [u for u in affordable if u in roles] + affordable
    else:
        pool = affordable
    core = list(dict.fromkeys([first, *pool]))[:3]
    if not board and any(set(core) <= set(b["units"]) for b in boards):
        differentiator = next((u for u in affordable if not any(set(core+[u]) <= set(b["units"]) for b in boards)), None)
        if differentiator:
            core.append(differentiator)
    return core


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hide = False
        self.words = []

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.hide = True

    def handle_endtag(self, tag):
        if tag in {"script", "style"}:
            self.hide = False

    def handle_data(self, data):
        if not self.hide and data.strip():
            self.words.append(data.strip())


class Scout:
    def __init__(self):
        import requests
        self.local = threading.local()
        self.http = requests.Session
        self.lock = threading.Lock()
        self.pending_stop = False
        self.c = current_cohort(DATA)
        check(not self.c.pbe and set(self.c.window["rank"].split(",")) == {*RANKS, "MASTER", "DIAMOND"},
              "本采集仅在正式服钻石以上口径运行")
        self.now = int(time.time()*1000)
        self.start = int(datetime.fromisoformat(self.c.effective_at.replace("Z", "+00:00")).timestamp()*1000)
        self.window = max(self.start, self.now-72*3600000)
        self.high = dict(self.c.window, rank=",".join(RANKS))
        self.stat = dict(self.c.window)
        self.season = read(DATA/"season.json")
        self.names = {u["id"]: u["name"] for u in self.season["units"]}
        self.cost = {u["id"]: u["cost"] for u in self.season["units"]}
        self.ids = {v: k for k, v in self.names.items()}
        lookup = read(DATA/"ranked-lookup"/f"{self.c.set_name}-{self.c.window['patch']}-{self.c.build}-zh_cn.json")
        check(lookup.get("rankedReference") == {"set": self.c.set_name, "patch": self.c.window["patch"],
                                               "build": self.c.build, "locale": "zh_cn"}, "英雄资料不匹配")
        self.api = {u["apiName"]: AKALI.get(u["apiName"], self.ids.get(u["name"]))
                    for u in lookup["units"] if u.get("shopUnit")}
        self.reverse = {v: k for k, v in self.api.items()}
        check(set(self.reverse) == set(self.names), "英雄映射不完整")
        self.items = {i["apiName"]: i["name"] for i in lookup["items"]} | EXPLORER_ITEM_ALIASES
        catalog = self.get(SITE+"/api/guides/catalog?rum_ignore=1").json()
        check(catalog["build"] == self.c.build and catalog["seasonId"] == self.season["id"]
              and catalog["boards"], "线上目录与补丁不一致")
        self.boards = catalog["boards"]
        self.revision = catalog["publishedAt"]
        self.profiles = {}
        self.review = []

    def get(self, url, **kwargs):
        if not hasattr(self.local, "http"):
            self.local.http = self.http()
        for attempt in range(2):
            with self.lock:
                check(not self.pending_stop, "上游限流，暂停采集")
                time.sleep(.4)
            res = self.local.http.get(url, timeout=(8, 25), **kwargs)
            if res.status_code == 429:
                self.pending_stop = True
            if attempt or res.status_code not in {502, 503, 504}:
                res.raise_for_status()
                return res
            time.sleep(2)

    def explorer(self, kind, params):
        payload = self.get(API + kind, params=params).json()
        check(not payload.get("error") and not payload.get("filter_adjustment")
              and isinstance(payload.get("data"), list), "战绩接口缺数据或调整了条件")
        return payload["data"]

    def link(self, units, tab, high=False, fixed=False):
        filters = dict(self.high if high else self.stat)
        if fixed:
            filters.update(level=len(units), duplicate_unit_count=0)
        filters["unit"] = [self.reverse[u] + "-1" for u in sorted(units)]
        return META + "/explorer?" + urlencode(dict(set=self.c.set_name, tab=tab, **filters), doseq=True)

    def measure(self, units, fixed=True):
        url = self.link(units, "comps" if fixed else "units", fixed=fixed)
        exact, params, wanted, _ = explorer_request(url, self.c.set_name)
        rows = self.explorer("exact_units_traits2" if exact else "total", params)
        check(exact or len(rows) <= 1, "核心同场聚合异常")
        return dict(distribution(rows, wanted if exact else None), url=url,
                    units=[self.names[u] for u in units])

    def recent(self, units):
        source = self.link(units, "recent_matches", high=True, fixed=True)
        _, params, _, _ = explorer_request(source.replace("tab=recent_matches", "tab=comps"), self.c.set_name)
        rows = {}
        hits = self.explorer("recent_matches", params)
        for g in hits:
            if not filter_player(g, self.c, self.start, self.now) or int(g["level"]) != len(units):
                continue
            parts = [i.rsplit("_", 2) for i in g["unit_tier_numitems"]]
            if sorted(i[0] for i in parts) != sorted(self.reverse[u] for u in units):
                continue
            name, tag = g["riot_id"].rsplit("#", 1)
            slug = quote(name, safe="") + "-" + quote(tag, safe="")
            url = f"{META}/player/{g['server'].lower()}/{slug}?match={g['match_id']}"
            gear = {z.split("&")[0]: z.split("&")[1].split("|") for z in g["unit_buildNames"] if "&" in z}
            pieces = []
            for api, stars, _ in parts:
                uid = self.api[api]
                items = [self.items.get(z, z) for z in gear.get(api, [])]
                pieces.append(dict(id=uid, name=self.names[uid], stars=int(stars), items=items))
            tier, _, *score = g["summoner_rating"].split()
            seat = (g["match_id"], g["placement"])
            rows[seat] = dict(name=g["riot_id"], region=g["server"], rank=" ".join([RANKS[tier], *score]),
                              at=date(g["__time"]), ms=g["__time"], matchId=seat[0], placement=seat[1],
                              url=url, units=pieces, emblems=[i for u in pieces for i in u["items"] if "纹章" in i])
        return sorted(rows.values(), key=lambda g: g["ms"]), source, len(hits) >= 100

    def candidates(self, prior):
        groups, trend = defaultdict(Counter), defaultdict(Counter)
        for level in range(6, 11):
            params = dict(self.high, days=3, level=level, duplicate_unit_count=0,
                          formatnoarray="true", compact="true", permit_filter_adjustment="false")
            fetched = self.explorer("exact_units_traits2", params)
            check(fetched, f"{level} 级来源为空")
            for row in fetched:
                ids = row["units_traits"].split("|", 1)[0].split("&")
                if len(ids) != level or len(set(ids)) != level or not all(k in self.api for k in ids):
                    continue
                units = tuple(sorted(self.api[k] for k in ids))
                n = distribution([row])["games"]
                points = sum(i*k for i, k in enumerate(row["placement_count"], 1))
                for group in (groups[units], trend[level]):
                    group.update(n=n, points=points)
        self.group_count = len(groups)
        self.baselines = {k: v["points"]/v["n"] for k, v in trend.items()}
        buckets = defaultdict(list)
        # Retain one proven entry per lane. Other slots stay open to unseen high-rank finishes.
        watched = set()
        for entry in prior.get("results", []):
            if entry.get("verdict") == "值得试写" and all(u in self.ids for u in entry["roster"]):
                units = tuple(sorted(self.ids[u] for u in entry["roster"]))
                watched.add(units)
                groups[units].update(n=0, points=0)
        for units, counts in groups.items():
            n = counts["n"]
            if n < 3 and units not in watched:
                continue
            match = nearest(units, self.boards)
            if match:
                kind, board, overlap = match
                lift = (self.baselines[len(units)]*n-counts["points"])/(n+20)
                score = lift + .15*math.log1p(n)
                buckets[kind].append((units, board, overlap, score, units in watched))
        print("全站棋盘", len(self.boards), "高分榜去重", len(groups),
              "初选", {k: len(v) for k, v in buckets.items()}, flush=True)
        selected = []
        for kind in ("new", "multi", "single"):
            used = set()
            for units, board, overlap, _, watch in sorted(buckets[kind], key=lambda x: (-x[4], -x[3], x[0])):
                if board:
                    if board["sectionId"] in used or len(used) >= 10:
                        continue
                    used.add(board["sectionId"])
                selected.append((units, board, overlap, kind, watch))
        return selected

    def guide(self, board, incoming):
        raw = SITE + "/guides/" + quote(board["sectionId"], safe="") + "?" + urlencode({
            "team": board["teamId"], "rum_ignore": 1})
        for _ in range(3):
            response = self.get(raw, allow_redirects=False)
            if not response.is_redirect:
                break
            raw = urljoin(raw, response.headers["Location"])
            check(raw.startswith(SITE+"/guides/"), "非本站攻略直链")
            if "rum_ignore=" not in raw:
                raw += ("&" if "?" in raw else "?") + "rum_ignore=1"
        text = Text()
        text.feed(response.content.decode("utf-8"))
        body = " ".join(text.words)
        if board["guide"] not in body:
            return None
        # Be conservative when a written guide already suggests this swap.
        if all(self.names[u].split(" · ")[0].replace("医生", "") in
               (body.replace("洛克", "").replace("俄洛伊", "") if self.names[u] == "洛" else body) for u in incoming):
            return None
        return raw.replace("&rum_ignore=1", "").replace("?rum_ignore=1", "")

    def verify(self, row):
        name, tag = row["name"].rsplit("#", 1)
        url = "/".join(["https://api.metatft.com/public/profile/lookup_by_riotid",
                        row["region"].lower(), quote(name, safe=""), quote(tag, safe="")])
        if url not in self.profiles:
            self.profiles[url] = self.get(url, params=dict(source="full_profile", tft_set=self.c.set_name)).json()
        profile = self.profiles[url]
        if not profile.get("summoner") or profile["summoner"].get("is_profile_hidden"):
            return None
        game = next((g for g in profile.get("matches", []) if g.get("riot_match_id") == row["matchId"]
                     and g.get("queue_id") == 1100 and g.get("placement") == row["placement"]
                     and g.get("match_timestamp") == row["ms"]), None)
        rank = ((game or {}).get("summary", {}).get("player_rating") or "").split()
        if not rank or rank[0] not in RANKS or " ".join([RANKS[rank[0]], *rank[2:]]) != row["rank"]:
            return None
        match = self.get("https://matches3.metatft.com/" + row["matchId"] + ".json").json()
        info = match["info"]
        players = sorted(info["participants"], key=lambda p: p["placement"])
        if (match["metadata"]["match_id"] != row["matchId"] or info["queue_id"] != 1100
                or info["tft_set_core_name"] != self.c.set_name or [p["placement"] for p in players] != list(range(1, 9))):
            return None
        me = players[row["placement"]-1]
        if me.get("riotIdGameName", "") + "#" + me.get("riotIdTagline", "") != row["name"]:
            return None
        if sorted((self.api.get(u["character_id"], ""), u["tier"]) for u in me["units"]) != sorted(
                (u["id"], u["stars"]) for u in row["units"]):
            return None
        packed = {k: v for k, v in row.items() if k != "ms"}
        packed["lobby"] = [dict(placement=p["placement"], level=p["level"],
                                    units=[self.api[u["character_id"]] for u in p["units"]
                                           if u["character_id"] in self.api]) for p in players]
        return packed

    def examples(self, rows):
        import requests
        best = min(rows, key=lambda r: (r["placement"], -r["ms"]))
        loss = next((r for r in rows[::-1] if r["placement"] >= 5), rows[-1])
        chosen, seen = [], set()
        for row in (best, rows[0], loss, rows[-1], rows[-2]):
            player = row["region"], row["name"]
            if player in seen:
                continue
            seen.add(player)
            try:
                example = self.verify(row)
            except requests.HTTPError as exc:
                if exc.response is None or exc.response.status_code not in (403, 404):
                    raise
                continue
            if example:
                chosen.append(example)
                if len(chosen) == 3:
                    break
        return chosen

    def sample(self, candidate):
        units, board, overlap, lane, watched = candidate
        trace = dict(lane=lane, board=board["guide"] if board else "独立候选", level=len(units),
                     units="、".join(self.names[u] for u in units), status="已初选")
        self.review.append(trace)
        previous = board["units"] if board else []
        incoming = sorted(set(units)-set(previous)) if board else []
        outgoing = sorted(set(previous)-set(units))
        guide = self.guide(board, incoming) if board else None
        if board and not guide:
            trace["status"] = "正文已有提及或未核到原文"
            return None
        rows, source, truncated = self.recent(units)
        recent = evidence_counts([r for r in rows if r["ms"] >= self.window])
        counts = evidence_counts(rows)
        trace.update(**counts, source=source, days=recent["playerCount"], truncated=truncated)
        if recent["lobbies"] < 2 or recent["playerCount"] < 2:
            trace["status"] = "72 小时内不同玩家或桌数不足 2"
            return None
        frequent = Counter(u["id"] for r in rows for u in r["units"] if len(u["items"]) == 3)
        if len(frequent) < 2:
            trace["status"] = "带装分工不明"
            return None
        order = sorted(units, key=lambda u: (-frequent[u], u))
        if board:
            carries = role(board, "主C") & set(units)
            if not any(frequent[k]*3 >= len(rows) for k in carries):
                trace["status"] = "与原盘主 C 分工不同，待核"
                return None
            first = next(k for k in order if k in carries)
        else:
            first = order[0]
        core = broad_core(first, order, board, self.cost, self.boards)
        if len(core) < 3:
            trace["status"] = "高费卡过多，缺少可比底盘"
            return None
        trace["core"] = "、".join(self.names[u] for u in core)
        stats = dict(variant=self.measure(units), original=self.measure(previous) if previous else None,
                     core=self.measure(core, fixed=False))
        trace.update(fixed=stats["variant"], family=stats["core"])
        if not stats["variant"]["games"] or not stats["core"]["games"]:
            trace["status"] = "钻石以上未核到同口径样本"
            return None
        gear = []
        for hero in dict.fromkeys([first, *order[:3], *incoming]):
            items = Counter(i for g in rows for u in g["units"] if u["id"] == hero for i in set(u["items"]))
            top = sorted(items.items(), key=lambda x: (-x[1], x[0]))[:2]
            if top:
                gear.append(self.names[hero]+" · "+"、".join(f"{item} {n} 次" for item, n in top))
        def translate(roster):
            return [self.names[u] for u in roster]
        if board:
            name = board["guide"] + " · " + "、".join(translate(incoming))
            change = "下" + "、".join(translate(outgoing)) + "，上" + "、".join(translate(incoming))
        else:
            name = "、".join(translate(core[:3]))
            change = f"同级已收录棋盘最多重合 {overlap} 人，{self.names[first]}带满三件见于 {frequent[first]} 条。"
        main, fixed = stats["core"], stats["variant"]
        competitive = not board or (stats["original"]["games"] >= 100
                                     and fixed["games"] >= 100 and fixed["mean"] < stats["original"]["mean"])
        promising = (main["games"] >= 1000 and main["mean"] < 4.50 and fixed["games"] >= 100
                     and fixed["mean"] < 4.50 and counts["playerCount"] >= 10 and competitive
                     and any(g["placement"] > 4 for g in rows) and any(g["placement"] < 3 for g in rows))
        if promising:
            note = "核心同场和固定盘均名均低于 4.50，先复核进场和转阵。"
        elif main["games"] < 1000 or fixed["games"] < 100:
            note = "核心同场不足千场或固定盘不足百场，继续观察。"
        elif main["mean"] >= 4.50:
            note = "核心同场均名未优于 4.50，不能只看成型盘。"
        elif fixed["mean"] >= 4.50:
            note = "固定盘均名未优于 4.50，需再看同体系其他补位。"
        elif not competitive:
            note = "同级原盘样本少或换人后均名未改善。"
        else:
            note = "高分复现或胜负样例仍少，继续观察。"
        emblems = Counter(i for r in rows for i in set(r["emblems"]))
        if "smeech" in units:
            note += "史密奇可提供纹章，结算带转不代表开局要转。"
        elif emblems:
            crest, equipped = emblems.most_common(1)[0]
            if equipped * 2 >= len(rows):
                note = f"高分 {len(rows)} 条里 {equipped} 条有{crest}，需单验无转表现。" + note
        if len(units) == 10:
            promising = False
            note = "十级上限盘，需回看八九级的过渡和失败局。"

        high_mean = sum(r["placement"] for r in rows)/len(rows)
        players = counts["playerCount"]
        # Same-level lift is a queueing heuristic, never a published performance estimate.
        score = ((self.baselines[len(units)]-high_mean)*players/(players+20) + .15*math.log1p(players)
                 + .2*players/counts["games"])
        trace.update(status=note, mean=round(high_mean, 2))
        score -= 2 * (len(units) == 10) + 1 * (fixed["games"] < 100)
        print(name, "高分", counts["games"], round(high_mean, 2), "钻+", fixed["games"], fixed["mean"], "核心",
              main["games"], main["mean"], flush=True)
        item = dict(id=".".join(units), name=name, level=len(units), kind="variant" if board else "new",
                    guide=board["guide"] if board else None, guideUrl=guide, roster=translate(units),
                    original=translate(previous), out=translate(outgoing), into=translate(incoming), change=change,
                    gearChanges=gear, firstSeen=rows[0]["at"], latestSeen=rows[-1]["at"], **counts,
                    recent=recent, stats=stats, verdict="值得试写" if promising else "待复核",
                    note=note, source=source, truncated=truncated)
        regions = region_counts(rows, truncated)
        if regions:
            item["regions"] = regions
        return dict(item=item, trace=trace, rows=rows, priority=(promising, watched, score),
                    family=board["sectionId"] if board else frozenset(core[:3]))

    def run(self, prior):
        same = prior if prior.get("patch") == self.c.version else {}
        candidates = self.candidates(same)
        results, records = [], {}
        with ThreadPoolExecutor(max_workers=3) as workers:
            ranked = [d for d in workers.map(self.sample, candidates) if d]
            ranked.sort(key=lambda d: d["priority"], reverse=True)
            plan = []
            for lane, limit in (("new", 3), ("multi", 4), ("single", 3)):
                selected = 0
                lane_families = set()
                for d in ranked:
                    if d["trace"]["lane"] != lane or d["family"] in lane_families:
                        continue
                    if lane == "new" and any(len(set(d["item"]["roster"]) & set(p["item"]["roster"])) >=
                                             min(d["item"]["level"], p["item"]["level"])-1
                                             for p in plan if p["trace"]["lane"] == lane):
                        continue
                    lane_families.add(d["family"])
                    plan.append(d)
                    selected += 1
                    if selected == limit:
                        break
            plan.sort(key=lambda d: d["priority"], reverse=True)
            for data, examples in zip(plan, workers.map(self.examples, [x["rows"] for x in plan])):
                item = data["item"]
                if not examples:
                    data["trace"]["status"] = "玩家档案或八席原始对局未完整匹配"
                    continue
                if len(examples) < 2:
                    item.update(verdict="待复核", note="仅核到一名玩家的公开战绩，继续观察。")
                item["examples"] = examples
                data["trace"]["status"] = "入选 · " + item["verdict"]
                for row in data["rows"]:
                    records[row["matchId"], row["placement"]] = row
                results.append(item)
        check(results, "本轮没有可复核战绩，保留现有快照")
        check(self.get(SITE+"/api/guides/catalog?rum_ignore=1").json()["publishedAt"] == self.revision,
              "采集期间线上攻略有变更，请重新对照")
        now = date(self.now)
        history = absorb_history(results, same, self.c.version, now)
        sizes = evidence_counts(records.values())
        return dict(asOf=now, patch=self.c.version, build=self.c.build, scope=self.stat,
                    coverage=dict(boards=len(self.boards), guides=len({b["sectionId"] for b in self.boards}),
                                  groups=self.group_count, players=sizes["playerCount"], lobbies=sizes["lobbies"],
                                  records=sizes["games"]), results=results, history=history)

    def write_review(self, path):
        lines = [f"# 高分阵容初筛 · {self.c.version} · {date(self.now)}", "",
                 "高分逐局只计本人宗师和王者，按席位去重。少于 50 条不展示均名。带 * 的来源返回 100 条，首见只代表当前可见记录。",
                 "", "| 类型 | 对照攻略 | 名单 | 高分玩家 / 席位 / 桌 | 高分均名 | 钻+同级盘 | 钻+核心同场 | 结论 |",
                 "|---|---|---|---:|---:|---:|---:|---|"]
        def cell(stats):
            if not stats:
                return "—"
            metric = f" · {stats['mean']:.2f}" if stats["mean"] is not None else ""
            return f"[{stats['games']}{metric}]({stats['url']})"
        for row in sorted(self.review, key=lambda r: (r["lane"], r["units"])):
            label = {"new":"独立", "single":"单换", "multi":"多换"}[row["lane"]]
            n = row.get("games", 0)
            size = f"{row['playerCount']} / {n} / {row['lobbies']}" if "games" in row else "—"
            if row.get("truncated"):
                size += " *"
            mean = f"{row['mean']:.2f}" if n >= 50 and row.get("mean") else "—"
            lines.append(f"| {label} | {row['board']} | {row['units']} | {size} | {mean} | "
                         f"{cell(row.get('fixed'))} | {cell(row.get('family'))} | {row['status']} |")
        path.write_text("\n".join(lines)+"\n", encoding="utf-8")


def validate(report):
    c = current_cohort(DATA)
    check(report["patch"] == c.version and report["build"] == c.build and report["scope"] == c.window, "补丁或段位不符")
    results = report["results"]
    check(1 <= len(results) <= LIMIT and len({r["id"] for r in results}) == len(results), "条目为空或重复")
    names = {u["id"]: u["name"] for u in read(DATA/"season.json")["units"]}
    for row in results:
        after, before = set(row["roster"]), set(row["original"])
        check(len(after) == len(row["roster"]) == row["level"] and 6 <= row["level"] <= 10, "人口不符")
        check(row["firstSeen"] <= row["latestSeen"] <= report["asOf"] and row["firstDetected"] <= report["asOf"],
              "时间倒挂")
        check(row["games"] >= row["lobbies"] >= 2 and row["games"] >= row["playerCount"] >= 2
              and min(row["recent"]["playerCount"], row["recent"]["lobbies"]) >= 2, "复现不足")
        validate_regions(row)
        if row["kind"] == "variant":
            check(len(before) == len(after) and before-after == set(row["out"]) and after-before == set(row["into"])
                  and row["guideUrl"].startswith(SITE+"/guides/") and row["stats"]["original"], "换人或攻略链接错误")
        else:
            check(row["kind"] == "new" and not (before or row["into"] or row["out"] or row["guide"]
                                                   or row["guideUrl"] or row["stats"]["original"]), "独立盘混入原阵")
        for k, stat in row["stats"].items():
            if stat is None:
                continue
            exact, params, _, _ = explorer_request(stat["url"], c.set_name)
            check(stat["url"].startswith(META+"/explorer?") and all((k, v) in params for k, v in c.window.items())
                  and (exact == (k != "core")), "来源或战绩窗口错误")
            check((stat["games"] < 100 and stat["mean"] is None and stat["top4"] is None) or
                  (stat["games"] >= 100 and 1 <= stat["mean"] <= 8 and 0 <= stat["top4"] <= 1), "样本与指标不符")
        check(1 <= len(row["examples"]) <= 3 and row["examples"][0].get("lobby"), "缺少逐局实例")
        for example in row["examples"]:
            check({u["name"] for u in example["units"]} == after and
                  all(names[u["id"]] == u["name"] for u in example["units"]), "棋子映射不符")
            url = urlsplit(example["url"])
            check(url.scheme == "https" and url.netloc == "www.metatft.com" and url.path.startswith("/player/")
                  and re.fullmatch(r"[a-z0-9]+_[0-9]+", example["matchId"], re.I)
                  and not re.search(r"[\s<>()[\]]", example["url"])
                  and url.query == "match="+example["matchId"] and example["rank"][:2] in RANKS.values(), "战绩链接或本人段位错误")
            check("lobby" in example, "缺少同场名次")
            lobby = example["lobby"]
            check([p["placement"] for p in lobby] == list(range(1, 9))
                  and {names[i] for i in lobby[example["placement"]-1]["units"]} == after, "同场席位不匹配")


def summary(report):
    # Never interpret player names as Markdown/mentions in the workflow summary.
    def plain(text):
        return re.sub(r"[^\w ·.、#，：\-]", " ", text)

    coverage = report["coverage"]
    lines = [f"## 阵容发现 · {report['patch']} · {report['asOf']} 北京时间",
             f"对照 {coverage['guides']} 篇攻略、{coverage['boards']} 张棋盘，扫描 {coverage['groups']} 种高分名单。", ""]
    for row in report["results"]:
        core = row["stats"]["core"]
        metric = f" · 均名 {core['mean']:.2f}" if core["mean"] is not None else ""
        players = " · ".join(
            f"[{plain(m['name'])} · {plain(m['rank'])} #{m['placement']}]({m['url']})"
            for m in row["examples"])
        limit = "（仅最近 100 条）" if row["truncated"] else ""
        lines.extend([f"### {row['verdict']} · {row['level']} 级 · {plain(row['name'])}",
                      plain(row["change"]), "",
                      f"- 钻石以上核心同场 {core['games']:,} 席{metric} · {plain(row['note'])}",
                      f"- 高分首见 {row['firstSeen']}{limit} · {row['playerCount']} 人 · {players}", ""])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="offline validation")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--prior", type=Path, help="previous snapshot for first observation times")
    parser.add_argument("--review", type=Path, help="local candidate review in Markdown")
    parser.add_argument("--summary", type=Path, help="editor review with public match links")
    args = parser.parse_args()
    if args.check:
        sample = read(args.output)
        validate(sample)
        if args.summary:
            args.summary.write_text(summary(sample), encoding="utf-8")
        print("阵容发现快照通过")
        return
    prior = args.prior or args.output
    collector = Scout()
    sample = collector.run(read(prior) if prior.exists() else {})
    if args.review:
        collector.write_review(args.review)
    validate(sample)
    with NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=args.output.parent, delete=False) as f:
        json.dump(sample, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    Path(f.name).replace(args.output)
    if args.summary:
        args.summary.write_text(summary(sample), encoding="utf-8")
    print("阵容发现", sample["coverage"])


if __name__ == "__main__":
    main()
