"""Select public high-rank research leads without importing the scout or using player outcomes to rank them."""
from collections import defaultdict
from itertools import zip_longest
import re

from research_lineups_source import check


def pair(source, entry):
    roster = source.units(entry.get("rosterIds") or entry["roster"])
    original = [] if entry.get("kind") == "new" else source.units(entry.get("originalIds") or entry.get("original") or [])
    return tuple(sorted(original)), tuple(sorted(roster))


def high_examples(players, wanted):
    """Separate the route's loose player history from public examples of the actual full board."""
    candidates = defaultdict(list)
    for player in players:
        for game in player.get("matches", []):
            roster = tuple(sorted(u["id"] for u in game["units"]))
            if roster not in wanted or game["level"] != len(roster)+("baron-nashor" in roster):
                continue
            if game["tier"] not in {"MASTER", "GRANDMASTER", "CHALLENGER"}:
                continue
            candidates[roster].append((player, game))
    result = {}
    for roster, evidence in candidates.items():
        evidence.sort(key=lambda pair: pair[1]["ms"])
        last_loss = next((pair for pair in reversed(evidence) if pair[1]["placement"] > 4), evidence[-1])
        selected, seen = [], set()
        for owner, game in (evidence[0], last_loss, *reversed(evidence)):
            who = owner["region"], owner["name"]
            if who in seen:
                continue
            seen.add(who)
            units = [{k: u[k] for k in ("id", "name", "stars", "items")} for u in game["units"]]
            selected.append(dict(name=owner["name"], region=owner["region"], rank=game.get("rating") or game["tier"],
                                 at=game["at"], placement=game["placement"], matchId=game["matchId"], url=game["url"],
                                 units=units, emblems=[i for u in units for i in u["items"] if "纹章" in i]))
            if len(selected) == 3:
                break
        result[roster] = selected
    return result


def recurring_partners(row, profiles):
    """Measure what a repeat player actually fields, without selecting by placement."""
    core = set(row["coreIds"])
    roster = set(row["rosterIds"])
    limit = min(3, 6-len(core), len(roster)-len(core)-2)
    if limit <= 0 or row["kind"] != "new":
        return None
    regulars = [p for p in row.get("players", []) if p["complete"] and p["total"] == 28 and p["games"] >= 7]
    for p in sorted(regulars, key=lambda v: (-v["games"], v["region"], v["name"])):
        profile = profiles.get((p["region"], p["name"]))
        if not profile or not profile["complete"] or len(profile["matches"]) != 28:
            continue
        ids = {m["matchId"] for m in p["matches"]}
        lineups = {m["matchId"]: {u["id"] for u in m["units"]} for m in profile["matches"]
                   if m["tier"] in {"MASTER", "GRANDMASTER", "CHALLENGER"}}
        check(len(lineups) == 28 and len(ids) == p["games"] and ids <= lineups.keys()
              and all(core <= lineups[mid] for mid in ids), "复玩记录与玩家近 28 局不符")
        # Keep the most common joint set, not an intersection of unrelated individual rates.
        companions = sorted(roster-core, key=lambda u: (-sum(u in lineups[mid] for mid in ids), u))
        remaining, picked = ids, []
        for uid in companions:
            together = {mid for mid in remaining if uid in lineups[mid]}
            if 5*len(together) >= 4*len(ids):
                picked.append(uid)
                remaining = together
                if len(picked) == limit:
                    break
        if picked:
            return dict(name=p["name"], region=p["region"], games=len(ids), together=len(remaining), ids=picked)
    return None


def pick_players(source, prior, players, catalog, limit, priority=()):
    c = source.c
    check(players.get("patch") == c.version and players.get("build") == c.build
          and str(players.get("queue")) == c.match_queue and players.get("asOf")
          and isinstance(players.get("results"), list), "玩家研究库版本、队列或结果不符")
    check(type(limit) is int and limit > 0, "玩家候选数量需大于零")
    combined = [dict(entry) for entry in prior.get("results", [])]
    present = {pair(source, entry): entry for entry in combined}
    known = {tuple(sorted(b["units"])) for b in catalog["boards"] if b["edition"] == source.edition}
    lanes = {"new": [], "variant": []}
    found, links = set(), defaultdict(list)
    for row in players["results"]:
        if row.get("kind") not in lanes:
            continue
        key = pair(source, row)
        if key[1] in known:
            continue
        core = source.units(row["coreIds"])
        check(len(core) >= 2 and set(core) <= set(key[1]) and re.fullmatch(r"[\w.-]{1,240}", row["id"]),
              "玩家研究的核心、路线 ID 或固定盘不符")
        check(row["kind"] != "variant" or key[0], "玩家变阵缺少原盘")
        exact = row["exact"]["games"]
        check(all(type(v) is int and v >= 0 for v in (exact, row["games"], row["playerCount"],
              row["exactPlayers"], row["repeatPlayers"])) and 0 < row["exactPlayers"] <= exact <= row["games"]
              and row["exactPlayers"] <= row["playerCount"] <= row["games"], "玩家样本数量不符")
        found.add(row["id"])
        links[key].append(row["id"])
        if key in present:
            continue
        lanes[row["kind"]].append((key, row))
    check(not set(priority)-found, "指定的玩家路线缺失、已收录或不属可研究类型")

    # Slots alternate between genuinely unlisted teams and swaps. Never select by placement or LP.
    for lane in lanes.values():
        lane.sort(key=lambda pair: (pair[1]["id"] not in priority, -pair[1]["exactPlayers"], -pair[1]["exact"]["games"],
                                    -pair[1]["repeatPlayers"], -pair[1]["games"], pair[1]["id"]))
    selected = {k: v for lane in lanes.values() for k, v in lane if v["id"] in priority}
    check(len(selected) <= limit, "优先路线数超过玩家候选数量")
    for group in zip_longest(*lanes.values()):
        for item in group:
            if item is None or len(selected) >= limit:
                continue
            key, row = item
            if key not in selected:
                selected[key] = row
    profiles = {(p["region"], p["name"]): p for p in players.get("players", [])}
    evidence = high_examples(players.get("players", []), {k[1] for k in selected})
    for key, row in selected.items():
        entry = {k: row[k] for k in ("name", "kind", "level", "coreIds", "rosterIds", "firstSeen",
                                     "firstDetected", "latestSeen") if k in row}
        if row["kind"] == "variant":
            entry.update({k: row[k] for k in ("guide", "guideUrl", "original", "originalIds", "out", "into")
                          if k in row})
        partners = recurring_partners(row, profiles)
        if partners:
            entry["partners"] = partners
        if row["kind"] == "variant":
            entry["compareSwapStars"] = True
        # A nearest board attached to a new lead is context, never its original or system.
        entry.update(id="players."+".".join(key[1]+key[0]), sourceKind="players",
                     examples=evidence.get(key[1], []),
                     playerEvidence=dict(asOf=players["asOf"], games=row["games"], playerCount=row["playerCount"],
                                         repeatPlayers=row["repeatPlayers"], exactGames=row["exact"]["games"],
                                         exactPlayers=row["exactPlayers"], exactLobbies=row.get("exactLobbies"),
                                         levels=row.get("levels", {})))
        present[key] = entry
        combined.append(entry)
    for key, entry in present.items():
        linked = links.get(key)
        if linked:
            entry["sourceId"] = linked[0]
            entry["sourceIds"] = list(dict.fromkeys([*entry.get("sourceIds", []), *linked]))
            if entry.get("sourceKind") != "players":
                entry["sourceKind"] = "combined"
    check(combined, "玩家库没有新增且可对照的候选")
    summary = dict(asOf=players["asOf"], selected=len(selected), linked=len(set(links) & set(present))-len(selected),
                   eligible=len(links), limit=limit)
    return dict(patch=c.version, build=c.build, scope=c.window, asOf=prior.get("asOf") or players["asOf"],
                playerSelection=summary, results=combined)
