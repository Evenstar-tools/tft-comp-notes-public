"""Check whether a newly traced route depends on reaching higher levels.

Use the same seed, trait groups and no-duplicates rule as the replay search.
Keep all ranked seats separate from the hand-picked panel and its replays.
"""
from collections import defaultdict
import re

from research_lineups_source import Archive, Source, TIERS, check
from research_players_source import millis, stamp
from research_players_stats import worn_items


def star_candidate(lead, players):
    """Pick a commonly equipped seed seen at two adjacent star levels, without using results."""
    holders = defaultdict(lambda: defaultdict(set))
    for person in players:
        for game in person["evidence"]:
            if game["sameTable"] or game["level"] != lead["level"]:
                continue
            for u in game["loadout"]:
                if u["id"] in lead["route"]["seedIds"] and len(worn_items(u)) >= 2:
                    holders[u["id"]][u["stars"]].add((person["region"].upper(), person["name"].casefold()))
    # Prefer the two adjacent star levels with the most independent players on both sides.
    choices = [(min(len(group[a]), len(group[a+1])), len(group[a] | group[a+1]), uid, a)
               for uid, group in holders.items() for a in (1, 2)
               if len(group[a]) >= 2 and len(group[a+1]) >= 2]
    if choices:
        _, _, uid, low = max(choices)
        return uid, low


def level_pool(source, route, level, probe, key, label):
    units = source.units(route["seedIds"])
    groups = route["traitIds"]
    check(units and groups and all(re.fullmatch(r"[\w,]+", group) for group in groups)
          and 1 <= level <= 10, "需要有效的同打法条件和样板等级")
    rules = [("duplicate_unit_count", 0), *(("trait", group) for group in groups)]

    def read(title, band=None, stars=None):
        filters = rules + ([("level", band)] if band else [])
        return source.study(units, key, title, fixed=False, filters=filters, stars=stars)

    total = read("全部")
    cut = min(5, level - 1)
    parts = [read(f"≤{cut} 级", ",".join(str(n) for n in range(1, cut+1)))] if cut else []
    parts.extend(read(f"{n} 级", str(n)) for n in range(cut+1, 11))
    aligned = total["counts"] == [sum(col) for col in zip(*(r["counts"] for r in parts))]
    target = next(row for row in parts if row["label"] == f"{level} 级")
    stars = []
    if probe and target["games"]:
        uid, low = probe
        stars = [read(f"{star} 星", str(level), {uid:star}) for star in (low, low+1)]
        # Lower/higher stars can also occur, so only an excess is inconsistent.
        if any(sum(col) > available for available, *col in zip(target["counts"], *(r["counts"] for r in stars))):
            aligned = False
            stars = []
    return dict(key=key, label=label, total=total, parts=parts, aligned=aligned, stars=stars)


def add_levels(root, mode, report, trace):
    """Recheck only a drifting rank pool, never overwrite the initial snapshot."""
    if not trace["results"]:
        return
    start, at = millis(report["asOf"]), millis(trace["asOf"])
    folder = root / "trace" / str(start) / "levels" / str(at)
    offline = mode == "offline"
    if offline and not folder.exists():
        return  # Older local archives contain only player evidence.
    archive = Archive(folder, offline=offline)
    retry = None
    latest = 0
    try:
        source = Source(archive)
        check(source.c.build == report["build"] and source.c.version == report["patch"] and
              report["queue"] == 1100 and trace["start"] == report["asOf"], "同打法样本跨批次")
        leads = {r["id"]:r for r in report["results"] if r["kind"] == "new"}
        for row in trace["results"]:
            lead = leads[row["id"]]
            probe = star_candidate(lead, row["players"])
            tiers = []
            for key, label in TIERS:
                args = (lead["route"], lead["level"], probe, key, label)
                stats = level_pool(source, *args)
                if not stats["aligned"]:
                    if retry is None:
                        retry = Source(Archive(folder / "recheck", offline=offline))
                    stats = level_pool(retry, *args)
                tiers.append(stats)
            times = [millis(s["asOf"]) for t in tiers for s in [t["total"], *t["parts"], *t["stars"]]]
            check(at <= min(times)+1000 and max(times)-at <= 86_400_000 and max(times)-min(times) <= 3_600_000,
                  "同打法查询时间相隔过久，请重取反查批次")
            latest = max(latest, *times)
            row["ranked"] = dict(tiers=tiers, probe=probe[0] if probe else None, level=lead["level"])
        trace["rankedAt"] = stamp(latest)
    finally:
        archive.close()
        if retry:
            retry.archive.close()
