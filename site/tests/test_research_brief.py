"""Editorial research stays separate from guide writes and from the public sample."""
from copy import deepcopy
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from research_brief import (TIERS, atomic, combine_studies, compact, copy_round_images,
                            local_only, proof, render, retain_swap_dates, review_suggestions)
from research_environment import catalogue, closest, compare_tables
from research_lineups import review_controls
from research_rounds import cycles, read_rounds


TIME = "2026-12-22T03:00:00+00:00"
PATCH = dict(label="19.2b", build="44", queue="1100", effectiveAt="2026-12-20T02:00:00Z")
SCOPE = dict(patch=PATCH["label"], build=PATCH["build"], queue=1100, asOf=TIME)


def sample():
    players = dict(**SCOPE, target=28, players=[{}], coverage=dict(tables=1), catalogAt=TIME)
    tables = dict(**SCOPE, tables=[{}], sampling=dict(selectedByPlacement=False))
    variant = dict(games=19, counts=[1, 2, 3, 4, 4, 3, 1, 1])
    tiers = [dict(key=k, variant=variant, original=None, core=None, system=None, comparisons=[],
                  coreBreakdown=[], delta=None, scope=dict(queue="1100",rank=",".join(
                      sorted(key.upper() for key,_ in TIERS[i:])))) for i,(k, _) in enumerate(TIERS)]
    row = dict(status="complete", id="a", tiers=tiers, rosterIds=list("abcdef"), originalIds=[],
               verdict="继续观察", note="")
    report = dict(**SCOPE, complete=True, scope=dict(queue="1100"), catalogAt=TIME,
                  minGames=100, results=[row], errors=[])
    return players, tables, report


def encounter(n, a, b, mid="NA1_1", both=True):
    def link(who):
        return f"https://www.metatft.com/player/na/{who}-TAG?match={mid}"

    def side(who):
        return dict(name=who, level=8, units=[dict(id="unit", position=4, stars=2, items=[])])
    row = dict(matchId=mid, at=TIME, url=link(a), round=n, a=side(a), b=side(b), hpLoss=0,
               ghost=False if both else None, result="A", damage=10)
    if both:
        row.update(reverseUrl=link(b), reverseDamage=-10, verification="paired")
    return row


def verify(*entries):
    return read_rounds(dict(**SCOPE, rounds=list(entries)), PATCH, {"unit":{}})


class BriefTest(unittest.TestCase):
    def test_no_duplicate_partial_wrong_build_or_mixed_reports(self):
        p, t, s = sample()
        self.assertEqual(len(combine_studies(PATCH, p, t, [s])["results"]), 1)
        with self.assertRaisesRegex(ValueError, "重复"):
            combine_studies(PATCH, p, t, [s, s])
        for change in (lambda r: r.update(build="wrong"), lambda r: r.update(complete=False),
                       lambda r: r.update(catalogAt="other"), lambda r: r["results"][0]["tiers"].pop(),
                       lambda r: r["results"][0]["tiers"][0]["scope"].update(rank="MASTER"),
                       lambda r: r["results"][0]["tiers"][0]["variant"].update(mean=2)):
            report = deepcopy(s)
            change(report)
            with self.assertRaises(ValueError):
                combine_studies(PATCH,p,t,[report])
        p["coverage"]["limited"] = True
        with self.assertRaisesRegex(ValueError, "限流"):
            combine_studies(PATCH,p,t,[s])

    def test_late_replay_keeps_first_swap_alert_separate_from_earlier_game(self):
        from research_players_source import millis, stamp
        start = millis(TIME)
        def at(n):
            return stamp(start + n * 1000)
        follow = dict(start=TIME, asOf=at(9))
        _, _, current = sample()
        row = current["results"][0]
        row.update(id="follow.abc", teamId="team", sectionId="guide", coreIds=["a"], level=6,
                   firstSeen=at(1), firstDetected=at(9))
        with TemporaryDirectory() as tmp:
            def prior(n, **changes):
                old = dict(row, firstSeen=at(2), firstDetected=at(n), note="older")
                data = dict(current, discoveryAt=at(n), asOf=at(n+1), results=[old])
                data.update(changes)
                atomic(Path(tmp)/str(millis(at(n)))/"report.json", compact(data))
            prior(3, complete=False)
            prior(4, build="other")
            prior(5, asOf=at(11))
            prior(6)
            prior(7)
            prior(10)
            retain_swap_dates(Path(tmp), follow, current)
        self.assertEqual((row["firstSeen"], row["firstDetected"], row["note"]), (at(1), at(6), ""))

    def test_high_rank_reversal_and_emblem_confounders(self):
        v = dict(games=1000)
        same = dict(key="hasExample", label="有纹章", variant=dict(games=985), interval=[.1,.4])
        plain = dict(key="noExample", variant=dict(games=15))
        flex = dict(key="flex", delta=.2)
        row = dict(rosterIds=["a","b"],originalIds=["a","c"],tiers=[
            dict(variant=v, comparisons=[same, plain, flex]),dict(delta=.1)])
        def check():
            return review_controls(row, "值得复核","")
        self.assertEqual(check()[0], "有转复核")
        row["rosterIds"].append("smeech")
        self.assertIn("史密奇", check()[1])
        row["rosterIds"].pop()
        flex["delta"] = -.1
        self.assertEqual(check()[0], "继续观察")
        row["tiers"][0]["comparisons"] = []
        row["tiers"][1]["delta"] = -.1
        self.assertEqual(check()[0], "继续观察")

    def test_names_remain_plain_data_and_proofs_are_separate(self):
        name = "</script><img src=x onerror=alert(1)>"
        self.assertNotIn(name, render({"name":name}))
        self.assertIn("rum_ignore=1", proof("原盘","https://tftnotes.com/guides/a?team=lv9"))
        self.assertEqual(proof("原盘","https://example.test/guides/a"),"原盘")
        with self.assertRaises(ValueError):
            local_only(Path(__file__))

    def test_suggestions_need_matching_build_topic_and_explicit_fields(self):
        batch = dict(edition="s19", build="44", studies=[dict(id="topic")],
                     leads=[dict(id="new")], history=dict(review=[dict(sectionId="old")]))
        row = dict(id="topic", title="试写", status="补充变阵", text="可换", internal="站主",
                   proof="待查", saved=TIME, extra="unrelated field")
        with TemporaryDirectory() as folder:
            path = Path(folder) / "notes.json"
            def review(*rows, key="tft-insights-s19-44"):
                atomic(path, compact(dict(key=key, entries=list(rows))))
                return review_suggestions(path, batch)
            records = review(row, dict(row,id="track.new"), dict(row,id="guide.old"), dict(row,id="unknown"))
            self.assertEqual([r["id"] for r in records], ["topic", "track.new", "guide.old"])
            self.assertNotIn("extra", records[0])
            for invalid in ([row, row], [dict(row,id="unknown")], [dict(row,status="auto")]):
                with self.assertRaises(ValueError):
                    review(*invalid)
            with self.assertRaises(ValueError):
                review(row, key="tft-insights-s19-45")

    def test_round_png_attachments_can_be_reopened_without_replacing_evidence(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            out = root / "report"
            row = dict(image="NA1_1_4-5.png", reverseImage="unavailable.png")
            source = root / row["image"]
            target = out / "逐波原图" / source.name
            signature = b"\x89PNG\r\n\x1a\n"
            source.write_bytes(signature + b"first")
            copy_round_images([row], root, out)
            self.assertNotIn("reverseImage", row)
            copy_round_images([row], root, out)
            for bad in (b"html", signature + b"second"):
                source.write_bytes(bad)
                with self.assertRaises(ValueError):
                    copy_round_images([row], root, out)
            self.assertEqual(target.read_bytes(), signature + b"first")

    def test_two_views_and_one_table_only(self):
        a,b,c = encounter("4-5","A","B"),encounter("4-6","B","C"),encounter("5-5","C","A",both=False)
        rows = verify(a,b,c)
        self.assertEqual(cycles(rows), [[0,1,2]])
        self.assertEqual([r["paired"] for r in rows],[True,True,False])
        self.assertFalse(cycles(verify(a,b,encounter("5-5","C","A","NA1_2"))))
        with self.assertRaisesRegex(ValueError,"同一玩家"):
            verify(a,encounter("4-5","C","B"))
        with self.assertRaisesRegex(ValueError,"重复"):
            verify(a,encounter("4-5","B","A"))
        for edited in [dict(a, reverseDamage=-9), dict(a, ghost=True), dict(a, damage=-10),
                       dict(a, reverseUrl=a["url"]), dict(a,image="../bad.png")]:
            with self.assertRaises(ValueError):
                verify(edited)

    def test_complete_tables_have_eight_unique_places_and_never_infer_people(self):
        season = dict(units=[dict(id=k, cost=4) for k in "abcdefgh"])
        def seat(n):
            units = [dict(id=uid, stars=2, items=["a","b"], itemIds=["a","b"]) for uid in "abcdef"]
            return dict(placement=n,level=6,tier="MASTER" if n == 1 else "DIAMOND",units=units)
        match = dict(matchId="NA1_1", ms=10, build="44", at=TIME,seats=[seat(k) for k in range(1,9)])
        bad = deepcopy(match)
        bad["matchId"] = "NA1_2"
        bad["seats"][2]["placement"] = 1
        tables = dict(tables=[match,bad,match], build="44")
        game = dict(seat(1),matchId="NA1_1",ms=10,url="https://www.metatft.com/")
        players = [dict(matches=[game])]
        env = compare_tables(tables, [], season,players)
        self.assertEqual((env["invalid"],len(env["tables"]),env["eligible"]), (2,1,1))
        e = env["exposures"][0]["seats"][0]
        self.assertEqual((e["copies"],e["peers"],e["other"]),(21,105,7))
        self.assertEqual(sum("url" in s for s in env["tables"][0]["seats"]),1)
        with self.assertRaises(ValueError):
            compare_tables(tables, [], season,players+players)
        game["units"][0]["stars"] = 1
        with self.assertRaisesRegex(ValueError,"冲突"):
            compare_tables(tables, [], season,players)

    def test_dual_carry_and_ambiguous_boards_do_not_vote_as_matched_pairs(self):
        boards = [dict(title="aa",hero=False,boards=[dict(units=list("abcdef"),carries=["a","b"])])]
        patterns = catalogue(boards, set("abcdefgh"))
        self.assertFalse(closest(set("abcdef"), {"a"}, patterns)["carriesGeared"])
        self.assertIsNone(closest(set("bcdefg"), {"b"}, patterns))
        self.assertTrue(closest(set("abcdef"), {"a","b"}, patterns)["carriesGeared"])
        self.assertIsNone(closest(set("abcdef"),{"a","b"},patterns+[("bb",*patterns[0][1:])]))
        self.assertFalse(catalogue([dict(boards[0],hero=True)], set("abcdef")))
        for flags in (dict(stage=True), dict(aligned=False)):
            hidden = dict(boards[0]["boards"][0], **flags)
            self.assertFalse(catalogue([dict(boards[0], boards=[hidden])], set("abcdef")))
