"""Offline checks for the sample requests, not a live provider availability test."""

import json
from pathlib import Path
import re
import unittest
from urllib.parse import parse_qsl, urlsplit


RFC = Path(__file__).resolve().parents[1] / "docs" / "rfcs"
CATALOG = RFC / "examples" / "stock-checkup-endpoints.json"
GUIDE = RFC / "stock-checkup-api.md"


class CheckupDocumentationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.entries = json.loads(CATALOG.read_text(encoding="utf-8"))["endpoints"]

    def test_examples_have_distinct_ids_and_public_get_urls(self):
        self.assertTrue(self.entries)
        ids = set()
        urls = set()
        for entry in self.entries:
            with self.subTest(label=entry["label"]):
                self.assertTrue(entry["id"].strip())
                self.assertNotIn(entry["id"], ids)
                ids.add(entry["id"])
                self.assertEqual(entry["method"], "GET")
                self.assertIn(entry["format"], {"CSV", "JSON"})
                url = entry["example_url"]
                self.assertNotIn(url, urls)
                urls.add(url)
                parsed = urlsplit(url)
                self.assertEqual(parsed.scheme, "https")
                self.assertTrue(parsed.hostname)
                self.assertIsNone(parsed.username)
                self.assertIsNone(parsed.password)
                for key, _ in parse_qsl(parsed.query, keep_blank_values=True):
                    self.assertNotRegex(key.lower(), r"token|key|secret|password|authorization")

    def test_guide_matches_catalog(self):
        guide = GUIDE.read_text(encoding="utf-8")
        rows = re.findall(r"^\| \[([^]]+)\]\((https://[^)]+)\) \|", guide, re.M)
        self.assertCountEqual(rows, [(e["label"], e["example_url"]) for e in self.entries])

    def test_finmind_is_only_a_third_party_example(self):
        for entry in self.entries:
            if urlsplit(entry["example_url"]).hostname == "api.finmindtrade.com":
                self.assertEqual(entry["kind"], "第三方試查")


if __name__ == "__main__":
    unittest.main()
