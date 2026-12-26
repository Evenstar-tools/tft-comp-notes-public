"""Mine repeated combinations from individual histories, independently of frequency leaderboards."""

from collections import Counter, defaultdict
from itertools import combinations

from research_players_source import HIGH, HOUR, millis, stamp
from research_players_stats import (
    brief, context, exact_evidence, first_seen, fixed, guide_url, later_start, latest_seen,
    route_traits, slots, stats, tiers, worn_items,
)


def mine(games, cost, minimum):
    """Use recurring item holders to find a core. The subsequent outcome pass is unrestricted."""
    candidates = defaultdict(list)
    for i, game in enumerate(games):
        holders = {u["id"] for u in game["units"] if len(worn_items(u)) >= 2}
        units = sorted({u["id"] for u in game["units"] if u["id"] in cost})
        for group in combinations(units, 4):
            if sum(cost[k] >= 5 for k in group) > 1:
                continue
            worn = holders.intersection(group)
            if len(worn) >= 2:
                candidates[group].append((i, worn))
    ranked = []
    for core, hits in candidates.items():
        if len(hits) < minimum:
            continue
        usage = Counter(k for _, worn in hits for k in worn)
        anchors = sorted(usage, key=lambda k: (-usage[k], k))
        if usage[anchors[1]] * 2 < len(hits):
            continue
        ranked.append((core, {i for i, _ in hits}, sum(usage.values()), anchors[:2]))
    picked = []
    for core, indices, worn, anchors in sorted(ranked, key=lambda v: (-len(v[1]), -v[2], v[0])):
        if any(len(used & indices) * 2 >= len(indices) for _, used, _ in picked):
            continue
        picked.append((core, indices, anchors))
    return picked


def references(roster, core, boards, anchors):
    roster_set = set(roster)
    def similarity(board):
        common = len(roster_set.intersection(board["units"]))
        roles = {u for r in board["roles"] if r["label"] in {"主C", "主坦"} for u in r["units"]}
        return common, len(roles.intersection(anchors))
    covered = [b for b in boards if roster_set == set(b["units"])]
    if covered:
        return "known", max(covered, key=similarity), [], []
    level_up = [b for b in boards if abs(slots(roster) - slots(b["units"])) == 1
                and len(roster_set.intersection(b["units"])) == min(len(roster), len(b["units"]))]
    if level_up:
        return "transition", max(level_up, key=similarity), [], []
    candidates = [b for b in boards if slots(b["units"]) == slots(roster) and not b["stage"]]
    board = max(candidates, key=similarity, default=None)
    if not board or 3 * similarity(board)[0] < 2 * len(roster):
        # A largely unrelated same-level roster is not a credible swap recommendation.
        known = any(set(core).issubset(b["units"]) for b in boards)
        return "transition" if known else "new", None, [], list(roster)
    outgoing = sorted(set(board["units"]) - roster_set)
    incoming = sorted(roster_set - set(board["units"]))
    return "variant", board, outgoing, incoming


def account(player, attempts):
    discovery = next((m for m in attempts if m["matchId"] == player.get("sourceMatchId")), None)
    start = discovery or attempts[0]
    repeat = [m for m in attempts if m["ms"] > start["ms"]]
    return dict(name=player["name"], region=player["region"], tier=attempts[-1]["tier"],
                url=player["url"], total=player["games"], complete=player["complete"],
                firstSeen=first_seen(attempts), firstMatchId=attempts[0]["matchId"],
                latestSeen=latest_seen(attempts), latestMatchId=attempts[-1]["matchId"],
                discoveryAt=start["at"], discoveryMatchId=start["matchId"],
                discoverySource="lobby" if discovery else "history",
                repeat=stats(repeat, placements=True), matches=[brief(m) for m in attempts],
                **stats(attempts, placements=True))


def examples(players, attempts, include, roster):
    output = []
    for idx, games in attempts:
        hits = [m for m in games if include(m)]
        if hits:
            person = account(players[idx], hits)
            for row, game in zip(person["matches"], hits):
                row["isExact"] = fixed(game) == roster
            output.append(person)
    return sorted(output, key=lambda p: (-p["games"], p["firstSeen"], p["url"]))


def route_evidence(source, seed, anchors, players, attempts, roster, exact):
    keys, labels = route_traits(source, exact)
    def same_route(m):
        return bool(keys) and set(keys).issubset(m.get("traits") or []) and set(seed).issubset(
            u["id"] for u in m["units"])
    people = examples(players, attempts, same_route, roster)
    games = sorted((m for p in people for m in p["matches"]), key=lambda m: (m["ms"], m["matchId"], m["placement"]))
    return dict(seedIds=seed, seed=[source.names[k] for k in seed], traitIds=keys, traits=labels,
                anchorIds=anchors, playerCount=len(people), repeatPlayers=sum(p["games"] >= 2 for p in people),
                lobbies=len({m["matchId"] for m in games}), firstSeen=first_seen(games), latestSeen=latest_seen(games),
                firstMatchId=games[0]["matchId"] if games else None,
                latestMatchId=games[-1]["matchId"] if games else None,
                levels=dict(Counter(m["level"] for m in games)), byTier=tiers(games),
                players=people, **stats(games, placements=True))


def candidate(source, core, seed, players, refs, boards, original, history, prior=None):
    by_player = defaultdict(list)
    for idx, j in refs:
        by_player[idx].append(players[idx]["matches"][j])
    attempts = [(i, sorted(games, key=lambda m:m["ms"])) for i,games in by_player.items()]
    attempts.sort(key=lambda pair: (-len(pair[1]), players[pair[0]]["url"]))
    games = sorted((m for _, rows in attempts for m in rows), key=lambda m:m["ms"])
    rosters = Counter(r for m in games if (r := fixed(m)) and len(r) >= 6 and set(seed).issubset(r))
    if not rosters:
        return None
    previous = tuple((prior or {}).get("rosterIds", []))
    if not original and previous not in rosters:
        return None
    roster = previous if previous in rosters else max(rosters, key=lambda r: (rosters[r], r))
    exact = [m for m in games if fixed(m) == roster]
    holders = Counter(u["id"] for m in games for u in m["units"] if u["id"] in core and len(worn_items(u)) >= 2)
    order = sorted(core, key=lambda k: (-holders[k], k))
    kind, closest, outgoing, incoming = references(roster, core, boards, order[:2])
    if kind == "transition":
        return None
    def names(keys):
        return [source.names.get(k, k) for k in keys]
    if kind == "known":
        change = "站内已收录同级名单，用于复查玩家选用与败局。"
    elif closest:
        change = f"与{closest['guide']}同级盘相比，少{'、'.join(names(outgoing))}，多{'、'.join(names(incoming))}。"
    else:
        change = "同级已收录棋盘重合不足三分之二，待核对正文、羁绊和装备分工。"
    key = ".".join(sorted(core))
    record = history.setdefault(key, dict(firstSeen=first_seen(games), firstDetected=stamp(source.now)))
    record["firstSeen"] = min(record["firstSeen"], first_seen(games))
    record["latestSeen"] = max(record.get("latestSeen", ""), latest_seen(games))
    distinct = {m["matchId"] for m in games}
    first_lobbies = {g["matchId"] for g in attempts[0][1]}
    independent = [m for _, group in attempts[1:] for m in group if m["matchId"] not in first_lobbies]
    repeated = sum(len(group) >= 3 for _, group in attempts)
    cutoff = millis(record["firstDetected"])
    stats_all = stats(games, placements=True)
    stats_exact = stats(exact, placements=True)
    representatives = examples(players, attempts, lambda m: fixed(m) == roster, roster)
    exact_players = len(representatives)
    exact_repeats = sum(p["games"] >= 2 for p in representatives)
    exact_lobbies = len({m["matchId"] for m in exact})
    evidence = exact_evidence(source, exact)
    anchors = [u["id"] for u in evidence["gear"][:2]]
    route = route_evidence(source, seed, anchors, players, attempts, roster, exact)
    levels = Counter(m["level"] for m in games)
    if kind == "known":
        verdict = "已有棋盘"
    elif exact_players == 1 and (not route["players"] or route["players"][0]["games"] * 4 >= 3 * route["games"]):
        verdict = "单人线索"
    elif stats_exact["mean"] >= 4.5 or (route["games"] and route["mean"] >= 4.5):
        verdict = "复现表现偏弱"
    elif max(exact_repeats, route["repeatPlayers"]) < 2:
        verdict = "待查复玩"
    elif min(exact_players, exact_lobbies) < 2:
        verdict = "打法复现，终盘待核"
    elif route["games"] and min(route["levels"]) >= 9:
        verdict = "只见高人口"
    elif exact_repeats < 2:
        verdict = "打法复现，样板待复玩"
    else:
        verdict = "优先复核"
    row = dict(id=key, name="、".join(names(order[:2])) + " · " + "、".join(names(order[2:])),
               coreIds=order, core=names(order), seedIds=seed, seed=names(seed),
               rosterIds=roster, roster=names(roster), levels=dict(levels),
               level=slots(roster), kind=kind, verdict=verdict, change=change,
               guide=closest["guide"] if closest else None, guideUrl=guide_url(closest) if closest else None,
               originalIds=closest["units"] if closest else [], original=names(closest["units"]) if closest else [],
               out=names(outgoing), into=names(incoming),
               firstSeen=record["firstSeen"], firstDetected=record["firstDetected"], latestSeen=latest_seen(games),
               playerCount=len(attempts), lobbies=len(distinct), repeatPlayers=repeated,
               active72h=stats([m for m in games if m["ms"] >= source.now - 72 * HOUR]),
               afterDetection=stats([m for m in games if later_start(m, cutoff)]),
               byTier=tiers(games), independent=stats(independent), exact=stats_exact,
               exactPlayers=exact_players, exactLobbies=exact_lobbies,
               exactRepeatPlayers=exact_repeats, exactExamples=representatives, exactEvidence=evidence,
               exactFirstSeen=exact[0]["at"], exactLatestSeen=exact[-1]["at"],
               exactFirstMatchId=exact[0]["matchId"], exactLatestMatchId=exact[-1]["matchId"],
               route=route,
               equipped=[dict(id=k, name=source.names[k], games=holders[k]) for k in order],
               emblemGames=sum(any("纹章" in gear for u in m["units"] for gear in u["items"]) for m in games),
               **stats_all)
    row["players"] = [account(players[idx], group) for idx, group in attempts]
    row["signalPlayers"] = len(original)
    return row


def lobby_signals(source, tables, boards):
    """Anonymous tables contribute seats and match counts, never a cross-match player identity."""
    rows = [dict(seat, matchId=t["matchId"], ms=t["ms"]) for t in tables
            for seat in t["seats"] if seat["tier"] in HIGH]
    signals = []
    for core, _, anchors in mine(rows, source.cost, 2):
        games = [m for m in rows if set(core) <= {u["id"] for u in m["units"]}]
        ids = sorted({m["matchId"] for m in games})
        if len(ids) < 2:
            continue
        ordered = sorted(core, key=lambda k:(k not in anchors, k))
        signals.append(dict(id=".".join(core), coreIds=ordered, core=[source.names[k] for k in ordered],
                            lobbies=len(ids), matchIds=ids, firstSeen=first_seen(games),
                            latestSeen=latest_seen(games), inCatalog=any(set(core) <= set(b["units"]) for b in boards),
                            **stats(games, placements=True)))
    return sorted(signals, key=lambda r: (r["inCatalog"], -r["lobbies"], -r["games"]))


def discover(source, players, boards, tables, history, prior=()):
    # Index every eligible game, including losses, duplicates on the board and below-level finishes.
    index, mined = defaultdict(set), defaultdict(set)
    for i, player in enumerate(players):
        games = player["matches"]
        for j, game in enumerate(games):
            for u in game["units"]:
                index[u["id"]].add((i, j))
        player["specialties"] = []
        for seed, _, anchors in mine(games, source.cost, 3):
            mined[seed].add(i)
            core = tuple(k for k in seed if source.cost[k] < 5)
            attempts = [m for m in games if set(core).issubset(u["id"] for u in m["units"])]
            ordered = sorted(core, key=lambda k:(k not in anchors, k))
            player["specialties"].append(dict(id=".".join(core), coreIds=ordered,
                                                core=[source.names[k] for k in ordered],
                                                **stats(attempts, placements=True)))
        player["specialties"].sort(key=lambda r:-r["games"])
    # Keep the same observed template when the table budget changes. A previous
    # template with no current exact match can never contribute evidence.
    previous = {tuple(r["seedIds"]): r for r in prior if r.get("seedIds") and r.get("rosterIds")}
    for seed in previous:
        if len(seed) == 4 and all(k in source.cost for k in seed) and sum(source.cost[k] >= 5 for k in seed) <= 1:
            mined.setdefault(seed, set())
    candidates = []
    for seed, original in mined.items():
        core = tuple(k for k in seed if source.cost[k] < 5)
        refs = set.intersection(*(index[k] for k in core))
        row = candidate(source, core, seed, players, refs, boards, original, history, previous.get(seed))
        if row:
            candidates.append((row, refs))
    # Avoid many near-identical reports from the same group of games.
    def evidence_priority(row):
        route = row["route"]
        top = max(row["exactExamples"][0]["games"], route["players"][0]["games"] if route["players"] else 0)
        return (row["exactRepeatPlayers"] < 2, top < 7, -row["exactRepeatPlayers"],
                -route["repeatPlayers"], -top, -row["exactPlayers"], -route["lobbies"], row["id"])
    def priority(pair):
        row, _ = pair
        retained = previous.get(row["seedIds"], {})
        # Pin the previous roster only while completing the same snapshot.
        # Otherwise a full queue of yesterday's results could exclude all new teams.
        same = (retained.get("sampleAt", retained.get("firstDetected")) == stamp(source.now)
                and tuple(retained.get("rosterIds", [])) == row["rosterIds"])
        return (not same, evidence_priority(row))
    results, seen = [], []
    limits = {"new": 10, "variant": 12, "known": 8}
    for row, refs in sorted(candidates, key=priority):
        if not limits[row["kind"]]:
            continue
        if any(row["rosterIds"] == prev["rosterIds"] or
               len(other & refs) >= .75 * min(len(other), len(refs)) for prev,other in seen):
            continue
        results.append(row)
        seen.append((row, refs))
        limits[row["kind"]] -= 1
    results.sort(key=lambda r: (r["kind"] != "new", r["kind"] == "known", evidence_priority(r)))
    profiles = {p["url"]:p["matches"] for p in players}
    carries = {guide_url(b):[u for role in b["roles"] if role["label"] == "主C" for u in role["units"]]
               for b in boards}
    for result in results:
        result["sampleAt"] = stamp(source.now)
        record = history[result["id"]]
        published = record.setdefault("shortlists", {})
        signature = ".".join(result["rosterIds"])
        item = published.setdefault(signature, dict(addedAt=stamp(source.now), firstGame=result["exactFirstSeen"],
                                                    eligible=result["kind"] != "known"))
        item["firstGame"] = min(item["firstGame"], result["exactFirstSeen"])
        item.setdefault("eligible", result["kind"] != "known" and item["addedAt"] == stamp(source.now))
        result["shortlistedAt"] = item["addedAt"]
        result["earliestExact"] = item["firstGame"]
        for account_row in result["players"]:
            games = profiles[account_row["url"]]
            account_row["context"] = context(games, result["coreIds"], source.names, source.cost,
                                             carries.get(result["guideUrl"], []))
            exact = {g["matchId"] for g in games if fixed(g) == result["rosterIds"]}
            for game in account_row["matches"]:
                game["isExact"] = game["matchId"] in exact
    return results, lobby_signals(source, tables, boards)
