from datetime import date, datetime
from email.message import Message
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "plugins/tetsu-stock/scripts"))
import line_delivery
import market_report
import market_sources


class MarketReportTests(unittest.TestCase):
    def test_html_fx_and_vix_observation_cutoffs(self):
        d = date(2026, 12, 9)
        tags = '<td data-th="標題(日期)"><span>2026/12/09</span></td><td data-th="NTD/USD"><span>33.016</span>'
        self.assertEqual(market_sources.ntd_series(tags, d), {d: 33.016})
        csv = "DATE,OPEN,HIGH,LOW,CLOSE\n12/08/2026,22,23,21,21.83\n12/09/2026,22,23,20,20.73\n"
        self.assertEqual(market_sources.vix_series(csv, date(2026, 12, 8)), {date(2026, 12, 8): 21.83})

    def test_refuses_stale_exchange_date(self):
        with self.assertRaises(ValueError):
            market_sources.dated('{"date":"20261208","stat":"ok"}', date(2026, 12, 9))
        request = market_sources.fund_url(date(2026, 12, 9))
        self.assertIn("dayDate=20261209", request)
        self.assertIn("type=day", request)

    def test_weekend_and_unconfirmed_session_skip_send(self):
        for t in (datetime(2026, 12, 12, 19, tzinfo=market_sources.TAIPEI),
                  datetime(2026, 12, 10, 19, tzinfo=market_sources.TAIPEI)):
            with patch.object(sys, "argv", ["market_report.py", "send"]), \
                 patch.object(market_report, "datetime") as dt, \
                 patch.object(market_report, "equity_history", return_value={date(2026, 12, 9): (1, 2, 3)}), \
                 patch.object(market_report, "send") as send:
                dt.now.return_value = t
                self.assertEqual(market_report.main(), 0)
                send.assert_not_called()

    def test_news_deduplicates_and_rejects_future_publication(self):
        tz = market_sources.TAIPEI
        early = datetime(2026, 12, 9, 13, tzinfo=tz)
        late = datetime(2026, 12, 9, 22, tzinfo=tz)
        candidates = [(early.date(), "  利率公布 ", "https://example.org/one", "Fed", early),
                      (early.date(), "利率公布", "https://example.org/two", "Fed", early),
                      (late.date(), "盤後尚未發布", "https://example.org/three", "Fed", late)]
        result = market_report.news_items(candidates, early.date(), early)
        self.assertEqual([item[2] for item in result], ["https://example.org/one"])

    @patch.dict(os.environ, {"LINE_CHANNEL_ACCESS_TOKEN": "fake-token", "LINE_RECIPIENT_ID": "U" + 32 * "a"})
    def test_line_retry_key_and_accepted_conflict(self):
        keys = []

        def accepted_before(request, timeout):
            keys.append(request.get_header("X-line-retry-key"))
            self.assertEqual(json.loads(request.data)["messages"][0]["text"], "日報")
            headers = Message()
            headers["X-Line-Accepted-Request-Id"] = "fake-request"
            raise HTTPError(request.full_url, 409, "duplicate", headers, None)

        for day in ("2026-12-09", "2026-12-09", "2026-12-10"):
            self.assertIn("略過", line_delivery.send("日報", f"market-report/{day}", accepted_before))
        self.assertTrue(keys[0])
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[0], keys[2])


if __name__ == "__main__":
    unittest.main()
