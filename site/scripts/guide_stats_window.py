"""The MetaTFT collection scope derived from current-patch.json."""
import json
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

WINDOW_KEYS = {"queue", "patch", "b_patch", "days", "rank"}
RANKS = set("IRON BRONZE SILVER GOLD PLATINUM EMERALD DIAMOND MASTER GRANDMASTER CHALLENGER".split())
ITEM_GROUP_KEY = re.compile(r"sf\[0\]\[(!?or|and)\]\[(\d+)\]\[unit_item_unique\]")
LOADOUT_GROUP_KEYS = ("sf[0][or][0][unit_item_unique]", "sf[1][!or][0][unit_item_unique]")
# S19 ranked lookup publishes the Prodigy emblem under this placeholder API name.
# Recheck the lookup and wearer results when switching sets.
EXPLORER_ITEM_ALIASES = {"TFT_Emblem_CHANGEME": "天才纹章"}
ITEM_GROUP_VALUE = re.compile(r"(DA_[A-Za-z0-9_]+)-1&(DA_[A-Za-z0-9_]+|"
                              + "|".join(map(re.escape, EXPLORER_ITEM_ALIASES)) + r")-1")


# The S19 True Damage A/B table has two tracks (3, 5, prismatic) in match
# records. Lookup effects are sorted by minimum units instead of tier_current.
TRUE_DAMAGE_LEVELS = (3, 5, 5, 3, 5, 5)


def explorer_effect_levels(trait):
    """Return active breakpoints indexed by the Explorer suffix, not by count."""
    levels = [e["minUnits"] for e in trait.get("effects", [])]
    if trait["apiName"] == "DA_TrueDamage19":
        if sorted(levels) != sorted(TRUE_DAMAGE_LEVELS):
            raise ValueError(f"Recheck S19 True Damage tier mapping: {levels}")
        return list(TRUE_DAMAGE_LEVELS)
    return levels


def true_damage_tokens(minimum):
    if minimum not in TRUE_DAMAGE_LEVELS:
        raise ValueError(f"Invalid S19 True Damage level: {minimum}")
    return [f"DA_TrueDamage19_{i}" for i, n in enumerate(TRUE_DAMAGE_LEVELS, 1) if n == minimum]


_worker = threading.local()


@contextmanager
def explorer_pool(max_workers):
    # One keep-alive session per worker, closed after all jobs, including failed batches.
    sessions = []

    def initialize():
        _worker.sessions = sessions

    try:
        with ThreadPoolExecutor(max_workers=max_workers, initializer=initialize) as pool:
            yield pool
    finally:
        for session in sessions:
            session.close()


def explorer_get(url, params, timeout):
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry

    session = getattr(_worker, "session", None)
    if session is None:
        session = requests.Session()
        session.mount("https://", HTTPAdapter(max_retries=Retry(
            total=2, backoff_factor=0.6, status_forcelist=[429, 502, 503, 504])))
        if hasattr(_worker, "sessions"):
            _worker.sessions.append(session)
            _worker.session = session
    try:
        response = session.get(url, params=params, timeout=timeout)
        response.raise_for_status()
        return response
    finally:
        if not hasattr(_worker, "sessions"):
            session.close()


def equipped_item_group(pairs, allowed_units):
    """Preserve Explorer equipment filters on a named holder."""
    group = [(key, value) for key, value in pairs if key.startswith("sf[")]
    if not group:
        return []
    if len(group) == len(LOADOUT_GROUP_KEYS) and {key for key, _ in group} == set(LOADOUT_GROUP_KEYS):
        # A comma inside a predicate is an alternative list. Keep the positive
        # and negative lists separate so the complete condition fits one query.
        values = [ITEM_GROUP_VALUE.fullmatch(token) for _, value in group for token in value.split(",")]
        if (any(match is None for match in values)
                or len({match[1] for match in values}) != 1
                or values[0][1] not in allowed_units
                or len({match[2] for match in values}) != len(values)):
            raise ValueError("Invalid Explorer loadout lists on a named unit")
        return group
    keys = [ITEM_GROUP_KEY.fullmatch(key) for key, _ in group]
    values = [ITEM_GROUP_VALUE.fullmatch(value) for _, value in group]
    if (any(match is None for match in keys + values)
            or len({match[1] for match in keys}) != 1
            or {int(match[2]) for match in keys} != set(range(len(group)))
            or len({match[1] for match in values}) != 1
            or values[0][1] not in allowed_units
            or len({match[2] for match in values}) != len(group)):
        raise ValueError("Invalid Explorer item group on a named unit")
    return group


@dataclass(frozen=True)
class Cohort:
    number: int
    pbe: bool
    edition: str
    build: str
    effective_at: str
    window: dict
    launch_transition: bool = False

    @property
    def set_name(self):
        return f"TFTSet{self.number}"

    @property
    def queue(self):
        return "PBE" if self.pbe else "RANKED"

    @property
    def match_queue(self):
        return "1090" if self.pbe else "1100"

    @property
    def version(self):
        return self.window["patch"] + self.window["b_patch"]

    def lookup_url(self, locale):
        return f"https://data.metatft.com/lookups/{self.set_name}_{'pbe' if self.pbe else 'latest'}_{locale}.json"

    def verify_lookup(self, lookup, *, exact_pbe_build=False):
        metadata = lookup["_metadata"]
        release = metadata.get("release", "")
        version = re.match(r"rls-(\d+\.\d+)\.", release)
        pbe_metadata = str(metadata.get("patch", "")).lower() == "pbe"
        pbe_release = release.lower().endswith(".pbe")
        if (metadata.get("set") != self.set_name or (self.pbe and not pbe_metadata)
                or (not self.pbe and (pbe_metadata or pbe_release))
                or not version or version[1] != self.window["patch"]):
            raise ValueError("MetaTFT lookup does not match the active season and patch")
        if self.pbe and exact_pbe_build and not re.fullmatch(
            rf"rls-{re.escape(self.window['patch'])}\.\d+\.{re.escape(self.build)}\.Set{self.number}\.Shipping\.pbe",
            release,
        ):
            raise ValueError("MetaTFT PBE lookup does not match the active build")


def load_lookup(cohort, data, locale, fetch_lookup, *, exact_pbe_build=False):
    lookup = fetch_lookup(cohort.lookup_url(locale))
    try:
        cohort.verify_lookup(lookup, exact_pbe_build=exact_pbe_build)
        return lookup
    except ValueError:
        stale_pbe_alias = str(lookup.get("_metadata", {}).get("patch", "")).lower() == "pbe"
        if cohort.pbe or not stale_pbe_alias:
            raise
        file = data / "ranked-lookup" / f"{cohort.set_name}-{cohort.window['patch']}-{cohort.build}-{locale}.json"
        if not file.is_file():
            raise
        reference = json.loads(file.read_text(encoding="utf-8"))
        if reference.get("rankedReference") != {
            "set": cohort.set_name, "patch": cohort.window["patch"], "build": cohort.build, "locale": locale,
        } or not all(isinstance(reference.get(key), list) and reference[key] for key in ("units", "items", "traits")):
            raise
        return reference


def current_cohort(data):
    active = json.loads((data / "current-patch.json").read_text(encoding="utf-8-sig"))
    scope = re.fullmatch(r"s([1-9]\d*)-(pbe|live)", active.get("seasonId", ""))
    pbe = bool(scope and scope[2] == "pbe")
    patch = active.get("metaTftPatch") or {}
    version, subpatch = patch.get("patch", ""), patch.get("bPatch", None if pbe else "")
    build = active.get("build", "")
    if (not scope or not re.fullmatch(r"\d+", str(build)) or not re.fullmatch(r"\d+\.\d+", version)
            or not isinstance(subpatch, str) or not re.fullmatch("[a-z]?", subpatch)
            or (pbe and not re.search(r"\b" + re.escape(version + subpatch) + r"\b", active.get("label", "")))):
        raise ValueError("Set the verified current-patch.json season, build and MetaTFT patch before collecting")
    queues = {"PBE"} if pbe else {"RANKED", "RANKED_TFT", "1100"}
    if "queue" in active and str(active["queue"]).upper() not in queues:
        raise ValueError("current-patch.json season and queue differ")
    days = active.get("patchWindowDays", 3)
    if type(days) is not int or days < 1:
        raise ValueError("patchWindowDays must be a positive integer")
    window = {"queue": "PBE" if pbe else "1100", "patch": version, "b_patch": subpatch, "days": str(days)}
    if "tierFilter" in active:
        tiers = active["tierFilter"]
        ranks = {str(tier).strip().upper() for tier in (tiers if isinstance(tiers, list) else str(tiers).split(","))}
        if pbe or not ranks or not ranks <= RANKS:
            raise ValueError("tierFilter must contain valid ranked tiers")
        window["rank"] = ",".join(sorted(ranks))
    return Cohort(
        int(scope[1]), pbe, f"{scope[0]}-{version}", str(build), active["effectiveAt"], window,
        launch_transition=active.get("launchTransition") is True,
    )


def scoped_url(url, window):
    parts = urlsplit(url)
    filters = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in WINDOW_KEYS and k not in window]
    return urlunsplit(parts._replace(query=urlencode([*filters, *window.items()])))


def equipped_carry_id(value):
    """One holder, any star level, all three non-empty item counts in a single OR filter."""
    unit = value.partition("-")[0]
    if re.fullmatch(r"[A-Za-z0-9_]+", unit) and value == ",".join(f"{unit}-1_.*_{n}" for n in (1, 2, 3)):
        return unit
    return None


def explorer_request(url, set_name):
    pairs = parse_qsl(urlsplit(url).query, keep_blank_values=True)
    exact = ("tab", "comps") in pairs
    if ("set", set_name) not in pairs or not (exact or ("tab", "units") in pairs):
        raise ValueError(f"Unsupported season or query: {url}")
    window = {k: v for k, v in pairs if k in WINDOW_KEYS}
    if not {"queue", "patch", "b_patch", "days"} <= window.keys():
        raise ValueError(f"Missing explicit patch window: {url}")
    params = [*window.items(), ("formatnoarray", "true"), ("compact", "true"), ("permit_filter_adjustment", "false")]
    units, trait_groups = set(), []
    for key, value in pairs:
        if key in ("tab", "set") or window.get(key) == value or key.startswith("sf["):
            continue
        if key in ("trait", "level", "emblem_count", "tactician_item_count", "duplicate_unit_count"):
            params.append((key, value))
            if key == "trait":
                trait_groups.append(set(value.split(",")))
        elif key == "augment" and re.fullmatch(r"[A-Za-z0-9_]+", value) and sum(k == key for k, _ in pairs) == 1:
            params.append((key, value))
        elif key == "unit" and not exact and (holder := equipped_carry_id(value)):
            units.add(holder)
            params.append(("unit_tier_numitems_unique", value))
        elif key == "unit" and re.fullmatch(r"[A-Za-z0-9_]+-1(?:_[1-4](?:_[0-3])?|_\.\*_[0-3])?", value):
            units.add(value.rsplit("-", 1)[0])
            suffix = value.rsplit("-", 1)[1]
            if suffix == "1":
                params.append(("unit_unique", value))
            else:
                params.append(("unit_tier_numitems_unique", value if suffix.count("_") == 2 else value + "_.*"))
        else:
            raise ValueError(f"Unrecognised query parameter {key}={value}")
    params.extend(equipped_item_group(pairs, units))
    return exact, params, units, trait_groups
