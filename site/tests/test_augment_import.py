import json
import runpy
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = runpy.run_path(str(ROOT / "scripts/prepare-augments.py"))
UPDATE = SCRIPT["update_results"]


class AugmentImportTest(unittest.TestCase):
    def test_live_catalog_uses_riot_membership_and_preserves_variants(self):
        from types import SimpleNamespace

        cohort = SimpleNamespace(set_name="TFTSet19", window={"patch": "19.2"}, build="123")
        meta = {"set": "TFTSet19", "release": "verified-classification"}
        reference = {"_metadata": meta, "referenceSources": {"riotStatic": "https://example.test/16.24.1/data/zh_CN/"},
                     "rankedReference": {"set": "TFTSet19", "patch": "19.2", "build": "123", "locale": "zh_cn"}}
        base = {"apiName": "DA_CritQuintessence", "name": "暴击符文", "en_name": "Crit Rune",
                "tags": [], "type": "regular", "rarity": "Silver", "rounds": ["2-1"], "desc": "获得8金币。"}
        lookup = {"_metadata": meta, "augments": [
            {"apiName": "old"}, {"apiName": "DA_KDA19_StarPower", "tags": []},
            {"apiName": "DA_19_RareCollection", "tags": [], "rounds": ["3-2"]},
            base, {**base, "name": "暴击符文+", "en_name": "Crit Rune+", "rounds": ["3-2"]}]}
        riot = {"type": "tft-augment", "version": "16.24.1", "data": {
            "DA_KDA19_StarPower": {}, "DA_19_RareCollection": {}, base["apiName"]: {"name": "暴击符文+",
                "description": "获得14金币。<rules>战斗开始时触发。</><Rules>2022【双城之战】全球总决赛</>"}}}
        build = SCRIPT["ranked_catalog"]
        rows = build(cohort, lookup, reference, riot)
        self.assertEqual([(x["id"], x["rounds"], x["effect"]) for x in rows], [
            ("DA_CritQuintessence--crit-rune", ["2-1"], "获得8金币。"),
            ("DA_CritQuintessence--crit-rune-plus", ["3-2"], "获得14金币。战斗开始时触发。")])
        with self.assertRaisesRegex(ValueError, "classification"):
            build(cohort, {**lookup, "_metadata": {**meta, "release": "next-pbe"}}, reference, riot)
        with self.assertRaisesRegex(ValueError, "Missing classification"):
            build(cohort, lookup, reference, {**riot, "data": {"new": {}}})

    def test_rounds_versions_idempotence_and_failed_refresh(self):
        with tempfile.TemporaryDirectory() as folder:
            dst = Path(folder, "archive.json")
            source = Path(folder, "input.json")
            game = Path(folder, "catalog.json")
            # This historical import checks 19.1 PBE rounds even after the site switches patches.
            crit = {"apiName": "DA_CritQuintessence", "rarity": "银色"}
            game.write_text(json.dumps({"release": "rls-19.1.0.6035832.Set19.Shipping.pbe", "rows": [
                {"id": "DA_ElectrochargeI", "apiName": "DA_ElectrochargeI", "name": "电火花",
                 "english": "Electrocharge", "rarity": "银色", "rounds": ["2-1", "3-2", "4-2"]},
                {**crit, "id": "DA_CritQuintessence--crit-rune", "name": "暴击符文", "english": "Crit Rune", "rounds": ["2-1"]},
                {**crit, "id": "DA_CritQuintessence--crit-rune-plus", "name": "暴击符文+", "english": "Crit Rune+", "rounds": ["3-2"]},
            ]}), encoding="utf8")
            history = json.loads((ROOT / "data/augment-results.json").read_text(encoding="utf8"))
            dst.write_text(json.dumps(history), encoding="utf8")
            result = {"season": 19, "realm": "pbe", "patch": "19.1", "date": "2026-11-20",
                      "source": "https://example.test/augment-choices", "scope": "test fixture"}
            base = {"id": "DA_ElectrochargeI", "games": 100, "mean": 4.4}
            rows = [base, {**base, "round": "3-2", "top4": None, "win": 0}]

            def ingest(rows, **metadata):
                source.write_text(json.dumps({**result, "rows": rows, **metadata}), encoding="utf8")
                UPDATE(dst, source, game)

            for realm, patch in [("pbe", "19.1"), ("live", "19.1"), ("pbe", "19.2")]:
                ingest(rows, realm=realm, patch=patch)
            saved = dst.read_bytes()
            ingest(rows)
            self.assertEqual(dst.read_bytes(), saved)
            data = json.loads(saved)
            self.assertEqual(data["18"], history["18"])
            self.assertTrue({"19:pbe:19.1", "19:live:19.1", "19:pbe:19.2"} <= data.keys())
            record = data["19:pbe:19.1"]["rows"][1]
            self.assertEqual((record["round"], record["win"], record["name"]), ("3-2", 0, "电火花"))
            self.assertNotIn("top4", record)
            for bad in ([], [{"id": base["id"], "grade": "S"}], [{**base, "games": 0}],
                        [base, {**base, "round": "all"}], [{**base, "mean": 10}],
                        [{**base, "id": "DA_CritQuintessence--crit-rune", "round": "3-2"}],
                        [{**base, "id": "DA_CritQuintessence--crit-rune", "name": "暴击符文+"}]):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    ingest(bad)
                self.assertEqual(dst.read_bytes(), saved)
            with self.assertRaises(ValueError):
                ingest(rows, date="2026-11-19")
            self.assertEqual(dst.read_bytes(), saved)
            ingest([{"id": "DA_CritQuintessence--crit-rune", "round": "2-1", "mean": 4.2},
                    {"apiName": "DA_CritQuintessence", "rarity": "银色", "name": "暴击符文+", "round": "3-2", "top4": 52}])
            variants = json.loads(dst.read_bytes())["19:pbe:19.1"]["rows"]
            self.assertNotEqual(variants[0]["id"], variants[1]["id"])
            ingest([{"id": "DA_CritQuintessence--crit-rune", "round": "4-2", "mean": 4.6}],
                   roundBasis="pick-order", scope="Third pick during early augment encounters")
            third_pick = json.loads(dst.read_bytes())["19:pbe:19.1"]["rows"][0]
            self.assertEqual((third_pick["round"], third_pick["mean"]), ("4-2", 4.6))


if __name__ == "__main__":
    unittest.main()
