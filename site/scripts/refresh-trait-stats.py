"""Refresh public MetaTFT exact-tier placement counts and an independently scoped NoxuTFT comparison.

Run from any directory with Python 3, requests and beautifulsoup4.
The published snapshot is replaced only after the complete primary data batch passes validation.
"""
import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qsl, urlencode, urlsplit

from guide_stats_window import (
    WINDOW_KEYS, current_cohort, equipped_carry_id, equipped_item_group,
    explorer_effect_levels, explorer_get, explorer_pool, load_lookup, true_damage_tokens,
)

DATA = Path(__file__).resolve().parents[1] / "data"
ENDPOINT = "https://api-hc.metatft.com/tft-explorer-api/traits"
NOXU = "https://noxutft.com/zh/tft-traits"
DAYS = 3
BOARD_FILTERS = {
    "duplicate_unit_count": ("无重复弈子", "重复弈子"),
    "emblem_count": ("无纹章", "纹章"),
    "tactician_item_count": ("无人口装", "人口装"),
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def fetch(url, params=None):
    return explorer_get(url, params, timeout=(7, 30))


def trait_pin(pin, mapping):
    members = pin.split(",")
    if any(member not in mapping for member in members):
        raise ValueError(f"Unknown board trait {pin}")
    tiers = [mapping[member] for member in members]
    trait = tiers[0][0]
    if any(other != trait for other, _ in tiers):
        raise ValueError(f"Board trait alternatives must refer to a single trait: {pin}")
    return trait, "/".join(dict.fromkeys(tier for _, tier in tiers))


def published_scopes(mapping, set_name):
    groups = {}
    batch = load(DATA / "guide-placement.json")
    core = (batch.get("renataNasusReference") or {}).get("url")
    # Compound samples use separate inclusion and exclusion queries for their counts.
    # Their display URL does not represent a trait comparison scope.
    sources = [row["url"] for row in batch["records"] if "queryParts" not in row]
    for url in [*([core] if core else []), *sources]:
        parts = [(key, value) for key, value in parse_qsl(urlsplit(url).query)
                 if key not in WINDOW_KEYS]
        if ("set", set_name) not in parts:
            continue
        units = sorted(set(v for k, v in parts if k == "unit"))
        # Conditional equipment samples have their own denominators in the
        # guide. The trait comparison index uses unconditioned board scopes.
        if equipped_item_group(parts, {unit.split("-1", 1)[0] for unit in units}):
            continue
        levels = [v for k, v in parts if k == "level"]
        if len(levels) > 1 or any(k not in ("set", "tab", "unit", "level", "trait", *BOARD_FILTERS) for k, _ in parts):
            raise ValueError(f"Unsupported guide query: {url}")
        restrictions = sorted((key, value) for key, value in parts if key in BOARD_FILTERS)
        if len({key for key, _ in restrictions}) != len(restrictions) or any(not value.isascii() or not value.isdecimal() for _, value in restrictions):
            raise ValueError(f"Invalid board restrictions: {url}")
        pins = sorted(set(v for k, v in parts if k == "trait"))
        traits_by_pin = {pin: trait_pin(pin, mapping)[0] for pin in pins}
        # Keep each comma-separated alternatives filter intact when releasing another trait.
        compared_traits = set(traits_by_pin.values())
        variants = [pins, *([pin for pin in pins if traits_by_pin[pin] != compared] for compared in compared_traits)]
        for fixed in variants:
            encoded_pins = [pin.replace(",", "%2C") for pin in fixed]
            key = ",".join([levels[0] if levels else "", *units, *encoded_pins, *(f"{k}={v}" for k, v in restrictions)])
            groups[key] = levels, units, fixed, restrictions
    return groups


def placements(window, filters=()):
    params = [*window.items(), ("formatnoarray", "true"), ("compact", "true"),
              ("permit_filter_adjustment", "false"), *filters]
    body = fetch(ENDPOINT, params).json()
    rows = body.get("data")
    if body.get("filter_adjustment") or not isinstance(rows, list):
        raise ValueError(f"Invalid MetaTFT response for {filters}")
    result = {}
    for row in rows:
        key = row["traits"]
        if not key:
            continue
        values = row["placement_count"]
        if not isinstance(key, str) or key in result or len(values) != 8 or any(type(n) is not int or n < 0 for n in values):
            raise ValueError(f"Invalid placement bucket {key}")
        if sum(values):
            result[key] = values
    return result


def lookup_mapping(lookup, season):
    traits = {row["en_name"].casefold(): row for row in lookup["traits"]}
    mapping = {}
    sources = {}
    for row in season["traits"]:
        reference = traits[row["nameEn"].casefold()]
        tiers = explorer_effect_levels(reference)
        if row["id"] == "beach-pop" and tiers == [0]:
            # This unit-granted trait has a placeholder in the game lookup. The site tracks its 3/5/7 instruments.
            tiers = row["thresholds"]
        if set(tiers) != set(row["thresholds"]):
            raise ValueError(f"Thresholds changed for {row['id']}: {tiers}")
        sources[row["id"]] = {}
        for index, level in enumerate(tiers, 1):
            source_id = f"{reference['apiName']}_{index}"
            mapping[source_id] = (row["id"], str(level))
            sources[row["id"]].setdefault(str(level), []).append(source_id)
    return mapping, sources


def summarize(rows, mapping):
    result = {}
    for source_id, counts in rows.items():
        if source_id not in mapping:
            continue
        trait, level = mapping[source_id]
        combined = result.setdefault(trait, {}).setdefault(level, [0] * 8)
        for i, n in enumerate(counts):
            combined[i] += n
    return result


def guide_scope(job, mapping, names, window, trait_names, set_name):
    key, (levels, units, fixed, restrictions) = job
    params = [("level", level) for level in levels] + restrictions
    labels = [level + "级结算" for level in levels]
    labels.extend(BOARD_FILTERS[k][0] if v == "0" else BOARD_FILTERS[k][1] + " " + v for k, v in restrictions)
    for unit in units:
        if (holder := equipped_carry_id(unit)):
            params.append(("unit_tier_numitems_unique", unit))
            labels.append(names[holder] + "至少1件装备")
            continue
        match = re.fullmatch(r"(.*)-1(?:_(\d|\.\*)(?:_(\d))?)?", unit)
        if not match or match[1] not in names or (match[2] == ".*" and not match[3]):
            raise ValueError(f"Unknown guide unit filter {unit}")
        name, star, item = names[match[1]], match[2], match[3]
        if star:
            params.append(("unit_tier_numitems_unique", unit if item else unit + "_.*"))
        else:
            params.append(("unit_unique", unit))
        labels.append(name + (star + "星" if star and star != ".*" else "") + (item + "件装" if item else ""))
    params.extend(("trait", pin) for pin in fixed)
    for pin in fixed:
        trait, tier = trait_pin(pin, mapping)
        labels.append(tier + trait_names[trait])
    url = "https://www.metatft.com/explorer?" + urlencode([("set", set_name), ("tab", "traits"), *(("level", n) for n in levels), *(("unit", u) for u in units), *(("trait", pin) for pin in fixed), *restrictions, *window.items()])
    stats = summarize(placements(window, params), mapping)
    return key, {"labels": labels, "url": url, "rows": stats}


def crosscheck():
    from bs4 import BeautifulSoup

    page = BeautifulSoup(fetch(NOXU).content, "html.parser")
    title = page.select_one("h1").get_text(strip=True)
    match = re.search(r"第\s*(\d+)\s*赛季", title)
    if not match:
        raise ValueError("NoxuTFT season could not be verified")
    season = int(match[1])
    # MetaTFT's default ranked summary declares both the season and the patch for queue 1100.
    ranked = fetch("https://api-hc.metatft.com/tft-comps-api/unit_items_processed").json()
    if ranked["queue_id"] != 1100 or ranked["tft_set"] != f"TFTSet{season}":
        raise ValueError("NoxuTFT and MetaTFT ranked seasons differ")
    patch = ranked["region_patch_adjustment"]["global_patch"]["patch"]
    if not re.fullmatch(r"\d+\.\d+", patch):
        raise ValueError("Missing explicit ranked patch")
    meta = placements({"queue": "1100", "patch": patch, "days": str(DAYS)})
    rows = []
    for card in page.select("article.trait"):
        icon = card.select_one(".trait__icon")
        if not icon:
            continue
        api = Path(urlsplit(icon["src"]).path).stem
        tiers = [int(t.get_text(strip=True)) for t in card.select(".trait__bp")]
        if len(set(tiers)) != len(tiers):
            continue
        for chip in card.select(".trait__lvl"):
            text = chip.get_text(" ", strip=True).split()
            if len(text) != 3:
                continue
            level, avg, sample = text
            if not re.fullmatch(r"\d+", level) or int(level) not in tiers:
                continue
            if api == "DA_TrueDamage19":
                buckets = [meta[key] for key in true_damage_tokens(int(level)) if key in meta]
                counts = [sum(ns) for ns in zip(*buckets)]
            else:
                counts = meta.get(f"{api}_{tiers.index(int(level)) + 1}")
            if not counts:
                continue
            games = sum(counts)
            mean = sum((i + 1) * n for i, n in enumerate(counts)) / games
            rows.append({"name": card.select_one(".trait__name").get_text(strip=True), "id": card["id"], "tier": int(level),
                         "noxuMean": float(avg), "noxuGames": sample, "metaMean": round(mean, 2), "metaGames": games})
    if not rows:
        raise ValueError("No comparable ranked tiers found")
    return {"set": season, "patch": patch, "on": datetime.now(timezone.utc).isoformat(timespec="seconds"), "url": NOXU,
            "metaUrl": f"https://www.metatft.com/explorer?set=TFTSet{season}&tab=traits", "rows": rows}


def main():
    import requests

    args = argparse.ArgumentParser()
    args.add_argument("--output", type=Path, default=DATA / "trait-stats.json")
    opts = args.parse_args()
    season = load(DATA / "season.json")
    cohort = current_cohort(DATA)
    window = cohort.window
    if not season["id"].startswith(cohort.edition + "."):
        raise ValueError("Season data does not match the active patch")
    lookup = load_lookup(cohort, DATA, "zh_cn", lambda url: fetch(url).json())
    mapping, sources = lookup_mapping(lookup, season)
    overall = summarize(placements(window), mapping)
    required = {row["id"] for row in season["traits"] if row["axis"] != "special" and not row["dynamic"]}
    if required - overall.keys():
        raise ValueError(f"Incomplete trait snapshot, missing {required - overall.keys()}")
    names = {unit["apiName"]: unit["name"] for unit in lookup["units"]}
    jobs = published_scopes(mapping, cohort.set_name).items()
    trait_names = {row["id"]: row["name"] for row in season["traits"]}
    with explorer_pool(max_workers=3) as pool:
        scopes = dict(pool.map(lambda job: guide_scope(job, mapping, names, window, trait_names, cohort.set_name), jobs))
    comparison = None
    if "rank" not in window:
        try:
            comparison = crosscheck()
        except (requests.RequestException, ValueError, KeyError, AttributeError) as exc:
            print(f"NoxuTFT comparison unavailable: {exc}", file=sys.stderr)
            comparison = load(opts.output).get("comparison") if opts.output.exists() else None
    snapshot = {"season": cohort.number, "queue": cohort.queue, "patch": cohort.version, "sourcePatch": cohort.version, "days": int(window["days"]), "asOf": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "metaUrl": "https://www.metatft.com/explorer?" + urlencode({"set": cohort.set_name, "tab": "traits", **window}), "sources": sources,
                "rows": overall, "scopes": scopes, "comparison": comparison}
    with NamedTemporaryFile("w", dir=opts.output.parent, encoding="utf-8", newline="\n", delete=False) as file:
        json.dump(snapshot, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        file.write("\n")
    os.replace(file.name, opts.output)
    print(f"{len(overall)} traits, {sum(map(len, overall.values()))} tiers, {len(scopes)} board filters, {len((comparison or {}).get('rows', []))} ranked cross-checks")


if __name__ == "__main__":
    main()
