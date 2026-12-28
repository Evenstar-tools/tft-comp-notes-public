"""Refresh guide placement counts from the same filters as the guide's mean."""
import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qsl, urlencode, urlsplit
from guide_stats_window import WINDOW_KEYS, current_cohort, equipped_item_group, explorer_get, explorer_pool, explorer_request, scoped_url

DATA = Path(__file__).resolve().parents[1] / "data"
BATCH = DATA / "guide-placement.json"
BASE = "https://api-hc.metatft.com/tft-explorer-api/"
EXPLORER = "https://www.metatft.com/explorer"
EXACT_EXCLUSIONS = ("duplicate_unit_count",)


def prepare_board_queries(batch, plan, active_season, cohort, unit_ids):
    if plan.get("seasonId") != active_season or plan.get("build") != cohort.build:
        raise ValueError("Published board query plan belongs to another edition or build")
    boards = plan.get("boards")
    if not isinstance(boards, list):
        raise ValueError("Published board query plan is missing its boards")
    prepared, seen = [], set()
    for board in boards:
        if not isinstance(board, dict):
            raise ValueError("Invalid published board query")
        section_id, team_id = board.get("sectionId"), board.get("teamId")
        if not all(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]+", value)
                   for value in (section_id, team_id)) or team_id in seen:
            raise ValueError("Missing or duplicate stable published board identity")
        seen.add(team_id)
        roster, units, population = board.get("roster"), board.get("units"), board.get("population")
        if (not isinstance(roster, list) or not roster or
                any(not isinstance(unit, str) or unit not in unit_ids for unit in roster) or
                units != [unit_ids[unit] + "-1" for unit in roster]):
            raise ValueError(f"Published board {team_id}: unit mapping differs from the collector.")
        if len(roster) != len(set(roster)) or len(units) != len(set(units)):
            raise ValueError(f"Published board {team_id}: duplicate units are unsupported in the fixed-board sample.")
        if type(population) is not int or population != len(roster) + ("baron-nashor" in roster):
            raise ValueError(f"Published board query population differs from its roster: {team_id}")
        signature = json.dumps([population, sorted(roster)], ensure_ascii=False, separators=(",", ":"))
        if board.get("signature") != signature:
            raise ValueError(f"Published board query signature differs from its roster: {team_id}")
        if any(row.get("querySignature") == signature and row.get("build") == cohort.build
               and row.get("conditions", {}).get("teamId") == team_id and not row.get("sourcePeriod")
               for row in batch["records"]):
            continue
        filters = [("tab", "comps"), ("set", cohort.set_name), ("level", population),
                   *((key, "0") for key in EXACT_EXCLUSIONS), *(("unit", unit) for unit in sorted(units))]
        previous_scopes = [
            (row, group) for row in batch["records"]
            if row.get("conditions", {}).get("teamId") == team_id
            and row.get("conditions", {}).get("kind") == "full" and not row.get("sourcePeriod")
            and (group := equipped_item_group(parse_qsl(urlsplit(row["url"]).query),
                                              {unit[:-2] for unit in units}))
        ]
        if len(previous_scopes) > 1:
            raise ValueError(f"Published board {team_id} has more than one active equipment scope")
        sample_scope = "固定名单 · 不限星级、装备与纹章 · 无重复棋子"
        if previous_scopes:
            previous, group = previous_scopes[0]
            filters.extend(group)
            sample_scope = previous["sampleScope"]
        prepared.append({
            "sectionId": section_id, "population": population, "roster": sorted(roster),
            "querySignature": signature, "build": cohort.build,
            "conditions": {"kind": "full", "teamId": team_id, "population": population},
            "sampleScope": sample_scope,
            "url": scoped_url(EXPLORER + "?" + urlencode(filters), cohort.window),
            **({"webGuide": True} if board.get("webGuide") is True else {}),
        })
    return prepared


def catalog_repairs(batch, catalog, planned, edition, cohort, unit_ids):
    """Refresh only existing, plain fixed-board bindings edited in the published catalog."""
    if catalog.get("seasonId") != edition or str(catalog.get("build")) != str(cohort.build):
        raise ValueError("Published catalog belongs to a different edition or build")
    covered = {row["teamId"] for row in planned}
    by_team = {}
    for row in batch["records"]:
        scope = row.get("conditions", {})
        if not row.get("sourcePeriod") and scope.get("kind") == "full":
            by_team.setdefault(scope.get("teamId"), []).append(row)
    result = []
    for board in catalog["boards"]:
        team = board["teamId"]
        if team in covered or len(by_team.get(team, [])) != 1 or board.get("edition") != edition:
            continue
        old, = by_team[team]
        if (old.get("sectionId") != board["sectionId"] or not old.get("querySignature")
                or old["querySignature"] == board.get("querySignature") or old.get("build") != cohort.build
                or set(old["conditions"]) != {"kind", "population", "teamId"}
                or any(old.get(key) for key in ("webGuide", "boardObservation", "referencesAugment",
                                                "windowHours", "queryParts", "detailOnly"))):
            continue
        pairs = parse_qsl(urlsplit(old["url"]).query)
        allowed = WINDOW_KEYS | {"unit", "level", "duplicate_unit_count", "tab", "set"}
        if (("tab", "comps") not in pairs or any(k not in allowed and not k.startswith("sf[") for k, _ in pairs)
                or any(k == "unit" and not v.endswith("-1") for k, v in pairs)):
            continue
        roster = sorted(board["units"])
        if not roster or len(set(roster)) != len(roster) or not all(u in unit_ids for u in roster):
            continue
        population = len(roster) + ("baron-nashor" in roster)
        if population != old["population"] and any(k.startswith("sf[") for k, _ in pairs):
            continue
        # Keep a named-holder exclusion only if that unit is still present.
        if any(k.startswith("sf[") for k, _ in pairs):
            try:
                equipped_item_group(pairs, {unit_ids[u] for u in roster})
            except ValueError:
                continue
        result.append(dict(sectionId=board["sectionId"], teamId=team, population=population,
                           signature=board["querySignature"], roster=roster, units=[unit_ids[u] + "-1" for u in roster]))
    return result


def retire_unplanned_web_guide_records(batch, plan):
    """Park web-guide samples whose board left the published plan (stats off, offline or edited away).

    Web guides live in the site database, so the plan is the only list of boards still collecting.
    Parked rows keep their numbers as an old period and are no longer refreshed or shown as current.
    """
    planned = {board.get("teamId") for board in plan.get("boards", []) if isinstance(board, dict)}
    retired = []
    for row in batch["records"]:
        if (row.get("webGuide") is True and not row.get("sourcePeriod")
                and row.get("conditions", {}).get("teamId") not in planned):
            row["sourcePeriod"] = {"patch": batch["patch"], "window": "已停止统计 · " + batch["window"]}
            retired.append(row["conditions"]["teamId"])
    return retired


def install_board_queries(batch, records):
    changed_teams = {row["conditions"]["teamId"] for row in records}
    for row in batch["records"]:
        if (row.get("conditions", {}).get("teamId") not in changed_teams or row.get("sourcePeriod")
                or row.get("boardObservation") or row.get("referencesAugment") or row.get("conditions", {}).get("augmentId")):
            continue
        if ("tab", "comps") in parse_qsl(urlsplit(row["url"]).query):
            row["sourcePeriod"] = {"patch": batch["patch"], "window": "旧棋盘 · " + batch["window"]}
    batch["records"].extend(records)


def fetch_counts(url, set_name):
    exact, params, units, trait_groups = explorer_request(url, set_name)
    endpoint = BASE + ("exact_units_traits2" if exact else "total")
    payload = explorer_get(endpoint, params, timeout=(8, 25)).json()
    if payload.get("filter_adjustment"):
        raise ValueError(f"Source adjusted the requested filters: {url}")
    rows = payload["data"]
    if not isinstance(rows, list) or (not exact and len(rows) > 1):
        raise ValueError(f"Invalid aggregate: {url}")
    counts = [0] * 8
    for row in rows:
        if exact:
            roster, active = row["units_traits"].split("|", 1)
            active_traits = set(active.split("&"))
            if set(roster.split("&")) != units or any(group.isdisjoint(active_traits) for group in trait_groups):
                continue
        buckets = row["placement_count"]
        if len(buckets) != 8 or any(type(n) is not int or n < 0 for n in buckets):
            raise ValueError(f"Invalid eight placement buckets: {url}")
        if row.get("total_games", sum(buckets)) != sum(buckets):
            raise ValueError(f"Placement counts differ from total games: {url}")
        counts = [total + n for total, n in zip(counts, buckets)]
    return counts


def _patch_scope(url):
    pairs = dict(parse_qsl(urlsplit(url).query, keep_blank_values=True))
    return pairs.get("queue"), pairs.get("patch"), pairs.get("b_patch", ""), pairs.get("rank"), pairs.get("days")


def _same_patch_scope(url, window):
    if window is None:
        return True
    return _patch_scope(url) == (window.get("queue"), window.get("patch"), window.get("b_patch", ""), window.get("rank"), window.get("days"))


def _within_preserve_window(prev_observed, observed):
    if not prev_observed or not observed:
        return True
    try:
        prev_day = datetime.fromisoformat(str(prev_observed)).date()
        cur_day = datetime.fromisoformat(str(observed)).date()
    except ValueError:
        return False
    return 0 <= (cur_day - prev_day).days <= 1


def scoped_query_parts(record, window):
    parts = record["queryParts"]
    if not parts:
        raise ValueError("A combined system sample must have at least one query part")
    return [
        {key: scoped_url(url, window) if window else url for key, url in part.items()}
        for part in parts
    ]


def sample_query_urls(record, window):
    if "queryParts" in record:
        return [url for part in scoped_query_parts(record, window) for url in part.values()]
    return [scoped_url(record["url"], window)]


def is_system_core(record):
    scope = record.get("conditions") or {}
    return record.get("systemSample") is True and scope.get("kind") == "core" and scope.get("population") is None


def fetch_total_finishes(set_name, window):
    url = scoped_url(EXPLORER + "?" + urlencode({"tab": "units", "set": set_name}), window)
    try:
        return sum(fetch_counts(url, set_name))
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"Explorer overall sample unavailable: {error}", file=sys.stderr)
        return None


def combined_counts(parts, snapshots):
    counts = [0] * 8
    for part in parts:
        included = snapshots[part["url"]]
        excluded = snapshots[part["excludeUrl"]] if "excludeUrl" in part else [0] * 8
        if any(remove > keep for keep, remove in zip(included, excluded)):
            raise ValueError(f"An excluded sample exceeds its containing sample: {part['url']}")
        counts = [total + keep - remove for total, keep, remove in zip(counts, included, excluded)]
    return counts


def collect_counts(pool, rows, window, set_name):
    # Reuse identical filters across routes, keeping repeated parameters and all constraints.
    groups = {}
    for row in rows:
        for url in sample_query_urls(row, window):
            key = tuple(sorted(parse_qsl(urlsplit(url).query, keep_blank_values=True)))
            groups.setdefault(key, set()).add(url)
    snapshots = {}

    def collect(keys):
        urls = [min(groups[key]) for key in keys]
        for key, counts in zip(keys, pool.map(lambda url: fetch_counts(url, set_name), urls)):
            for alias in groups[key]:
                snapshots[alias] = counts

    collect(groups)
    # Confirm unexpected zeros once before deciding whether to retain a same-scope sample.
    # Repeat the entire compound query so exclusions still use the same observation.
    retry = set()
    for row in rows:
        if not (row.get("games") or any(row.get("placementCounts", []))):
            continue
        parts = scoped_query_parts(row, window) if "queryParts" in row else None
        counts = combined_counts(parts, snapshots) if parts else snapshots[scoped_url(row["url"], window)]
        if not any(counts):
            retry.update(sample_query_urls(row, window))
    if retry:
        keys = [key for key, aliases in groups.items() if not retry.isdisjoint(aliases)]
        collect(keys)
        print(f"Rechecked {len(keys)} queries after zero results.")
    return snapshots


def query_result(sample, url, status, observed_on, games, **identity):
    conditions = sample.get("conditions") or {}
    return {key: value for key, value in {
        "sectionId": sample.get("sectionId"), "teamId": conditions.get("teamId"),
        "querySignature": sample.get("querySignature"), "scope": sample.get("sampleScope") or sample.get("scope"),
        "label": (sample.get("feature") or {}).get("name") or sample.get("label"), **identity,
        "url": url, "status": status, "observedOn": observed_on, "games": games,
    }.items() if value is not None}


def apply_refreshed_counts(records, snapshots, observed, *, window=None, hours=None, build=None, now_iso=None,
                           team_scoped=False, coverage=None, precise=False, total_finishes=None):
    preserved = []
    unexpected_zero_active = 0
    for r in records:
        target_url = scoped_url(r["url"], window) if window else r["url"]
        parts = scoped_query_parts(r, window) if "queryParts" in r else None
        counts = combined_counts(parts, snapshots) if parts else snapshots[target_url]
        total = sum(counts)
        prev_games = r.get("games", 0)
        can_preserve = (
            total == 0
            and hours is None
            and not team_scoped
            and not r.get("featureOf")
            and _same_patch_scope(r["url"], window)
            and (not r.get("querySignature") or r.get("build") == build)
            and type(prev_games) is int
            and prev_games >= 20
            and _within_preserve_window(r.get("observedOn"), observed)
        )
        if can_preserve:
            r["retainedReason"] = "本次查询零场，沿用上次有效样本"
            preserved.append(target_url)
            unexpected_zero_active += 1
            if coverage is not None:
                coverage.append(query_result(r, target_url, "retained", r.get("observedOn"), prev_games, queryParts=parts))
            continue
        r["url"] = target_url
        if parts:
            r["queryParts"] = parts
        r.pop("retainedReason", None)
        r.update(placementCounts=counts, games=total, observedOn=observed)
        if is_system_core(r) and type(total_finishes) is int and 0 < total <= total_finishes:
            r["totalFinishes"] = total_finishes
        else:
            r.pop("totalFinishes", None)
        if build and (r.get("querySignature") or r.get("build")):
            r["build"] = build
        if hours is not None:
            r.update(windowHours=hours, build=build, checkedAt=now_iso)
        if total:
            mean = sum(i * n for i, n in enumerate(counts, 1)) / total
            r.update(mean=mean if precise or r.get("systemSample") is True or r.get("featureOf") else round(mean, 2),
                     topFourRate=sum(counts[:4]) / total, winRate=counts[0] / total)
        else:
            for field in ("mean", "winRate", "topFourRate"):
                r.pop(field, None)
        if coverage is not None:
            coverage.append(query_result(r, target_url, "refreshed" if total else "empty", observed, total, queryParts=parts))
    if unexpected_zero_active >= 3:
        raise ValueError(f"Multiple active board filters ({unexpected_zero_active}) unexpectedly returned 0 games; keeping previous snapshot")
    return preserved


def apply_auxiliary_counts(comparison_groups, formation_groups, snapshots, observed, now_iso, *, window=None, coverage=None):
    for group in comparison_groups:
        for sample in group["samples"]:
            target_url = scoped_url(sample["url"], window) if window else sample["url"]
            counts = snapshots[target_url]
            total, previous = sum(counts), sum(sample.get("placementCounts") or [])
            retain = (total == 0 and previous >= 20 and _same_patch_scope(sample["url"], window)
                      and _within_preserve_window(sample.get("observedOn"), observed))
            if not retain:
                sample.update(url=target_url, placementCounts=counts, observedOn=observed)
            if coverage is not None:
                coverage.append(query_result(
                    sample, target_url, "retained" if retain else "refreshed" if total else "empty",
                    sample.get("observedOn"), previous if retain else total, sectionId=group.get("sectionId"),
                ))
    for group in formation_groups:
        group_samples = [
            (board, entry) for board in group.get("boards", [])
            for entry in (board.get("sample"), board.get("subset", {}).get("sample"))
            if entry
        ]
        if not group_samples:
            continue
        group_day = str(group.get("checkedAt") or "")[:10] or None
        preserve_group = any(
            sum(snapshots[scoped_url(entry["url"], window) if window else entry["url"]]) == 0
            and sum(entry.get("placementCounts") or []) >= 20
            and _same_patch_scope(entry["url"], window)
            and _within_preserve_window(group_day, observed)
            for _, entry in group_samples
        )
        for board, entry in group_samples:
            target_url = scoped_url(entry["url"], window) if window else entry["url"]
            if not preserve_group:
                entry.update(url=target_url, placementCounts=snapshots[target_url])
            if coverage is not None:
                total = sum(entry.get("placementCounts") or [])
                coverage.append(query_result(
                    entry, target_url, "retained" if preserve_group else "refreshed" if total else "empty",
                    group_day if preserve_group else observed, total, sectionId=group.get("sectionId"),
                    teamId=board.get("teamId"), label=board.get("name"),
                ))
        if not preserve_group:
            group["checkedAt"] = now_iso


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=BATCH)
    parser.add_argument("--team", action="append", help="Refresh only records bound to this board (repeatable)")
    parser.add_argument("--hours", type=int, help="Collect a current-build window for the selected boards")
    parser.add_argument("--catalog", type=Path, help="Recheck existing signed fixed boards against the published catalog")
    parser.add_argument("--board-queries", type=Path, help="Include verified published-board query plans")
    parser.add_argument("--board-queries-only", action="store_true", help="Refresh only the new published-board queries")
    parser.add_argument("--system-cores-only", action="store_true", help="Refresh system core samples and their feature samples")
    parser.add_argument("--query-receipt", type=Path, help="Write collection status for each queried board")
    args = parser.parse_args()
    if args.system_cores_only and (args.hours is not None or args.board_queries or args.board_queries_only):
        parser.error("--system-cores-only cannot be combined with --hours or published-board queries")
    if (args.board_queries_only and not args.board_queries) or (args.board_queries and (args.team or args.hours is not None)):
        parser.error("Published-board queries use the standard cohort and cannot be combined with --team or --hours")
    batch = json.loads(BATCH.read_text(encoding="utf-8"))
    if batch.get("sampleStatus") == "pending" and (args.team or args.system_cores_only or args.board_queries_only):
        parser.error("The first ranked placement snapshot requires the full guide refresh")
    cohort = current_cohort(DATA)
    build, window = cohort.build, dict(cohort.window)
    edition = json.loads((DATA / "season.json").read_text(encoding="utf-8"))["id"]
    label = "PBE" if cohort.pbe else "Ranked"
    if (batch.get("edition") != cohort.edition or not edition.startswith(cohort.edition + ".")
            or batch.get("build") != build or batch["patch"] != f"{label} {cohort.version}"):
        raise ValueError("The guide snapshot and active season, queue and patch must match")
    if args.hours is not None:
        if not args.team or not 0 < args.hours <= 72:
            parser.error("--hours requires --team and must be between 1 and 72")
        start = datetime.now(timezone.utc) - timedelta(hours=args.hours)
        if start < datetime.fromisoformat(cohort.effective_at):
            raise ValueError("The requested hours extend before the current build")
        window["days"] = str(args.hours / 24)
    requested = []
    if args.catalog and (args.team or args.system_cores_only or args.board_queries_only or args.hours is not None):
        parser.error("--catalog requires a full placement refresh")
    if args.board_queries or args.catalog:
        active_season = json.loads((DATA / "current-patch.json").read_text(encoding="utf-8-sig"))["seasonId"]
        unit_ids = json.loads((DATA / "conditional-gear-unit-ids.json").read_text(encoding="utf-8"))["units"]
        plan = (json.loads(args.board_queries.read_text(encoding="utf-8")) if args.board_queries else
                dict(seasonId=active_season, build=build, boards=[]))
        if args.catalog:
            catalog = json.loads(args.catalog.read_text(encoding="utf-8-sig"))
            plan["boards"].extend(catalog_repairs(batch, catalog, plan["boards"], edition, cohort, unit_ids))
        requested = prepare_board_queries(batch, plan, active_season, cohort, unit_ids)
        if args.board_queries:
            retire_unplanned_web_guide_records(batch, plan)
        install_board_queries(batch, requested)
    full_refresh = not (args.team or args.board_queries_only or args.system_cores_only)
    # Curated short-window and hero-augment observations keep their own capture date.
    records = [
        row for row in batch["records"]
        if not row.get("boardObservation")
        and not row.get("sourcePeriod")
        and not row.get("referencesAugment")
        and not row.get("conditions", {}).get("augmentId")
        and (not row.get("windowHours") or args.hours is not None)
    ]
    if args.board_queries_only:
        records = requested
    def system_query(row):
        return row.get("systemSample") is True or "featureOf" in row

    if args.system_cores_only:
        records = [row for row in records if system_query(row)]
        if not records:
            raise ValueError("No refreshable system core samples")
    if args.team:
        records = [row for row in records if row.get("conditions", {}).get("teamId") in args.team
                   and (args.system_cores_only or not system_query(row))]
        missing = set(args.team) - {row["conditions"]["teamId"] for row in records}
        if missing:
            raise ValueError(f"No refreshable records for: {', '.join(sorted(missing))}")
    comparison_groups = batch.get("boardComparisons", []) if full_refresh else []
    comparisons = [sample for group in comparison_groups for sample in group["samples"]]
    core_url = (batch.get("renataNasusReference") or {}).get("url")
    if full_refresh and cohort.number == 19 and not core_url:
        raise ValueError("Missing the S19 anchor query; keeping the previous snapshot")
    core = scoped_url(core_url, window) if core_url and full_refresh else None
    # Comparisons with a separately sampled core stay together as one observation.
    formation_groups = [
        group for group in batch.get("formationComparisons", [])
        if full_refresh and group["patch"] == batch["patch"] and not group.get("coreSummary")
    ]
    formation = [entry for group in formation_groups for board in group["boards"]
                 for entry in [board["sample"], board.get("subset", {}).get("sample")] if entry]
    # A native cluster has a separately replayable Explorer baseline for comparing its feature.
    feature_refs = [row["featureReference"] for row in records if "featureReference" in row]
    sample_rows = records + feature_refs
    jobs = sorted(sample_rows, key=is_system_core, reverse=True)
    if core:
        jobs.append(batch["renataNasusReference"])
    jobs.extend(comparisons + formation)
    with explorer_pool(max_workers=4) as pool:
        overall = pool.submit(fetch_total_finishes, cohort.set_name, window) if any(map(is_system_core, records)) else None
        snapshots = collect_counts(pool, jobs, window, cohort.set_name)
        total_finishes = overall.result() if overall else None
    anchor_games = sum(snapshots[core]) if core else 0
    empty_anchor = core is not None and anchor_games == 0
    if empty_anchor and (cohort.number != 19 or cohort.pbe or not cohort.launch_transition or
                         any(batch["renataNasusReference"].get("placementCounts", []))):
        raise ValueError("The S19 anchor sample is empty; keeping the previous snapshot")
    now = datetime.now(timezone.utc)
    observed = now.date().isoformat()
    now_iso = now.isoformat(timespec="seconds")
    coverage = [] if args.query_receipt or empty_anchor else None
    preserved = apply_refreshed_counts(
        records, snapshots, observed,
        window=window, hours=args.hours, build=build, now_iso=now_iso, team_scoped=not full_refresh, coverage=coverage,
        total_finishes=total_finishes,
    )
    apply_refreshed_counts(feature_refs, snapshots, observed, window=window, team_scoped=True, coverage=coverage, precise=True)
    if empty_anchor and not any(row["status"] == "refreshed" for row in coverage):
        raise ValueError("The S19 launch guide samples are empty; keeping the previous snapshot")
    if full_refresh:
        batch["date"] = observed
        batch["fullUpdatedAt"] = now_iso
        batch["window"] = f"近 {window['days']} 天"
        batch.pop("sampleStatus", None)
    if core:
        batch["renataNasusReference"] = {"url": core, "observedOn": observed, "placementCounts": snapshots[core]}
        if coverage is not None:
            coverage.append(query_result(
                {}, core, "refreshed" if anchor_games else "empty", observed, anchor_games, label="烈娜塔内瑟斯八级参考",
            ))
    apply_auxiliary_counts(comparison_groups, formation_groups, snapshots, observed, now_iso, window=window, coverage=coverage)
    if args.query_receipt:
        fresh_queries = {(row.get("teamId"), row["querySignature"]) for row in coverage if row.get("querySignature")}
        existing = {(row.get("conditions", {}).get("teamId"), row["querySignature"]): row for row in batch["records"]
                    if row.get("querySignature") and row.get("build") == build and not row.get("sourcePeriod")}
        for board in (plan["boards"] if args.board_queries or args.catalog else []):
            key = (board["teamId"], board["signature"])
            if key in fresh_queries:
                continue
            row = existing.get(key)
            if not row:
                raise ValueError(f"Missing requested board outcome: {board['teamId']}")
            coverage.append(query_result(row, row["url"], "already-sampled", row.get("observedOn"), row.get("games")))
        with args.query_receipt.open("x", encoding="utf-8", newline="\n") as receipt:
            json.dump({"collectedAt": now_iso, "build": build, "queries": coverage}, receipt, ensure_ascii=False)
            receipt.write("\n")
    with NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=args.out.parent, delete=False) as tmp:
        json.dump(batch, tmp, ensure_ascii=False, indent=2, allow_nan=False)
        tmp.write("\n")
    os.replace(tmp.name, args.out)
    reference = " and the level-eight Renata/Nasus reference" if core else ""
    kept_note = f" ({len(preserved)} zero-count sample(s) preserved previous observation)" if preserved else ""
    label = "system core samples" if args.system_cores_only else "board filters"
    print(f"Refreshed {len(records)} {label}{reference}, {observed}{kept_note}.")


if __name__ == "__main__":
    main()
