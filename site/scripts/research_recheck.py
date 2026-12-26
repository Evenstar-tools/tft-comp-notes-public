"""Revisit a frozen, public player cohort without changing the original shortlist."""
from collections import Counter
import re

from research_players import match_scope
from research_players_source import HIGH, REGIONS, Source, millis, profile_url, read, stamp
from research_players_stats import fixed, later_start


def seats_since(profiles, start, end):
    seats = []
    for player in profiles:
        for g in player["games"]:
            if (start < g["ms"] <= end and later_start(g, start) and g["tier"] in HIGH
                    and g.get("placement") in range(1, 9) and g.get("level") and g.get("units")):
                seats.append((player, g))
    counts = Counter((g["matchId"], g["placement"]) for _, g in seats)
    return sorted(((p, g) for p, g in seats if counts[g["matchId"],g["placement"]] == 1),
                  key=lambda pair: (pair[1]["ms"],pair[1]["matchId"],pair[1]["placement"]))


def compare_lead(lead, seats):
    route = lead["route"]
    core, seed, traits = map(set, (lead["coreIds"], route["seedIds"], route["traitIds"]))
    roster = tuple(sorted(lead["rosterIds"]))
    previous = {(p["region"],p["name"]) for p in route["players"]}
    played = set()
    evidence = []
    broad = 0
    for p, g in seats:
        ids = {u["id"] for u in g["units"]}
        if not core.issubset(ids):
            continue
        broad += 1
        hit = bool(traits) and seed.issubset(ids) and traits.issubset(g.get("traits") or [])
        exact = fixed(g) == roster
        if not hit and not exact:
            continue
        key = (p["region"],p["name"])
        if hit:
            played.add(key)
        evidence.append(dict(name=p["name"], region=p["region"], tier=g["tier"],
                             at=stamp(g["ms"]), level=g["level"], place=g["placement"],
                             exact=exact, route=hit, repeat=hit and key in previous,
                             units=[u["id"] for u in g["units"]],
                             url=profile_url(*key, g["matchId"])))
    return dict(id=lead["id"], core=broad, route=sum(e["route"] for e in evidence),
                exact=sum(e["exact"] for e in evidence), players=len(played),
                known=len(played & previous), first=len(played - previous), evidence=evidence)


def panel_seeds(original, cache):
    # Only revisit confirmed public profiles from the frozen panel. No free-form lookups.
    cohort = {(p["region"],p["name"]) for p in original["players"]}
    seeds = {}
    for file in (cache / "profiles").glob("*.json"):
        record = read(file)
        p = record.get("data") or {}
        key = region, name = p.get("region"), p.get("name")
        if (key not in cohort or region not in REGIONS or record["ms"] != millis(original["asOf"])
                or not re.fullmatch(r"[^#]+#[^#]+", name)):
            continue
        found = re.fullmatch(region + r"_(\d+)", file.stem)
        if found:
            if key in seeds:
                raise ValueError("同名玩家身份冲突，请检查原批缓存")
            seeds[key] = dict(region=region, name=name, pid=int(found[1]))
    if set(seeds) != cohort or len(cohort) != len(original["players"]):
        raise ValueError("缺少原批公开玩家缓存或存在重名，保留原报告")
    return [seeds[k] for k in sorted(seeds)]


def recheck(root, mode, table_limit):
    original = read(root / "players" / "report.json")
    start = millis(original["asOf"])
    prior = root / "players" / "cache" / str(original["build"])
    if not str(original["build"]).isdigit() or original["queue"] != 1100:
        raise ValueError("需要原批正式服排位快照")
    api = Source(root / "recheck" / str(start), offline=mode=="offline", refresh=mode=="refresh", resume=mode=="resume")
    try:
        if (api.cohort.build != original["build"] or api.cohort.version != original["patch"]
                or api.now <= start or start < api.start):
            raise ValueError("复查必须晚于原批且同补丁、同构建")
        seeds = panel_seeds(original, prior)
        profiles = []
        for seed in seeds:
            profile = api.profile(seed)
            if api.limited:
                raise ValueError("玩家来源限流，保留上次结果")
            if profile:
                profiles.append(profile)
        if not profiles:
            raise ValueError("未复核到公开玩家")
        seats = seats_since(profiles, start, api.now)
        games = {g["matchId"]:g for _,g in seats}
        if len(games) > table_limit:
            raise ValueError(f"复查涉及 {len(games)} 桌，请按需增加 --tables，再用 --recheck resume")
        tables = {}
        for mid, g in games.items():
            t = api.table(g)
            if api.limited:
                raise ValueError("同桌来源限流，保留上次结果")
            if t:
                tables[mid] = t
        if games and not tables:
            raise ValueError("没有可核验的新增整桌")
        checked = [(p,g) for p,g in seats if g["matchId"] in tables and match_scope(g,tables,None) == "match"]
        if api.offline and any(k.endswith(":missing") for k in api.errors):
            raise ValueError("复查缓存不全，保留原报告。需联网补查时用 --recheck resume")
        return dict(asOf=stamp(api.now), start=original["asOf"], requested=len(seeds), public=len(profiles),
                    active=len({(p["region"],p["name"]) for p,g in checked}), games=len(checked),
                    unverified=len(seats)-len(checked), tables=len({g["matchId"] for p,g in checked}),
                    results=[compare_lead(lead, checked) for lead in original["results"]])
    finally:
        if api.http:
            api.http.close()
