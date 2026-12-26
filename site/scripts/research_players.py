"""Build a local high-rank player research snapshot. Never used by website builds or cron."""

import argparse
from collections import Counter, defaultdict
from pathlib import Path

from research_players_source import (
    DATA, HIGH, HOUR, REGIONS, ROOT, TARGET, Source, collect, millis, neutral_tables, profile_url, read, save, stamp,
)
from research_players_stats import context, first_seen, fixed, guide_url, latest_seen, stats, tiers


def match_scope(game, tables, rollout):
    """A profile has a major patch only. Never use ladder rank or another region's rollout."""
    mid = game["matchId"]
    if mid in tables:
        seat = tables[mid]["table"]["seats"][game["placement"] - 1]
        def loadout(row):
            return sorted((u["id"], u["stars"], sorted(u["itemIds"])) for u in row["units"])
        if (tables[mid]["table"]["ms"] != game["ms"] or seat["level"] != game["level"]
                or (seat.get("tier") and seat["tier"] != game["tier"]) or loadout(seat) != loadout(game)):
            return "conflict"
        return "match"
    if not rollout or not game.get("duration") or game["duration"] <= 0:
        return "unknown"
    return "rollout" if game["ms"] - game["duration"] * 1000 >= rollout else "prior"


def public_players(source, profiles, tables, coverage):
    rollout = defaultdict(set)
    for info in tables.values():
        if info.get("liveAt"):
            when = millis(info["liveAt"])
            if when <= info["table"]["ms"]:
                rollout[info["table"]["region"]].add(when)
    live = {r: max(source.start, next(iter(v))) for r,v in rollout.items() if len(v) == 1}
    seats = Counter((m["matchId"], m.get("placement")) for p in profiles.values() for m in p["games"])
    rows, gaps = [], Counter(coverage["gaps"])
    for profile in profiles.values():
        region, name = profile["region"], profile["name"]
        games = []
        for m in sorted(profile["games"], key=lambda g: (g["ms"], g["matchId"])):
            if m["placement"] not in range(1, 9) or seats[m["matchId"], m["placement"]] != 1:
                gaps["game:badOrDuplicateSeat"] += 1
                continue
            if m["tier"] not in HIGH:
                gaps["game:lowerTier" if m["tier"] else "game:missingTier"] += 1
                continue
            version = match_scope(m, tables, live.get(region))
            if version not in {"match", "rollout"}:
                gaps[f"game:{version}"] += 1
                continue
            if not m.get("units") or not m.get("level"):
                gaps["game:missingBoard"] += 1
                continue
            games.append(dict(m, at=stamp(m["ms"]), buildSource=version, url=profile_url(region, name, m["matchId"])))
        if not games:
            gaps["profile:noEligibleGames"] += 1
            continue
        row = dict(name=name, region=region, tier=games[-1]["tier"], rank=profile["rank"],
                   source=profile["source"], sourceTier=profile["tier"], url=profile_url(region, name),
                   firstSeen=first_seen(games), latestSeen=latest_seen(games),
                   complete=len(games) == TARGET, observed=len(profile["games"]),
                   byTier=tiers(games), **stats(games, placements=True), matches=games)
        if profile.get("sourceMatchId"):
            row["sourceMatchId"] = profile["sourceMatchId"]
        rows.append(row)
    rows.sort(key=lambda p: (not p["complete"], -p["games"], p["region"], p["name"]))
    games = [m for p in rows for m in p["matches"]]
    losses = {m["matchId"] for p in rows if p["source"] == "ladder" for m in p["matches"] if m["placement"] >= 6}
    coverage.update(players=len(rows), records=len(games), completePlayers=sum(p["complete"] for p in rows),
                    lobbies=len({m["matchId"] for m in games}), tables=len(tables),
                    firstSeen=first_seen(games), latestSeen=latest_seen(games),
                    gaps=dict(gaps), byTier=tiers(games), exactTiers=dict(Counter(m["tier"] for m in games)),
                    versionSource=dict(Counter(m["buildSource"] for m in games)),
                    lossTables=len(losses), checkedLossTables=len(losses & tables.keys()),
                    lobbyPlayers=sum(p["source"] == "lobby" for p in rows),
                    recent72h=stats([m for m in games if m["ms"] >= source.now - 72 * HOUR]))
    for item in coverage["regions"]:
        region = item["region"]
        current = [p for p in rows if p["region"] == region]
        item.update(liveAt=stamp(live[region]) if region in live else None,
                    players=len(current), completePlayers=sum(p["complete"] for p in current),
                    records=sum(p["games"] for p in current),
                    tables=sum(t["table"]["region"] == region for t in tables.values()))
    return rows


def early_boards(players, boards, recorded, history=None):
    # A historical match found after publication is not an advance alert.
    alerts = defaultdict(list)
    for data in (history or {}).values():
        for signature, item in data.get("shortlists", {}).items():
            if item.get("eligible") and item.get("addedAt"):
                alerts[tuple(signature.split("."))].append(item["addedAt"])
    evidence = defaultdict(list)
    for player in players:
        for game in player["matches"]:
            roster = fixed(game)
            if roster:
                evidence[roster].append((player, game))
    results = []
    for board in boards:
        entered = recorded.get(board["sectionId"], {}).get("boards", {}).get(board["teamId"])
        if not entered:
            continue
        roster = tuple(sorted(board["units"]))
        hits = sorted(((p, m) for p, m in evidence[roster] if m["ms"] < millis(entered)),
                      key=lambda pair: pair[1]["ms"])
        detected = min((t for t in alerts[roster] if millis(t) < millis(entered)), default=None)
        if not hits and not detected:
            continue
        if hits:
            player, game = hits[0]
        else:
            # A lead can age out of the moving 28-game window. Never restore a hidden identity.
            player = dict(region=None, name=None)
            game = dict(at=None, url=None, matchId=None, placement=None)
        results.append(dict(guide=board["guide"], board=board["board"], guideUrl=guide_url(board),
                            sectionId=board["sectionId"], teamId=board["teamId"],
                            recordedAt=stamp(millis(entered)), firstSeen=game["at"], region=player["region"],
                            shortlistedAt=detected, hoursEarly=round((millis(entered)-millis(detected))/HOUR,1) if detected else None,
                            name=player["name"], url=game["url"], matchId=game["matchId"],
                            placement=game["placement"], rosterIds=roster, games=len(hits),
                            playerCount=len({p["url"] for p, _ in hits}),
                            lobbies=len({m["matchId"] for _, m in hits})))
    return sorted(results, key=lambda r: r["shortlistedAt"] or r["firstSeen"])


def table_export(source, tables, players, checked):
    links = {(m["matchId"], m["placement"]) for p in players for m in p["matches"]}
    rows = sorted((d["table"] for d in tables.values()), key=lambda t: (t["ms"], t["matchId"]))
    for table in rows:
        for seat in table["seats"]:
            seat["hasPlayerLink"] = (seat["tier"] in HIGH and
                                     (table["matchId"], seat["placement"]) in links)
    sampling = dict(method="各服前百入样玩家近 72 小时大师以上单排，每人乱序轮取一局，按对局号去重，不挑名次。",
                    fromAt=stamp(max(source.start, source.now - 72 * HOUR)), toAt=stamp(source.now),
                    firstSeen=first_seen(rows), latestSeen=latest_seen(rows), tiers=list(HIGH),
                    selectedByPlacement=False, includesLobbySeeds=False, checked=checked,
                    complete=len(rows), linkableSeats=sum(s["hasPlayerLink"] for t in rows for s in t["seats"]),
                    unknownTierSeats=sum(s["tier"] is None for t in rows for s in t["seats"]))
    return rows, sampling


def compare_frequency(source, rows):
    reference = {level: source.frequency_reference(level) for level in range(6, 11)}
    for row in rows:
        baseline = reference.get(row["level"])
        key = ".".join(sorted(row["rosterIds"]))
        comparable = baseline and row["level"] == len(row["rosterIds"])
        row["inFrequencyGroups"] = key in baseline["rosters"] if comparable else None
    return [dict(level=level, groups=ref["groups"], distinct=len(ref["rosters"]),
                 at=ref["at"], url=ref["url"]) for level, ref in reference.items() if ref]


def review_guide(source, row):
    if row["kind"] != "variant":
        return
    page = source.guide(row)
    row["guideChecked"] = bool(page)
    if not page:
        row["verdict"] = "正文待查"
        return
    row["guideUrl"] = page["url"]
    row["mentioned"] = [name for name in row["into"]
                        if name.split(" · ")[0].removesuffix("医生") in page["text"]]
    if row["mentioned"] and len(row["mentioned"]) == len(row["into"]):
        row["verdict"] = "原文提及换入棋子"


def build(source, regions, limit, table_limit, follow_limit):
    from research_players_discovery import discover
    catalog, profiles, follow, coverage = collect(source, regions, limit, follow_limit)
    tables, checked = neutral_tables(source, profiles, table_limit)
    coverage.update(gaps=dict(source.errors), limited=source.limited, followTables=len(follow),
                    followTablesChecked=coverage["tablesChecked"], tablesChecked=checked)
    players = public_players(source, profiles, follow | tables, coverage)
    if not players:
        raise ValueError(f"未取得可核实战绩，保留上次成品。缺口 {coverage['gaps']}")
    header = dict(patch=source.cohort.version, build=source.cohort.build, queue=1100,
                  asOf=stamp(source.now), target=TARGET)
    anonymous, sampling = table_export(source, tables, players, checked)
    coverage.update(tables=len(anonymous), sampling=sampling,
                    verifiedTables=len(follow.keys() | tables.keys()))
    for region in coverage["regions"]:
        region["tables"] = sum(t["region"] == region["region"] for t in anonymous)
    history_path = source.cache / "history.json"
    history = read(history_path) if history_path.exists() else {}
    boards = catalog["boards"]
    previous_path = source.out / "report.json"
    previous = read(previous_path) if previous_path.is_file() else {}
    prior = previous.get("results", []) if previous.get("build") == header["build"] else []
    results, signals = discover(source, players, boards, anonymous, history, prior)
    for row in results:
        review_guide(source, row)
    coverage["frequencyReference"] = compare_frequency(source, results)
    coverage["limited"] = source.limited
    coverage["gaps"].update(source.errors)
    early = early_boards(players, boards, read(DATA / "guide-recorded-at.json"), history)
    report = dict(**header, coverage=coverage, players=players, results=results, beforeRecorded=early,
                  lobbySignals=signals, catalogAt=catalog.get("publishedAt"), boards=len(boards),
                  catalog=[{key:b[key] for key in ("sectionId","teamId","units","stage","roles")} for b in boards])
    save(source.out / "tables.json", dict(**header, tables=anonymous, sampling=sampling))
    save(source.out / "report.json", report)
    save(history_path, history)
    print(f"{header['patch']} · {len(players)} 名公开玩家，满 {TARGET} 场 {coverage['completePlayers']} 人，"
          f"{coverage['records']} 条战绩，{len(tables)} 张完整桌，{len(results)} 条路线，{len(early)} 张早于收录的盘。")
    print("缺口", coverage["gaps"])
    return report


def export_review(out, player, core):
    """Filter a local snapshot only. No arbitrary account or private profile lookups."""
    if out.resolve().is_relative_to(ROOT.parent):
        raise ValueError("个人战绩仅可写到仓库外的本机目录")
    report = read(out / "report.json")
    roster = read(DATA / "season.json")["units"]
    lookup = {v:u["id"] for u in roster for v in (u["name"], u["id"])}
    names = {u["id"]:u["name"] for u in roster}
    cost = {u["id"]:u["cost"] for u in roster}
    if any(k not in lookup for k in core):
        raise ValueError("未知棋子，请用站内完整中文名或英雄 ID")
    ids = list(dict.fromkeys(lookup[k] for k in core))
    picks = []
    for p in report["players"]:
        if player and player not in (p["name"], f"{p['region']}/{p['name']}"):
            continue
        attempts = [m for m in p["matches"] if set(ids).issubset(u["id"] for u in m["units"])]
        if not attempts:
            continue
        picks.append(dict(region=p["region"], name=p["name"], tier=p["tier"], url=p["url"],
                          total=p["games"], complete=p["complete"], all=stats(p["matches"]),
                          firstSeen=first_seen(attempts), firstMatchId=attempts[0]["matchId"],
                          repeat=stats(attempts[1:], placements=True), matches=attempts,
                          context=context(p["matches"], ids, names, cost),
                          **stats(attempts, placements=True)))
    if not picks:
        raise ValueError("本机当前快照中无匹配的公开战绩，保留上次复查文件")
    games = [m for p in picks for m in p["matches"]]
    output = {k:report[k] for k in ("asOf", "patch", "build", "queue")}
    output.update(coreIds=ids, core=[names[k] for k in ids], playerCount=len(picks),
                  players=sorted(picks, key=lambda p: -p["games"]), lobbies=len({m["matchId"] for m in games}),
                  byTier=tiers(games), **stats(games))
    path = out / "review.json"
    save(path, output)
    print(f"复查清单 {path}，共 {len(picks)} 人，{len(games)} 条战绩。")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="仓库外的本机研究目录")
    parser.add_argument("--regions", nargs="+", default=REGIONS, type=str.upper, choices=REGIONS)
    parser.add_argument("--per-tier", type=int, default=7, help="各服榜单前百各档最多读取的公开玩家数")
    parser.add_argument("--tables", type=int, default=240, help="不按名次轮取的完整桌目标数")
    parser.add_argument("--follow-tables", type=int, default=48, help="用于发现同桌前二的另一路抽样预算")
    parser.add_argument("--player", help="从已有 report.json 复查公开玩家，格式为 区服/昵称#标签")
    parser.add_argument("--core", nargs="+", default=[], help="从已有 report.json 复查任意同场英雄 ID 或中文名")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--offline", action="store_true", help="只回放本机快照")
    actions.add_argument("--resume", action="store_true", help="固定原采样截点，继续读取缺少的公开记录")
    actions.add_argument("--refresh", action="store_true", help="重取公开榜单与战绩，复用已存的完整对局")
    args = parser.parse_args()
    if args.player or args.core:
        if args.refresh or args.resume:
            parser.error("本地复查不接受联网采样选项")
        return export_review(args.out, args.player, args.core)
    if not 1 <= args.per_tier <= 100 or args.tables < 1 or args.follow_tables < 1:
        parser.error("各档人数应为 1 到 100，整桌数应为正数")
    source = Source(args.out, args.offline, args.refresh, args.resume)
    try:
        build(source, list(dict.fromkeys(args.regions)), args.per_tier, args.tables, args.follow_tables)
    finally:
        if source.http:
            source.http.close()


if __name__ == "__main__":
    main()
