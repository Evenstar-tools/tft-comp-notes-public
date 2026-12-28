"""Read-only ranked Explorer queries. Keep raw public responses outside the repository."""
import json
import math
import re
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qsl, urlencode, urlsplit

from guide_stats_window import current_cohort, explorer_effect_levels, explorer_request, scoped_url


DATA = Path(__file__).resolve().parents[1] / "data"
CN = timezone(timedelta(hours=8))
CATALOG = "https://tftnotes.com/api/guides/catalog?rum_ignore=1"
EXPLORER = "https://www.metatft.com/explorer?"
API = "https://api-hc.metatft.com/tft-explorer-api/"
COMPS = "https://api-hc.metatft.com/tft-comps-api/"
TIERS = (("diamond", "钻石以上"), ("master", "大师以上"), ("grandmaster", "宗师以上"), ("challenger", "王者"))
FORMS = {"DA_Akali_TrueDamage19": "akali-true-damage", "DA_AkaliKDA19": "akali-kda"}
MIN_GAMES = 100


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as fp:
        json.dump(payload, fp, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        fp.write("\n")
    temp = Path(fp.name)
    try:
        if load(temp) != payload:
            raise ValueError("写入后读回不一致")
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def now():
    return datetime.now(CN).isoformat(timespec="seconds")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def identity(url):
    return url.split("?")[0], tuple(sorted(parse_qsl(urlsplit(url).query, keep_blank_values=True)))


def window(cohort, tier):
    index = [key for key, _ in TIERS].index(tier)
    return dict(cohort.window, rank=",".join(sorted(k.upper() for k, _ in TIERS[index:])))


class Archive:
    """One serial connection. Exact repeats reuse their archived response, including offline replay."""

    def __init__(self, folder, offline=False):
        self.folder = folder
        self.offline = offline
        self.cache = {}
        self.used = set()
        self.failed = set()
        self.stop = False
        self.next_request = 0
        self.session = None
        self.calls = 0
        if offline:
            check(folder.is_dir(), "找不到指定的原始批次")
        for file in folder.glob("*.json"):
            record = load(file)
            key = identity(record["url"])
            check(key not in self.cache, "同批次存在重复来源")
            check(datetime.fromisoformat(record["asOf"]).tzinfo and isinstance(record["data"], dict)
                  and not record["data"].get("error") and not record["data"].get("filter_adjustment"),
                  "原始批次格式错误")
            self.cache[key] = record

    def get(self, url, refresh=False):
        key = identity(url)
        self.used.add(key)
        if key in self.cache and (not refresh or self.offline):
            return self.cache[key]
        check(not self.offline, "离线批次缺少这项原始查询")
        check(not self.stop, "上游已限流，本批停止取数")
        check(key not in self.failed, "同批来源前次取数失败")
        check(url == CATALOG or re.fullmatch(r"https://matches3\.metatft\.com/[A-Z0-9]+_[0-9]+\.json", url) or key[0] in {
            API+"exact_units_traits2", API+"total", API+"recent_matches", COMPS+"comps_stats", COMPS+"comps_data"
        }, "来源超出公开查询范围")
        import requests
        if self.session is None:
            self.session = requests.Session()
        time.sleep(max(0, self.next_request-time.monotonic()))
        self.next_request = time.monotonic()+.65
        self.calls += 1
        try:
            response = self.session.get(url, timeout=(8, 25), allow_redirects=False)
            if response.status_code == 429:
                self.stop = True
            check(response.status_code == 200, f"公开来源 HTTP {response.status_code}")
            data = response.json()
            check(isinstance(data, dict) and not data.get("error") and not data.get("filter_adjustment"),
                  "公开来源报错或擅自调整了筛选")
        except (ValueError, requests.RequestException) as exc:
            self.failed.add(key)
            msg = str(exc) if type(exc) is ValueError else type(exc).__name__
            raise ValueError(f"{msg} · {key[0].rsplit('/', 1)[-1]}") from exc
        entry = dict(url=url, asOf=now(), data=data)
        if not refresh:
            file = self.folder / f"{len(self.cache)+1:05d}.json"
            check(not file.exists(), "原始批次序号冲突")
            save(file, entry)
            self.cache[key] = entry
        return entry

    def close(self):
        if self.session:
            self.session.close()


def validate_counts(counts, total=None):
    check(isinstance(counts, list) and len(counts) == 8 and all(type(n) is int and n >= 0 for n in counts)
          and (total is None or (type(total) is int and sum(counts) == total)), "名次分桶或样本总数异常")
    return counts


def aggregate(payload, wanted=None, traits=()):
    rows = payload.get("data")
    check(not payload.get("error") and not payload.get("filter_adjustment") and isinstance(rows, list)
          and (wanted or len(rows) <= 1), "聚合记录缺失或筛选被更改")
    result = [0]*8
    for row in rows:
        if wanted:
            roster, active = row["units_traits"].split("|", 1)
            if sorted(roster.split("&")) != sorted(wanted) or any(group.isdisjoint(active.split("&")) for group in traits):
                continue
        check("total_games" not in row or type(row["total_games"]) is int, "席位总数无效")
        ns = validate_counts(row["placement_count"], row.get("total_games"))
        result = [x+y for x, y in zip(result, ns)]
    return result


def measure(counts, url, at, label, units=()):
    count = sum(validate_counts(counts))
    enough = count >= MIN_GAMES
    return dict(games=count, mean=round(sum(i*n for i, n in enumerate(counts, 1))/count, 3) if enough else None,
                top4=round(sum(counts[:4])/count, 5) if enough else None,
                win=round(counts[0]/count, 5) if enough else None,
                bottom2=round(sum(counts[-2:])/count, 5) if enough else None,
                url=url, units=list(units), asOf=at, label=label, counts=counts)


def contrast(original, variant):
    """Descriptive difference. Its interval ignores repeat players, lobbies and candidate selection."""
    if not original or not variant or original["mean"] is None or variant["mean"] is None:
        return dict(delta=None, interval=None)
    def moments(s):
        values = list(enumerate(s["counts"], 1))
        n = s["games"]
        mean = sum(i*k for i, k in values)/n
        return mean, sum(k*(i-mean)**2 for i, k in values)/(n*(n-1))
    before, v1 = moments(original)
    after, v2 = moments(variant)
    diff = before-after
    margin = 1.96*math.sqrt(v1+v2)
    return dict(delta=round(diff, 3), interval=[round(diff-margin, 3), round(diff+margin, 3)])


class Source:
    def __init__(self, archive):
        self.archive = archive
        self.c = current_cohort(DATA)
        check(not self.c.pbe and self.c.window == window(self.c, "diamond") and not self.c.launch_transition,
              "当前不是可用的钻石以上正式服批次")
        season = load(DATA/"season.json")
        self.edition = season["id"]
        lookup = load(DATA/"ranked-lookup"/f"{self.c.set_name}-{self.c.window['patch']}-{self.c.build}-zh_cn.json")
        check(lookup["rankedReference"] == dict(set=self.c.set_name, patch=self.c.window["patch"],
                                                build=self.c.build, locale="zh_cn"), "赛季棋子映射过期")
        self.names = {u["id"]: u["name"] for u in season["units"]}
        self.ids = {v: k for k, v in self.names.items()}
        self.cost = {u["id"]: u["cost"] for u in season["units"]}
        self.traits = {u["id"]: u["traits"] for u in season["units"]}
        self.trait_ids = {t["nameEn"].casefold(): t["id"] for t in season["traits"]}
        self.trait_info = {self.trait_ids[t["en_name"].casefold()]: t for t in lookup["traits"]
                           if t.get("en_name", "").casefold() in self.trait_ids}
        self.api = {FORMS.get(u["apiName"], self.ids.get(u["name"])): u["apiName"]
                    for u in lookup["units"] if u.get("shopUnit")}
        check(set(self.api) == set(self.names) and len(self.names) == len(self.ids), "棋子映射不完整")
        self.items = {u["name"]: u["apiName"] for u in lookup["items"] if "纹章" in u.get("name", "")}
        families = load(DATA/"guide-family-map.json")
        self.model = families["model"]
        self.families = {row["clusterId"]: row for row in families["rows"]}
        placements = load(DATA/"guide-placement.json")
        check(placements["build"] == self.c.build and placements["edition"] == self.c.edition
              and placements["queue"] == self.c.queue and placements["patch"].endswith(self.c.version),
              "原攻略战绩批次与当前构建不同")
        self.records = placements["records"]

    def units(self, roster):
        check(isinstance(roster, list) and all(isinstance(u, str) for u in roster), "名单必须是中文名或棋子 ID 数组")
        ids = [self.ids.get(u, u) for u in roster]
        check(len(set(ids)) == len(ids) and all(u in self.names for u in ids), "阵容有重复或未知棋子")
        return ids

    def link(self, units, tier, fixed=True, stars=None, filters=(), equipped=()):
        scope = window(self.c, tier)
        if fixed:
            scope.update(level=len(units)+("baron-nashor" in units), duplicate_unit_count=0)
        stars = stars or {}
        check(set(stars) <= set(units), "筛选星级的棋子不在场")
        check(set(equipped) <= set(units) and not set(equipped) & set(stars) and (not equipped or not fixed),
              "装备条件与查询范围冲突")
        choices = [",".join(f"{self.api[u]}-1_.*_{n}" for n in (1, 2, 3)) if u in equipped
                   else self.api[u]+"-1"+(f"_{stars[u]}" if u in stars else "") for u in sorted(units)]
        params = dict(set=self.c.set_name, tab="comps" if fixed else "units", **scope, unit=choices)
        return EXPLORER + urlencode([*params.items(), *filters], doseq=True)

    def query(self, url, tier, label, units=(), *, projection=None):
        check(url.startswith(EXPLORER), "战绩必须是 Explorer 查询")
        url = scoped_url(url, window(self.c, tier))
        pairs = parse_qsl(urlsplit(url).query, keep_blank_values=True)
        # The routine collector does not use whole-board star counts or global item filters.
        extra = []
        for k, v in pairs:
            if k == "unit" and v.startswith("!"):
                check(v[1:] in {name+"-1" for name in self.api.values()}, "换卡排除项无效")
                extra.append(("unit_unique", v))
            if k == "3_star_count":
                check(re.fullmatch(r"\d{1,2}(-(\d{1,2}|any))?", v), "三星数量筛选无效")
                extra.append((k, v))
            if k == "item":
                check(v.lstrip("!") in {name+"-1" for name in self.items.values()} and not v.startswith("!!"),
                      "纹章筛选无效")
                extra.append(("item_unique", v))
        base = EXPLORER + urlencode([(k, v) for k, v in pairs if k not in {"3_star_count", "item"}
                                    and not (k == "unit" and v.startswith("!"))])
        exact, params, wanted, traits = explorer_request(base, self.c.set_name)
        check(not exact or (wanted and ("duplicate_unit_count", "0") in params), "固定盘缺少完整名单或重复棋子限制")
        api = API + ("exact_units_traits2" if exact else "total") + "?" + urlencode(params+extra)
        record = self.archive.get(api)
        if projection:
            check(exact and not traits, "仅可从无羁绊限制的固定盘拆分实际档位")
            traits = [set(projection)]
            url += "&" + urlencode({"trait": ",".join(projection)})
        counts = aggregate(record["data"], wanted if exact else None, traits)
        return measure(counts, url, record["asOf"], label, [self.names[u] for u in units])

    def study(self, units, tier, label, *, projection=None, **kwargs):
        return self.query(self.link(units, tier, **kwargs), tier, label, units, projection=projection)

    def flex(self, core, add, remove, level, tier, label, filters=()):
        check(not set(core) & (set(add) | set(remove)) and add and remove, "宽松对照的两组换牌不互斥")
        scope = [("level", level), ("duplicate_unit_count", 0),
                 *(("unit", "!"+self.api[u]+"-1") for u in sorted(remove)), *filters]
        return self.study(core+add, tier, label, fixed=False, filters=scope)

    def trait_changes(self, original, variant):
        """Use the actual number of distinct on-board units to identify lost trait breakpoints."""
        def natural(roster):
            return Counter(t for u in roster for t in self.traits[u])
        before, after = natural(original), natural(variant)
        for trait in sorted(before):
            info = self.trait_info.get(trait)
            if not info or after[trait] >= before[trait]:
                continue
            steps = explorer_effect_levels(info)
            threshold = max((t for t in steps if t <= before[trait]), default=0)
            if threshold < 3 or after[trait] >= threshold:
                continue
            if len(set(steps)) != len(steps) and info["apiName"] != "DA_TrueDamage19":
                continue
            values = [f"{info['apiName']}_{i}" for i, t in enumerate(steps, 1) if t >= threshold]
            yield dict(id=trait, name=info["name"], threshold=threshold, values=values,
                       before=before[trait], after=after[trait])

    def native(self, binding, tier):
        model = self.archive.get(COMPS+"comps_data?queue="+self.c.match_queue)["data"]
        api = COMPS+"comps_stats?" + urlencode(dict(window(self.c, tier), permit_filter_adjustment="false"))
        payload = self.archive.get(api)["data"]
        for item in (payload, model):
            check(not item.get("filter_adjustment") and not item.get("error")
                  and item["tft_set"] == self.c.set_name and str(item["queue_id"]) == self.c.match_queue
                  and item["cluster_id"] == self.model, "原生体系队列、赛季或模型已变")
        start = datetime.fromisoformat(self.c.effective_at.replace("Z", "+00:00"))
        at = datetime.fromtimestamp(payload["updated"]/1000, CN)
        patch = payload.get("resolved_patch")
        check(start <= at <= datetime.now(CN)+timedelta(minutes=5) and (not patch or (patch["patch"] == self.c.window["patch"]
              and (patch.get("b_patch_version") or "") == self.c.window["b_patch"])), "原生体系补丁不符")
        cid = binding["clusterId"]
        groups = model["results"]["data"]
        check(groups["cluster_id"] == self.model and str(groups["cluster_details"][cid]["Cluster"]) == cid,
              "原生体系绑定已失效")
        family, live = self.families[cid], groups["cluster_details"][cid]
        members = sorted(x.strip() for x in live["units_string"].split(","))
        fragment = "-".join(x.strip() for x in live["name_string"].split(","))
        check(not family.get("trendOnly") and not family.get("reviewHold") and binding["url"] == family["url"]
              and sorted(family["representativeUnits"]) == members and re.fullmatch(r"[\w-]+", fragment),
              "原生体系代表名单或来源已变，等待人工核对")
        totals = [row["places"][0] for row in payload["results"] if row["cluster"] == ""]
        rows = [row for row in payload["results"] if row["cluster"] != ""]
        mapping = {str(row["cluster"]): row for row in rows}
        check(len(totals) == 1 and totals[0] > 0 and len(rows) == len(mapping)
              and totals[0] == sum(row["count"] for row in rows) and cid in mapping, "原生体系分组合计不符")
        row = mapping[cid]
        check(len(row["places"]) == 9 and row["places"][8] == row["count"], "原生体系名次分布缺失")
        counts = validate_counts(row["places"][:8], row["count"])
        link = scoped_url("https://www.metatft.com/comps#"+fragment, window(self.c, tier))
        return dict(measure(counts, link, at.isoformat(timespec="seconds"), "原生体系 · "+binding["title"]),
                    kind="native", clusterId=cid, apiUrl=api)

    def system(self, binding, tier):
        if not binding:
            return None
        if binding.get("source") == "体系聚类":
            return self.native(binding, tier)
        if binding.get("source") != "体系样本":
            return None
        rows = [r for r in self.records if r.get("systemSample") and not r.get("sourcePeriod")
                and r.get("build", self.c.build) == self.c.build and r["conditions"]["kind"] == "core"
                and not r["conditions"].get("population") and r["url"] == binding["url"]
                and not r.get("detailOnly") and not r.get("promotionCore")]
        check(len(rows) == 1, "攻略核定体系未唯一匹配")
        row = rows[0]
        label = "核定体系 · "+row["sampleScope"]
        units = row["conditions"].get("coreRoster", [])
        counts = [0]*8
        links, times = [], []
        for part in row.get("queryParts", [{"url": row["url"]}]):
            added = self.query(part["url"], tier, label)
            times.append(added["asOf"])
            source = dict(url=added["url"])
            removed = [0]*8
            if part.get("excludeUrl"):
                exclude = self.query(part["excludeUrl"], tier, label)
                times.append(exclude["asOf"])
                removed = exclude["counts"]
                source["excludeUrl"] = exclude["url"]
            delta = validate_counts([a-b for a, b in zip(added["counts"], removed)])
            counts = [a+b for a, b in zip(counts, delta)]
            links.append(source)
        url = scoped_url(row["url"], window(self.c, tier))
        result = measure(counts, url, max(times), label, [self.names[u] for u in units])
        if "queryParts" in row:
            result["queryParts"] = links
        return dict(result, kind="approved")

    def low_examples(self, sample, tier):
        """Check the available low-level games directly. Never convert rank-pool results to personal rank."""
        exact, params, units, _ = explorer_request(sample["url"], self.c.set_name)
        check(not exact, "低人口核对需使用宽核心")
        record = self.archive.get(API+"recent_matches?"+urlencode(params))
        games = record["data"]["data"]
        scope = window(self.c, tier)
        levels = dict(params)["level"].split(",")
        ranks, own, extra, jazz = Counter(), Counter(), Counter(), Counter()
        seats, evidence = set(), []
        aliases = {api: self.names[uid] for uid, api in self.api.items()}
        for game in games:
            seat = game["match_id"], game["placement"]
            actual = (game.get("summoner_rating") or "UNKNOWN").split()[0]
            roster = [key.rsplit("_", 2)[0] for key in game["unit_tier_numitems"]]
            check(game["set"] == self.c.set_name and str(game["queue"]) == self.c.match_queue and
                  game["patch"] == scope["patch"] and game["b_patch_version"] == scope["b_patch"] and
                  str(game["level"]) in levels and game["rank"] in scope["rank"].split(",")
                  and units <= set(roster) and seat[1] in range(1, 9) and seat not in seats, "逐局与宽核心条件不符")
            seats.add(seat)
            ranks[game["rank"]] += 1
            own[actual] += 1
            extra.update(aliases.get(uid, uid) for uid in set(roster)-units)
            jazz.update(t for t in game["traits"] if t.startswith("DA_Jazz19_"))
            if (len(evidence) < 2 and seat[1] >= 7 and len(set(roster)) == len(roster) and
                    actual in {"GRANDMASTER", "CHALLENGER"} and game["rank"] == actual):
                url = "https://matches3.metatft.com/"+seat[0]+".json"
                raw = self.archive.get(url)["data"]
                info = raw["info"]
                table = sorted(info["participants"], key=lambda x: x["placement"])
                check(raw["metadata"]["match_id"] == seat[0] and str(info["queue_id"]) == self.c.match_queue
                      and info["tft_set_core_name"] == self.c.set_name and
                      [p["placement"] for p in table] == list(range(1, 9)), "八席原始对局不符")
                player = table[seat[1]-1]
                check(player["level"] == int(game["level"]) and sorted(roster) ==
                      sorted(u["character_id"] for u in player["units"]), "低人口对局名单不符")
                evidence.append(dict(url=url, matchId=seat[0], placement=seat[1], level=player["level"],
                                     rank=actual, at=datetime.fromtimestamp(game["__time"]/1000, CN).isoformat(),
                                     units=[aliases.get(u, u) for u in roster]))
        return dict(games=len(seats), asOf=record["asOf"], truncated=len(games) >= 100,
                    url=sample["url"].replace("tab=units", "tab=recent_matches"), rankPools=dict(ranks),
                    personalRanks=dict(own), traitCounts=dict(jazz), otherUnits=dict(extra.most_common()),
                    bottom2Count=sum(placement >= 7 for _, placement in seats), examples=evidence)
