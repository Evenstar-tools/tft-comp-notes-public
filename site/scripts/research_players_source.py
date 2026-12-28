"""Read public MetaTFT ladder, profile and match data into a local, minimal cache."""

import json
import random
import re
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import quote, urlencode, urljoin

from guide_stats_window import EXPLORER_ITEM_ALIASES, RANKS, current_cohort, explorer_effect_levels

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
API = "https://api.metatft.com"
CATALOG = "https://tftnotes.com/api/guides/catalog?rum_ignore=1"
REGIONS = "KR NA1 EUW1 VN2 JP1 TW2 BR1 EUN1 SG2 OC1 LA1 LA2 TR1 RU ME1".split()
HIGH = ("CHALLENGER", "GRANDMASTER", "MASTER")
CN = timezone(timedelta(hours=8))
HOUR = 3_600_000
TARGET = 28


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    Path(f.name).replace(path)


def stamp(ms):
    return datetime.fromtimestamp(ms / 1000, CN).isoformat(timespec="milliseconds")


def millis(value):
    date = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return int((date if date.tzinfo else date.replace(tzinfo=timezone.utc)).timestamp() * 1000)


def tier(rating):
    first = str(rating or "").split(" ")[0]
    return first if first in RANKS else None


def tag(name, separator):
    if not re.fullmatch(r"[^#\x00-\x1f]+#[^#\x00-\x1f]+", name or ""):
        raise ValueError("invalid Riot ID")
    return separator.join(quote(part, safe="") for part in name.split("#"))


def profile_url(region, name, match=None):
    url = f"https://www.metatft.com/player/{region.lower()}/{tag(name, '-')}"
    return url + (f"?match={match}" if match else "")


class IncompleteTable(ValueError):
    """Verified match without eight distinct, usable seats."""


class Source:
    """Each output folder holds a single versioned snapshot and a resumable cache."""

    def __init__(self, out, offline=False, refresh=False, resume=False):
        if out.resolve().is_relative_to(ROOT.parent):
            raise ValueError("个人战绩仅可写到仓库外的本机目录")
        self.cohort = c = current_cohort(DATA)
        if c.pbe or c.number != 19 or c.match_queue != "1100":
            raise ValueError("仅支持 S19 国际服单人排位")
        self.start = millis(c.effective_at)
        self.patch = c.window["patch"]
        self.out = out
        self.cache = out / "cache" / c.build
        self.errors = Counter()
        self.offline = offline
        self.limited = False
        self.unavailable = 0
        self.last = {}
        self.requests = Counter()
        self.http = None
        path = self.cache / "snapshot.json"
        now = int(time.time() * 1000)
        if (offline or resume) and not path.exists():
            raise ValueError("本地无该补丁采样，请先联网采集")
        if refresh or not path.exists() or (not (offline or resume) and now - read(path)["ms"] >= HOUR):
            save(path, {"ms": now})
        self.now = read(path)["ms"]
        if self.now < self.start or self.now > now:
            raise ValueError("本机截点与当前补丁不符")
        season = read(DATA / "season.json")
        self.season = season["id"]
        lookup = read(DATA / "ranked-lookup" / f"{c.set_name}-{self.patch}-{c.build}-zh_cn.json")
        if lookup["rankedReference"] != dict(set=c.set_name, patch=self.patch, build=c.build, locale="zh_cn"):
            raise ValueError("本地英雄映射与版本不符")
        self.names = {u["id"]: u["name"] for u in season["units"]}
        by_name = {v:k for k,v in self.names.items()}
        akali = {"DA_Akali_TrueDamage19": "akali-true-damage", "DA_AkaliKDA19": "akali-kda"}
        self.ids = {u["apiName"]: akali.get(u["apiName"], by_name.get(u["name"]))
                    for u in lookup["units"] if u.get("shopUnit")}
        if set(self.ids.values()) != set(self.names):
            raise ValueError("本地英雄映射不全")
        self.cost = {u["id"]: u["cost"] for u in season["units"]}
        self.traits = {v["apiName"]: v["name"] for v in lookup["traits"]}
        aliases = {label: t["thresholds"] for t in season["traits"] for label in [t["name"], *t.get("aliases", [])]
                   if t.get("thresholds")}
        self.thresholds = {}
        for trait in lookup["traits"]:
            levels = explorer_effect_levels(trait)
            # Ocean Song uses a zero placeholder in the ranked lookup. The site has its actual thresholds.
            if not levels or not any(levels):
                levels = aliases.get(trait["name"], [])
            self.thresholds[trait["apiName"]] = levels
        self.items = {v["apiName"]: v["name"] for v in lookup["items"]} | EXPLORER_ITEM_ALIASES

    def request(self, url, kind):
        if self.offline or self.limited:
            return None
        import requests
        if not self.http:
            self.http = requests.Session()
            self.http.headers.update({"User-Agent": "TFT-Notes/1.0", "Accept": "application/json"})
        # Shared spacing for public profiles and rankings. The match CDN has a separate stricter rate.
        bucket = "table" if kind in ("table", "anchor") else "public"
        interval = 3.2 if bucket == "table" else 0.85
        time.sleep(max(0, self.last.get(bucket, 0) + interval - time.monotonic()))
        self.last[bucket] = time.monotonic()
        self.requests[kind] += 1
        try:
            response = self.http.get(url, timeout=(8, 22), allow_redirects=False)
            code = response.status_code
            if kind == "guide" and response.is_redirect:
                target = urljoin(url, response.headers["Location"])
                if target.startswith("https://tftnotes.com/guides/") and not getattr(self, "following", False):
                    if "rum_ignore=1" not in target:
                        target += ("&" if "?" in target else "?") + "rum_ignore=1"
                    self.following = True
                    try:
                        return self.request(target, kind)
                    finally:
                        self.following = False
            if code == 429 or (code in {403, 503} and response.headers.get("Retry-After")):
                self.limited = True
                print(f"HTTP {code} 上游限流，停止本轮网络请求，保留已核样本。", flush=True)
            elif code >= 500:
                self.note_failure()
            else:
                self.unavailable = 0
            if code != 200:
                self.errors[f"{kind}:HTTP{code}"] += 1
                return None
            if kind == "guide":
                from bs4 import BeautifulSoup
                main = BeautifulSoup(response.content.decode("utf-8"), "html.parser").find("main")
                return dict(url=url, text=main.get_text(" ", strip=True) if main else "")
            return response.json()
        except (requests.RequestException, ValueError) as exc:
            self.errors[f"{kind}:{type(exc).__name__}"] += 1
            self.note_failure()
            return None

    def note_failure(self):
        self.unavailable += 1
        if self.unavailable >= 3:
            self.limited = True
            print("连续三次上游异常，停止本轮网络请求。", flush=True)

    def cached(self, path, url, kind, normalize):
        if path.is_file():
            record = read(path)
            if record["ms"] == self.now or kind == "table":
                return record["data"]
        raw = self.request(url, kind)
        if raw is None:
            self.errors[f"{kind}:missing"] += 1
            return None
        try:
            data = normalize(raw)
        except (ValueError, KeyError, TypeError, AttributeError, IndexError):
            self.errors[f"{kind}:malformed"] += 1
            return None
        save(path, {"ms": self.now, "data": data})
        return data

    def catalog(self):
        def normalize(raw):
            if (raw["build"] != self.cohort.build or raw["seasonId"] != self.season
                    or not raw.get("boards")):
                raise ValueError("攻略目录与当前版本不一致")
            return raw
        return self.cached(self.cache / "catalog.json", CATALOG, "catalog", normalize)

    def frequency_reference(self, level):
        # Compare only after mining. Missing or capped frequency data cannot remove player evidence.
        params = dict(self.cohort.window, rank="CHALLENGER,GRANDMASTER", days=3, level=level,
                      duplicate_unit_count=0, formatnoarray="true", compact="true",
                      permit_filter_adjustment="false")
        url = "https://api-hc.metatft.com/tft-explorer-api/exact_units_traits2?" + urlencode(params)
        def normalize(raw):
            if raw.get("error") or raw.get("filter_adjustment") or not raw.get("data"):
                raise ValueError("筛选变更或榜单为空")
            rosters = set()
            for row in raw["data"]:
                api = row["units_traits"].split("|", 1)[0].split("&")
                if len(api) == len(set(api)) == level and all(k in self.ids for k in api):
                    rosters.add(".".join(sorted(self.ids[k] for k in api)))
            return dict(url=url, at=stamp(int(time.time()*1000)), groups=len(raw["data"]),
                        rosters=sorted(rosters))
        path = self.cache / "reference" / f"{level}.json"
        return self.cached(path, url, "reference", normalize)

    def guide(self, row):
        url = row["guideUrl"]
        match = re.fullmatch(r"https://tftnotes\.com/guides/[\w-]+\?team=([\w-]+)&rum_ignore=1", url)
        if not match:
            return None
        path = self.cache / "guides" / (match[1] + ".json")
        page = self.cached(path, url, "guide", lambda response: response)
        if not page or row["guide"] not in page["text"]:
            return None
        return page

    def ladder(self, region):
        def normalize(raw):
            rows = []
            for entry in raw["data"]:
                if (entry.get("is_profile_hidden") or entry.get("summoner_region", "").upper() != region
                        or not 1 <= entry["rank"] <= 100 or not entry.get("player_id")
                        or not re.fullmatch(r"[^#]+#[^#]+", entry.get("riot_id") or "")):
                    continue
                rows.append(dict(region=region, pid=int(entry["player_id"]), name=entry["riot_id"],
                                 rank=entry["rank"], tier=tier(entry.get("rating")),
                                 played=entry.get("num_played") or 0))
            return sorted(rows, key=lambda s: s["rank"])
        url = f"{API}/tft-leaderboard/v2/{region.lower()}?offset=0&limit=100"
        return self.cached(self.cache / "ladders" / f"{region}.json", url, "ladder", normalize) or []

    def profile(self, seed):
        region, pid = seed["region"], seed["pid"]
        link = f"{API}/public/profile/lookup_by_riotid/{region.lower()}/{tag(seed['name'], '/')}"
        url = f"{link}?source=full_profile&tft_set={self.cohort.set_name}"
        path = self.cache / "profiles" / f"{region}_{pid}.json"
        data = self.cached(path, url, "profile", lambda raw: self.normalize_profile(raw, seed))
        if data and "skip" in data:
            self.errors["profile:" + data["skip"]] += 1
            return None
        if data and data["name"] == seed["name"]:
            return data
        return None

    def units(self, raw):
        units = []
        for row in raw:
            api = row["character_id"]
            key = self.ids.get(api) or api
            stars = row["tier"]
            if not isinstance(stars, int) or not 1 <= stars <= 4 or not isinstance(row.get("itemNames"), list):
                raise ValueError("invalid unit")
            items = row["itemNames"]
            units.append(dict(id=key, name=self.names.get(key, api), stars=stars,
                              items=[self.items.get(k, k) for k in items], itemIds=items))
        return units

    def normalize_profile(self, raw, seed):
        user = raw.get("summoner") or {}
        if user.get("is_profile_hidden") is not False:
            return {"skip": "privateOrUnavailable"}
        region = seed["region"]
        if (user.get("id") != seed["pid"] or (user.get("summoner_region") or "").upper() != region
                or user.get("riot_id") != seed["name"]):
            return {"skip": "identityMismatch"}
        games = {}
        for m in raw.get("matches") or []:
            if (m.get("queue_id") != 1100 or m.get("tft_set") != self.cohort.set_name
                    or m.get("patch") != self.patch or not self.start <= m["match_timestamp"] <= self.now):
                continue
            mid = m["riot_match_id"]
            if not re.fullmatch(region + r"_\d+", mid):
                continue
            summary = m.get("summary") or {}
            row = dict(matchId=mid, ms=m["match_timestamp"], placement=m.get("placement"),
                       duration=m.get("game_duration"), level=summary.get("level"),
                       tier=tier(summary.get("player_rating")), rating=summary.get("player_rating"),
                       units=self.units(summary.get("units") or []), lastRound=summary.get("last_round"),
                       traits=summary.get("traits") or [])
            if mid in games and games[mid] != row:
                return {"skip": "matchConflict"}
            games[mid] = row
        ordered = sorted(games.values(), key=lambda g: (-g["ms"], g["matchId"]))[:TARGET]
        changes = [dict(ms=millis(c["created_timestamp"]), count=c["num_games"], rating=c["rating_text"])
                   for c in raw.get("ranked_rating_changes") or [] if c.get("queue_id") == 1100
                   and c.get("tft_set_name") == self.cohort.set_name and c.get("created_timestamp")
                   and c.get("rating_text") and c.get("num_games")]
        for i, row in enumerate(ordered):
            row["lp"] = paired_lp(row, ordered[i-1] if i else None, changes, self.now)
        return dict(region=region, name=user["riot_id"], games=ordered)

    def table(self, game, *, record_incomplete=False):
        mid = game["matchId"]
        if not re.fullmatch(r"[A-Z0-9]+_\d+", mid):
            raise ValueError("invalid match id")
        url = f"https://matches3.metatft.com/{mid}.json"
        path = self.cache / "tables" / f"{mid}.json"
        if not record_incomplete:
            return self.cached(path, url, "table", lambda raw: self.normalize_table(raw, game))
        # A checked, incomplete lobby is an exclusion. A missing response still blocks offline replay.
        marker = self.cache / "incomplete" / (mid + ".json")
        identity = dict(ms=self.now, matchId=mid, endedAt=game["ms"], build=self.cohort.build)
        if self.offline and not path.exists() and marker.is_file() and read(marker) == identity:
            self.errors["table:incomplete"] += 1
            return None

        def checked(raw):
            try:
                return self.normalize_table(raw, game)
            except IncompleteTable:
                save(marker, identity)
                raise

        result = self.cached(path, url, "table", checked)
        if result and not self.offline and marker.is_file():
            marker.unlink(missing_ok=True)
        return result

    def normalize_table(self, raw, game):
        mid = game["matchId"]
        region = mid.split("_")[0]
        info, meta = raw["info"], raw["_metatft"]
        patch = meta["patch_resolution"]
        version = rf"rls-{re.escape(self.patch)}\.\d+\.{self.cohort.build}\.Set19\.Shipping\.live"
        if (raw["metadata"].get("match_id") != mid or info["queue_id"] != 1100
                or info["tft_game_type"] != "standard" or info["tft_set_core_name"] != self.cohort.set_name
                or info["game_datetime"] != game["ms"] or meta.get("patch") != self.patch
                or patch.get("server", "").upper() != region or not re.fullmatch(version, patch["client_version"])):
            raise ValueError("wrong patch or match")
        players = sorted(info["participants"], key=lambda p: p["placement"])
        if ([p["placement"] for p in players] != list(range(1, 9))
                or any(not p.get("units") or not p.get("level") for p in players)):
            raise IncompleteTable("incomplete table")
        people = {p["puuid"]:p for p in meta.get("participant_info", []) if p and p.get("puuid")}
        seats, seeds = [], []
        for p in players:
            account = people.get(p.get("puuid")) or {}
            public = account.get("is_profile_hidden") is False
            ranked = account.get("ranked") or {}
            rating = (tier(ranked.get("rating_text")) if public and ranked.get("queue_id") == 1100
                      and ranked.get("tft_set_name") == self.cohort.set_name else None)
            traits = [dict(id=t["name"], name=self.traits.get(t["name"], t["name"]),
                           count=t["num_units"], tier=t["tier_current"]) for t in p["traits"]]
            seats.append(dict(placement=p["placement"], tier=rating, level=p["level"], traits=traits,
                              lastRound=p.get("last_round"), units=self.units(p["units"])))
            if (p["placement"] <= 2 and rating in HIGH and account.get("id")
                    and (account.get("summoner_region") or "").upper() == region
                    and re.fullmatch(r"[^#]+#[^#]+", account.get("riot_id") or "")):
                seeds.append(dict(name=account["riot_id"], pid=int(account["id"]), region=region,
                                  tier=rating, matchId=mid, placement=p["placement"], ms=game["ms"]))
        table = dict(matchId=mid, region=region, ms=game["ms"], at=stamp(game["ms"]),
                     build=self.cohort.build, seats=seats)
        return dict(table=table, candidates=seeds, liveAt=patch.get("live_at"))


def paired_lp(game, newer, changes, now):
    """Count only adjacent, same-queue records with the identical pre-game rating."""
    if not game.get("duration") or game.get("tier") not in HIGH:
        return None
    start = game["ms"] - game["duration"] * 1000
    end = min(now, game["ms"] + 20 * 60_000)
    if newer:
        end = min(end, newer["ms"])
    before = max((c for c in changes if c["ms"] <= game["ms"] and c["rating"] == game["rating"]),
                 key=lambda c:c["ms"], default=None)
    if not before or before["ms"] < start - 24 * HOUR:
        return None
    after = [c for c in changes if c["count"] == before["count"] + 1 and game["ms"] <= c["ms"] < end]
    if len(after) != 1 or tier(after[0]["rating"]) not in HIGH:
        return None
    if newer and newer["rating"] != after[0]["rating"]:
        return None
    pair = [re.fullmatch(r"(?:MASTER|GRANDMASTER|CHALLENGER) I (\d+) LP", c["rating"])
            for c in (before, after[0])]
    if not all(pair):
        return None
    delta = int(pair[1][1]) - int(pair[0][1])
    if delta and (delta > 0) != (game["placement"] <= 4):
        return None
    return delta


def select_seeds(ladder, limit):
    """Take actual top ranks and active accounts in each tier without filtering on outcomes."""
    groups = []
    for rank in HIGH:
        subset = [s for s in ladder if s["tier"] == rank]
        if subset:
            groups.append([subset[0], *sorted(subset[1:], key=lambda s: -s["played"])][:limit])
    return [group[i] for i in range(limit) for group in groups if len(group) > i]


def neutral_games(profiles, now):
    """Shuffle within players, rotate one game per player, never use place to select a table."""
    rng = random.Random(19)
    packs = []
    for key in sorted(profiles):
        profile = profiles[key]
        if profile["source"] != "ladder":
            continue
        games = [g for g in profile["games"] if now - 72 * HOUR <= g["ms"] <= now and g["tier"] in HIGH]
        if games:
            rng.shuffle(games)
            packs.append(games)
    rng.shuffle(packs)
    seen = set()
    for i in range(max(map(len, packs), default=0)):
        for pack in packs:
            if i < len(pack) and pack[i]["matchId"] not in seen:
                seen.add(pack[i]["matchId"])
                yield pack[i]


def neutral_tables(source, profiles, limit):
    tables = {}
    checked = 0
    for game in neutral_games(profiles, source.now):
        if len(tables) >= limit or checked >= max(limit + 5, round(limit * 1.2)):
            break
        checked += 1
        data = source.table(game)
        if data:
            tables[game["matchId"]] = data
            if not source.offline and len(tables) % 20 == 0:
                print("不按名次抽取的整桌", len(tables), "已查", checked, flush=True)
    return tables, checked


def collect(source, regions, per_tier, table_limit):
    catalog = source.catalog()
    if not catalog:
        raise ValueError("未能取得同版本正式站攻略目录，停止判定新阵容")
    ladders = {r: source.ladder(r) for r in regions}
    seeds = {r: select_seeds(ladder, per_tier) for r, ladder in ladders.items()}
    players, tables, attempted = {}, {}, set()
    checked = set()
    candidates = []
    for i in range(max(map(len, seeds.values()), default=0)):
        for group in seeds.values():
            if i >= len(group):
                continue
            seed = group[i]
            key = seed["region"], seed["pid"]
            if key in checked:
                continue
            checked.add(key)
            profile = source.profile(seed)
            if not profile:
                continue
            players[key] = dict(**profile, rank=seed["rank"], tier=seed["tier"], source="ladder")
            eligible = [g for g in profile["games"] if g["tier"] in HIGH and g["placement"] in range(1, 9)]
            # Read one verified rollout per region first, then spread the budget across losing lobbies.
            loss = [g for g in eligible if g["placement"] >= 6]
            if eligible:
                candidates.append((key, loss or eligible))
        if not source.offline and (i + 1) % 3 == 0:
            print("榜单公开战绩", len(players), "筛查", len(checked), "缺口", dict(source.errors), flush=True)
    known_regions = set()
    for first, group in ((True, candidates), (False, candidates), (False, [(k, games[1:]) for k,games in candidates])):
        for key, games in group:
            if len(attempted) >= table_limit:
                break
            if first and key[0] in known_regions:
                continue
            game = next((g for g in games if g["matchId"] not in attempted), None)
            if not game:
                continue
            mid = game["matchId"]
            attempted.add(mid)
            raw = source.table(game)
            if not raw:
                continue
            tables[mid] = raw
            known_regions.add(key[0])
            if not source.offline and len(tables) % 10 == 0:
                print("整桌", len(tables), "覆盖区服", len(known_regions), flush=True)
    ladder_count = len(checked)
    for data in tables.values():
        for seed in data["candidates"]:
            key = seed["region"], seed["pid"]
            if key in checked:
                continue
            checked.add(key)
            profile = source.profile(seed)
            if not profile:
                continue
            if not any(g["matchId"] == seed["matchId"] and g["ms"] == seed["ms"]
                       and g["placement"] == seed["placement"] and g["tier"] in HIGH for g in profile["games"]):
                source.errors["profile:unconfirmedSeed"] += 1
                continue
            players[key] = dict(**profile, rank=None, tier=seed["tier"], source="lobby",
                                sourceMatchId=seed["matchId"])
    coverage = dict(regions=[dict(region=r, ranks=[x["rank"] for x in rows], selected=len(seeds[r]))
                             for r, rows in ladders.items()], ladderChecked=ladder_count,
                    lobbyChecked=len(checked) - ladder_count, tablesChecked=len(attempted),
                    limited=source.limited, gaps=dict(source.errors))
    return catalog, players, tables, coverage
