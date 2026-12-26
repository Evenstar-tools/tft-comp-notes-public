"""End-board observations only. Proximity in the standings is not a round result."""
from collections import Counter, defaultdict
from itertools import combinations
import math
import re

from research_players_stats import worn_items


TIERS = ("MASTER", "GRANDMASTER", "CHALLENGER")
MATCH = re.compile(r"[A-Z][A-Z0-9]*_[0-9]+")
COPIES = {1: 1, 2: 3, 3: 9, 4: 27}


def catalogue(review, costs):
    """Never infer a hidden hero augment from the end-board alone."""
    patterns = []
    for guide in review:
        if guide["hero"]:
            continue
        for board in guide["boards"]:
            if board.get("aligned") is False or board.get("stage"):
                continue
            ids = frozenset(x for x in board["units"] if x in costs)
            if len(ids) >= 6:
                patterns.append((guide["title"], ids, frozenset(board["carries"])))
    return patterns


def closest(ids, geared, patterns):
    # Symmetric list similarity, with a minimum of five matches and a distinct runner-up.
    by_guide = {}
    for name, roster, holders in patterns:
        if abs(len(roster) - len(ids)) > 1 or not holders or not holders <= ids or not geared & holders:
            continue
        shared = len(ids & roster)
        if shared < 5 or shared < math.ceil(.75 * max(len(ids), len(roster))):
            continue
        val = (2 * shared / (len(ids) + len(roster)), shared, len(roster), holders <= geared)
        by_guide[name] = max(val, by_guide.get(name, (0, 0, 0, False)))
    best = sorted(by_guide.items(), key=lambda p: p[1], reverse=True)
    if not best or (len(best) > 1 and best[0][1][0] - best[1][1][0] < .06):
        return None
    name, (_, hit, expected, carries_geared) = best[0]
    return {"guide": name, "shared": hit, "expected": expected, "carriesGeared": carries_geared}


def strength(seat, costs, patterns):
    units = seat["units"]
    if (not units or type(seat["level"]) is not int or not 1 <= seat["level"] <= 11 or
            any(u.get("id") not in costs or type(u.get("stars")) is not int or u["stars"] not in COPIES for u in units)):
        return None
    copies = Counter()
    geared = {}
    equipment = 0
    for unit in units:
        copies[unit["id"]] += COPIES[unit["stars"]]
        committed = len(worn_items(unit))
        equipment += committed
        if committed >= 2:
            geared[unit["id"]] = max(unit["stars"], geared.get(unit["id"], 0))
    return {"placement": seat["placement"], "level": seat["level"], "tier": seat["tier"],
            "units": [[u["id"], u["stars"], len(u["items"])] for u in units],
            "copies": copies, "geared": geared, "threes": sum(u["stars"] >= 3 for u in units),
            "value": sum(costs[uid] * count for uid, count in copies.items()),
            "items": equipment,
            **(closest(set(copies), set(geared), patterns) or {})}


def compare_tables(tables, review, season, players):
    costs = {unit["id"]: unit["cost"] for unit in season["units"]}
    patterns = catalogue(review, costs)
    # Only link the public participant who supplied this match, never guess another seat's identity.
    from research_players import match_scope
    links = {}
    for player in players:
        for game in player["matches"]:
            uid = game["matchId"], game["placement"]
            if uid in links:
                raise ValueError("同桌同一名次对应多份玩家记录")
            links[uid] = game
    matches, pairs, exposures = [], defaultdict(list), defaultdict(list)
    invalid, seen = 0, set()
    for match in tables["tables"]:
        mid = match["matchId"]
        if (not MATCH.fullmatch(mid) or mid in seen or match["build"] != tables["build"] or
                any(type(s["placement"]) is not int for s in match["seats"]) or
                sorted(s["placement"] for s in match["seats"]) != list(range(1, 9))):
            invalid += 1
            continue
        seats = [strength(s, costs, patterns) for s in sorted(match["seats"], key=lambda p: p["placement"])]
        if not all(seats):
            invalid += 1
            continue
        seen.add(mid)
        index = len(matches)
        for s in seats:
            game = links.get((mid, s["placement"]))
            if game:
                if match_scope(game, {mid: {"table": match}}, None) != "match":
                    raise ValueError("公开战绩与整桌的时间、段位、星级或装备冲突")
                s["url"] = game["url"]
        matches.append({"id":mid,"at":match["at"],"seats":seats})
        all_ids = Counter()
        all_costs = Counter()
        for s in seats:
            all_ids.update(s["copies"])
            for uid, count in s["copies"].items():
                all_costs[costs[uid]] += count
        eligible = [s for s in seats if s["tier"] in TIERS]
        for s in eligible:
            for uid, stars in s["geared"].items():
                cost = costs[uid]
                if not 1 <= cost <= 5:
                    continue
                others = sum(uid in o["geared"] for o in seats if o is not s)
                contested = all_ids[uid] - s["copies"][uid]
                same = all_costs[cost] - sum(v for k, v in s["copies"].items() if costs[k] == cost)
                exposures[uid, s["level"]].append({
                    "table": index, "place": s["placement"], "other": others, "copies": contested,
                    "peers": same - contested, "stars": stars, "tier": s["tier"]})
        classified = [s for s in eligible if s.get("guide") and s.get("carriesGeared")]
        for left, right in combinations(classified, 2):
            if left["guide"] == right["guide"] or left["level"] != right["level"]:
                continue
            # Closely matched finished boards. No claims about their power at an earlier stage.
            if (abs(left["items"] - right["items"]) > 2 or left["threes"] != right["threes"]
                    or min(left["value"],right["value"]) < .8 * max(left["value"],right["value"])):
                continue
            a,b = sorted([left,right],key=lambda s:s["guide"])
            pairs[a["guide"],b["guide"]].append([index,a["placement"],b["placement"]])
        for s in seats:
            del s["copies"], s["geared"]
    return {
        "sampling":tables.get("sampling"),"invalid":invalid,"tables":matches,
        "identified":sum(bool(s.get("guide")) for m in matches for s in m["seats"] if s["tier"] in TIERS),
        "partial":sum(bool(s.get("guide")) and not s.get("carriesGeared") for m in matches for s in m["seats"] if s["tier"] in TIERS),
        "eligible":sum(s["tier"] in TIERS for m in matches for s in m["seats"]),
        "pairs":[{"a":a,"b":b,"pairs":lst} for (a,b),lst in sorted(pairs.items(),key=lambda e:-len(e[1]))],
        "exposures":[{"id":uid,"level":level,"cost":costs[uid],"seats":lst}
                     for (uid,level),lst in sorted(exposures.items(),key=lambda e:-len(e[1]))],
    }
