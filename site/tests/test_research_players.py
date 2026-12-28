"""Offline regression cases for public ranked player research. No live name, archive or network."""

import sys
import unittest
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from research_players import compare_frequency, early_boards, match_scope, public_players, review_guide, table_export
from research_players_discovery import account, candidate, discover
from research_players_source import Source, neutral_games, paired_lp, profile_url, stamp
from research_players_stats import context, fixed, stats, tiers, worn_items
from research_recheck import compare_lead, seats_since, swap_inputs
from research_trace import mark_size, public_anchor, route_url, shortlist, verify_player

NOW = 1_798_200_000_000


def source():
    sample = Source.__new__(Source)
    sample.start = NOW - 86_400_000
    sample.now = NOW
    sample.cohort = SimpleNamespace(build="6179554", set_name="TFTSet19")
    sample.patch = "19.2"
    sample.names = {k:k.upper() for k in "abcdefg"}
    sample.cost = {"a": 3, "b": 2, "c": 1, "d": 7, "e": 5, "f": 5, "g": 5}
    sample.ids = {"DA_A": "a"}
    sample.items = {"DA_X": "X"}
    sample.traits = {}
    return sample


def game(i, place, roster="abcdefg"):
    ms = NOW - (100 - i) * 60000
    return dict(matchId=f"KR_{i}", ms=ms, at=stamp(ms), tier="MASTER", placement=place,
                level=len(roster), lp=None, url=f"fixture/{i}", duration=1200,
                units=[dict(id=k, stars=2, items=["X","X"] if k in "ad" else []) for k in roster])


class RecheckTest(unittest.TestCase):
    def test_ignore_games_already_underway_and_conflicting_seats(self):
        before, boundary, eligible, missing, duplicate, lower = [game(i,2) for i in (89,90,91,92,93,94)]
        missing.pop("duration")
        lower["tier"] = "DIAMOND"
        multiple = [{"games": [before, boundary, eligible, missing, duplicate, lower]},
                    {"games": [duplicate.copy(), game(93,4), game(101,3)]}]
        picked = seats_since(multiple, NOW - 30 * 60000, NOW)
        self.assertEqual([(m["matchId"],m["placement"]) for _,m in picked], [("KR_91",2),("KR_93",4)])

    def test_first_in_panel_repeat_and_full_board_are_independent(self):
        p = dict(name="Example#abc", region="KR")
        newcomer = dict(name="Example#abc", region="JP1")
        lead = dict(id="abc", coreIds=list("abc"), rosterIds=list("abcdefg"),
                    route=dict(players=[p], seedIds=list("abcd"), traitIds=["trait"]))
        same = dict(game(101,1), traits=["trait"])
        different = dict(game(102,8,"abcdhij"), traits=["trait"], matchId="JP1_102")
        other = game(103,3)
        rows = [(p,same), (newcomer,different), (p,other), (p,game(104,7,"abcdef"))]
        row = compare_lead(lead,rows)
        self.assertEqual((row["core"], row["route"], row["exact"]), (4,2,2))
        self.assertEqual((row["known"],row["first"],row["players"]), (1,1,2))
        self.assertEqual([(x["exact"],x["repeat"]) for x in row["evidence"]],
                         [(True,True),(False,False),(True,False)])
        self.assertEqual(row["evidence"][1]["place"],8)
        self.assertIn("?match=KR_101",row["evidence"][0]["url"])


    def test_followup_swaps_replay_same_slot_even_when_the_other_player_placed_last(self):
        owner = dict(name="New#abc", region="KR")
        lead = dict(id="abc", coreIds=list("abc"), rosterIds=list("abcdefg"),
                    route=dict(players=[], seedIds=list("abcd"), traitIds=["trait"]))
        games = [dict(game(i, 8, roster), traits=["trait"]) for i, roster in enumerate(
            ["abcdefg", "abcdefh", "abcdehi", "abcdefhh", "abcdefhi", "abcdefz"], 1)]
        games.append(dict(game(99,1,"abcdefj"), traits=[]))
        rows = compare_lead(lead, [(owner,g) for g in games])
        follow = dict(results=[rows],asOf=stamp(NOW))
        first = dict(lead, name="sample", level=7, originalIds=list("abcdefz"), sourceIds=["abc"],
                     guideUrl="original", kind="variant", sourceKind="players", sourceId="abc",
                     source=None, firstSeen=None, firstDetected=None, latestSeen=None, examples=[],
                     outIds=["z"], intoIds=["g"], starPair=[], playerEvidence=None)
        query = swap_inputs(follow,[first])
        self.assertEqual([s["rosterIds"] for s in query],[list("abcdefg"),list("abcdefh")])
        self.assertEqual(query[1]["examples"][0]["placement"],8)
        self.assertEqual(query[1]["examples"][0]["matchId"],"KR_2")
        self.assertEqual(query[0]["sourceId"],"abc")
        self.assertTrue(all(s["compareSwapStars"] for s in query))
        self.assertFalse(swap_inputs(follow,[dict(first,coreIds=["g","b"])]))
        self.assertFalse(swap_inputs(dict(follow,results=[]),[first]))


class ReverseLookupTest(unittest.TestCase):
    def test_balance_rank_pools_keep_losses_and_cache_only_anonymous_seats(self):
        s = source()
        s.cohort.match_queue = "1100"
        s.cohort.window = dict(patch="19.2", b_patch="b", queue="1100", days="30", rank="MASTER")
        route = dict(seedIds=["a"], traitIds=["jazz_1,jazz_2"])
        url, view = route_url(s, route, "MASTER")
        self.assertIn("unit_unique=DA_A-1", url)
        self.assertIn("trait=jazz_1%2Cjazz_2", view)
        def hit(i, name, rank="MASTER"):
            return dict(server="KR", set="TFTSet19", queue="1100", patch="19.2", b_patch_version="b",
                        match_id=f"KR_{i}", rank=rank, placement="8", riot_id=name,
                        traits=["jazz_2"], unit_tier_numitems=["DA_A_2_1"], __time=str(NOW-i*1000))
        pages = {"MASTER":{"data":[hit(i,"Other#KR") for i in (1,2,3)] +
                                  [hit(i,"Main#KR") for i in (4,5)] +
                                  [hit(6,"One#KR"), hit(6,"One#KR"),hit(-1,"One#KR")]},
                 "CHALLENGER":{"data":[hit(i,"Second#KR","CHALLENGER") for i in (7,8)]}}
        result = shortlist(s,route,pages,{("KR","main#kr")})
        self.assertEqual(result["repeated"],2)
        self.assertEqual([len(g) for g in result["groups"]],[2,3])
        self.assertNotIn("#KR",str(result))
        pages["MASTER"]["data"][0]["traits"]=[]
        with self.assertRaises(ValueError):
            shortlist(s,route,pages,set())

    def test_a_higher_slot_count_is_not_a_same_level_swap(self):
        for size, extra, label in [(9,["i"],"换人"), (10,["i","j"]," · 10 人"),
                                   (10,["baron-nashor"]," · 10 人")]:
            hit = dict(units=list("abcdefgh")+extra,level=9,exact=False)
            mark_size(9,hit)
            self.assertEqual((hit["size"],hit["shape"]),(size,label))

    def test_separate_the_panel_and_confirm_each_seat_by_personal_rank(self):
        s = source()
        games = [dict(game(i,place), traits=["jazz_2"] if i!=4 else [])
                 for i,place in [(1,6),(2,1),(3,7),(4,5)]]
        games[1]["tier"] = "DIAMOND"
        for g in games:
            for u in g["units"]:
                u["itemIds"] = u["items"]
        def receipt(g):
            seat = dict(g,traits=[dict(id="jazz",tier=2)])
            return dict(table=dict(region="KR", ms=g["ms"], seats=[{}]*(g["placement"]-1)+[seat]),
                        liveAt=stamp(s.start))
        p = dict(region="KR", name="Other#KR", pid=7)
        seed = dict(seed=p,info=receipt(games[2]))
        lead = dict(id="test",level=7,coreIds=["a"],rosterIds=list("abcdefg"),
                    route=dict(seedIds=["a"],traitIds=["jazz_2"],players=[]))
        ref = dict(matchId="KR_3", placement=7, ms=games[2]["ms"],pool="CHALLENGER")
        with patch("research_trace.read_anchor",return_value=seed):
            s.profile = Mock(return_value=dict(p,games=games))
            s.table = Mock(side_effect=receipt)
            self.assertIsNone(verify_player(s,lead,[ref],set(),{("KR",7)},set()))
            s.profile.assert_not_called()
            row = verify_player(s,lead,[ref],set(),set(),{"KR_3"})
            self.assertEqual((row["games"],row["hits"],row["top"],row["separate"]),(3,2,0,1))
            self.assertEqual((row["evidence"][-1]["tier"],row["evidence"][-1]["pool"]),("MASTER","CHALLENGER"))
            s.table.assert_called_once_with(games[0])
            self.assertIsNone(verify_player(s,lead,[dict(ref,placement=4)],set(),set(),set()))
            seed["info"]["table"]["seats"][-1]["traits"] = [dict(id="jazz",tier=1)]
            self.assertIsNone(verify_player(s,lead,[ref],set(),set(),set()))


class PublicSourceTest(unittest.TestCase):
    def test_holder_threshold_leaves_out_random_and_bench_items(self):
        unit = dict(items=["饮血剑", "光明版窃贼手套", "泰坦的坚决"])
        self.assertEqual(worn_items(unit), ["光明版窃贼手套"])
        self.assertEqual(len(unit["items"]), 3)
        self.assertEqual(worn_items(dict(items=["鬼索", "暴风大剑", "金铲铲冠冕"])), ["鬼索"])
        self.assertEqual(worn_items(dict(items=["鬼索", "spat"], itemIds=["DA_Guinsoo", "DA_Component_Spatula"])), ["鬼索"])
        self.assertEqual(worn_items(dict(items=["鬼索", "无尽"])), ["鬼索", "无尽"])

    def test_hidden_or_unknown_visibility_is_not_reconstructed_from_matches(self):
        s = source()
        for entry in ({"is_profile_hidden": True}, {}, None):
            result = s.normalize_profile({"summoner":entry, "matches":[{}]}, {})
            self.assertEqual(result, {"skip":"privateOrUnavailable"})

    def test_real_history_limit_precedes_tier_filter_without_backfill(self):
        s = source()
        seed = dict(region="KR", pid=123, name="Public Name#KR")
        raw = dict(summoner=dict(is_profile_hidden=False, id=123, riot_id=seed["name"], summoner_region="kr"))
        rows = [dict(queue_id=1100, tft_set="TFTSet19", patch="19.2", match_timestamp=NOW-i*60000,
                     riot_match_id=f"KR_{i}", placement=3, game_duration=900, summary=dict(level=7,
                     player_rating="DIAMOND I 72 LP" if i == 2 else "MASTER I 30 LP",
                     units=[dict(character_id="DA_A", tier=2, itemNames=["DA_X"])])) for i in range(30)]
        raw["matches"] = [*reversed(rows), rows[1], dict(rows[0], queue_id=1090, placement=1)]
        profile = s.normalize_profile(raw, seed)
        self.assertEqual(len(profile["games"]), 28)
        self.assertEqual(profile["games"][-1]["matchId"], "KR_27")
        profile.update(source="ladder", rank=1, tier="CHALLENGER")
        table = dict(ms=NOW, region="KR", seats=[{}, {}, profile["games"][0]])
        players = public_players(s, {1:profile}, {"KR_0":dict(table=table, liveAt=stamp(s.start))},
                                 {"gaps":{}, "regions":[]})
        self.assertEqual((players[0]["games"], players[0]["complete"], players[0]["tier"]), (27, False, "MASTER"))
        self.assertEqual(profile_url("KR", seed["name"], "KR_7"),
                         "https://www.metatft.com/player/kr/Public%20Name-KR?match=KR_7")
        self.assertEqual(s.normalize_profile(raw, dict(seed, pid=456)), {"skip":"identityMismatch"})
        raw["matches"].append(dict(rows[0], placement=8))
        self.assertEqual(s.normalize_profile(raw, seed), {"skip":"matchConflict"})

    def test_exact_build_complete_tables_and_anonymous_seats(self):
        s = source()
        game_ref = game(8, 8)
        people = [dict(puuid=f"anon{i}", riot_id=f"Public{i}#Test", id=i, summoner_region="kr",
                       is_profile_hidden=i==1, ranked=dict(rating_text="CHALLENGER I 10 LP",
                       queue_id=1100,tft_set_name="TFTSet19")) for i in range(1,9)]
        parts = [dict(puuid=f"anon{i}", placement=i, level=8, traits=[],
                      units=[dict(character_id="DA_A", tier=2, itemNames=["DA_X"])]) for i in range(8,0,-1)]
        patch = dict(server="KR", client_version="rls-19.2.0.6179554.Set19.Shipping.live")
        raw = dict(metadata={"match_id":"KR_8"}, info=dict(queue_id=1100, tft_game_type="standard",
                   game_datetime=game_ref["ms"], tft_set_core_name="TFTSet19", participants=parts),
                   _metatft=dict(patch="19.2",patch_resolution=patch,participant_info=people))
        data = s.normalize_table(raw, game_ref)
        self.assertEqual([p["placement"] for p in data["candidates"]], [2])
        self.assertTrue(public_anchor(s,raw,dict(game_ref,placement=1))["skip"])
        self.assertEqual(public_anchor(s,raw,game_ref)["seed"]["pid"],8)
        people[7].pop("is_profile_hidden")
        self.assertTrue(public_anchor(s,raw,game_ref)["skip"])
        table = data["table"]
        self.assertNotIn("Public",str(table))
        self.assertNotIn("puuid",str(table))
        self.assertIsNone(table["seats"][0]["tier"])
        exported, limits = table_export(s, {"KR_8":data}, [{"matches":[game_ref]}], 1)
        self.assertTrue(exported[0]["seats"][-1]["hasPlayerLink"])
        self.assertEqual(limits["linkableSeats"], 1)
        parts[1]["placement"] = 8
        with self.assertRaises(ValueError):
            s.normalize_table(raw, game_ref)
        with TemporaryDirectory() as tmp:
            s.cache, s.errors, s.offline = Path(tmp), Counter(), False
            s.request = Mock(return_value=raw)
            self.assertIsNone(s.table(game_ref, record_incomplete=True))
            marker = s.cache / "incomplete" / "KR_8.json"
            self.assertNotIn("Public", marker.read_text(encoding="utf-8"))
            s.offline = True
            s.request.return_value = None
            self.assertIsNone(s.table(game_ref, record_incomplete=True))
            s.request.assert_called_once()
            self.assertEqual(s.errors["table:missing"], 0)
            s.now += 1
            self.assertIsNone(s.table(game_ref, record_incomplete=True))
            self.assertEqual(s.errors["table:missing"], 1)
            s.now -= 1
            s.offline = False
            parts[1]["placement"] = 7
            s.request.return_value = raw
            self.assertEqual(s.table(game_ref, record_incomplete=True), s.normalize_table(raw, game_ref))
            self.assertFalse(marker.exists())
        patch["client_version"] = patch["client_version"].replace("6179554", "1111111")
        with self.assertRaises(ValueError):
            s.normalize_table(raw, game_ref)

    def test_neutral_draw_ignores_results_and_follows_no_lobby_accounts(self):
        p = {1:dict(source="ladder",games=[game(1,1),game(2,2)]),
             2:dict(source="ladder",games=[game(2,3),game(3,8)]),
             3:dict(source="lobby", games=[game(4,1)])}
        sample = lambda: [m["matchId"] for m in neutral_games(p,NOW)]
        first = sample()
        self.assertCountEqual(first, ["KR_1","KR_2","KR_3"])
        for person in p.values():
            for g in person["games"]:
                g["placement"] = 9 - g["placement"]
        self.assertEqual(sample(), first)

    @patch.dict(sys.modules, requests=Mock(RequestException=OSError))
    def test_limit_stops_all_requests(self):
        s = source()
        s.http = Mock()
        s.http.get.return_value.status_code = 429
        s.offline = s.limited = False
        s.last, s.requests, s.errors = {}, Counter(), Counter()
        with patch("builtins.print"):
            s.request("https://example.invalid", "table")
            s.request("https://example.invalid", "profile")
        self.assertTrue(s.limited)
        s.http.get.assert_called_once()


class DiscoveryTest(unittest.TestCase):
    def test_baron_costs_two_population_slots(self):
        row = game(1, 1)
        row["units"][-1]["id"] = "baron-nashor"
        self.assertFalse(fixed(row))
        self.assertEqual(len(fixed(dict(row, level=8))), 7)

    def test_rollout_boundary_and_lp_pairing(self):
        row = dict(game(8,1), rating="MASTER I 10 LP")
        self.assertEqual(match_scope(row, {}, None), "unknown")
        self.assertEqual(match_scope(row, {}, row["ms"] - 100), "prior")
        self.assertEqual(match_scope(row, {}, row["ms"] - 1_200_000), "rollout")
        changes = [dict(count=3,rating="MASTER I 10 LP",ms=row["ms"]-60000),
                   dict(count=4,rating="MASTER I 40 LP",ms=row["ms"]+60000)]
        self.assertEqual(paired_lp(row,None,changes,NOW),30)
        changes[1]["count"] = 5
        self.assertIsNone(paired_lp(row,None,changes,NOW))
        self.assertIsNone(stats([row])["netLp"])
        self.assertEqual(tiers([row])["GRANDMASTER"]["games"],0)

    def test_late_units_do_not_hide_losses_or_mislabel_adjacent_boards(self):
        s = source()
        games = [game(1,1), game(2,2), game(3,1), game(4,8,"abc"), game(5,7,"ac"), game(6,6,"bc")]
        profile = dict(name="Example",region="KR",url="profile",matches=games,games=len(games),complete=False)
        history = {}
        found, _ = discover(s,[profile],[],[],history)
        row = found[0]
        self.assertEqual(set(row["coreIds"]),set("abc"))
        self.assertEqual(row["placements"],[1,2,1,8])
        self.assertEqual(row["exact"]["games"],3)
        self.assertEqual(row["verdict"],"单人线索")
        split = row["players"][0]["context"]
        self.assertEqual(split["highCost"][0]["rate"],.75)
        self.assertEqual(split["gear"][0]["items"][0]["games"],4)
        self.assertEqual(split["near"]["placements"],[7])
        self.assertEqual(split["wide"]["placements"],[1,2,1,8,7])
        self.assertEqual(context(games,"abc",s.names,s.cost,["b"])["near"]["placements"],[6])
        s.now += 60000
        repeated, _ = discover(s,[profile],[],[],history)
        self.assertEqual(repeated[0]["firstDetected"],stamp(NOW))
        self.assertEqual(repeated[0]["afterDetection"]["games"],0)
        profile["sourceMatchId"] = "KR_2"
        self.assertEqual(account(profile,games[:4])["repeat"]["placements"],[1,8])

    def test_early_entry_requires_exact_board_level_not_a_core(self):
        games = [game(1,2), dict(game(2,1),level=8), game(3,3)]
        board = dict(sectionId="s",teamId="b",guide="guide",board="board",units=list("abcdefg"))
        result = early_boards([dict(name="X",region="KR",url="profile",matches=games)],[board],
                              {"s":{"boards":{"b":games[2]["at"]}}})
        self.assertEqual((result[0]["games"],result[0]["matchId"]), (1, "KR_1"))
        self.assertIsNone(result[0]["shortlistedAt"])
        history = {"a":{"shortlists":{"a.b.c.d.e.f.g":dict(eligible=True,addedAt=games[1]["at"])}}}
        log = {"s":{"boards":{"b":games[2]["at"]}}}
        gone = early_boards([], [board], log, history)
        self.assertEqual(gone[0]["shortlistedAt"],games[1]["at"])
        self.assertIsNone(gone[0]["url"])
        history["a"]["shortlists"]["a.b.c.d.e.f.g"]["eligible"] = False
        self.assertEqual(early_boards([], [board], log, history),[])

    def test_true_damage_alternate_sides_count_once_and_follow_up_at_the_same_threshold(self):
        from guide_stats_window import explorer_effect_levels
        from research_players_stats import matches_route, route_traits
        api = "DA_TrueDamage19"
        s = source()
        s.traits = {api: "真实伤害"}
        s.thresholds = {api: explorer_effect_levels(dict(apiName=api, effects=[
            dict(minUnits=n) for n in (3,3,5,5,5,5)]))}
        cases = [dict(traits=[f"{api}_{n}"]) for n in (2,3,5,6,4)]
        groups, labels = route_traits(s, cases)
        self.assertEqual(labels, ["5真实伤害"])
        self.assertEqual([matches_route(groups, g) for g in cases], [True]*4 + [False])
        self.assertFalse(matches_route(groups + ["jazz"], cases[0]))
        self.assertFalse(matches_route([], cases[0]))
        self.assertEqual(route_traits(s, cases[1:]+[cases[4]])[0], [])

    def test_full_board_and_trait_route_must_have_their_own_representatives(self):
        s = source()
        s.traits, s.thresholds = {"DA_Main":"离子火花"}, {"DA_Main":[3,5,7]}
        broad = [game(i, 2, "abcefg") for i in range(1,8)]
        sample = [game(8, 1), game(9, 4)]
        partial = [game(10, 2), game(11, 8, "abcdef"), game(12, 5, "abcdef")]
        for g in broad + sample + partial:
            g["traits"] = ["DA_Main_3" if 8 <= int(g["matchId"].split("_")[1]) <= 11 else "DA_Main_1"]
        sample[0]["tier"] = "GRANDMASTER"
        sample[0]["units"][0]["items"] = ["离子纹章", "离子纹章"]
        sample[0]["units"][1]["items"] = ["离子纹章"]
        players = [dict(name=k, region="KR", url=k, matches=rows, games=len(rows), complete=False)
                   for k,rows in (("Broad", broad), ("Exact", sample), ("Other", partial))]
        refs = {(i,j) for i,p in enumerate(players) for j in range(len(p["matches"]))}
        row = candidate(s, tuple("abc"), tuple("abcd"), players, refs, [], {1,2}, {})
        self.assertEqual((row["games"],row["players"][0]["name"]), (12, "Broad"))
        self.assertEqual((row["exact"]["games"],row["exactPlayers"],row["exactRepeatPlayers"]), (3,2,1))
        self.assertEqual((row["exactFirstMatchId"],row["exactLatestMatchId"]), ("KR_8","KR_10"))
        self.assertEqual([p["name"] for p in row["exactExamples"]], ["Exact","Other"])
        self.assertEqual(row["route"]["traits"], ["7离子火花"])
        self.assertEqual((row["route"]["games"],row["route"]["repeatPlayers"]), (4,2))
        self.assertEqual(row["route"]["placements"], [1,4,2,8])
        self.assertEqual(row["exactEvidence"]["emblems"], [dict(name="离子纹章",games=1)])
        self.assertEqual((row["exactEvidence"]["plainGames"],row["exactEvidence"]["gm72Games"]), (2,1))
        self.assertEqual(row["verdict"], "打法复现，样板待复玩")
        expired = candidate(s, tuple("abc"), tuple("abcd"), players, refs, [], set(), {},
                            {"rosterIds": list("abcdefh")})
        self.assertIsNone(expired)

    def test_capped_reference_is_not_a_filter_and_text_mentions_are_flagged(self):
        s = source()
        ref = dict(groups=250,rosters=["a.b.c.d.e.f.g.x"],at=stamp(NOW),url="fixture")
        s.frequency_reference = lambda level: ref if level == 8 else None
        rows = [dict(level=8,rosterIds=list("abcdefgh")),dict(level=9,rosterIds=list("abcdefghi"))]
        compare_frequency(s,rows)
        self.assertEqual([row["inFrequencyGroups"] for row in rows],[False,None])
        s.guide = lambda row: dict(url="guide",text="蔚没来可以用约里克。")
        row = dict(kind="variant",into=["约里克"],verdict="优先复核")
        review_guide(s,row)
        self.assertEqual(row["verdict"],"原文提及换入棋子")
