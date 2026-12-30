"""Validate the committed statistics and public archive without network access."""

import argparse
from collections import Counter
from datetime import date, datetime, timedelta, timezone
import json
from math import isfinite
from pathlib import Path
import re
import os
from subprocess import CalledProcessError, run
from urllib.parse import parse_qs, parse_qsl, urlsplit
from guide_stats_window import (
    ITEM_GROUP_KEY, LOADOUT_GROUP_KEYS, RANKS, WINDOW_KEYS, equipped_carry_id,
    equipped_item_group, explorer_request, true_damage_tokens,
)


ROOT = Path(__file__).resolve().parents[1]
MODULES = {
    "hero-stats": ("rows", dict, "updatedAt"),
    "item-wearers": ("items", dict, "updatedAt"),
    "special-item-wearers": ("items", dict, "updatedAt"),
    "emblem-stats": ("emblems", dict, "updatedAt"),
    "trait-stats": ("rows", dict, "asOf"),
    "guide-family-stats": ("rows", list, "updatedAt"),
    "guide-placement": ("records", list, "date"),
    "guide-carry-stats": ("rows", list, "updatedAt"),
    "comp-trends": ("series", list, "capturedAt"),
    "patch-recommendations": ("entries", list, "reviewedAt"),
    "patch-recommendation-stats": ("rows", list, "updatedAt"),
}
DISTRIBUTIONS = {
    "guide-family-stats": "places",
    "guide-placement": "placementCounts",
    "guide-carry-stats": "placementCounts",
    "patch-recommendation-stats": "placementCounts",
}
ARCHIVE_MODULES = ("hero-stats", "item-wearers", "special-item-wearers")
RANKED_QUEUES = {"RANKED", "RANKED_TFT", "1100"}
PENDING_AUXILIARY = {
    "hero-stats": ("previous",),
    "trait-stats": ("scopes", "comparison"),
    "guide-family-stats": ("smallSamples", "isolatedBindings", "previous", "totalFinishes", "conditionStats"),
    "guide-placement": ("formationComparisons",),
    "comp-trends": ("batches", "discoveries", "families"),
}
SAMPLE_TIMES = ("updatedAt", "date", "asOf", "reviewedAt", "capturedAt")
EDITION = re.compile(r"^(s[1-9]\d*-(?:pbe|live))(?:-|$)")
PATCH = re.compile(r"\d+\.\d+[a-z]?")
BUILD = re.compile(r"[1-9]\d*")
ISO_TIME = re.compile(
    r"\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d"
    r"(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)"
)
PRIVATE_ID = re.compile(r"\bdoxc[a-z0-9_]+", re.I)
REGULAR_GROUPS = {"reroll", "fast8", "fast9"}
RECOMMENDATION_GROUPS = REGULAR_GROUPS | {"heroAugment", "featured"}
RECOMMENDATION_TIERS = {"OP", "S+", "S", "S-", "A+", "A", "A-", "B", "C"}
RECOMMENDATION_STATUSES = ("recommended", "conditional", "avoid", "review")
RECOMMENDATION_OVERRIDES = ("pin", "include", "exclude")
HOME_DISPLAY_MIN_GAMES, HOME_MIN_GAMES, HOME_CUTOFF = 100, 500, 4.40
HOME_MIN_VISIBLE, HOME_DEFAULT_VISIBLE, HOME_MAX_PER_GROUP, HOME_MAX_HERO = 4, 12, 8, 2
HOME_MAX_FEATURED = 9
UTC8 = timezone(timedelta(hours=8))
EXPLORER_UNIT = re.compile(r"([A-Za-z0-9_]+)-1(?:_([1-4]|\.\*)(?:_([0-3]))?)?")
EXPLORER_FILTERS = {"tab", "set", "queue", "patch", "b_patch", "days", "rank", "level", "unit", "trait",
                    "emblem_count", "tactician_item_count", "duplicate_unit_count", "augment"}
SPECIALTY_GUIDES = {"英雄强化阵容", "纹章阵容", "条件定阵阵容", "高能流行与天才慢搜", "非常规构筑",
                    "阵容储备", "PBE试阵", "版本更新", "更新记录", "个人理解"}


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def timestamp(value):
    if matches(ISO_TIME, value):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            pass
    return None


def sample_date(value):
    if matches(re.compile(r"\d{4}-\d\d-\d\d"), value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return None


def edition(value):
    match = EDITION.match(value) if isinstance(value, str) else None
    return match[1] if match else None


def invalid_constant(value):
    raise ValueError(f"非法 JSON 常量 {value}")


def finite_float(value):
    parsed = float(value)
    if not isfinite(parsed):
        raise ValueError("JSON 数值超出范围")
    return parsed


def read_json(relative, kind, errors):
    try:
        value = json.loads((ROOT / relative).read_text(encoding="utf-8"),
                           parse_constant=invalid_constant, parse_float=finite_float)
        if isinstance(value, kind):
            return value
        errors.append(f"{relative}：JSON 根节点类型错误")
    except FileNotFoundError:
        errors.append(f"{relative}：文件缺失")
    except (OSError, ValueError, RecursionError):
        errors.append(f"{relative}：无法读取合法 JSON")
    return kind()


def current_patch(errors):
    name = "data/current-patch.json"
    current = read_json(name, dict, errors)
    mapping = current.get("metaTftPatch")
    base = mapping.get("patch") if isinstance(mapping, dict) else None
    suffix = mapping.get("bPatch", "") if isinstance(mapping, dict) else None
    season, build, label = (current.get(key) for key in ("seasonId", "build", "label"))
    scope = edition(season)
    effective = timestamp(current.get("effectiveAt"))
    valid_mapping = matches(re.compile(r"\d+\.\d+"), base) and matches(re.compile(r"[a-z]?"), suffix)
    patch = base + suffix if valid_mapping else None
    problems = [
        key for key, valid in (
            ("seasonId", season == scope and season is not None),
            ("build", matches(BUILD, build)),
            ("label", isinstance(label, str) and bool(label.strip())),
            ("metaTftPatch.patch / bPatch", valid_mapping),
            ("effectiveAt", effective is not None),
        ) if not valid
    ]
    if scope:
        allowed = {"PBE"} if scope.endswith("-pbe") else RANKED_QUEUES
        if "queue" in current and str(current["queue"]).upper() not in allowed:
            problems.append("queue")
    tiers = current.get("tierFilter")
    rank = ""
    if "tierFilter" in current:
        tiers = tiers if isinstance(tiers, list) else str(tiers).split(",")
        normalized = {str(tier).strip().upper() for tier in tiers}
        if not scope or not scope.endswith("-live") or not normalized or not normalized <= RANKS:
            problems.append("tierFilter")
        else:
            rank = ",".join(sorted(normalized))
    window_days = current.get("patchWindowDays", 3)
    trend_days = current.get("trendWindowDays", window_days)
    if type(window_days) is not int or type(trend_days) is not int or not 1 <= trend_days <= window_days:
        problems.append("patchWindowDays / trendWindowDays")
    launch = current.get("launchTransition", False)
    if type(launch) is not bool or (launch and (not scope or not scope.endswith("-live") or suffix != "")):
        problems.append("launchTransition")
    if problems:
        errors.append(f"{name}：字段无效（{', '.join(problems)}）")
    return {
        "seasonId": season, "build": build, "label": label,
        "patch": patch, "effectiveAt": current.get("effectiveAt"), "rank": rank,
        "windowDays": window_days, "trendWindowDays": trend_days, "wholePatch": "patchWindowDays" in current,
        **({"launchTransition": True} if launch is True else {}),
    }, effective, not problems


def module_scope(module, data, metadata):
    patch = metadata.get("patch")
    scope = edition(data.get("seasonId", data.get("edition")))
    queue = data.get("queue")
    if module in ARCHIVE_MODULES:
        version = data.get("version")
        parts = re.fullmatch(r"(S\d+) (PBE|Ranked) (\d+\.\d+[a-z]?)", version) if isinstance(version, str) else None
        if parts:
            scope = parts[1].lower() + ("-pbe" if parts[2] == "PBE" else "-live")
            queue, patch = parts[2], parts[3]
    elif module == "emblem-stats" and isinstance(data.get("set"), str):
        queue = data.get("mode")
        scope = data["set"].lower() + ("-pbe" if queue == "PBE" else "-live")
    elif module == "trait-stats" and type(data.get("season")) is int:
        scope = f"s{data['season']}" + ("-pbe" if queue == "PBE" else "-live")
    elif module == "guide-placement" and isinstance(patch, str):
        patch_label = re.fullmatch(r"(PBE|Ranked) (\d+\.\d+[a-z]?)", patch)
        queue, patch = patch_label.groups() if patch_label else (None, None)
    return scope, queue, patch


def patch_order(value):
    major, minor, suffix = re.fullmatch(r"(\d+)\.(\d+)([a-z]?)", value).groups()
    return int(major), int(minor), suffix


def pending_query(url, current):
    try:
        parts = urlsplit(url)
        query = parse_qs(parts.query, keep_blank_values=True)
    except (ValueError, TypeError, AttributeError):
        return False
    season = current["seasonId"].split("-")[0][1:]
    patch, suffix = re.fullmatch(r"(\d+\.\d+)([a-z]?)", current["patch"]).groups()
    return (parts.scheme == "https" and parts.netloc == "www.metatft.com" and parts.path == "/explorer"
            and query.get("tab") in (["comps"], ["units"])
            and query.get("queue") == ["1100"] and query.get("set") == [f"TFTSet{season}"]
            and query.get("patch") == [patch] and query.get("b_patch") == [suffix]
            and query.get("days") == ["3"])


def fixed_board_query_scope_matches(url, query, active_patch, s19_pbe):
    return (url.scheme == "https" and url.netloc == "www.metatft.com" and url.path == "/explorer"
            and query.get("set") == ["TFTSet19"] and query.get("queue") == (["PBE"] if s19_pbe else ["1100"])
            and active_patch and query.get("patch") == [active_patch[1]] and query.get("b_patch") == [active_patch[2]]
            and query.get("duplicate_unit_count") == ["0"]
            and all(re.fullmatch(r"[A-Za-z0-9_]+-1", token) for token in query.get("unit", [])))


def fixed_board_query_units(query, source_ids):
    return Counter(source_ids.get(token.split("-", 1)[0]) for token in query.get("unit", []))


def check_web_guide_query(row, scope, build, active_patch, s19_pbe, source_ids, path, errors):
    roster = row.get("roster")
    signature = row.get("querySignature")
    if (scope.get("kind") != "full" or not isinstance(row.get("sectionId"), str) or row.get("build") != build
            or not isinstance(roster, list) or not roster or any(not isinstance(unit, str) for unit in roster)
            or len(roster) != len(set(roster)) or row.get("systemSample") or row.get("promotionCore")):
        errors.append(f"{path}：网页攻略的固定名单查询不完整")
        return
    population = len(roster) + ("baron-nashor" in roster)
    if (scope.get("population") != population or row.get("population") != population
            or signature != json.dumps([population, sorted(roster)], ensure_ascii=False, separators=(",", ":"))):
        errors.append(f"{path}：网页攻略的查询签名未与人口、名单对齐")
        return
    try:
        url = urlsplit(row.get("url") or "")
        query = parse_qs(url.query, keep_blank_values=True)
    except (ValueError, TypeError, AttributeError):
        errors.append(f"{path}：样本查询链接无效")
        return
    if (query.get("tab") != ["comps"] or query.get("level") != [str(population)]
            or not fixed_board_query_scope_matches(url, query, active_patch, s19_pbe)
            or fixed_board_query_units(query, source_ids) != Counter(roster)):
        errors.append(f"{path}：网页攻略的来源查询、版本或固定名单不一致")


def pending_placement(records, anchor, current):
    if anchor is not None and (not isinstance(anchor, dict) or set(anchor) != {"url"}
                               or not pending_query(anchor["url"], current)):
        return False
    template_keys = {"population", "roster", "url", "conditions", "sampleScope", "sampleNote",
                     "sampleLabel", "detailOnly", "promotionCore", "games", "sectionId", "systemSample", "allowLowAppearance", "queryParts",
                     "querySignature", "build", "webGuide"}
    return all(isinstance(row, dict) and set(row) <= template_keys
               and type(row.get("games")) is int and row["games"] == 0
               and pending_query(row.get("url"), current)
               and (("querySignature" not in row and "build" not in row)
                    or (isinstance(row.get("querySignature"), str) and bool(row["querySignature"])
                        and row.get("build") == current["build"]))
               and ("queryParts" not in row or
                    isinstance(row["queryParts"], list) and bool(row["queryParts"]) and all(
                        isinstance(part, dict) and "url" in part and set(part) <= {"url", "excludeUrl"}
                        and all(pending_query(url, current) for url in part.values()) for part in row["queryParts"]))
               for row in records)


def pending_board_comparisons(groups, current):
    def query_template(sample):
        counts = sample.get("placementCounts") if isinstance(sample, dict) else None
        return (isinstance(sample, dict) and set(sample) == {"label", "scope", "url", "placementCounts"}
                and isinstance(sample["label"], str) and isinstance(sample["scope"], str)
                and isinstance(counts, list) and len(counts) == 8
                and all(type(count) is int and count == 0 for count in counts)
                and pending_query(sample["url"], current))

    return isinstance(groups, list) and all(
        isinstance(group, dict) and set(group) <= {"sectionId", "teamId", "label", "coreRoster", "samples"}
        and isinstance(group.get("sectionId"), str)
        and all(isinstance(group[key], str) for key in ("teamId", "label") if key in group)
        and isinstance(group.get("coreRoster"), list) and bool(group["coreRoster"])
        and all(isinstance(unit, str) for unit in group["coreRoster"])
        and isinstance(group.get("samples"), list) and bool(group["samples"])
        and all(query_template(sample) for sample in group["samples"])
        for group in groups
    )


def check_pending_module(module, data, current, valid_patch, errors):
    name = f"data/{module}.json"
    collection, kind, _ = MODULES[module]
    records = data.get(collection)
    scope, queue, patch = module_scope(module, data, data)
    build = data.get("build")
    initial_errors = len(errors)
    if not valid_patch or not current.get("launchTransition"):
        errors.append(f"{name}：仅正式服首版过渡可以标记待采集")
    elif (scope != current["seasonId"] or str(queue).upper() not in RANKED_QUEUES
          or patch != current["patch"] or build != current["build"]
          or module == "trait-stats" and data.get("sourcePatch") not in (None, patch)):
        errors.append(f"{name}：待采集的赛季、队列、补丁或构建未对齐")
    if any(data.get(key) is not None for key in SAMPLE_TIMES):
        errors.append(f"{name}：待采集不能填入采样时间")
    empty = isinstance(records, kind) and not records
    if module == "guide-placement" and valid_patch and isinstance(records, list):
        empty = (pending_placement(records, data.get("renataNasusReference"), current)
                 and pending_board_comparisons(data.get("boardComparisons", []), current))
    if not empty or any(data.get(key) for key in PENDING_AUXILIARY.get(module, ())):
        errors.append(f"{name}：待采集只能留空集合或当前正式服的无战绩查询模板")
    return {
        "id": module, "file": name, "patch": patch, "build": build,
        "sampledAt": None, "updatedAtUtc8": None, "records": 0,
        "alignment": "pending" if len(errors) == initial_errors else "error",
    }


def check_ranked_module(module, data, metadata, current, errors):
    expected = current.get("rank")
    if not expected and not current.get("wholePatch"):
        return
    version = re.fullmatch(r"(\d+\.\d+)([a-z]?)", current["patch"])
    days = current["trendWindowDays"] if module == "comp-trends" else current["windowDays"]
    expected_queue = "PBE" if current["seasonId"].endswith("-pbe") else "1100"
    query_window = {"queue": [expected_queue], "patch": [version[1]], "b_patch": [version[2]],
                    "days": [str(days)], "rank": [expected] if expected else None}
    if "days" in data and data["days"] != days:
        errors.append(f"data/{module}.json：批次窗口须为 {days} 天")

    def scope_url(url, path):
        query = parse_qs(urlsplit(url or "").query, keep_blank_values=True)
        if any(query.get(key) != value for key, value in query_window.items()):
            errors.append(f"{path}：来源链接须使用当前补丁、段位和窗口")

    def scope_sample(sample, path):
        scope_url(sample.get("url"), path)
        for part in sample.get("queryParts") or []:
            for key, url in part.items():
                scope_url(url, f"{path}.queryParts.{key}")

    name = f"data/{module}.json"
    if module == "guide-placement":
        for index, row in enumerate(data.get("records") or []):
            if not any(row.get(key) for key in ("sourcePeriod", "boardObservation", "windowHours", "referencesAugment")) and not row.get("conditions", {}).get("augmentId"):
                path = f"{name}.records[{index}]"
                scope_sample(row, path)
                if row.get("featureReference"):
                    scope_sample(row["featureReference"], path + ".featureReference")
        anchor = data.get("renataNasusReference")
        if anchor:
            scope_sample(anchor, name + ".renataNasusReference")
        for index, group in enumerate(data.get("boardComparisons") or []):
            for sample in group.get("samples") or []:
                scope_sample(sample, f"{name}.boardComparisons[{index}]")
        for index, group in enumerate(data.get("formationComparisons") or []):
            if group.get("patch") == data.get("patch") and not group.get("coreSummary"):
                for board in group.get("boards") or []:
                    for sample in (board.get("sample"), (board.get("subset") or {}).get("sample")):
                        if sample:
                            scope_sample(sample, f"{name}.formationComparisons[{index}]")
    elif module in {"hero-stats", "guide-family-stats", "comp-trends", "trait-stats"}:
        if module == "comp-trends":
            if (metadata.get("rank") or "") != expected or metadata.get("windowDays") != days:
                errors.append(f"{name}：最新趋势批次与当前段位或趋势窗口不一致")
        key = {"hero-stats": "sourceUrl", "guide-family-stats": "statsUrl", "comp-trends": "statsUrl", "trait-stats": "metaUrl"}[module]
        scope_url(metadata.get(key), f"{name}.{key}")
        if module == "trait-stats":
            for scope in (data.get("scopes") or {}).values():
                scope_url(scope.get("url"), name + ".scopes")
    elif module in {"item-wearers", "special-item-wearers"}:
        for key, item in (data.get("items") or {}).items():
            scope_sample(item, f"{name}.{key}")
    elif module == "guide-carry-stats":
        for index, row in enumerate(data.get("rows") or []):
            scope_sample(row, f"{name}.rows[{index}]")
    elif module == "patch-recommendation-stats":
        if (data.get("rank") or "") != expected or not isinstance(data.get("hours"), (int, float)) or data["hours"] <= 0:
            errors.append(f"{name}：短窗快照须登记当前段位及采样时长")
            return
        query_window["days"] = [str(data["hours"] / 24)]
        for index, row in enumerate(data.get("rows") or []):
            scope_sample(row, f"{name}.rows[{index}]")
            scope_url(row.get("queryUrl"), f"{name}.rows[{index}].queryUrl")
    elif module == "emblem-stats" and (data.get("rank") or "") != expected:
        errors.append(f"{name}：纹章快照与当前段位不一致")


def check_module(module, data, current, effective, aligned_check, warnings, errors):
    if data.get("sampleStatus") == "pending":
        return check_pending_module(module, data, current, aligned_check, errors)
    name = f"data/{module}.json"
    initial_errors = len(errors)
    collection, kind, time_key = MODULES[module]
    records = data.get(collection)
    count = len(records) if isinstance(records, kind) else 0
    if not count and not (
        (module == "patch-recommendations" and isinstance(records, list))
        or (module == "guide-family-stats" and isinstance(records, list)
            and isinstance(data.get("smallSamples"), list) and bool(data["smallSamples"]))
    ):
        errors.append(f"{name}：{collection} 缺失、为空或类型错误")
    metadata = data
    if module == "comp-trends":
        batches = data.get("batches")
        if not isinstance(batches, list) or not batches or not all(
            isinstance(batch, dict) and timestamp(batch.get(time_key)) for batch in batches
        ):
            errors.append(f"{name}：batches 缺失或采样时间无效")
            metadata = {}
        else:
            metadata = max(batches, key=lambda batch: timestamp(batch[time_key]))

    value = metadata.get(time_key)
    captured = timestamp(value) if time_key != "date" else sample_date(value)
    if captured is None:
        errors.append(f"{name}：{time_key} 采样时间无效")
    if module == "guide-placement" and "fullUpdatedAt" in data:
        full_time = timestamp(data["fullUpdatedAt"])
        if not full_time or full_time.astimezone(timezone.utc).date() != captured:
            errors.append(f"{name}：完整日更时间与 UTC 采样日不符")
    utc8 = captured.astimezone(UTC8).isoformat() if isinstance(captured, datetime) else None
    scope, queue, patch = module_scope(module, data, metadata)
    build = metadata.get("build")
    editorial = module == "patch-recommendations"
    if not editorial and not matches(PATCH, patch):
        errors.append(f"{name}：缺少可核对的补丁")
    if (build is not None or module in {"guide-placement", "guide-carry-stats",
                                        "patch-recommendations", "patch-recommendation-stats"}) and not matches(BUILD, build):
        errors.append(f"{name}：构建号无效")
    if module == "trait-stats" and data.get("sourcePatch") != patch:
        errors.append(f"{name}：来源未锁定所标注的补丁")

    alignment = "unchecked"
    if aligned_check and len(errors) == initial_errors:
        season = current["seasonId"]
        allowed = {"PBE"} if season.endswith("-pbe") else RANKED_QUEUES
        same_scope = scope == season and (editorial or str(queue).upper() in allowed)
        older = (captured < effective if isinstance(captured, datetime)
                 else captured < effective.astimezone(timezone.utc).date())
        patch_matches = editorial or patch == current["patch"]
        build_matches = build is None or build == current["build"]
        if same_scope and patch_matches and build_matches and not older:
            alignment = "aligned"
            check_ranked_module(module, data, metadata, current, errors)
        elif same_scope and (
            module == "emblem-stats" and patch_order(patch) < patch_order(current["patch"])
            or module in {"patch-recommendations", "patch-recommendation-stats"}
            and older and not build_matches and int(build) < int(current["build"])
            and (editorial or patch_order(patch) <= patch_order(current["patch"]))
        ):
            alignment = "lagging"
            warnings.append(f"{name}：独立更新批次 {patch or build}，当前为 {current['patch']} / {current['build']}")
        else:
            errors.append(
                f"{name}：赛季、队列、补丁、构建或采样时间未对齐当前批次"
                f"（{scope} / {queue} / {patch} / {build}，当前 {season} / {current['patch']} / {current['build']}）"
            )
    if len(errors) != initial_errors:
        alignment = "error"
    return {
        "id": module, "file": name, "patch": patch, "build": build,
        "sampledAt": value, "updatedAtUtc8": utc8, "records": count,
        "alignment": alignment,
    }


def objects(value, path):
    if isinstance(value, dict):
        yield path, value
        for key, child in value.items():
            yield from objects(child, f"{path}.{key}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from objects(child, f"{path}[{index}]")


def check_distributions(module, data, errors):
    key = DISTRIBUTIONS[module]
    checked = 0
    for path, record in objects(data, f"data/{module}.json"):
        if key not in record:
            continue
        checked += 1
        counts = record[key]
        if not isinstance(counts, list) or len(counts) != 8 or any(type(n) is not int or n < 0 for n in counts):
            errors.append(f"{path}.{key}：需要 8 个非负整数名次桶")
            continue
        total = sum(counts)
        if "games" in record and (type(record["games"]) is not int or record["games"] != total):
            errors.append(f"{path}：名次桶合计 {total} 与 games 不符")
        if "mean" in record:
            mean = record["mean"]
            if total == 0 and mean is None:
                continue
            expected = sum(i * n for i, n in enumerate(counts, 1)) / total if total else None
            if expected is None or type(mean) not in (int, float) or not 1 <= mean <= 8 or abs(expected - mean) > 0.02 + 1e-12:
                errors.append(f"{path}：mean 与名次桶复算均名不符（允许误差 0.02）")
    return checked


def check_history(errors):
    name = "data/stats-history.json"
    history = read_json(name, list, errors)
    seen = set()
    for index, entry in enumerate(history):
        key = entry.get("id") if isinstance(entry, dict) else None
        if not matches(re.compile(r"[a-z0-9]+(?:[.-][a-z0-9]+)*"), key):
            errors.append(f"{name}[{index}]：批次 id 无效")
            continue
        if key in seen:
            errors.append(f"{name}：重复 id {key}")
            continue
        seen.add(key)
        directory = f"public/stats-history/{key}"
        heroes_file = f"{directory}/heroes.json"
        equipment_file = f"{directory}/equipment.json"
        before_heroes = len(errors)
        heroes = read_json(heroes_file, dict, errors)
        if len(errors) == before_heroes:
            rows = heroes.get("rows")
            if not isinstance(rows, dict) or not rows:
                errors.append(f"{heroes_file}：归档集合 rows 为空或类型错误")
        before_equipment = len(errors)
        equipment = read_json(equipment_file, dict, errors)
        if len(errors) == before_equipment:
            for field in ("standard", "special"):
                part = equipment.get(field)
                if not isinstance(part, dict) or not isinstance(part.get("items"), dict) or not part["items"]:
                    errors.append(f"{equipment_file}：{field}.items 为空或类型错误")
    return len(history)


def recommendation_board_ids(row, primary):
    shared = row.get("sharedTeamIds")
    return [board for board in (row.get("landingTeamId"), row.get("teamId") or primary,
                                *(shared if isinstance(shared, list) else []))
            if isinstance(board, str)]


def current_recommendation_family(family, recommendations, current, effective, aligned):
    days = family.get("days")
    if not aligned or family.get("patch") != current["patch"] or type(days) is not int or days < 1:
        return False
    if family.get("spansBuilds"):
        return (family.get("build") == current["build"]
                and family.get("patch") == recommendations.get("reviewedRollingPatch"))
    if family.get("build"):
        return family["build"] == current["build"]
    updated = timestamp(family.get("updatedAt"))
    return updated is not None and (updated - effective).total_seconds() >= days * 86400


def validate_recommendation_overrides(entry, active, path, errors):
    if not active:
        return
    override = entry.get("override")
    if "override" in entry and override not in RECOMMENDATION_OVERRIDES:
        errors.append(f"{path}.override：须为 pin、include 或 exclude")
    if "pinOrder" in entry and (override != "pin" or type(entry["pinOrder"]) is not int
                                or abs(entry["pinOrder"]) > 2**53 - 1):
        errors.append(f"{path}.pinOrder：仅 pin 可使用，须为有效整数")
    if "manualBadge" in entry:
        badge = entry["manualBadge"]
        if not isinstance(badge, str) or not badge.strip() or len(badge.splitlines()) != 1:
            errors.append(f"{path}.manualBadge：须为单行有效文字")
    return override if override in RECOMMENDATION_OVERRIDES else None


def collect_public_boards(sections, preview, errors, reroll=None):
    boards = {}
    primaries = {}
    sections_by_id = {section["id"]: section for section in sections}
    for section in sections:
        section_id = section["id"]
        section_teams = section.get("teams")
        teams = {
            team["id"]: team
            for team in [section.get("team"), *(section_teams if isinstance(section_teams, list) else [])]
            if isinstance(team, dict) and isinstance(team.get("id"), str)
        }
        primary = section.get("primaryTeamId")
        primaries[section_id] = primary if isinstance(primary, str) else next(iter(teams), None)
        boards.update({(section_id, team_id): team for team_id, team in teams.items()})
    reroll_path = ROOT / "data/s19-reroll-boards.json"
    season_scope = edition(preview.get("season", {}).get("id") if isinstance(preview.get("season"), dict) else None)
    if season_scope in ("s19-pbe", "s19-live"):
        if reroll is None:
            reroll = read_json("data/s19-reroll-boards.json", list, errors) if reroll_path.exists() else []
        for guide in reroll:
            if not isinstance(guide, dict):
                continue
            section_id = guide.get("sectionId")
            if not isinstance(section_id, str) or section_id not in sections_by_id:
                continue
            local_data = sections_by_id[section_id].get("gameData")
            if isinstance(local_data, dict) and edition(local_data.get("id")) != season_scope:
                continue
            for stage in guide.get("stages") or []:
                if not isinstance(stage, dict) or not isinstance(stage.get("teamId"), str):
                    continue
                pieces = stage.get("pieces")
                if not isinstance(pieces, list) or not pieces:
                    continue
                parent_id = stage.get("parentTeamId")
                # The renderer also accepts an earlier authored board as a parent.
                if parent_id is not None and (section_id, parent_id) not in boards:
                    continue
                key = (section_id, stage["teamId"])
                if key not in boards:
                    boards[key] = {
                        "id": stage["teamId"],
                        "boardRole": stage.get("boardRole", "stage"),
                        "pieces": pieces,
                    }
    return boards, primaries, sections_by_id


def check_recommendation_entries(recommendations, family, placement, boards, primaries, sections_by_id,
                                 current, effective, patch_ready, family_aligned, isolated_landings, warnings, errors):
    name = "data/patch-recommendations.json"
    entries = recommendations.get("entries")
    if not isinstance(entries, list):
        return
    reviewed = timestamp(recommendations.get("reviewedAt"))
    active = (patch_ready and recommendations.get("seasonId") == current["seasonId"]
              and recommendations.get("build") == current["build"] and reviewed is not None and reviewed >= effective)
    current_family = current_recommendation_family(family, recommendations if active else {},
                                                   current, effective, family_aligned)
    rows = family.get("rows")
    families = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict) or not isinstance(row.get("sectionId"), str):
            continue
        anchor = row.get("teamId") or primaries.get(row["sectionId"])
        if isinstance(anchor, str) and (row["sectionId"], anchor) in boards:
            families.append(row)
    landing_boards = {(row["sectionId"], row.get("landingTeamId")) for row in families
                      if isinstance(row.get("landingTeamId"), str)}
    landing_boards.update(isolated_landings)
    decisions, excluded, manual, featured = {}, set(), {}, set()
    seen = set()
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            continue
        path = f"{name}.entries[{index}]"
        section_id, team_id, group, status = (entry.get(key) for key in ("sectionId", "teamId", "group", "status"))
        valid_group = isinstance(group, str) and group in RECOMMENDATION_GROUPS
        if "group" in entry and not valid_group:
            errors.append(f"{path}.group：未知推荐分组")
        tier = entry.get("tier")
        if "tier" in entry and (not isinstance(tier, str) or tier not in RECOMMENDATION_TIERS):
            errors.append(f"{path}.tier：未知强度评级")
        if status not in RECOMMENDATION_STATUSES:
            errors.append(f"{path}.status：未知推荐状态")
        for key in ("note", "timing", "upgrade"):
            value = entry.get(key)
            if (key == "note" or key in entry) and (not isinstance(value, str) or not value.strip()
                                                   or key != "note" and len(value.splitlines()) != 1):
                errors.append(f"{path}.{key}：需填写有效文字，结构化建议须为单行")
        override = validate_recommendation_overrides(entry, active, path, errors)
        if not isinstance(section_id, str) or not isinstance(team_id, str) or (section_id, team_id) not in boards:
            errors.append(f"{path}.teamId：未在对应的公开攻略中找到")
            continue
        key = (section_id, team_id)
        if key in seen:
            errors.append(f"{path}.teamId：同一棋盘只能写一次")
            continue
        seen.add(key)
        section = sections_by_id[section_id]
        is_hero = section.get("category") == "英雄强化阵容"
        if valid_group and group != "featured" and is_hero != (group == "heroAugment"):
            errors.append(f"{path}.group：与公开攻略的英雄强化分类不匹配")
        if active:
            decisions[key] = (group if valid_group else None, status)
            if override == "exclude" or (group != "featured" and status in ("avoid", "review")):
                excluded.add(key)
        if group == "featured":
            if active and override != "exclude":
                featured.add(key)
            continue
        if override not in ("pin", "include"):
            continue
        if key in excluded:
            errors.append(f"{path}.override：待复核或次选棋盘不能置顶或手动入榜")
            continue
        stage_ids = section.get("stageTeamIds")
        board = boards[key]
        stage = (team_id in stage_ids if isinstance(stage_ids, list) else False) or board.get("boardRole") == "stage"
        primary_id = primaries[section_id]
        main_board = boards.get((section_id, primary_id), {})
        launch_entry = (active and override == "include" and entry.get("launchEntry") is True
                        and (current.get("launchTransition") is True or entry.get("retainWithoutStats") is True))
        if (stage and team_id != primary_id and key not in landing_boards and not launch_entry
                and board_population(board) <= board_population(main_board)):
            errors.append(f"{path}.override：过渡盘不能置顶或手动入榜")
            continue
        manual[key] = ("heroAugment" if is_hero else group if valid_group else None, override)

    if sum(group != "heroAugment" and override == "pin" for group, override in manual.values()) > 4:
        warnings.append(f"{name}：常规置顶超过 4 条，请复核是否仍需保留")

    if not patch_ready:
        return
    featured_boards = set()
    if current_family and featured:
        for row in families:
            section_id = row["sectionId"]
            keys = {(section_id, board) for board in recommendation_board_ids(row, primaries.get(section_id))}
            if keys & featured:
                featured_boards.update(keys)
    manual_routes = {(section_id, group) for (section_id, team_id), (group, _) in manual.items()
                     if (section_id, team_id) not in featured_boards}
    system_cores = {}
    scoped, _, version = module_scope("guide-placement", placement, placement)
    if (scoped == current["seasonId"] and version == current["patch"] and placement.get("build") == current["build"]
            and placement.get("sampleStatus") != "pending"):
        for row in placement.get("records") or []:
            if not isinstance(row, dict) or not approved_home_core(row, current["build"]):
                continue
            section_id, team_id = row.get("sectionId"), row["conditions"].get("teamId")
            if isinstance(section_id, str) and isinstance(team_id, str) and (section_id, team_id) in boards:
                system_cores.setdefault((section_id, team_id), row)
    candidates = set(qualified_home_guides(families if current_family else [], system_cores, primaries,
                                            boards, decisions, excluded, sections_by_id, featured))
    manual_only = manual_routes - candidates
    # The reader infers the group from the guide when editorial metadata is absent.
    classified = {section_id for section_id, group in candidates if group is not None}
    by_group = Counter(group for section_id, group in candidates
                       if group is not None or section_id not in classified)
    unclassified = by_group.pop(None, 0)
    heroes = min(by_group.pop("heroAugment", 0), HOME_MAX_HERO)
    total = min(len(featured), HOME_MAX_FEATURED) + min(HOME_DEFAULT_VISIBLE, unclassified + heroes
                + sum(min(count, HOME_MAX_PER_GROUP) for count in by_group.values()))
    total += len(manual_only)
    if total < HOME_MIN_VISIBLE:
        warnings.append(f"{name}：本版推荐达线及手动入榜仅 {total} 套（少于 {HOME_MIN_VISIBLE}），请复核")


def board_population(board):
    pieces = board.get("pieces")
    flex = board.get("flexSlots")
    filled = sum(2 if piece.get("unitId") == "baron-nashor" else 1
                 for piece in pieces if isinstance(piece, dict)) if isinstance(pieces, list) else 0
    return filled + (len(flex) if isinstance(flex, list) else 0)


def comparable_home_sample(row):
    return (type(row.get("games")) is int and row["games"] >= HOME_DISPLAY_MIN_GAMES
            and type(row.get("mean")) in (int, float) and 1 <= row["mean"] <= 8)


def approved_home_core(row, build):
    # Keep the display eligibility in sync with isApprovedSystemSample in domain/guide-placement.ts.
    scope = row.get("conditions")
    win, top_four = row.get("winRate"), row.get("topFourRate")
    return (row.get("systemSample") is True and isinstance(scope, dict) and scope.get("kind") == "core"
            and scope.get("population") is None and not scope.get("augmentId")
            and not any(row.get(flag) for flag in ("sourcePeriod", "detailOnly", "promotionCore",
                                                   "windowHours", "referencesAugment", "featureOf"))
            and row.get("build", build) == build and comparable_home_sample(row)
            and type(win) in (int, float) and type(top_four) in (int, float) and 0 <= win <= top_four <= 1)


def qualified_home_guides(families, system_cores, primaries, boards, decisions, excluded, sections_by_id, featured):
    linked = []
    native_boards = set()
    for row in families:
        section_id = row["sectionId"]
        is_hero = sections_by_id[section_id].get("category") == "英雄强化阵容"
        if not comparable_home_sample(row) or is_hero != bool(row.get("heroAugment")):
            continue
        keys = list(dict.fromkeys(recommendation_board_ids(row, primaries.get(section_id))))
        route = [(section_id, board) for board in keys]
        core = next((system_cores[key] for key in route if key in system_cores), None)
        if core is not None or not row.get("trendOnly"):
            linked.append((row, core if core is not None else row, keys))
            native_boards.update(route)
    for (section_id, team_id), core in system_cores.items():
        if (section_id, team_id) not in native_boards:
            linked.append(({"sectionId": section_id, "teamId": team_id}, core, [team_id]))
    counts = Counter((row["sectionId"], board) for row, _, keys in linked for board in keys)
    for row, sample, keys in linked:
        section_id = row["sectionId"]
        if any((section_id, board) in featured for board in keys):
            continue
        is_hero = sections_by_id[section_id].get("category") == "英雄强化阵容"
        # Apply the higher recommendation floor only after selecting the displayed sample.
        if sample["games"] < HOME_MIN_GAMES or sample["mean"] > HOME_CUTOFF:
            continue
        canonical = (row.get("teamId") or primaries.get(section_id), row.get("landingTeamId"))
        if any((section_id, board) in excluded for board in canonical if isinstance(board, str)):
            continue
        eligible = [(section_id, board) for board in keys if counts[(section_id, board)] == 1
                    and (section_id, board) in boards and (section_id, board) not in excluded]
        first = next((key for key in eligible if decisions.get(key, (None, None))[1]
                      in ("recommended", "conditional")), eligible[0] if eligible else None)
        if first is not None:
            yield section_id, "heroAugment" if is_hero else decisions.get(first, (None, None))[0]


def board_units(board):
    return Counter(piece["unitId"] for piece in (board.get("pieces") or [])
                   if isinstance(piece, dict) and isinstance(piece.get("unitId"), str))


def core_query(url, placement_window, core, unit_filters, population, source_ids, *, allow_tighter_units=False):
    try:
        source = urlsplit(url)
        query = parse_qs(source.query, keep_blank_values=True)
    except (ValueError, TypeError, AttributeError):
        raise ValueError("样本查询链接无效") from None
    season, queue, patch = placement_window
    version = re.fullmatch(r"(\d+\.\d+)([a-z]?)", patch or "")
    if (source.scheme != "https" or source.netloc != "www.metatft.com" or source.path != "/explorer"
            or query.get("tab") != ["units"] or not season or not version
            or query.get("set") != ["TFTSet" + season.split("-")[0][1:]]
            or query.get("queue") != (["PBE"] if queue == "PBE" else ["1100"])
            or query.get("patch") != [version[1]] or query.get("b_patch") != [version[2]]
            or len(query.get("days", [])) != 1 or not re.fullmatch(r"[1-9]\d*", query["days"][0])
            or any(key not in EXPLORER_FILTERS and not key.startswith("sf[") for key in query)):
        raise ValueError("来源查询的站点、赛季、队列、补丁或筛选参数与战绩批次不符")
    if query.get("level", []) != ([str(population)] if population is not None else []):
        raise ValueError("来源查询的结算等级与核心样本不一致")
    parsed_units = {}
    for token in query.get("unit", []):
        holder = equipped_carry_id(token)
        if holder and source_ids.get(holder) in unit_filters:
            uid = source_ids[holder]
            if uid in parsed_units or unit_filters[uid] != (None, "equipped"):
                raise ValueError("带装主 C 与核心声明不一致")
            parsed_units[uid] = (None, "equipped")
            continue
        match = EXPLORER_UNIT.fullmatch(token)
        unit_id = source_ids.get(match[1]) if match else None
        if not unit_id or unit_id in parsed_units or (match[2] == ".*" and match[3] is None):
            raise ValueError("来源查询含未知、重复或无效的棋子筛选")
        parsed_units[unit_id] = tuple(int(value) if value not in (None, ".*") else None for value in match.groups()[1:])
    if not core <= parsed_units.keys():
        raise ValueError("来源查询的棋子名单与核心样本不一致")
    equipped_item_group(parse_qsl(source.query, keep_blank_values=True), {
        api_id for api_id, unit_id in source_ids.items() if unit_id in parsed_units
    })
    for unit_id, expected in unit_filters.items():
        actual = parsed_units.get(unit_id)
        if allow_tighter_units:
            if actual is None or any(exp is not None and act != exp for act, exp in zip(actual, expected)):
                raise ValueError("来源查询的棋子星级或装数与核心样本不一致")
        elif actual != expected:
            raise ValueError("来源查询的棋子星级或装数与核心样本不一致")
    return query, parsed_units


def registered_core_trait_groups(scope, trait_tiers):
    single = scope.get("trait")
    breakpoints = scope.get("traits", {})
    registered = scope.get("traitTiers", {})
    if (not isinstance(breakpoints, dict) or not isinstance(registered, dict)
            or any(type(level) is not int for level in breakpoints.values())
            or (single is not None and (not isinstance(single, dict) or not isinstance(single.get("id"), str)
                                        or type(single.get("level")) is not int))):
        raise ValueError("核心样本的羁绊声明无效")
    if single is not None:
        breakpoints = {**breakpoints, single["id"]: single["level"]}

    groups = []
    for trait in breakpoints.keys() | registered.keys():
        breakpoint = (trait, str(breakpoints[trait])) if trait in breakpoints else None
        if trait in registered:
            tokens = registered[trait]
            if (not isinstance(tokens, list) or not tokens
                    or any(not isinstance(token, str) or trait_tiers.get(token, (None,))[0] != trait for token in tokens)
                    or len(set(tokens)) != len(tokens)
                    or (breakpoint and all(trait_tiers[token] != breakpoint for token in tokens))):
                raise ValueError(f"核心样本的 {trait} 查询档位声明无效")
        else:
            tokens = [token for token, tier in trait_tiers.items() if tier == breakpoint]
            if len(tokens) != 1:
                raise ValueError(f"核心样本的 {trait} 断点无法确定唯一查询档位，须登记 traitTiers")
        groups.append(tuple(sorted(tokens)))
    return sorted(groups)


def check_core_trait_groups(query, expected):
    actual = sorted(tuple(sorted(pin.split(","))) for pin in query.get("trait", []))
    if actual != expected or any(key.startswith("sf[") and key.endswith("[trait]") for key in query):
        raise ValueError("来源查询的羁绊档位与核心样本不一致，须与登记全量匹配")


def valid_core_stars(stars):
    if type(stars) is int:
        return 1 <= stars <= 4
    return (isinstance(stars, list) and len(stars) >= 2
            and all(type(star) is int and 1 <= star <= 4 for star in stars)
            and len(set(stars)) == len(stars))


def partitioned_core_stars(url, parts, unit_id, stars, source_ids):
    part_stars = []
    tokens = set()
    common = None
    for part in parts:
        if "excludeUrl" in part or not isinstance(part["url"], str):
            raise ValueError("分星级核心样本须按星级独立查询")
        query = parse_qs(urlsplit(part["url"]).query, keep_blank_values=True)
        unit_tokens = query.pop("unit", [])
        matching = [(token, match) for token in unit_tokens
                    if (match := EXPLORER_UNIT.fullmatch(token)) and source_ids.get(match[1]) == unit_id]
        if len(matching) != 1 or matching[0][1][2] in (None, ".*"):
            raise ValueError("分星级查询须限定一个具体星级")
        token, match = matching[0]
        part_stars.append(int(match[2]))
        tokens.add(token)
        query["unit"] = sorted(other for other in unit_tokens if other != token)
        if common is not None and query != common:
            raise ValueError("分星级查询须沿用同一来源筛选")
        common = query
    if sorted(part_stars) != sorted(stars):
        raise ValueError("分星级查询须完整覆盖声明的互斥星级")

    if not isinstance(url, str):
        raise ValueError("分星级核心样本缺少合并查询链接")
    source = urlsplit(url)
    query = parse_qs(source.query, keep_blank_values=True)
    displayed = query.pop("unit", [])
    combined = [token for token in displayed if "," in token]
    query["unit"] = sorted(token for token in displayed if "," not in token)
    if ((source.scheme, source.netloc, source.path) != ("https", "www.metatft.com", "/explorer")
            or query != common or len(combined) != 1 or sorted(combined[0].split(",")) != sorted(tokens)):
        raise ValueError("合并查询链接与分星级筛选不一致")
    return part_stars


def same_explorer_query(url, expected):
    if not isinstance(url, str):
        return False
    source = urlsplit(url)
    query = parse_qs(source.query, keep_blank_values=True)
    return ((source.scheme, source.netloc, source.path) == ("https", "www.metatft.com", "/explorer")
            and {key: sorted(values) for key, values in query.items()}
            == {key: sorted(values) for key, values in expected.items()})


def check_partitioned_core_traits(row, scope, parts, placement_window, source_ids, trait_tiers):
    partition = scope["traitPartition"]
    if (not isinstance(partition, dict) or set(partition) != {"id", "tiers"}
            or not isinstance(partition["id"], str) or not partition["id"]
            or not isinstance(partition["tiers"], list) or len(partition["tiers"]) < 2
            or any(key in scope for key in ("traits", "trait", "traitTiers", "units", "population"))
            or not row.get("systemSample") or "queryParts" not in row):
        raise ValueError("分羁绊档样本须声明同一羁绊的各档，并作为不限结算人口的体系样本")
    tiers = partition["tiers"]
    if len(tiers) != len(parts):
        raise ValueError("分羁绊档查询须完整覆盖声明的互斥档位")

    common_units = set(scope["coreRoster"])
    tokens = {unit_id: api_id + "-1" for api_id, unit_id in source_ids.items()}
    common = None
    grouped = {}
    seen_levels = set()
    trait_id = partition["id"]
    for index, (tier, part) in enumerate(zip(tiers, parts)):
        if (not isinstance(tier, dict) or set(tier) - {"level", "traits", "additionalUnits", "excludeUnits"}
                or type(tier.get("level")) is not int or tier["level"] in seen_levels):
            raise ValueError("分羁绊档查询须完整覆盖声明的互斥档位")
        seen_levels.add(tier["level"])
        extra = tier.get("additionalUnits", [])
        excluded = tier.get("excludeUnits", [])
        if (any(not isinstance(group, list) or any(not isinstance(uid, str) or uid not in tokens for uid in group)
                or len(set(group)) != len(group) for group in (extra, excluded))
                or common_units & (set(extra) | set(excluded)) or set(extra) & set(excluded)):
            raise ValueError("分羁绊档查询的附加或排除棋子声明无效")
        traits = tier.get("traits", {})
        if (not isinstance(traits, dict) or trait_id in traits or any(type(level) is not int for level in traits.values())):
            raise ValueError("分羁绊档查询的附加羁绊声明无效")
        traits = {trait_id: tier["level"], **traits}
        units = common_units | set(extra)
        included, parsed_units = core_query(part["url"], placement_window, units, dict.fromkeys(units, (None, None)),
                                            None, source_ids)
        pins = included.get("trait", [])
        if (set(parsed_units) != units or len(pins) != len(traits)
                or {trait_tiers.get(token) for token in pins} != {(tid, str(level)) for tid, level in traits.items()}):
            raise ValueError("分羁绊档查询须逐条匹配声明的精确档位和棋子，保持各档互斥")
        window = {key: values for key, values in included.items() if key not in ("trait", "unit")}
        if set(window) - {"tab", "set", "patch", "b_patch", "queue", "rank", "days"} or (common is not None and common != window):
            raise ValueError("分羁绊档查询须沿用同一采样窗口，且只使用已声明的棋子和羁绊筛选")
        common = window
        if ("excludeUrl" in part) != bool(excluded) or (excluded and not same_explorer_query(
                part["excludeUrl"], {**included, "unit": included["unit"] + [tokens[uid] for uid in excluded]})):
            raise ValueError("分羁绊档查询的扣除条件与声明不一致")

        predicates = ([("trait", token) for token in pins]
                      + [("unit_unique", tokens[uid]) for uid in extra]
                      + [("unit_unique", "!" + tokens[uid]) for uid in excluded])
        for order, (key, token) in enumerate(predicates):
            prefix = f"sf[0][or][{index}]"
            if len(predicates) > 1:
                prefix += f"[and][{order}]"
            grouped[f"{prefix}[{key}]"] = [token]
    if not same_explorer_query(row.get("url"), {**common, "unit": [tokens[uid] for uid in common_units], **grouped}):
        raise ValueError("合并查询链接与分羁绊档筛选不一致")


def check_role_items(row, scope, query, source_ids):
    """One defining emblem or an exclusion list for a single core unit, optionally with a full emblem holder."""
    rule = scope["roleItemFilter"]
    if (not isinstance(rule, dict) or set(rule) != {"unitId", "mode", "itemIds"}
            or row.get("systemSample") is not True or "queryParts" in row
            or any(key in scope for key in ("population", "traitPartition", "equippedCarry", "carryLoadout"))
            or any(key in query for key in ("level", "duplicate_unit_count", "tactician_item_count", "emblem_count"))):
        raise ValueError("体系归属条件须限定同一名核心棋子，不锁星级或人口")
    uid, items, mode = rule["unitId"], rule["itemIds"], rule["mode"]
    holder = next((api for api, unit in source_ids.items() if uid == unit), None)
    if (not holder or uid not in scope["coreRoster"] or not isinstance(items, list) or not items
            or any(not isinstance(item, str) or not item for item in items) or len(items) != len(set(items))
            or mode not in ("requiredEmblem", "exclude")
            or (mode == "requiredEmblem" and (len(items) != 1 or not items[0].endswith("_Emblem")))):
        raise ValueError("请指定核心棋子本人必带的一枚纹章或需排除的装备名单")
    if scope.get("units"):
        if (mode != "requiredEmblem" or len(scope["units"]) != 1
                or scope["units"][0].get("unitId") != uid or "stars" in scope["units"][0]
                or scope["units"][0].get("items") != 3
                or query.get("unit") != [holder + "-1_.*_3"]):
            raise ValueError("仅允许指定的纹章持有者本人带满三件，星级不限")
    op = "and" if mode == "requiredEmblem" else "!or"
    expected = {f"sf[0][{op}][{i}][unit_item_unique]": [f"{holder}-1&{item}-1"]
                for i, item in enumerate(items)}
    if {k: group for k, group in query.items() if k.startswith("sf[")} != expected:
        raise ValueError("体系归属条件与查询携带者、装备或排除方式不符")


def check_core_carry_loadout(row, scope, query, source_ids):
    profile = scope["carryLoadout"]
    if (not isinstance(profile, dict) or set(profile) != {"unitId", "includeItems", "excludeItems"}
            or row.get("systemSample") is not True or "queryParts" in row or scope.get("units")
            or any(key in query for key in ("emblem_count", "tactician_item_count", "duplicate_unit_count"))):
        raise ValueError("法系主C样本须用单一不限星级、装数、人口和纹章的体系查询")
    unit_id = profile["unitId"]
    holder = next((api_id for api_id, uid in source_ids.items() if uid == unit_id), None)
    if holder is None or unit_id not in scope["coreRoster"]:
        raise ValueError("法系主C须为已声明的核心棋子")
    expected = {}
    for key, field in zip(LOADOUT_GROUP_KEYS, ("includeItems", "excludeItems")):
        items = profile[field]
        if not isinstance(items, list) or not items or any(not isinstance(item, str) or not item for item in items):
            raise ValueError("法系主C样本须声明法装和排除装备的名单")
        expected[key] = sorted(f"{holder}-1&{item}-1" for item in items)
    actual = {key: sorted(token for value in values for token in value.split(","))
              for key, values in query.items() if key.startswith("sf[")}
    if actual != expected:
        raise ValueError("法系主C查询须与同一持有者的声明装备名单完全一致")


def same_equipped_system(row, scope, records):
    # A settlement split may narrow one approved all-level query by level only.
    if (row.get("detailOnly") is not True or row.get("promotionCore") is not True
            or type(scope.get("population")) is not int or not row.get("sectionId")
            or not isinstance(scope.get("equippedCarry"), str) or not isinstance(row.get("url"), str)):
        return False
    def signature(url):
        return sorted((key, value) for key, value in parse_qsl(urlsplit(url).query, keep_blank_values=True)
                      if key != "level")
    base = {k: v for k, v in scope.items() if k not in ("teamId", "population")}
    return any(isinstance(r, dict) and r.get("sectionId") == row["sectionId"] and r.get("systemSample") is True
               and not r.get("sourcePeriod") and isinstance(r.get("conditions"), dict)
               and {k: v for k, v in r["conditions"].items() if k != "teamId"} == base
               and isinstance(r.get("url"), str) and signature(r["url"]) == signature(row["url"])
               for r in records)


def check_core_query(row, scope, placement_window, source_ids, trait_tiers, path, errors, records=()):
    core = set(scope["coreRoster"])
    unit_filters = {unit_id: (None, None) for unit_id in core}
    declared = scope.get("units", [])
    if not isinstance(declared, list) or any(
            not isinstance(unit, dict) or not isinstance(unit.get("unitId"), str) or unit["unitId"] not in core
            or ("stars" not in unit and "items" not in unit)
            or ("stars" in unit and not valid_core_stars(unit["stars"]))
            or ("items" in unit and (type(unit["items"]) is not int or not 0 <= unit["items"] <= 3))
            for unit in declared):
        errors.append(f"{path}：核心样本的棋子星级或装数声明无效")
        return
    unit_filters.update({unit["unitId"]: (unit.get("stars"), unit.get("items")) for unit in declared})
    if "equippedCarry" in scope:
        holders = scope["equippedCarry"]
        if ((not row.get("systemSample") and not same_equipped_system(row, scope, records))
                or any(k in scope for k in ("traitPartition", "carryLoadout")) or "queryParts" in row):
            errors.append(f"{path}：带装主 C 须使用单次全人口核心查询，分级对照仅能增加结算等级")
            return
        if isinstance(holders, list):
            if (len(holders) != 2 or not all(isinstance(uid, str) for uid in holders)
                    or len(set(holders)) != 2 or len(declared) != 1
                    or declared[0].get("items") != 0 or "stars" in declared[0]
                    or set(holders) != core - {declared[0]["unitId"]}):
                errors.append(f"{path}：双核带装须声明两名不同主 C 和一名在场空装棋子，不锁星级")
                return
        elif isinstance(holders, str) and holders in core and not declared:
            holders = [holders]
        else:
            errors.append(f"{path}：带装主 C 须为核心棋子，不另锁星级和装数")
            return
        for holder in holders:
            unit_filters[holder] = (None, "equipped")
    parts = row.get("queryParts", [{"url": row.get("url")}])
    if not isinstance(parts, list) or not parts or any(
            not isinstance(part, dict) or "url" not in part or set(part) - {"url", "excludeUrl"} for part in parts):
        errors.append(f"{path}：组合核心样本缺少可执行查询")
        return
    if "carryLoadout" in scope and "traitPartition" in scope:
        errors.append(f"{path}：法系主C样本须用单一查询")
        return
    if "traitPartition" in scope:
        try:
            check_partitioned_core_traits(row, scope, parts, placement_window, source_ids, trait_tiers)
        except ValueError as exc:
            errors.append(f"{path}：{exc}")
        return
    try:
        trait_groups = registered_core_trait_groups(scope, trait_tiers)
        if "queryParts" in row:
            if not isinstance(row.get("url"), str):
                raise ValueError("组合核心样本缺少合并查询链接")
            combined = parse_qs(urlsplit(row["url"]).query, keep_blank_values=True)
            check_core_trait_groups(combined, trait_groups)
    except ValueError as exc:
        errors.append(f"{path}：{exc}")
        return
    alternatives = [(unit_id, stars, items) for unit_id, (stars, items) in unit_filters.items()
                    if isinstance(stars, list)]
    if alternatives:
        if len(alternatives) != 1 or "queryParts" not in row:
            errors.append(f"{path}：分星级核心样本须为一名棋子登记可执行查询")
            return
        unit_id, stars, items = alternatives[0]
        try:
            part_stars = partitioned_core_stars(row.get("url"), parts, unit_id, stars, source_ids)
        except ValueError as exc:
            errors.append(f"{path}：{exc}")
            return
    for index, part in enumerate(parts, 1):
        part_unit_filters = {**unit_filters, unit_id: (part_stars[index - 1], items)} if alternatives else unit_filters
        filters = (placement_window, core, part_unit_filters, scope.get("population"), source_ids)
        try:
            included, included_units = core_query(part["url"], *filters)
            if set(included_units) != core:
                raise ValueError("来源查询的棋子名单与核心样本不一致")
            if "roleItemFilter" in scope:
                check_role_items(row, scope, included, source_ids)
            if "carryLoadout" in scope:
                check_core_carry_loadout(row, scope, included, source_ids)
            if "excludeUrl" in part:
                excluded, excluded_units = core_query(part["excludeUrl"], *filters, allow_tighter_units=True)
                tighter_unit = any(
                    excluded_units[uid] != included_units[uid]
                    and all(inc is None or exc == inc for inc, exc in zip(included_units[uid], excluded_units[uid]))
                    for uid in core
                )
                if (not (core < set(excluded_units) or tighter_unit)
                        or not all(
                            uid in excluded_units
                            and all(inc is None or exc == inc for inc, exc in zip(included_units[uid], excluded_units[uid]))
                            for uid in core
                        )
                        or {k: v for k, v in included.items() if k != "unit"}
                        != {k: v for k, v in excluded.items() if k != "unit"}):
                    raise ValueError("组合核心样本的扣除查询必须只在对应入选范围内增加棋子约束")
            check_core_trait_groups(included, trait_groups)
        except ValueError as exc:
            errors.append(f"{path}（查询 {index}）：{exc}")


def query_variants(record):
    return record.get("queryParts", [{"url": record.get("url")}])


def disallow_system_equipment(url, *, carry_loadout=False, equipped=False, duo=False, full_emblem=False):
    pairs = parse_qsl(urlsplit(url).query, keep_blank_values=True)
    for key, value in pairs:
        if key in {"emblem_count", "tactician_item_count"} or (key.endswith("[unit_item_unique]") and not carry_loadout):
            raise ValueError("体系均名须放开装备条件，另用特色样本")
        if key == "unit":
            if full_emblem and re.fullmatch(r"[A-Za-z0-9_]+-1_\.\*_3", value):
                continue
            if equipped and equipped_carry_id(value):
                continue
            # check_core_query verifies the exact holder and requires both equipped carries.
            if duo and re.fullmatch(r"[A-Za-z0-9_]+-1_\.\*_0", value):
                continue
            for token in value.split(","):
                if (match := EXPLORER_UNIT.fullmatch(token)) and match[3] is not None:
                    raise ValueError("体系均名须放开装备件数")


def feature_query_delta(baseline, feature):
    def filters(url):
        source = urlsplit(url)
        if (source.scheme, source.netloc, source.path) != ("https", "www.metatft.com", "/explorer"):
            raise ValueError("特色查询须使用 MetaTFT Explorer")
        query = parse_qs(source.query, keep_blank_values=True)
        units = {}
        for value in query.pop("unit", []):
            unit_ids = set()
            states = set()
            for token in value.split(","):
                match = EXPLORER_UNIT.fullmatch(token)
                if not match:
                    raise ValueError("特色查询包含无效的棋子筛选")
                unit_ids.add(match[1])
                states.add((match[2] if match[2] != ".*" else None, match[3]))
            unit_id = next(iter(unit_ids))
            if len(unit_ids) != 1 or len(states) != len(value.split(",")) or unit_id in units:
                raise ValueError("特色合并查询须按同一棋子合并筛选")
            units[unit_id] = states
        return query, units

    before, base_units = filters(baseline)
    after, feature_units = filters(feature)
    fixed_keys = WINDOW_KEYS | {"set", "tab", "level"}
    if any(before.get(key) != after.get(key) for key in fixed_keys) or before.get("tab") != ["units"]:
        raise ValueError("特色查询须沿用体系样本的筛选窗口和结算人口")
    old_filters = Counter((key, value) for key, values in before.items() for value in values)
    new_filters = Counter((key, value) for key, values in after.items() for value in values)
    extra = new_filters - old_filters
    if (old_filters - new_filters or not base_units.keys() <= feature_units.keys()
            or any(key.startswith("sf[") for key in before) and any(key.startswith("sf[") for key, _ in extra)):
        raise ValueError("特色查询须保留体系查询的全部条件")
    upgrades = set()
    for unit, states in base_units.items():
        selected = feature_units[unit]
        if len(states) != len(selected):
            raise ValueError("特色查询须保留体系的全部星级分支")
        for star, slots in states:
            matches = [(s, n) for s, n in selected if (star is None or s == star) and (slots is None or n == slots)]
            if len(matches) != 1:
                raise ValueError("特色查询须保留体系的星级与装数条件")
            chosen_star, chosen_slots = matches[0]
            if (star, slots) != matches[0]:
                upgrades.add((unit, chosen_star if star is None else None, chosen_slots if slots is None else None))
    added_units = {unit: states for unit, states in feature_units.items() if unit not in base_units}
    if not (extra or upgrades or added_units):
        raise ValueError("特色查询须增加独立条件")
    return extra, upgrades, added_units


def check_ranked_placement_metrics(record):
    counts = record.get("placementCounts")
    if not isinstance(counts, list) or len(counts) != 8 or any(type(n) is not int or n < 0 for n in counts):
        raise ValueError("需要 8 个非负整数名次桶")
    games = record.get("games")
    if type(games) is not int or games != sum(counts):
        raise ValueError("games 与名次桶合计不符")
    metrics = (("mean", sum(i * n for i, n in enumerate(counts, 1)), 1, 8),
               ("topFourRate", sum(counts[:4]), 0, 1), ("winRate", counts[0], 0, 1))
    for field, total, lower, upper in metrics:
        value = record.get(field)
        if games == 0:
            if value is not None:
                raise ValueError(f"空样本不能携带 {field}")
        elif (type(value) not in (int, float) or not lower <= value <= upper
              or abs(value - total / games) > 1e-9):
            raise ValueError(f"{field} 与名次桶复算值不符")


def feature_catalog(errors):
    season = read_json("data/season.json", dict, errors)
    traits = read_json("data/trait-reference.json", dict, errors)
    names = read_json("data/guide-feature-reference.json", dict, errors)
    items = read_json("data/special-equipment.json", dict, errors).get("items", [])
    augments = read_json("data/augment-catalog.json", dict, errors).get("rows", [])
    unit_ids = read_json("data/conditional-gear-unit-ids.json", dict, errors).get("units", {})
    holders = {unit["id"]: unit_ids[unit["id"]] for unit in season.get("units", []) if unit["id"] in unit_ids}
    sources = names.get("emblemSourceIds", {})
    aliases = names.get("itemNames", {})
    catalog = {kind: {} for kind in ("emblem", "radiant", "artifact", "augment")}
    for trait in season.get("traits", []):
        source = sources.get(trait["id"])
        if source:
            name = traits.get(trait["id"], {}).get("gameName") or trait["name"]
            catalog["emblem"].setdefault(name + "转", set()).add(source)
    for item in items:
        kind = item.get("category")
        if kind in ("radiant", "artifact"):
            for name in filter(None, (item["name"], aliases.get(item["id"]))):
                catalog[kind].setdefault(name, set()).add(item["id"])
    for augment in augments:
        catalog["augment"].setdefault(augment["name"], set()).add(augment["apiName"])
    return catalog, holders


def check_feature_condition(feature, url, extra, catalog, holders):
    kind, name, holder = feature.get("kind"), feature.get("name"), feature.get("holder")
    if not isinstance(kind, str) or kind not in catalog or not isinstance(name, str) or name not in catalog[kind]:
        raise ValueError("特色类型或名称未在站内资料登记")
    query = parse_qs(urlsplit(url).query, keep_blank_values=True)
    ids = catalog[kind][name]
    if kind == "augment":
        if set(feature) != {"kind", "name"}:
            raise ValueError("海克斯特色须省略携带者")
        selections = query.get("augment", [])
        if len(selections) != 1 or selections[0] not in ids or ("augment", selections[0]) not in extra:
            raise ValueError("特色查询须新增对应海克斯条件")
        return
    if set(feature) != {"kind", "name", "holder"} or not isinstance(holder, str) or holder not in holders:
        raise ValueError("装备特色须指定站内资料中的携带者")
    source = holders[holder]
    units = {match[1] for value in query.get("unit", []) for token in value.split(",")
             if (match := EXPLORER_UNIT.fullmatch(token))}
    filters = [(key, value) for key, value in extra if key.startswith("sf[")]
    required = {f"{source}-1&{item}-1" for item in ids}
    if source not in units or not any(value in required and (match := ITEM_GROUP_KEY.fullmatch(key))
            and (match[1] == "and" or (match[1] == "or" and len(filters) == 1)) for key, value in filters):
        raise ValueError("特色查询须限定指定棋子本人携带对应装备")


def check_feature_samples(placement, family_map, errors):
    rows = placement.get("records") or []
    cores = {}
    for row in rows:
        if "allowLowAppearance" in row and (row["allowLowAppearance"] is not True or row.get("systemSample") is not True):
            errors.append("data/guide-placement.json 低出场豁免仅限站主核定的体系样本")
        if "totalFinishes" in row and not row.get("sourcePeriod"):
            scope = row.get("conditions") or {}
            overall, games = row["totalFinishes"], row.get("games")
            if (row.get("systemSample") is not True or scope.get("kind") != "core"
                    or scope.get("population") is not None or type(overall) is not int
                    or type(games) is not int or not 0 < games <= overall):
                errors.append(f"data/guide-placement.json {scope.get('teamId')}：局均出场分母仅用于全人口核心样本，须大于零且不小于样本场数")
        if row.get("systemSample") is True and not row.get("sourcePeriod"):
            key = (row.get("sectionId"), row.get("conditions", {}).get("teamId"))
            cores.setdefault(key, []).append(row)
            try:
                check_ranked_placement_metrics(row)
            except ValueError as error:
                errors.append(f"data/guide-placement.json 体系样本 {key[0]} {key[1]}：{error}")
    native = {(row.get("sectionId"), row.get("teamId"), str(row.get("clusterId")))
              for row in family_map.get("rows", [])}
    features = [row for row in rows if {"featureOf", "feature", "featureLabel", "featureReference"} & row.keys()]
    if not features:
        return
    catalog, holders = feature_catalog(errors)
    seen = set()
    for row in features:
        feature = row.get("feature")
        try:
            ref = row.get("featureOf")
            mapping = row.get("featureReference")
            bound = (row.get("sectionId"), row.get("conditions", {}).get("teamId"))
            if (not isinstance(ref, dict) or not {"sectionId", "teamId"} <= ref.keys()
                    or set(ref) - {"sectionId", "teamId", "clusterId"}
                    or not all(isinstance(value, str) and value for value in ref.values())
                    or (ref["sectionId"], ref["teamId"]) != bound
                    or "featureLabel" in row or not isinstance(feature, dict)
                    or any(row.get(flag) for flag in ("systemSample", "windowHours", "sourcePeriod", "detailOnly", "referencesAugment"))
                    or row.get("conditions", {}).get("kind") != "core" or not row.get("sampleScope")):
                raise ValueError("特色样本须指定同篇体系、绑定棋盘、结构化条件和特色口径")
            cluster = ref.get("clusterId")
            check_ranked_placement_metrics(row)
            if cluster is not None:
                if (*bound, cluster) not in native or not isinstance(mapping, dict):
                    raise ValueError("原生体系 featureOf 未绑定，或缺少可复采基准")
                baseline = mapping
                try:
                    check_ranked_placement_metrics(baseline)
                except ValueError as error:
                    raise ValueError(f"原生体系基准：{error}") from error
                sampled = sample_date(row.get("observedOn"))
                if sampled is None or sample_date(baseline.get("observedOn")) != sampled:
                    raise ValueError("原生体系基准与特色样本须同日采样")
                for part in query_variants(baseline):
                    for url in part.values():
                        disallow_system_equipment(url)
            else:
                baselines = cores.get(bound, [])
                if len(baselines) != 1 or mapping is not None:
                    raise ValueError("featureOf 须指向唯一的体系核心记录")
                baseline = baselines[0]
            delta = feature_query_delta(baseline["url"], row["url"])
            check_feature_condition(feature, row["url"], delta[0], catalog, holders)
            identity = (*bound, cluster, feature["kind"], feature["name"], feature.get("holder"))
            if identity in seen:
                raise ValueError("所属体系的特色条件重复")
            seen.add(identity)
            base_parts, feature_parts = query_variants(baseline), query_variants(row)
            if (not base_parts or len(base_parts) != len(feature_parts)
                    or ("queryParts" in baseline) != ("queryParts" in row)):
                raise ValueError("特色分段查询须对应体系的全部分段")
            set_name = parse_qs(urlsplit(row["url"]).query).get("set", [""])[0]
            remaining = list(feature_parts)
            for base_part in base_parts:
                for part in remaining:
                    if set(base_part) != set(part):
                        continue
                    try:
                        if all(feature_query_delta(base_part[key], part[key]) == delta for key in part):
                            break
                    except ValueError:
                        continue
                else:
                    raise ValueError("特色分段与合并链接的额外条件不一致")
                for url in [*part.values(), *base_part.values()]:
                    explorer_request(url, set_name)
                remaining.remove(part)
        except (ValueError, TypeError, KeyError, AttributeError) as error:
            name = feature.get("name", "") if isinstance(feature, dict) else ""
            errors.append(f"data/guide-placement.json 特色样本 {row.get('sectionId')} {name}：{error}")


def check_true_damage_pin(row, scope, path, errors):
    # A filter can be internally consistent yet silently omit one side of the record.
    single = scope.get("trait") or {}
    multi = scope.get("traits") or {}
    if not isinstance(single, dict) or not isinstance(multi, dict):
        return
    level = single.get("level") if single.get("id") == "true-damage" else multi.get("true-damage")
    if level is None or scope.get("traitPartition"):
        return
    try:
        query = parse_qs(urlsplit(row.get("url") or "").query)
        tokens = [pin.split(",") for pin in query.get("trait", []) if "DA_TrueDamage19_" in pin]
        if len(tokens) == 1 and sorted(tokens[0]) == true_damage_tokens(level):
            return
    except (ValueError, TypeError, AttributeError):
        pass
    errors.append(f"{path}：{level}真实伤害须同时包含对应的 A/B 面全部档位，且只传一组 trait")


def check_overview_stars(row, path, errors):
    scope = row.get("conditions") or {}
    if (row.get("detailOnly") or row.get("referencesAugment") or row.get("featureOf")
            or scope.get("augmentId") or scope.get("population") is not None):
        return

    def requires_three_star(url):
        # Only positive unit filters count. Three items without a star filter is valid.
        if not isinstance(url, str):
            return False
        try:
            pairs = parse_qsl(urlsplit(url).query)
        except ValueError:
            return False  # Invalid URLs are reported by query validation.
        for key, value in pairs:
            if key not in ("unit", "unit_tier_numitems_unique"):
                continue
            if all((match := EXPLORER_UNIT.fullmatch(token.removesuffix("_.*"))) and match[2] == "3"
                   for token in value.split(",")):
                return True
        return False

    # Mixed star partitions include unfinished rolls. Never count an excludeUrl as an entry condition.
    parts = query_variants(row)
    if ((parts and all(isinstance(part, dict) and requires_three_star(part.get("url")) for part in parts))
            or requires_three_star(row.get("queryUrl"))):
        errors.append(f"{path}：全人口均名不能要求三星，成型对照请使用 detailOnly")


def check_sample_bindings(placement, boards, current, errors):
    by_team = {team_id: (section_id, board) for (section_id, team_id), board in boards.items()}
    s19_pbe = current.get("seasonId") == "s19-pbe"
    active_patch = re.fullmatch(r"(\d+\.\d+)([a-z]?)", current.get("patch") or "")
    source_ids = {}
    trait_tiers = {}
    if current.get("seasonId") in ("s19-pbe", "s19-live"):
        reference = read_json("data/conditional-gear-unit-ids.json", dict, errors)
        source_ids = {api_id: unit_id for unit_id, api_id in reference.get("units", {}).items()}
        traits = read_json("data/trait-stats.json", dict, errors).get("sources", {})
        if isinstance(traits, dict):
            if "true-damage" in traits and traits["true-damage"] != {
                    str(n): true_damage_tokens(n) for n in (3, 5)}:
                errors.append("data/trait-stats.json：真实伤害的 A/B 面档位与实战不符")
            trait_tiers = {source: (trait, level) for trait, tiers in traits.items() if isinstance(tiers, dict)
                           for level, names in tiers.items() if isinstance(names, list)
                           for source in names if isinstance(source, str)}
    placement_window = module_scope("guide-placement", placement, placement)
    for index, row in enumerate(placement.get("records") or []):
        if not isinstance(row, dict) or row.get("sourcePeriod") or row.get("boardObservation"):
            continue
        scope = row.get("conditions") or {}
        if isinstance(scope, dict):
            check_overview_stars(row, f"data/guide-placement.json.records[{index}]", errors)
            check_true_damage_pin(row, scope, f"data/guide-placement.json.records[{index}]", errors)
        if not isinstance(scope, dict) or "teamId" not in scope:
            path = f"data/guide-placement.json.records[{index}]"
            if row.get("systemSample"):
                errors.append(f"{path}：体系核心样本须绑定同篇棋盘且不限结算等级")
            elif source_ids and isinstance(scope, dict) and scope.get("kind") == "core":
                core = scope.get("coreRoster")
                if not isinstance(core, list) or not core or any(not isinstance(unit, str) for unit in core):
                    errors.append(f"{path}：核心样本缺少有效棋子名单")
                else:
                    check_core_query(row, scope, placement_window, source_ids, trait_tiers, path, errors)
            continue
        team_id = scope["teamId"]
        path = f"data/guide-placement.json.records[{index}] ({team_id})"
        if not isinstance(team_id, str) or team_id not in by_team:
            # Guides written on the site live in the published overlay, not in Git:
            # only the fixed-roster query itself can be checked here.
            if row.get("webGuide") is True and isinstance(team_id, str):
                check_web_guide_query(row, scope, placement.get("build"), active_patch, s19_pbe, source_ids, path, errors)
            else:
                errors.append(f"{path}：战绩绑定的公开棋盘不存在")
            continue
        section_id, board = by_team[team_id]
        if row.get("systemSample") and (scope.get("kind") != "core" or scope.get("population") is not None
                                       or row.get("sectionId") != section_id or row.get("detailOnly")
                                       or row.get("promotionCore") or row.get("windowHours")):
            errors.append(f"{path}：体系核心样本须绑定同篇棋盘且不限结算等级")
        if row.get("systemSample"):
            try:
                disallow_system_equipment(row["url"], carry_loadout="carryLoadout" in scope or "roleItemFilter" in scope,
                                          equipped="equippedCarry" in scope,
                                          duo=isinstance(scope.get("equippedCarry"), list),
                                          full_emblem=(scope.get("roleItemFilter") or {}).get("mode") == "requiredEmblem")
                for part in row.get("queryParts", []):
                    for url in part.values():
                        disallow_system_equipment(url)
            except (ValueError, TypeError, KeyError, AttributeError) as error:
                errors.append(f"{path}：{error}")
        units = board_units(board)
        population = board_population(board)
        signature = row.get("querySignature")
        if signature is not None:
            # The public editor can update the board before its roster is synchronized to Git.
            roster = row.get("roster")
            if (scope.get("kind") != "full" or row.get("sectionId") != section_id or row.get("build") != placement.get("build")
                    or not isinstance(roster, list) or not roster or any(not isinstance(unit, str) for unit in roster)
                    or len(roster) != len(set(roster))):
                errors.append(f"{path}：线上原盘查询签名、棋盘身份或版本不符")
                continue
            units = Counter(roster)
            population = len(roster) + ("baron-nashor" in units)
            if (scope.get("population") != population
                    or signature != json.dumps([population, sorted(roster)], ensure_ascii=False, separators=(",", ":"))):
                errors.append(f"{path}：线上原盘查询签名未与实际人口、名单对齐")
                continue
        if scope.get("population") is not None and scope["population"] != population:
            errors.append(f"{path}：统计条件人口与公开棋盘不一致")
        if scope.get("kind") == "core":
            core = scope.get("coreRoster")
            if not isinstance(core, list) or not core or any(not isinstance(unit, str) or unit not in units for unit in core):
                errors.append(f"{path}：核心样本包含目标棋盘未上场的棋子")
            elif row.get("sectionId", section_id) != section_id:
                errors.append(f"{path}：核心样本绑到了其他攻略")
            elif source_ids:
                check_core_query(row, scope, placement_window, source_ids, trait_tiers, path, errors, placement["records"])
            continue
        try:
            url = urlsplit(row.get("url") or "")
            query = parse_qs(url.query, keep_blank_values=True)
        except (ValueError, TypeError):
            errors.append(f"{path}：样本查询链接无效")
            continue
        if query.get("tab") != ["comps"]:
            if scope.get("kind") == "fixed" or signature is not None:
                errors.append(f"{path}：固定终盘需要精确名单查询")
            continue
        try:
            equipped_item_group(parse_qsl(url.query, keep_blank_values=True), {
                token.split("-", 1)[0] for token in query.get("unit", [])
            })
        except ValueError as exc:
            errors.append(f"{path}：{exc}")
        if signature is not None and not fixed_board_query_scope_matches(url, query, active_patch, s19_pbe):
            errors.append(f"{path}：线上固定终盘的来源、版本或排除条件不符")
        roster = row.get("roster")
        if (row.get("population") != population or not isinstance(roster, list)
                or not all(isinstance(unit, str) for unit in roster) or Counter(roster) != units):
            errors.append(f"{path}：固定终盘样本的人口或名单与公开棋盘不一致")
        if query.get("level") != [str(row.get("population"))]:
            errors.append(f"{path}：来源查询的结算等级与固定终盘样本不一致")
        if s19_pbe or signature is not None:
            query_units = fixed_board_query_units(query, source_ids)
            if query_units != units:
                errors.append(f"{path}：来源查询的棋子名单与绑定棋盘不一致")

    for name in ("guide-carry-stats", "patch-recommendation-stats"):
        snapshot = read_json(f"data/{name}.json", dict, errors)
        for index, row in enumerate(snapshot.get("rows") or []):
            if not isinstance(row, dict):
                continue
            section_id, team_id = row.get("sectionId"), row.get("teamId")
            path = f"data/{name}.json.rows[{index}] ({team_id})"
            if not all(isinstance(key, str) for key in (section_id, team_id)) or (section_id, team_id) not in boards:
                errors.append(f"{path}：样本绑到了其他攻略或不存在的棋盘")
                continue
            if name == "patch-recommendation-stats":
                check_overview_stars(row, path, errors)
            anchors = row.get("anchorIds") or []
            units = board_units(boards[(section_id, team_id)])
            if not isinstance(anchors, list) or any(not isinstance(unit, str) or unit not in units for unit in [row.get("carryId"), *anchors]):
                errors.append(f"{path}：主 C 或核心棋子不在绑定棋盘上")


def check_family_bindings(family_map, family, boards, family_aligned, errors):
    map_name = "data/guide-family-map.json"
    stats_name = "data/guide-family-stats.json"
    rows = family_map.get("rows")
    if not isinstance(rows, list):
        return set()
    model = family_map.get("model")
    if type(model) is not int:
        errors.append(f"{map_name}：缺少有效整数 model")
    bound_clusters = {}
    used_boards = {}
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        path = f"{map_name}.rows[{index}]"
        cluster_id = row.get("clusterId")
        if not isinstance(cluster_id, str) or not cluster_id.strip():
            errors.append(f"{path}.clusterId：缺少有效分组 ID")
        elif cluster_id in bound_clusters:
            errors.append(f"{path}.clusterId：重复绑定分组 {cluster_id}")
        else:
            bound_clusters[cluster_id] = row
        if "trendOnly" in row and row["trendOnly"] is not True:
            errors.append(f"{path}.trendOnly：仅用于趋势和线索去重时填 true")
        section_id, team_id = row.get("sectionId"), row.get("teamId")
        if isinstance(section_id, str):
            if not isinstance(team_id, str) or (section_id, team_id) not in boards:
                errors.append(f"{path}.teamId：未在对应公开攻略中找到棋盘 {team_id}")
            if "landingTeamId" in row:
                landing = row.get("landingTeamId")
                if not isinstance(landing, str) or (section_id, landing) not in boards:
                    errors.append(f"{path}.landingTeamId：未在对应公开攻略中找到棋盘 {landing}")
            if "sharedTeamIds" in row:
                shared = row.get("sharedTeamIds")
                if not isinstance(shared, list) or any(
                    not isinstance(tid, str) or (section_id, tid) not in boards for tid in shared
                ):
                    errors.append(f"{path}.sharedTeamIds：包含未在对应公开攻略中找到的棋盘")
            shared_ids = row.get("sharedTeamIds")
            links = [team_id, row.get("landingTeamId"), *(shared_ids if isinstance(shared_ids, list) else [])]
            carries = row.get("carryIds")
            for target in dict.fromkeys(key for key in links if isinstance(key, str)):
                key = (section_id, target)
                if key not in boards:
                    continue
                previous = used_boards.setdefault(key, index)
                if previous != index:
                    errors.append(f"{path}：棋盘 {target} 重复绑定多个体系")
                units = board_units(boards[key])
                if not isinstance(carries, list) or not any(isinstance(unit, str) and unit in units for unit in carries):
                    errors.append(f"{path}：棋盘 {target} 不含该体系的主 C")

    present = {}
    for collection_key in ("rows", "smallSamples"):
        collection = family.get(collection_key)
        if collection is None:
            continue
        if not isinstance(collection, list):
            errors.append(f"{stats_name}.{collection_key}：须为数组")
            continue
        for item in collection:
            if not isinstance(item, dict) or item.get("clusterId") is None:
                continue
            cid = str(item["clusterId"])
            if cid in present:
                errors.append(f"{stats_name}：重复收录体系分组 {cid}")
            else:
                present[cid] = item

    isolated = set()
    if family_aligned and type(model) is int:
        if type(family.get("model")) is not int or family.get("model") != model:
            errors.append(f"{stats_name}：体系模型 {family.get('model')} 与 {map_name}（{model}）不一致")
        else:
            isolated = check_isolated_families(family, bound_clusters, present, errors)
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get("clusterId"), str):
                    continue
                cid = row["clusterId"].strip()
                if not cid or cid in isolated:
                    continue
                if cid not in present:
                    label = row.get("name") or row.get("sectionId") or cid
                    errors.append(f"{stats_name}：缺少已绑定体系 {cid}（{label}），不允许残缺快照上线")
                    continue
                actual = present[cid]
                if (actual.get("sectionId") != row.get("sectionId")
                        or actual.get("teamId") != row.get("teamId")
                        or actual.get("landingTeamId") != row.get("landingTeamId")
                        or actual.get("sharedTeamIds", []) != row.get("sharedTeamIds", [])
                        or actual.get("carryIds") != row.get("carryIds")
                        or actual.get("trendOnly") is not row.get("trendOnly")
                        or actual.get("url") != row.get("url")):
                    errors.append(f"{stats_name}：体系 {cid} 的攻略、棋盘、主 C、展示范围或来源与 {map_name} 不一致")
            orphans = sorted(set(present) - bound_clusters.keys())
            if orphans:
                errors.append(f"{stats_name}：存在未在 {map_name} 登记的残留分组（{'、'.join(orphans[:5])}）")
    isolated_rows = (bound_clusters[cid] for cid in isolated)
    return {(row["sectionId"], row["landingTeamId"]) for row in isolated_rows
            if isinstance(row.get("sectionId"), str) and isinstance(row.get("landingTeamId"), str)}


def check_isolated_families(family, bindings, present, errors):
    path = "data/guide-family-stats.json.isolatedBindings"
    entries = family.get("isolatedBindings", [])
    if not isinstance(entries, list):
        errors.append(f"{path}：须为数组")
        return set()
    limit = min(3, max(1, len(bindings) // 5))
    held = {cid for cid, binding in bindings.items() if binding.get("reviewHold") is True}
    grace = family.get("previous")
    grace_ids = set()
    if isinstance(grace, dict):
        for key in ("rows", "smallSamples"):
            collection = grace.get(key)
            if isinstance(collection, list):
                grace_ids.update(str(row.get("clusterId")) for row in collection if isinstance(row, dict))
    isolated = set()
    for index, entry in enumerate(entries):
        cluster_id = entry.get("clusterId") if isinstance(entry, dict) else None
        label = f"{path}[{index}]"
        if not isinstance(cluster_id, str) or cluster_id not in bindings or cluster_id in isolated:
            errors.append(f"{label}：须对应唯一且仍登记的体系分组")
            continue
        isolated.add(cluster_id)
        if cluster_id in present or cluster_id in grace_ids:
            errors.append(f"{label}：隔离体系 {cluster_id} 仍有当前或过渡展示战绩")
        if (not isinstance(entry.get("guide"), str) or not entry["guide"].strip()
                or entry["guide"] != bindings[cluster_id].get("name")
                or not isinstance(entry.get("reason"), str) or not entry["reason"].strip()
                or any(not isinstance(entry.get(key), list) or any(not isinstance(v, str) or not v.strip() for v in entry[key])
                       for key in ("roster", "sourceCarries"))):
            errors.append(f"{label}：须记录绑定攻略、复核原因、上游名单与主 C 证据")
    if len(isolated - held) > limit:
        errors.append(f"{path}：超过本批隔离上限 {limit}")
    if held - isolated:
        errors.append(f"{path}：站主暂缓恢复的体系必须保持隔离：{sorted(held - isolated)}")
    return isolated


def check_native_condition_stats(family, boards, current, effective, family_aligned, errors):
    path = "data/guide-family-stats.json.conditionStats"
    rows = family.get("conditionStats", [])
    if not isinstance(rows, list):
        errors.append(f"{path}：须为数组")
        return
    if not rows:
        return
    scope, queue, _ = module_scope("guide-family-stats", family, family)
    model, updated = family.get("model"), timestamp(family.get("updatedAt"))
    if (not family_aligned or not scope or not scope.endswith("-live") or str(queue).upper() not in RANKED_QUEUES
            or family.get("build") != current.get("build") or type(model) is not int or model <= 0 or not updated):
        errors.append(f"{path}：仅支持当前正式服排位的同构建原生体系")
        return

    def identity(row):
        if isinstance(row, dict):
            key = (row.get("sectionId"), row.get("teamId"), row.get("clusterId"))
            if all(isinstance(value, str) and value.strip() for value in key):
                return key
        return None

    def valid_counts(sample):
        return (isinstance(sample, dict) and type(sample.get("games")) is int and sample["games"] > 0
                and type(sample.get("mean")) in (int, float) and 1 <= sample["mean"] <= 8)

    native = Counter(map(identity, family.get("rows", [])))
    seen = set()
    for index, row in enumerate(rows):
        label = f"{path}[{index}]"
        key = identity(row)
        if not key or not matches(BUILD, key[2]) or native[key] != 1 or key[:2] not in boards:
            errors.append(f"{label}：须绑定同批唯一的原生体系及其公开棋盘")
            continue
        if key in seen:
            errors.append(f"{label}：同一原生体系的条件统计重复")
            continue
        seen.add(key)
        try:
            source = row.get("sourceUrl")
            parts = urlsplit(source) if isinstance(source, str) else None
            valid_source = (parts and (parts.scheme, parts.netloc, parts.path) ==
                            ("https", "api-hc.metatft.com", "/tft-comps-api/comp_details")
                            and not parts.fragment and parse_qs(parts.query, keep_blank_values=True, strict_parsing=True) ==
                            {"comp": [key[2]], "cluster_id": [str(model)]})
        except ValueError:
            valid_source = False
        if not valid_source:
            errors.append(f"{label}.sourceUrl：须为对应模型和分组的 MetaTFT 详情来源")
        observed = timestamp(row.get("observedAt"))
        if not observed or observed < effective or abs(updated - observed) > timedelta(hours=24):
            errors.append(f"{label}.observedAt：须与本构建一致，且距体系批次不超过 24 小时")
        baseline = row.get("baseline")
        valid_baseline = valid_counts(baseline)
        if not valid_baseline:
            errors.append(f"{label}.baseline：须有正整数场次及 1–8 范围的均名")
        items = row.get("items")
        if not isinstance(items, list) or not items:
            errors.append(f"{label}.items：须包含至少一项装备条件")
            continue
        roster = board_units(boards[key[:2]])
        unit = items[0].get("unitId") if isinstance(items[0], dict) else None
        equipment = set()
        for item_index, sample in enumerate(items):
            item_label = f"{label}.items[{item_index}]"
            holder = sample.get("unitId") if isinstance(sample, dict) else None
            item_id = sample.get("itemId") if isinstance(sample, dict) else None
            if not isinstance(holder, str) or holder != unit or holder not in roster:
                errors.append(f"{item_label}.unitId：须与基准为棋盘内同一持有者")
            if not isinstance(item_id, str) or not item_id.strip() or item_id in equipment:
                errors.append(f"{item_label}.itemId：缺少装备 ID 或同件装备重复")
            else:
                equipment.add(item_id)
            if not valid_counts(sample):
                errors.append(f"{item_label}：须有正整数场次及 1–8 范围的均名")
            elif valid_baseline and sample["games"] > baseline["games"]:
                errors.append(f"{item_label}.games：装备子样本场次超过持有者基准")


def check_references(recommendations, family, current, effective,
                     patch_ready, family_aligned, warnings, errors):
    preview = read_json("data/public-preview.json", dict, errors)
    sections = preview.get("sections")
    if not isinstance(sections, list) or not sections:
        errors.append("data/public-preview.json：sections 缺失或为空")
        sections = []
    sections = [section for section in sections if isinstance(section, dict) and isinstance(section.get("id"), str)]
    ids = {section["id"] for section in sections}
    boards, primaries, sections_by_id = collect_public_boards(sections, preview, errors)
    placement = read_json("data/guide-placement.json", dict, errors)
    names = ("data/patch-recommendations.json", "data/guide-family-map.json")
    family_map = read_json(names[1], dict, errors)
    pending_map = family_map.get("sampleStatus") == "pending"
    if pending_map or family.get("sampleStatus") == "pending":
        season = current.get("seasonId") or ""
        if (not patch_ready or not current.get("launchTransition") or not pending_map
                or family.get("sampleStatus") != "pending" or family_map.get("rows") != []
                or family_map.get("model") is not None or family.get("model") is not None
                or edition(family_map.get("seasonId")) != season
                or family_map.get("set") != "TFTSet" + season.split("-")[0][1:]
                or family_map.get("set") != family.get("set")
                or str(family_map.get("queue")).upper() not in RANKED_QUEUES
                or family_map.get("patch") != current["patch"] or family_map.get("build") != current["build"]):
            errors.append(f"{names[1]}：待采集的正式服体系映射需与空体系战绩同批，且不含旧模型")
    for name, source, key in zip(names, (recommendations, family_map), ("entries", "rows")):
        rows = source.get(key)
        if (not isinstance(rows, list) or (key == "rows" and not pending_map and not rows)
                or not all(isinstance(row, dict) and "sectionId" in row for row in rows)):
            errors.append(f"{name}：{key} 缺少攻略章节引用")
        if PRIVATE_ID.search(json.dumps(source, ensure_ascii=False)):
            errors.append(f"{name}：含私有 doxc 前缀 ID")
        for path, record in objects(source, name):
            if "sectionId" in record:
                section_id = record["sectionId"]
                if not isinstance(section_id, str) or section_id not in ids:
                    errors.append(f"{path}.sectionId：未在公开攻略中找到")
    isolated_landings = set() if pending_map else check_family_bindings(family_map, family, boards, family_aligned, errors)
    check_native_condition_stats(family, boards, current, effective, family_aligned, errors)
    check_recommendation_entries(recommendations, family, placement, boards, primaries, sections_by_id,
                                 current, effective, patch_ready, family_aligned, isolated_landings, warnings, errors)
    check_sample_bindings(placement, boards, current, errors)
    check_feature_samples(placement, family_map, errors)


def release_inventory(preview, reroll, family_map, placement):
    sections = [section for section in preview["sections"] if section.get("kind") != "category"]
    boards, _, _ = collect_public_boards(sections, preview, [], reroll)
    inventory = {*(f"guide:{section_id}" for section_id, _ in boards),
                 *(f"board:{section_id}/{team_id}" for section_id, team_id in boards),
                 *(f"family:{row['clusterId']}" for row in family_map["rows"])}
    repository_team_ids = {team_id for _, team_id in boards}
    for row in placement["records"]:
        scope = row.get("conditions") or {}
        team_id = scope.get("teamId")
        if (not team_id or row.get("sourcePeriod") or row.get("boardObservation")
                or (row.get("webGuide") and team_id not in repository_team_ids)):
            continue
        kind = "augment" if scope.get("augmentId") or row.get("referencesAugment") else scope.get("kind")
        if kind in {"full", "fixed"}:
            kind = "fixed" if parse_qs(urlsplit(row["url"]).query).get("tab") == ["comps"] else "lineup"
        inventory.add(f"sample:{kind}/{scope['teamId']}")
    return inventory


def check_new_board_queries(before, preview, reroll, family_map, placement, pr_body, errors):
    sections = [section for section in preview["sections"] if section.get("kind") == "guide"
                and section.get("category") not in SPECIALTY_GUIDES]
    boards, primaries, section_by_id = collect_public_boards(sections, preview, [], reroll)
    authored = {(guide["sectionId"], stage["teamId"]): stage for guide in reroll for stage in guide.get("stages", [])
                if isinstance(stage, dict) and isinstance(stage.get("teamId"), str)}
    native = {(row["sectionId"], team_id) for row in family_map["rows"]
              for team_id in (row.get("teamId"), row.get("landingTeamId")) if team_id}
    all_level, settlement = set(), set()
    owners = {team_id: section_id for section_id, team_id in boards}
    for row in placement["records"]:
        scope = row.get("conditions") or {}
        team_id = scope.get("teamId")
        section_id = owners.get(team_id)
        if (not section_id or row.get("sectionId", section_id) != section_id or row.get("sourcePeriod")
                or row.get("boardObservation") or row.get("referencesAugment") or scope.get("augmentId")
                or row.get("windowHours")):
            continue
        key = (section_id, team_id)
        if scope.get("kind") == "core":
            if scope.get("population") is None and not row.get("detailOnly") and not row.get("promotionCore"):
                all_level.add(key)
            elif scope.get("population") is not None and row.get("promotionCore") and row.get("detailOnly"):
                settlement.add(key)
        elif scope.get("kind") in {"full", "fixed"}:
            query = parse_qs(urlsplit(row["url"]).query)
            if query.get("tab") == ["comps"] and query.get("duplicate_unit_count") == ["0"]:
                settlement.add(key)
    deferred = set(re.findall(r"^\s*- defer `(sample:[^`]+)` +[—-] +\S[^\r\n]*$", pr_body, re.M))
    missing = set()
    for key, board in boards.items():
        section_id, team_id = key
        if f"board:{section_id}/{team_id}" in before or not board.get("pieces"):
            continue
        primary = primaries[section_id] == team_id
        stage = authored.get(key, {})
        role = stage.get("boardRole", board.get("boardRole"))
        same_route = stage or role == "stage" or team_id in (section_by_id[section_id].get("stageTeamIds") or [])
        independent = role == "variant" or bool(stage.get("directoryTitle")) or not same_route
        if stage.get("archived") or not (primary or independent or stage.get("ownEvidenceOnly")):
            continue
        requirements = []
        if (primary or stage.get("directoryTitle")) and key not in native and key not in all_level:
            requirements.append("原生体系或不限结算人口的核心")
        if key not in settlement:
            requirements.append("固定名单或指定结算人口的核心")
        if not requirements:
            continue
        label = f"sample:{section_id}/{team_id}"
        missing.add(label)
        if label not in deferred:
            errors.append(f"新增棋盘缺少可复采查询 {label}（{'、'.join(requirements)}）。"
                          f"上游暂不可查时，在 PR 正文写 - defer `{label}` — 原因")
    for label in sorted(deferred - missing):
        errors.append(f"PR 申报数据待复核 {label}，但本批新增棋盘没有该查询缺项")


def placement_observations(snapshot):
    def query_identity(url):
        source = urlsplit(url)
        return source.netloc.casefold(), source.path, tuple(sorted(parse_qsl(source.query, keep_blank_values=True)))

    observations = {}
    for index, row in enumerate(snapshot["records"]):
        team_id = (row.get("conditions") or {}).get("teamId")
        sampled = sample_date(row.get("observedOn"))
        if not team_id or not sampled or row.get("sourcePeriod") or row.get("boardObservation"):
            continue
        parts = row.get("queryParts") or [{"url": row["url"]}]
        queries = tuple(sorted((query_identity(part["url"]), query_identity(part.get("excludeUrl", ""))) for part in parts))
        # A board can have several samples for different windows, filters or game builds.
        key = (team_id, row.get("build") or snapshot.get("build"), row.get("windowHours"), queries)
        observations.setdefault(key, []).append((sampled, index))
    return observations


def check_placement_observations(previous, current, errors):
    old_time, new_time = timestamp(previous.get("fullUpdatedAt")), timestamp(current.get("fullUpdatedAt"))
    if old_time and (not new_time or new_time < old_time):
        errors.append("data/guide-placement.json：完整日更时间缺失或倒退")
    before = placement_observations(previous)
    for key, samples in placement_observations(current).items():
        # The same query can appear under multiple labels. Match newest with newest first.
        older = sorted(before.get(key, ()), reverse=True)
        for (old_day, _), (sampled, index) in zip(older, sorted(samples, reverse=True)):
            if sampled < old_day:
                errors.append(f"data/guide-placement.json.records[{index}] ({key[0]})："
                              f"同口径采样时间倒退（{old_day} → {sampled}）")


def check_isolated_trend_changes(previous, candidate, family, errors):
    isolated = {str(row["clusterId"]) for row in family.get("isolatedBindings", [])}
    published = {(series["id"], point["batchId"]): point
                 for series in previous.get("series", []) for point in series.get("points", [])}
    for series in candidate.get("series", []):
        for point in series.get("points", []):
            if (str(point.get("clusterId")) in isolated
                    and point != published.get((series.get("id"), point.get("batchId")))):
                errors.append(f"data/comp-trends.json：隔离体系 {point['clusterId']} 不得新增或重写趋势点 {point.get('batchId')}")


def check_release_inventory(base, patch, modules, errors):
    if not re.fullmatch(r"[0-9a-f]{7,40}", base):
        errors.append("发布对账需要明确的 Git 基线提交")
        return
    def read_base(name):
        result = run(["git", "show", f"{base}:site/data/{name}.json"], cwd=ROOT, check=True, capture_output=True)
        return json.loads(result.stdout)

    files = ("public-preview", "s19-reroll-boards", "guide-family-map", "guide-placement")
    try:
        previous = [read_base(name) for name in files]
        current = [read_json(f"data/{name}.json", list if name == "s19-reroll-boards" else dict, errors) for name in files]
        before, after = release_inventory(*previous), release_inventory(*current)
        pr_body = os.environ.get("RELEASE_PR_BODY", "").replace("\r\n", "\n").replace("\r", "\n")
        check_new_board_queries(before, *current, pr_body, errors)
        previous_patch = read_base("current-patch")
        launch = patch.get("launchTransition") and not previous_patch.get("launchTransition")
        live = patch["seasonId"]
        if launch and (previous_patch.get("seasonId") != live.removesuffix("-live") + "-pbe"
                       or edition(previous[0]["season"]["id"]) != previous_patch.get("seasonId")
                       or edition(current[0]["season"]["id"]) != live):
            errors.append("只有同赛季 PBE 切至正式服可以启用首版待采集状态")
            launch = False
        if launch or previous[2].get("model") != current[2].get("model") or previous[2]["set"] != current[2]["set"]:
            before = {key for key in before if not key.startswith("family:")}
        if launch or any(previous[3].get(key) != current[3].get(key) for key in ("edition", "patch", "build")):
            before = {key for key in before if not key.startswith("sample:")}
        else:
            check_placement_observations(previous[3], current[3], errors)
        if edition(previous[0]["season"]["id"]) == edition(current[0]["season"]["id"]):
            for entry in modules:
                module = entry["id"]
                previous_module = read_base(module)
                if module == "comp-trends":
                    check_isolated_trend_changes(previous_module, read_json("data/comp-trends.json", dict, errors),
                                                 read_json("data/guide-family-stats.json", dict, errors), errors)
                if entry["alignment"] == "pending" and previous_module.get("sampleStatus") != "pending":
                    errors.append(f"data/{module}.json：已采集的数据不能退回待采集")
                old = check_module(module, previous_module, {}, None, False, [], [])
                if old["patch"] != entry["patch"]:
                    continue
                parse_date = sample_date if module == "guide-placement" else timestamp
                before_time, after_time = parse_date(old["sampledAt"]), parse_date(entry["sampledAt"])
                if before_time and after_time and after_time < before_time:
                    errors.append(f"data/{module}.json：采样时间倒退（{old['sampledAt']} → {entry['sampledAt']}）")
    except (CalledProcessError, ValueError, KeyError, TypeError, OSError) as error:
        errors.append(f"无法生成发布目录对账：{error}")
        return
    removed = before - after
    declared = set(re.findall(r"^\s*- retire `([^`]+)` +[—-] +\S[^\r\n]*$", pr_body, re.M))
    if launch:
        for key in sorted(removed & declared):
            errors.append(f"正式服首版过渡必须保留已发布攻略与棋盘 {key}")
    for key in sorted(removed - declared):
        errors.append(f"发布目录遗漏 {key}。确需下线时，在 PR 正文逐项写 - retire `{key}` — 原因")
    for key in sorted(declared - removed):
        errors.append(f"PR 申报下线 {key}，但本批并未移除该条目")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Also compare guide, board and family inventory with a Git base commit")
    args = parser.parse_args()
    errors, warnings, modules = [], [], []
    current, effective, valid_patch = current_patch(errors)
    checked = 0
    family, family_aligned = {}, False
    for module in MODULES:
        data = read_json(f"data/{module}.json", dict, errors)
        modules.append(check_module(module, data, current, effective, valid_patch, warnings, errors))
        if module in DISTRIBUTIONS:
            checked += check_distributions(module, data, errors)
        if module == "guide-family-stats":
            family, family_aligned = data, modules[-1]["alignment"] == "aligned"
        if module == "patch-recommendations":
            check_references(data, family, current, effective, valid_patch, family_aligned, warnings, errors)
    batches = check_history(errors)
    if args.base and not errors:
        check_release_inventory(args.base, current, modules, errors)
    print(json.dumps({
        "ok": not errors, "currentPatch": current, "modules": modules,
        "historyBatches": batches, "checkedDistributions": checked,
        "warnings": warnings, "errors": errors,
    }, ensure_ascii=False, allow_nan=False))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
