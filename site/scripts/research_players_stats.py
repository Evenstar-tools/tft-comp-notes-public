"""Metrics shared between local collection, discovery and rechecks."""

from collections import Counter, defaultdict

from guide_stats_window import true_damage_tokens
from research_players_source import HIGH, HOUR, stamp


# Work from the item list as well as IDs. A public round capture may only have names.
COMPONENTS = {"暴风之剑", "暴风大剑", "反曲之弓", "无用大棒", "女神之泪", "锁子甲", "负极斗篷",
              "巨人腰带", "拳套", "金铲铲", "金锅锅", "金铲铲冠冕", "金锅铲冠冕", "金锅锅冠冕"}


def later_start(game, checkpoint):
    """Conservative lower bound, so a match underway at discovery cannot count."""
    seconds = game.get("duration")
    return bool(seconds and seconds > 0 and game["ms"] - seconds * 1000 > checkpoint)


def worn_items(unit):
    """Count committed non-component slots. Keep the full source list for viewing."""
    items = unit["items"]
    ids = unit.get("itemIds") or []
    worn = []
    for i, name in enumerate(items):
        tag = ids[i] if i < len(ids) else ""
        if name in ("窃贼手套", "光明版窃贼手套") or tag in ("DA_ThiefsGloves", "DA_ThiefsGlovesRadiant"):
            return [name]
        if name not in COMPONENTS and not tag.startswith(("DA_Component_", "DA_Tacticians")):
            worn.append(name)
    return worn


def stats(rows, *, placements=False):
    n = len(rows)
    ranks = [r["placement"] for r in rows]
    scores = [r["lp"] for r in rows if r.get("lp") is not None]
    result = dict(games=n, mean=round(sum(ranks) / n, 2) if n else None,
                  top4=sum(p <= 4 for p in ranks) / n if n else None,
                  first=ranks.count(1) / n if n else None,
                  bottom2=sum(p >= 7 for p in ranks) / n if n else None,
                  lpGames=len(scores), netLp=sum(scores) if scores else None,
                  avgLp=round(sum(scores) / len(scores), 2) if scores else None)
    if placements:
        result["placements"] = ranks
    return result


def tiers(rows):
    return {rank: stats([r for r in rows if r["tier"] in HIGH[:i+1]])
            for i, rank in enumerate(HIGH)}


def first_seen(rows):
    return stamp(min(m["ms"] for m in rows)) if rows else None


def latest_seen(rows):
    return stamp(max(m["ms"] for m in rows)) if rows else None


def signature(game):
    return tuple(sorted(u["id"] for u in game["units"]))


def slots(roster):
    # Same S19 population rule as domain/team.ts and refresh-guide-distributions.py.
    return len(roster) + ("baron-nashor" in roster)


def fixed(game):
    roster = signature(game)
    return roster if slots(roster) == game["level"] and len(roster) == len(set(roster)) else ()


def brief(game):
    return {k: game[k] for k in ("matchId", "ms", "at", "placement", "tier", "level", "lp", "url")}


def guide_url(board):
    return f"https://tftnotes.com/guides/{board['sectionId']}?team={board['teamId']}&rum_ignore=1"


def exact_evidence(source, games):
    gear, emblems, plain = Counter(), Counter(), 0
    for game in games:
        gear.update(sorted({u["id"] for u in game["units"] if len(worn_items(u)) >= 2}))
        seen = {item for u in game["units"] for item in u["items"]
                if "纹章" in item or "emblem" in item.lower()}
        emblems.update(sorted(seen))
        plain += not seen
    return dict(gear=[dict(id=k, name=source.names.get(k, k), games=n) for k,n in gear.most_common()],
                emblems=[dict(name=k, games=n) for k,n in emblems.most_common()], plainGames=plain,
                gm72Games=sum(m["tier"] in HIGH[:2] and source.now - 72*HOUR <= m["ms"] <= source.now
                              for m in games))


def matches_route(groups, game):
    """Require every pinned trait, accepting any state of its breakpoint."""
    active = set(game.get("traits") or [])
    return bool(groups) and all(not active.isdisjoint(group.split(",")) for group in groups)


def route_traits(source, exact):
    """Derive a reproducible search predicate from actual activations, not unit metadata."""
    counts = Counter()
    for game in exact:
        active = set()
        for key in game.get("traits") or []:
            api, _, suffix = key.rpartition("_")
            levels = source.thresholds.get(api, [])
            if not suffix.isdigit() or not 1 <= int(suffix) <= len(levels):
                continue
            minimum = levels[int(suffix) - 1]
            if minimum < 2:
                continue
            if api == "DA_TrueDamage19":
                key = ",".join(true_damage_tokens(minimum))
            active.add((minimum > min(levels) or len(levels) == 1, minimum, key, source.traits[api]))
        counts.update(active)
    ranked = [(major, minimum, hits, key, name) for (major, minimum, key, name), hits in counts.items()
              if hits * 5 >= len(exact) * 4]
    # Prefer a vertical trait or a unique two-unit synergy. Skip weak secondary splash traits.
    main = [entry for entry in ranked if entry[0]]
    best = sorted(main or ranked, key=lambda e: (-e[1], -e[2], e[3]))[:2 if main else 1]
    return [entry[3] for entry in best], [str(entry[1])+entry[4] for entry in best]


def context(games, core, names, cost, guide_carries=()):
    """Compare exact co-occurrences to adjacent boards without inferring an attempted strategy."""
    core = set(core)
    exact, near = [], []
    expensive, holders, gear = Counter(), Counter(), defaultdict(Counter)
    for game in games:
        present = {u["id"] for u in game["units"]}
        if not core <= present:
            continue
        exact.append(game)
        expensive.update(k for k in present if cost.get(k, 0) >= 5)
        equipped = defaultdict(set)
        for unit in game["units"]:
            worn = worn_items(unit)
            if len(worn) >= 2:
                equipped[unit["id"]].update(worn)
        for key, items in equipped.items():
            gear[key].update(sorted(items))
        holders.update(equipped.keys())
    guide = core.intersection(guide_carries)
    options = guide or {k for k in core if holders[k]}
    carry = min(options, key=lambda k: (-holders[k], -sum(gear[k].values()), k), default=None)
    if carry and len(core) >= 3:
        for game in games:
            missing = core.difference(u["id"] for u in game["units"])
            if len(missing) != 1 or carry in missing:
                continue
            key = next(iter(missing))
            near.append(dict(brief(game), missingId=key, missing=names[key]))
    focus = sorted(holders, key=lambda k: (k != carry, -holders[k], -sum(gear[k].values()), k))[:4]
    return dict(carryId=carry, carry=names.get(carry), carrySource="guide" if guide else "items" if carry else None,
                gear=[dict(id=k, name=names.get(k, k), games=holders[k],
                           items=[dict(name=name, games=n) for name,n in gear[k].most_common(3)]) for k in focus],
                highCost=[dict(id=k, name=names[k], cost=cost[k], games=n, rate=n/len(exact))
                          for k,n in sorted(expensive.items(), key=lambda pair:(-pair[1],pair[0]))],
                levels={"under9": stats([g for g in exact if g["level"] < 9]),
                        "9": stats([g for g in exact if g["level"] == 9]),
                        "10": stats([g for g in exact if g["level"] == 10])},
                near=dict(stats(near, placements=True), matches=near),
                wide=stats(sorted(exact + near, key=lambda m: m["ms"]), placements=True))
