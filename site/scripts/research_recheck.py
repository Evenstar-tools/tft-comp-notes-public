"""Revisit a frozen, public player cohort without changing the original shortlist."""
from collections import Counter
import re

from research_players import match_scope
from research_players_source import HIGH, REGIONS, Source, millis, profile_url, read, stamp
from research_players_stats import fixed, later_start, matches_route, slots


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
        hit = seed.issubset(ids) and matches_route(traits, g)
        exact = fixed(g) == roster
        if not hit and not exact:
            continue
        key = (p["region"],p["name"])
        if hit:
            played.add(key)
        url = profile_url(*key, g["matchId"])
        units = [{k:u[k] for k in ("id", "name", "stars", "items") if k in u} for u in g["units"]]
        example = dict(name=p["name"], region=p["region"], rank=g.get("rating") or g["tier"],
                       at=stamp(g["ms"]), placement=g["placement"], units=units, url=url, matchId=g["matchId"],
                       emblems=sorted({item for u in units for item in u["items"] if "纹章" in item}))
        evidence.append(dict(name=p["name"], region=p["region"], tier=g["tier"],
                             at=stamp(g["ms"]), level=g["level"], place=g["placement"],
                             exact=exact, route=hit, repeat=hit and key in previous,
                             units=[u["id"] for u in g["units"]],
                             url=url, example=example))
    return dict(id=lead["id"], core=broad, route=sum(e["route"] for e in evidence),
                exact=sum(e["exact"] for e in evidence), players=len(played),
                known=len(played & previous), first=len(played - previous), evidence=evidence)


def swap_inputs(follow, studies):
    """Expand a verified same-slot swap. Do not pick by placement or join two windows."""
    matched = {r["id"]: r["evidence"] for r in follow["results"]}
    variants = [r for r in studies if len(r.get("outIds", [])) == len(r.get("intoIds", [])) == 1]
    by_slot = {}
    for r in variants:
        slot = (tuple(sorted(r["originalIds"])), r["outIds"][0], tuple(r["coreIds"]))
        by_slot.setdefault(slot, []).append(r)
    rows = {}
    for (original, removed, core), group in by_slot.items():
        shared = set(original) - {removed}
        # A core involving the replacement is a different question.
        if not set(core) <= shared:
            continue
        added = {}
        for row in group:
            for key in row.get("sourceIds", []):
                for game in matched.get(key, []):
                    ids = game["units"]
                    if (not game["route"] or game["level"] != row["level"] or removed in ids
                            or len(ids) != len(original) or len(set(ids)) != len(ids)
                            or slots(ids) != row["level"] or not shared < set(ids)):
                        continue
                    roster = tuple(sorted(ids))
                    added.setdefault(roster, {})[game["url"]] = game["example"]
        known = {tuple(sorted(row["rosterIds"])): row for row in group}
        if not added.keys() - known.keys():
            continue
        first = group[0]
        base = {k: first[k] for k in ("guideUrl","level","originalIds","coreIds","kind","starPair")}
        for roster in sorted(known.keys() | added.keys()):
            current = known.get(roster)
            entry = dict(base, compareSwapStars=True, rosterIds=list(roster))
            if current:
                entry.update({k:current[k] for k in (
                    "id","name","firstSeen","firstDetected","latestSeen","sourceKind","examples",
                    "playerEvidence","sourceId","sourceIds")})
            else:
                samples = sorted(added[roster].values(), key=lambda x:x["at"])
                entry.update(id="follow."+".".join(roster+original), sourceKind="players",
                             firstSeen=samples[0]["at"], latestSeen=samples[-1]["at"],
                             firstDetected=follow["asOf"], examples=samples[:3])
            rows[(original,roster)] = entry
    return list(rows.values())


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
            t = api.table(g, record_incomplete=True)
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
