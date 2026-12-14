from datetime import date
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
RFC = ROOT / "docs/rfcs"
EXAMPLE = RFC / "examples/watch-campaigns.example.json"
SCHEMA = RFC / "schemas/watch-campaigns.schema.json"


class WatchCampaignContractTests(unittest.TestCase):
    def setUp(self):
        self.example = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        self.schema = json.loads(SCHEMA.read_text(encoding="utf-8"))

    def test_example_and_schema_are_json_objects(self):
        self.assertEqual(self.example["schema_version"], 1)
        self.assertEqual(self.example["timezone"], "Asia/Taipei")
        self.assertEqual(self.schema["$schema"], "https://json-schema.org/draft/2020-12/schema")

    def test_campaign_ids_dates_and_priorities_are_valid(self):
        seen = set()
        for campaign in self.example["campaigns"]:
            self.assertRegex(campaign["id"], r"^[a-z0-9][a-z0-9-]{2,63}$")
            self.assertNotIn(campaign["id"], seen)
            seen.add(campaign["id"])
            self.assertLessEqual(date.fromisoformat(campaign["start_date"]),
                                 date.fromisoformat(campaign["end_date"]))
            self.assertGreaterEqual(campaign["priority"], 0)
            self.assertLessEqual(campaign["priority"], 1000)
            self.assertEqual(campaign["report"], "market-close")

    def test_signal_values_match_schema_enums(self):
        defs = self.schema["$defs"]["signal"]["properties"]
        allowed = {key: set(defs[key]["enum"])
                   for key in ("foreign_txf_state", "gold_trend", "status")}
        for campaign in self.example["campaigns"]:
            for signal in campaign["signals"]:
                for key, values in allowed.items():
                    self.assertIn(signal[key], values)
                self.assertTrue(signal["interpretation"].strip())

    def test_rfc_user_story_ids_are_unique(self):
        text = (RFC / "ai-market-line-and-stock-image-analysis.md").read_text(encoding="utf-8")
        ids = re.findall(r"\[(1-\d+-\d+)\]", text)
        self.assertGreaterEqual(len(ids), 12)
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
