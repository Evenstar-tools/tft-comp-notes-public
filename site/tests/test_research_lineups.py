"""Offline tests for the local-only research helper. No API calls or player fixtures."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"scripts"))
import research_lineups as study
from research_trace_levels import add_levels, level_pool, star_candidate
from guide_stats_window import Cohort
from research_lineups_source import Archive, CATALOG, Source, aggregate, contrast, measure, save, window


def fixture():
    names = {k: k.upper() for k in "abcdefghijk"}
    src = Source.__new__(Source)
    src.c = Cohort(19, False, "s19-live-19.2", "123", "2026-12-10T00:00:00Z",
                   dict(queue="1100", patch="19.2", b_patch="b", days="30", rank="CHALLENGER,DIAMOND,GRANDMASTER,MASTER"))
    src.names = names
    src.ids = {name: uid for uid, name in names.items()}
    src.api = {uid: "DA_"+name for uid, name in names.items()}
    src.traits = {uid: [] for uid in names}
    src.trait_info = {}
    src.items = {}
    src.edition = "sample"
    src.cost = {uid: 2 for uid in names}
    src.records = []
    src.archive = Mock()
    src.archive.get.return_value = dict(data={"data": [{"placement_count": [25]*8}]}, asOf="2026-12-20")
    return src


def board():
    return dict(sectionId="guide", teamId="one", guide="实测", board="七级", stage=False, units=list("abcdefg"),
                edition="sample", route=dict(slug="guide", teamSlug="lv7"), roles=[])


def player_lead(kind, roster, core, n, original=""):
    return dict(id=".".join(sorted(core)), kind=kind, name=core, coreIds=list(core), rosterIds=list(roster),
                level=len(roster), games=n+5, exact={"games": n}, playerCount=n+3, exactPlayers=n, repeatPlayers=1,
                original=list(original), guideUrl="https://tftnotes.com/guides/guide?team=lv7")


class RouteLevelsTests(unittest.TestCase):
    def test_star_probe_uses_distinct_players_on_both_sides_without_results(self):
        lead = dict(route=dict(seedIds=["a","b"]), level=9)

        def game(star, same=False, level=9):
            return dict(level=level, sameTable=same, loadout=[
                dict(id="a", stars=star, items=["无尽之刃","正义之手"]),
                dict(id="b", stars=star, items=["窃贼手套","无尽之刃","正义之手"]),
            ])

        players = [
            dict(region="KR", name="X", evidence=[game(2),game(2),game(1)]),
            dict(region="KR", name="Y", evidence=[game(1),game(2,True),game(2,level=10)]),
            dict(region="kr", name="x", evidence=[game(2)]),
        ]
        self.assertIsNone(star_candidate(lead, players))
        players[1]["evidence"].append(game(2))
        self.assertEqual(star_candidate(lead, players), ("a",1))

    def test_open_roster_and_disjoint_levels_keep_the_route_not_player_ranks(self):
        s = fixture()
        route = dict(seedIds=["a","b"], traitIds=["Jazz_2","EDM_1,EDM_2"])

        def read(url):
            params = parse_qs(urlsplit(url).query)
            self.assertEqual(params["rank"], ["CHALLENGER,GRANDMASTER,MASTER"])
            self.assertEqual(params["trait"], route["traitIds"])
            self.assertEqual(params["duplicate_unit_count"], ["0"])
            self.assertNotIn("emblem_count", params)
            self.assertNotIn("tactician_item_count", params)
            band = params.get("level",["all"])[0]
            if "unit_tier_numitems_unique" in params:
                self.assertEqual(params["level"], ["9"])
                self.assertEqual(params["unit_unique"], ["DA_B-1"])
                self.assertRegex(params["unit_tier_numitems_unique"][0], r"^DA_A-1_[12]_\.\*$")
                count = 75
            else:
                self.assertEqual(params["unit_unique"], ["DA_A-1","DA_B-1"])
                count = {"all":180, "9":150, "10":30}.get(band,0)
            return dict(asOf="2026-12-20",data=dict(data=[dict(placement_count=[count]+[0]*7)]))

        s.archive.get.side_effect = read
        result = level_pool(s,route,9,("a",1),"master","大师以上")
        self.assertTrue(result["aligned"])
        self.assertEqual([part["games"] for part in result["parts"]], [0,0,0,0,150,30])
        self.assertTrue(all(cell["mean"] is None for cell in result["stars"]))

        def drift(url):
            payload = read(url)
            if "level=" not in url:
                payload["data"]["data"][0]["placement_count"] = [179,1]+[0]*6
            return payload

        s.archive.get.side_effect = drift
        self.assertFalse(level_pool(s,route,9,None,"master","大师以上")["aligned"])

    def test_repeat_only_the_mismatched_rank_and_keep_the_second_result(self):
        at = "2026-12-19T12:00:00+08:00"
        report = dict(build="123", patch="19.2b", queue=1100, asOf=at,
                      results=[dict(id="a", kind="new", level=9, route={})])
        trace = dict(start=at, asOf=at, results=[dict(id="a",players=[])])
        reads = []
        def fetch(source, route, level, probe, key, label):
            reads.append(key)
            return dict(total=dict(asOf=at), stars=[], parts=[], aligned=key!="master")
        with TemporaryDirectory() as tmp, patch("research_trace_levels.Source",return_value=fixture()), \
                patch("research_trace_levels.level_pool",side_effect=fetch):
            add_levels(Path(tmp),"resume",report,trace)
            self.assertEqual(reads, ["diamond","master","master","grandmaster","challenger"])
            self.assertFalse(trace["results"][0]["ranked"]["tiers"][1]["aligned"])


class SourceTests(unittest.TestCase):
    def test_rank_windows_keep_patch_and_strict_subsets(self):
        s = fixture()
        pools = [window(s.c, k) for k, _ in study.TIERS]
        self.assertEqual(pools[0], s.c.window)
        for prior, current in zip(pools, pools[1:]):
            self.assertLess(set(current["rank"].split(",")), set(prior["rank"].split(",")))
            self.assertEqual(dict(prior, rank=current["rank"]), current)
        self.assertEqual(pools[-1]["rank"], "CHALLENGER")
        with self.assertRaisesRegex(ValueError, "队列|正式服"):
            study.validate_input({"results": [{}], "scope": pools[-1]}, s.c)

    def test_fixed_counts_exclude_duplicate_extra_units_and_unselected_traits(self):
        def row(roster, tier, count):
            return dict(units_traits=roster+"|"+tier, placement_count=[count]+[0]*7)
        rows = [row("a&b", "Jazz_1", 60), row("b&a", "Jazz_2", 30), row("b&a&a", "Jazz_2", 20),
                row("b&a&c", "Jazz_2", 40), row("a&b", "Jazz_3", 10)]
        self.assertEqual(aggregate({"data": rows}, {"a", "b"}), [100]+[0]*7)
        self.assertEqual(aggregate({"data": rows}, {"a", "b"}, [{"Jazz_2", "Jazz_3"}]), [40]+[0]*7)

    def test_invalid_data_never_becomes_zero(self):
        for payload in [{"data": [], "filter_adjustment": True}, {"data": None}, {"error": "failed"},
                        {"data": [{"placement_count": [1]*8, "total_games": 7}]},
                        {"data": [{"placement_count": [1]*7}]}, {"data": [{"placement_count": [False]+[0]*7}]},
                        {"data": [{"placement_count": [-1]+[0]*7}]}]:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                aggregate(payload)
        self.assertEqual(aggregate({"data": []}), [0]*8)

    def test_small_samples_keep_counts_but_suppress_estimates(self):
        sample = lambda n, rank: measure([n if i == rank else 0 for i in range(8)], "url", "time", "label")
        for n in (0, 1, 50, 99):
            s = sample(n, 1)
            self.assertEqual(s["games"], n)
            self.assertIsNone(s["mean"])
            self.assertIsNone(s["top4"])
            self.assertIsNone(contrast(sample(150, 2), s)["delta"])
        self.assertEqual(contrast(sample(100, 3), sample(100, 1))["delta"], 2)

    def test_flexible_comparison_excludes_opposite_cards_at_one_level(self):
        src = fixture()
        a = src.flex(["a", "b"], ["c"], ["d"], 8, "master", "换")
        target = parse_qs(urlsplit(src.archive.get.call_args.args[0]).query)
        self.assertEqual(target["level"], ["8"])
        self.assertEqual(target["duplicate_unit_count"], ["0"])
        self.assertEqual(target["permit_filter_adjustment"], ["false"])
        self.assertCountEqual(target["unit_unique"], ["DA_A-1", "DA_B-1", "DA_C-1", "!DA_D-1"])
        self.assertCountEqual(parse_qs(urlsplit(a["url"]).query)["unit"], target["unit_unique"])
        with self.assertRaises(ValueError):
            src.flex(["a", "c"], ["c"], ["d"], 8, "master", "换")

    def test_scoped_item_and_whole_board_star_filters_reach_api(self):
        src = fixture()
        src.items = {"测试纹章": "DA_Test_Emblem"}
        src.study(["a", "b"], "diamond", "样本", fixed=False,
                  filters=[("3_star_count", "0-3"), ("item", "!DA_Test_Emblem-1")])
        params = parse_qs(urlsplit(src.archive.get.call_args.args[0]).query)
        self.assertEqual(params["3_star_count"], ["0-3"])
        self.assertEqual(params["item_unique"], ["!DA_Test_Emblem-1"])

    @patch.dict(sys.modules, requests=Mock(RequestException=OSError))
    def test_offline_and_429_never_issue_another_request(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            save(root/"00001.json", dict(url=CATALOG, asOf=study.now(), data={"boards": []}))
            cold = Archive(root, True)
            self.assertIsNotNone(cold.get(CATALOG))
            with self.assertRaisesRegex(ValueError, "离线"):
                cold.get("https://example.org/")
            self.assertEqual(cold.calls, 0)
            live = Archive(root/"other")
            live.session = Mock()
            live.session.get.return_value.status_code = 429
            with self.assertRaisesRegex(ValueError, "429"):
                live.get(CATALOG)
            with self.assertRaisesRegex(ValueError, "限流"):
                live.get(CATALOG)
            self.assertEqual(live.session.get.call_count, 1)
            self.assertFalse(live.folder.exists())

    def test_approved_system_preserves_exclusions_and_rejects_impossible_subsets(self):
        src = fixture()
        first = src.link(["a", "b"], "diamond", fixed=False)
        without = src.link(["a", "b"], "diamond", fixed=False, stars={"b": 3})
        src.records = [dict(systemSample=True, conditions={"kind": "core", "coreRoster": ["a", "b"]},
                            sampleScope="排除三星 B", url=first, queryParts=[dict(url=first, excludeUrl=without)])]
        binding = dict(source="体系样本", url=first)
        def aggregate_response(n):
            return dict(data={"data": [{"placement_count": [n]*8}]}, asOf="2026-12-20")
        src.archive.get.side_effect = [aggregate_response(n) for n in (34, 9, 5, 6)]
        system = src.system(binding, "master")
        self.assertEqual(system["counts"], [25]*8)
        self.assertNotIn("DIAMOND", system["queryParts"][0]["excludeUrl"])
        with self.assertRaisesRegex(ValueError, "分桶"):
            src.system(binding, "master")

    def test_visible_lobby_rank_and_claimed_personal_rank_remain_distinct(self):
        src = fixture()
        sample = dict(url=src.link(["a", "b"], "master", fixed=False, filters=[("level", "7,8")]))
        game = dict(match_id="KR_42", placement=7, queue="1100", rank="MASTER", summoner_rating="DIAMOND I 20 LP",
                    patch="19.2", b_patch_version="b", level="8", unit_tier_numitems=["DA_A_1_3", "DA_B_2_0"],
                    traits=["DA_Jazz19_1"], set="TFTSet19")
        src.archive.get.return_value = dict(data={"data": [game]}, asOf="2026-12-20")
        outcome = src.low_examples(sample, "master")
        self.assertEqual(outcome["rankPools"], {"MASTER": 1})
        self.assertEqual(outcome["personalRanks"], {"DIAMOND": 1})
        self.assertEqual(outcome["bottom2Count"], 1)
        src.archive.get.return_value = dict(data={"data": [game, game]}, asOf="2026-12-20")
        with self.assertRaisesRegex(ValueError, "逐局"):
            src.low_examples(sample, "master")


class LineupTests(unittest.TestCase):
    def test_new_route_uses_explicit_level_lists_not_an_invalid_range(self):
        src = fixture()
        items = study.new_route_checks(src, dict(level=9, coreIds=["a", "b", "c"]), "grandmaster")
        levels = [parse_qs(urlsplit(item["url"]).query)["level"][0] for item in items]
        self.assertEqual(levels, ["1,2,3,4,5,6,7,8", "9", "10"])
        self.assertEqual([item["key"] for item in items], ["low", "same", "higher"])

    def test_partners_use_full_history_and_joint_coverage_without_changing_broad_core(self):
        src = fixture()
        def seat(index):
            extras = "c" + ("d" if index < 8 else "") + ("e" if 2 <= index < 10 else "")
            roster = "ab" + extras if index < 10 else "fgi"
            return dict(matchId=str(index), ms=index, tier="MASTER", level=len(roster),
                        placement=8 if index < 6 else 1, units=[{"id": uid} for uid in roster])
        games = [seat(i) for i in range(28)]
        player = dict(name="Test", region="XX", complete=True, total=28, games=10, matches=games[:10])
        lead = dict(player_lead("new", "abcdefg", "ab", 5), players=[player])
        profile = dict(player, matches=games)
        report = dict(patch="19.2b", build="123", queue="1100", asOf=study.now(), results=[lead], players=[profile])
        def pick():
            return study.pick_players(src, {}, report, {"boards": []}, 1)["results"][0]
        entry = pick()
        self.assertEqual(entry["partners"]["ids"], ["c", "d"])
        self.assertEqual(entry["partners"]["together"], 8)
        candidate, _ = study.prepare(src, entry, [])
        items = study.new_route_checks(src, candidate, "master")
        self.assertEqual([i["key"] for i in items[-4:]], ["partners", "partnersLow", "partnersSame", "partnersHigh"])
        self.assertEqual(items[-2]["units"], ["A", "B", "C", "D"])
        self.assertEqual(items[0]["units"], ["A", "B"])
        self.assertNotIn("level", parse_qs(urlsplit(items[-4]["url"]).query))
        self.assertEqual(parse_qs(urlsplit(items[-1]["url"]).query)["level"], ["8,9,10"])
        with self.assertRaisesRegex(ValueError, "复玩搭档"):
            study.prepare(src, dict(entry, partners=dict(entry["partners"], ids=["a"])), [])
        profile["complete"] = False
        self.assertNotIn("partners", pick())

    def test_one_for_one_equal_star_comparisons_are_additive_and_flag_mixed_quality(self):
        src = fixture()
        src.cost.update(a=4, b=4)
        item, route = study.prepare(src, dict(original=list("abcdefg"), roster=list("abcdefh"),
                                    core=list("abc"), compareSwapStars=True, sourceKind="players"), [board()])
        def sample(units, key, title, **kw):
            stars = kw.get("stars", {})
            counts = [0]*8
            place = (5 if "g" in units else 4) if not stars else (
                (7 if "g" in units else 6) if 1 in stars.values() else (4 if "g" in units else 3))
            counts[place-1] = 250 if stars else 500
            return measure(counts, "", "", title)
        src.study = Mock(side_effect=sample)
        src.system = Mock(return_value=None)
        row = study.tier_result(src, item, route, "diamond", "钻石以上")
        self.assertEqual(row["variant"]["games"], 500)
        self.assertEqual(row["core"]["games"], 500)
        self.assertEqual([call.kwargs["stars"] for call in src.study.call_args_list if "stars" in call.kwargs],
                         [dict(a=2, b=2, **{card: star}) for star in (1, 2) for card in ("h", "g")])
        self.assertTrue(study.decide(dict(item, tiers=[row]))["holdForTwo"])
        between = dict(row, key="master", interval=[-.05, .12], delta=.04)
        weak = study.decide(dict(item, tiers=[row, between]))
        self.assertEqual(weak["verdict"], "继续观察")
        self.assertIn("大师以上", weak["note"])
        self.assertTrue(study.decide(dict(item, tiers=[row, dict(between, interval=[.01,.07])]))["holdForTwo"])
        study.study_at(row, "slot2")["delta"] = -.2
        self.assertEqual(study.decide(dict(item, tiers=[row]))["verdict"], "继续观察")

    def test_registered_tier_cannot_override_the_actual_members(self):
        src = fixture()
        participants = [dict(placement=i) for i in range(1, 9)]
        participants[0].update(level=8, units=[dict(character_id=src.api[k]) for k in "abcdefgh"],
                               traits=[dict(name="DA_Test", num_units=5, tier_current=2)])
        data = dict(metadata=dict(match_id="KR_1"),
                    info=dict(tft_set_core_name="TFTSet19", queue_id=1100, participants=participants))
        src.archive.get.return_value = dict(data=data)
        row = dict(level=8, rosterIds=list("abcdefgh"),
                   examples=[dict(rawUrl="https://matches3.metatft.com/KR_1.json", matchId="KR_1", placement=1)])
        controls = dict(name="测试", api="DA_Test", tiers=["DA_Test_3"], threshold=5)
        self.assertEqual(study.verify_trait(src, row, controls)[0]["tier"], "DA_Test_2")
        controls["tiers"].append("DA_Test_2")
        self.assertEqual(study.verify_trait(src, row, controls), [])

    def test_live_board_change_and_wrong_level_are_not_benchmarks(self):
        s = fixture()
        entry = dict(roster=list("abcdefh"), original=list("abcdefg"), core=["A", "B"], guide="实测")
        candidate, _ = study.prepare(s, entry, [board()])
        self.assertEqual(candidate["outIds"], ["g"])
        self.assertEqual(candidate["intoIds"], ["h"])
        self.assertEqual(candidate["coreIds"], ["a", "b"])
        for bad in (dict(level=8), dict(original=list("abcdefi")), dict(out=["a"]), dict(roster=list("abcdeff"))):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                study.prepare(s, dict(entry, **bad), [board()])

    def test_high_source_is_independent_and_new_never_borrows_nearest_system(self):
        src = fixture()
        row = player_lead("new", "abchijk", "ahi", 3, "abcdefg")
        report = dict(patch="19.2b", build="123", queue="1100", asOf=study.now(), results=[row])
        picked = study.pick_players(src, {}, report, {"boards": [board()]}, 1)
        item, route = study.prepare(src, picked["results"][0], [board()])
        self.assertEqual(item["sourceId"], row["id"])
        self.assertEqual(item["original"], [])
        self.assertIsNone(item["guide"])
        self.assertFalse(route)
        self.assertIsNone(src.system(route, "diamond"))

    def test_merge_keeps_existing_id_and_prioritizes_low_volume_route(self):
        src = fixture()
        prior = dict(results=[dict(id="keep", roster=list("abcdefh"), original=list("abcdefg"))])
        first = player_lead("variant", "habcdef", "abh", 55, "gabcdef")
        pinned = player_lead("new", "hibacjk", "hij", 1)
        other = player_lead("new", "hdeabjk", "hde", 15)
        listed = player_lead("variant", "abcdefg", "acd", 100, "abcdefh")
        report = dict(patch="19.2b", build="123", queue="1100", asOf=study.now(),
                      results=[first, pinned, other, listed])
        picked = study.pick_players(src, prior, report, {"boards": [board()]}, 1, [pinned["id"]])
        self.assertEqual(picked["playerSelection"]["linked"], 1)
        old, new = picked["results"]
        self.assertEqual(old["id"], "keep")
        self.assertEqual(old["sourceIds"], [first["id"]])
        self.assertEqual(new["sourceId"], pinned["id"])
        self.assertNotIn("sourceId", prior["results"][0])
        with self.assertRaisesRegex(ValueError, "版本"):
            study.pick_players(src, {}, dict(report, patch="19.2a"), {"boards": []}, 2)

    def test_bad_candidate_is_isolated_without_hiding_another_result(self):
        src = fixture()
        src.archive = Mock(stop=False, folder=Path("batch"), used={"catalog"}, cache={"catalog": dict(asOf=study.now())})
        catalog = dict(boards=[board()], build="123", seasonId="sample", publishedAt=study.now())
        src.archive.get.return_value = dict(data=catalog)
        entries = {"results": [dict(roster=list("aabbcc")), dict(roster=list("abcdeh"))]}
        routes = dict(seasonId="sample", links={"one": dict(sectionId="guide", units=list("abcdefg"))})
        empty = dict(games=0, mean=None, counts=[0]*8)
        src.study = Mock(return_value=empty)
        result = study.run(src, entries, routes)
        self.assertFalse(result["complete"])
        self.assertEqual(result["errors"][0]["index"], 0)
        self.assertEqual(len(result["results"]), 1)


if __name__ == "__main__":
    unittest.main()
