"""Look for independent players of a new route, separately from the frozen ladder panel."""

import re
from collections import defaultdict
from itertools import zip_longest
from urllib.parse import urlencode

from guide_stats_window import explorer_request
from research_players import match_scope, public_players
from research_players_source import HIGH, REGIONS, Source, millis, read, save, stamp, tag
from research_players_stats import matches_route, signature, slots
from research_recheck import compare_lead, panel_seeds

PER_ROUTE = 24
RECENT = "https://api-hc.metatft.com/tft-explorer-api/recent_matches?"


def plays(route, game):
    ids = signature(game)
    return (len(ids) == len(set(ids)) and set(route["seedIds"]) <= set(ids)
            and matches_route(route["traitIds"], game))


def route_url(api, route, pool):
    ids = {v:k for k,v in api.ids.items()}
    if (not route["seedIds"] or not route["traitIds"] or pool not in HIGH or
            any(not re.fullmatch(r"[\w,]+", group) for group in route["traitIds"])):
        raise ValueError("反查需完整的阵容和羁绊条件")
    params = [*dict(api.cohort.window, rank=pool, set=api.cohort.set_name,
                    tab="units", duplicate_unit_count=0).items()]
    params.extend(("unit", ids[uid] + "-1") for uid in route["seedIds"])
    params.extend(("trait", group) for group in route["traitIds"])
    view = "https://www.metatft.com/explorer?" + urlencode(params)
    _, query, _, _ = explorer_request(view, api.cohort.set_name)
    return RECENT + urlencode(query), view.replace("tab=units", "tab=recent_matches")


def shortlist(api, route, pages, original):
    """Only seat coordinates leave this function. No ranking by wins or placements."""
    buckets, seen = defaultdict(dict), {}
    window = api.cohort.window
    counts = {}
    for pool, page in pages.items():
        if page.get("filter_adjustment") or not isinstance(page.get("data"), list):
            raise ValueError("反查条件被调整或缺少逐局")
        counts[pool] = len(page["data"])
        for row in page["data"]:
            mid, ms, place = row["match_id"], int(row["__time"]), int(row["placement"])
            if not api.start <= ms <= api.now:
                continue
            region, name = row["server"].upper(), row.get("riot_id") or ""
            roster = [api.ids.get(key.rsplit("_", 2)[0], key.rsplit("_", 2)[0])
                      for key in row["unit_tier_numitems"]]
            game = dict(units=[{"id":k} for k in roster], traits=row["traits"])
            if (row["set"] != api.cohort.set_name or str(row["queue"]) != api.cohort.match_queue or
                    row["patch"] != window["patch"] or row["b_patch_version"] != window["b_patch"] or
                    row["rank"] != pool or place not in range(1,9) or region not in REGIONS or
                    not re.fullmatch(region + r"_\d+", mid) or not plays(route, game)):
                raise ValueError("反查数据与本次条件不符")
            if (row.get("is_profile_hidden") or not re.fullmatch(r"[^#\x00-\x1f]+#[^#\x00-\x1f]+", name)
                    or (region, name.casefold()) in original):
                continue
            key = region, name
            ref = dict(matchId=mid, ms=ms, placement=place, pool=pool)
            if seen.setdefault((mid,place), (key,ref)) != (key,ref):
                raise ValueError("反查席位冲突")
            if buckets[key].setdefault(mid,ref) != ref:
                raise ValueError("反查同一账号重复入席")
    groups = [sorted(rows.values(), key=lambda g:(-g["ms"],g["matchId"])) for rows in buckets.values() if len(rows)>=2]
    groups.sort(key=lambda g:(-len(g), -g[0]["ms"], g[0]["matchId"]))
    # A crowded Master page must not displace all of the rarer Challenger pool references.
    pools = defaultdict(list)
    for group in groups:
        pool = next(k for k in HIGH if any(g["pool"] == k for g in group))
        pools[pool].append(group)
    balanced = [g for row in zip_longest(*(pools[k] for k in HIGH)) for g in row if g]
    return dict(counts=counts, repeated=len(groups), groups=balanced[:PER_ROUTE])


def find_groups(api, lead, original):
    # Keep the three rank filters disjoint. Store only anonymous pointers, never the API response.
    route = lead["route"]
    urls = {rank:route_url(api, route, rank) for rank in HIGH}
    views = {rank:link for rank, (_,link) in urls.items()}
    if not re.fullmatch(r"[\w.\-]+",lead["id"]):
        raise ValueError("无效反查标识")
    path = api.cache / "leads" / (lead["id"] + ".json")
    if path.is_file():
        record = read(path)
        if record["ms"] == api.now and record["views"] == views and record.get("budget") == PER_ROUTE:
            return record
    pages = {pool:api.request(url, "trace") for pool,(url,_) in urls.items()}
    if not all(pages.values()):
        raise ValueError("缺少高分逐局，保留原报告。需联网补查请用 --trace-players resume")
    record = dict(ms=api.now, views=views, budget=PER_ROUTE, **shortlist(api, route, pages, original))
    save(path,record)
    return record


def public_anchor(api, raw, ref):
    """Require explicit visibility on the actual seat before looking up any profile."""
    info = api.normalize_table(raw, ref)
    place, region = ref["placement"], info["table"]["region"]
    seat = next(p for p in raw["info"]["participants"] if p["placement"] == place)
    people = [p for p in raw["_metatft"].get("participant_info", []) if p and p.get("puuid")
              and p["puuid"] == seat.get("puuid")]
    if len(people)!=1 or people[0].get("is_profile_hidden") is not False:
        return {"skip":True}
    user = people[0]
    if not user.get("id") or (user.get("summoner_region") or "").upper()!=region:
        return {"skip":True}
    tag(user.get("riot_id"), "-")
    seed = dict(name=user["riot_id"], pid=int(user["id"]), region=region)
    return dict(seed=seed, info=dict(table=info["table"],liveAt=info.get("liveAt")))


def read_anchor(api, ref):
    mid, place = ref["matchId"], ref["placement"]
    if place not in range(1,9) or not re.fullmatch(r"[A-Z0-9]+_\d+",mid):
        raise ValueError("无效对局")
    return api.cached(api.cache / "anchors" / f"{mid}-{place}.json",
                      f"https://matches3.metatft.com/{mid}.json", "anchor",
                      lambda raw:public_anchor(api, raw, ref))

def mark_size(level, row):
    size = slots(row["units"])
    row["size"] = size
    if size != row["level"]:
        row["shape"] = f" · {size} 人"
    elif row["exact"]:
        row["shape"] = "原盘"
    else:
        row["shape"] = "换人" if row["level"] == level else ""


def checked_traits(route, info, game):
    seat = info["table"]["seats"][game["placement"]-1]
    tokens = [f"{t['id']}_{t['tier']}" for t in seat["traits"]]
    return matches_route(route["traitIds"], {"traits":tokens})


def verify_player(api, lead, group, original, panel, panel_tables):
    anchor = read_anchor(api, group[0])
    if not anchor or anchor.get("skip"):
        return None
    seed, info = anchor["seed"], anchor["info"]
    key = (seed["region"],seed["pid"])
    if key in panel or (key[0],seed["name"].casefold()) in original:
        return None
    profile = api.profile(seed)
    if not profile:
        return None
    # Never replace one player's denominator with the number of hits in a search.
    tables = {group[0]["matchId"]:info}
    games = [g for g in profile["games"] if g["placement"] in range(1,9)
             and g["tier"] in HIGH and plays(lead["route"],g)]
    if not any(g["matchId"] == group[0]["matchId"] and g["placement"] == group[0]["placement"]
               and match_scope(g,tables,None)=="match" and checked_traits(lead["route"], info, g) for g in games):
        return None
    for g in games:
        if g["matchId"] not in tables:
            data = api.table(g)
            if data:
                tables[g["matchId"]] = data
    # Share the panel's patch and eligibility checks. Require a full table for every hit.
    coverage = {"regions":[], "gaps":{}}
    people = public_players(api,{key:dict(profile, rank=None, source="trace", tier=None)},tables,coverage)
    if not people:
        return None
    person = people[0]
    verified = [g for g in person["matches"] if g["buildSource"]=="match" and plays(lead["route"],g)
                and checked_traits(lead["route"], tables[g["matchId"]], g)]
    by_seat = {(r["matchId"],r["placement"],r["ms"]):r["pool"] for r in group}
    evidence = compare_lead(lead,[(person,g) for g in verified])["evidence"]
    if not evidence:
        return None
    for row, g in zip(evidence,verified,strict=True):
        mark_size(lead["level"],row)
        row["pool"] = by_seat.get((g["matchId"],g["placement"],g["ms"]))
        row["sameTable"] = g["matchId"] in panel_tables
        row["loadout"] = row.pop("example")["units"]
    return dict(name=person["name"], region=person["region"], games=person["games"], observed=person["observed"],
                separate=sum(not e["sameTable"] for e in evidence),
                hits=len(evidence), top=sum(e["place"]<=4 for e in evidence), wins=sum(e["place"]==1 for e in evidence),
                exact=sum(e["exact"] for e in evidence), missing=len(games)-len(evidence), evidence=evidence)


def trace(root, mode, players):
    start = millis(players["asOf"])
    api = Source(root/"trace"/str(start), offline=mode=="offline", refresh=mode=="refresh", resume=mode=="resume")
    try:
        if (api.cohort.build != players["build"] or api.cohort.version != players["patch"] or
                players["queue"] != 1100 or not api.start <= start <= api.now):
            raise ValueError("反查必须使用同批正式服排位快照")
        seeds = panel_seeds(players, root/"players"/"cache"/players["build"])
        original = {(p["region"],p["name"].casefold()) for p in seeds}
        panel = {(p["region"],p["pid"]) for p in seeds}
        panel_tables = {g["matchId"] for p in players["players"] for g in p["matches"]}
        leads = [lead for lead in players["results"] if lead["kind"] == "new"]
        missing = [lead["id"] for lead in leads if not lead["route"].get("traitIds")]
        picks = [(lead,find_groups(api,lead,original)) for lead in leads if lead["id"] not in missing]
        results = []
        for lead,record in picks:
            people = []
            for group in record["groups"]:
                p = verify_player(api,lead,group,original,panel,panel_tables)
                if api.limited:
                    raise ValueError("反查限流或上游异常，保留原报告")
                if p and not any((v["region"],v["name"]) == (p["region"],p["name"]) for v in people):
                    people.append(p)
            people.sort(key=lambda p:(-p["hits"],p["region"],p["name"]))
            shared = set()
            if len(people)>=3:
                seen = [set(g["units"]) for p in people for g in p["evidence"]]
                shared = set.intersection(*seen).difference(lead["route"]["seedIds"])
            results.append(dict(id=lead["id"], counts=record["counts"], urls=record["views"],
                                shared=sorted(shared),
                                repeated=record["repeated"], checked=len(record["groups"]), players=people))
        if any(k.endswith((":missing",":malformed")) for k in api.errors):
            raise ValueError("反查证据不全。保留原报告，需联网补查请用 --trace-players resume")
        return dict(asOf=stamp(api.now), start=players["asOf"], excluded=len(seeds), unpinned=missing, results=results)
    finally:
        if api.http:
            api.http.close()
