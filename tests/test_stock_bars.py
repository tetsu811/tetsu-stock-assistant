from datetime import date, timedelta
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "plugins/tetsu-stock"
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "skills/stock-diagnosis"))
import diagnose  # noqa: E402
import market_sources  # noqa: E402
import stock_bars  # noqa: E402

TWSE_MONTH = json.dumps({
    "stat": "OK", "date": "20260901", "title": "115年09月 2330 台積電           各日成交資訊",
    "fields": ["日期", "成交股數", "成交金額", "開盤價", "最高價", "最低價", "收盤價", "漲跌價差", "成交筆數", "註記"],
    "data": [
        ["115/09/15", "15,215,752", "1", "1", "1", "1", "2,385.00", "+5.00", "1", ""],
        ["115/09/16", "20,919,285", "1", "1", "1", "1", "2,380.00", "X0.00", "1", ""],
        ["115/09/17", "0", "0", "--", "--", "--", "--", " 0.00", "0", ""],
    ],
}, ensure_ascii=False)
TWSE_MISSING = json.dumps({"stat": "很抱歉，沒有符合條件的資料!", "total": 0}, ensure_ascii=False)
TPEX_MONTH = json.dumps({
    "stat": "ok", "name": "環球晶", "code": "6488",
    "tables": [{"fields": ["日 期", "成交張數", "成交仟元", "開盤", "最高", "最低", "收盤", "漲跌", "筆數"],
                "data": [["115/10/01", "46", "2,764", "60.60", "60.70", "59.90", "60.40", "除息", "98"],
                         ["115/10/02", "10,402", "1", "1", "1", "1", "61.00", "-0.60", "1"]]}],
}, ensure_ascii=False)
TPEX_EMPTY = json.dumps({"stat": "ok", "tables": [{"fields": ["日 期"], "data": []}]}, ensure_ascii=False)
TPEX_INDEX = json.dumps({"tables": [{"fields": ["日期", "開市", "最高", "最低", "收市", "漲/跌"],
                                     "data": [["2026/11/02", "368.22", "373.28", "362.18", "369.24", "-1.02"]]}]},
                        ensure_ascii=False)


class ParserTests(unittest.TestCase):
    def test_twse_bars_parse_dates_numbers_and_ex_rights(self):
        name, bars = market_sources.twse_stock_bars(TWSE_MONTH)
        self.assertEqual(name, "台積電")
        self.assertEqual(bars[date(2026, 9, 15)], (2385.0, 15215752.0, False))
        self.assertTrue(bars[date(2026, 9, 16)][2])
        self.assertNotIn(date(2026, 9, 17), bars)  # no trade, no close: skipped, not filled

    def test_twse_unknown_symbol_is_none(self):
        self.assertIsNone(market_sources.twse_stock_bars(TWSE_MISSING))

    def test_tpex_bars_convert_lots_to_shares(self):
        name, bars = market_sources.tpex_stock_bars(TPEX_MONTH)
        self.assertEqual(name, "環球晶")
        self.assertEqual(bars[date(2026, 10, 1)], (60.4, 46000.0, True))
        self.assertEqual(bars[date(2026, 10, 2)], (61.0, 10402000.0, False))

    def test_tpex_without_rows_is_none(self):
        self.assertIsNone(market_sources.tpex_stock_bars(TPEX_EMPTY))

    def test_tpex_index_history(self):
        self.assertEqual(market_sources.tpex_index_history(TPEX_INDEX), {date(2026, 11, 2): 369.24})

    def test_urls_query_the_first_of_month(self):
        self.assertIn("date=20261101&stockNo=2330", market_sources.stock_day_url("2330", date(2026, 11, 1)))
        self.assertIn("code=6488&date=2026%2F11%2F01", market_sources.tpex_stock_url("6488", date(2026, 11, 1)))
        self.assertIn("date=2026%2F11%2F01", market_sources.tpex_index_url(date(2026, 11, 1)))

    def test_monthly_urls_default_is_unchanged(self):
        urls = market_sources.monthly_urls(date(2026, 12, 9))
        self.assertEqual(len(urls), 3)
        self.assertIn("date=20261130", urls["tw1"])
        self.assertEqual(len(market_sources.monthly_urls(date(2026, 12, 9), 4)), 4)

    def test_recent_months_crosses_year_end(self):
        self.assertEqual(market_sources.recent_months(date(2026, 2, 10), 3),
                         [date(2026, 2, 10), date(2026, 1, 31), date(2025, 12, 31)])


def sessions(count, end=date(2026, 12, 11)):
    """The last count weekdays up to end."""
    days, day = [], end
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day)
        day -= timedelta(days=1)
    return sorted(days)


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.days = sessions(70)
        self.bars = {d: (100.0 + i, 1000.0, False) for i, d in enumerate(self.days)}
        self.benchmark = {d: 1000.0 + i for i, d in enumerate(self.days)}

    def build(self, requested=None, explicit=False, bars=None, benchmark=None):
        return stock_bars.build("2330", "TWSE", "台積電", bars or self.bars,
                                self.benchmark if benchmark is None else benchmark,
                                requested or self.days[-1], explicit)

    def test_output_is_valid_diagnose_input(self):
        payload = self.build()
        self.assertEqual(payload["as_of"], self.days[-1].isoformat())
        self.assertEqual(len(payload["bars"]), 70)
        self.assertTrue(payload["comparable_returns"])
        result = diagnose.diagnose(payload)
        self.assertEqual(result["trend"], "站上雙均線")
        self.assertIsNotNone(result["relative_pp"]["20"])
        self.assertEqual(result["volume_ratio_20"], 1.0)

    def test_default_as_of_waits_for_the_benchmark(self):
        benchmark = {d: v for d, v in self.benchmark.items() if d != self.days[-1]}
        payload = self.build(benchmark=benchmark)
        self.assertEqual(payload["as_of"], self.days[-2].isoformat())
        self.assertEqual(payload["bars"][-1]["date"], self.days[-2].isoformat())

    def test_explicit_date_must_have_a_close(self):
        payload = self.build(requested=self.days[-10], explicit=True)
        self.assertEqual(payload["as_of"], self.days[-10].isoformat())
        with self.assertRaises(stock_bars.FetchError):
            self.build(requested=self.days[-1] + timedelta(days=1), explicit=True)

    def test_both_series_end_at_as_of(self):
        payload = self.build(requested=self.days[-10], explicit=True)
        as_of = self.days[-10].isoformat()
        self.assertEqual(payload["bars"][-1]["date"], as_of)
        self.assertEqual(payload["benchmark_bars"][-1]["date"], as_of)

    def test_ex_rights_inside_window_is_not_comparable(self):
        bars = dict(self.bars)
        bars[self.days[-20]] = (bars[self.days[-20]][0], 1000.0, True)
        payload = self.build(bars=bars)
        self.assertFalse(payload["comparable_returns"])
        self.assertEqual(payload["ex_rights_dates"], [self.days[-20].isoformat()])
        self.assertEqual(diagnose.diagnose(payload)["relative_pp"], {"5": None, "20": None})

    def test_ex_rights_outside_window_stays_comparable(self):
        bars = dict(self.bars)
        bars[self.days[-21]] = (bars[self.days[-21]][0], 1000.0, True)
        self.assertTrue(self.build(bars=bars)["comparable_returns"])

    def test_missing_volume_is_omitted(self):
        bars = dict(self.bars)
        bars[self.days[0]] = (100.0, None, False)
        self.assertNotIn("volume", self.build(bars=bars)["bars"][0])

    def test_no_bars_is_an_error(self):
        with self.assertRaises(stock_bars.FetchError):
            stock_bars.build("2330", "TWSE", "", {}, self.benchmark, self.days[-1], False)


class FetchTests(unittest.TestCase):
    def fake_read_all(self, responses):
        def read_all(urls):
            return {key: next((text for marker, text in responses if marker in url), None)
                    for key, url in urls.items()}
        return read_all

    def test_falls_back_to_tpex_for_otc_symbols(self):
        responses = [("STOCK_DAY", TWSE_MISSING), ("tradingStock", TPEX_MONTH),
                     ("indexInfo/inx", json.dumps({"tables": [{"fields": ["日期", "收市"],
                                                               "data": [["2026/10/02", "300.00"]]}]}))]
        with patch.object(market_sources, "read_all", self.fake_read_all(responses)):
            payload = stock_bars.fetch("6488", today=date(2026, 10, 5))
        self.assertEqual(payload["market"], "TPEx")
        self.assertEqual(payload["benchmark"], "TPEx")
        self.assertEqual(payload["as_of"], "2026-10-02")
        self.assertEqual(payload["bars"][0]["volume"], 46000.0)

    def test_unknown_symbol_in_both_markets(self):
        responses = [("STOCK_DAY", TWSE_MISSING), ("tradingStock", TPEX_EMPTY)]
        with patch.object(market_sources, "read_all", self.fake_read_all(responses)):
            with self.assertRaises(stock_bars.FetchError):
                stock_bars.fetch("9999", today=date(2026, 10, 5))

    def test_connection_failure_is_reported(self):
        with patch.object(market_sources, "read_all", self.fake_read_all([])):
            with self.assertRaises(stock_bars.FetchError):
                stock_bars.fetch("2330", today=date(2026, 10, 5))

    def test_future_date_is_rejected(self):
        with self.assertRaises(stock_bars.FetchError):
            stock_bars.fetch("2330", day=date(2026, 10, 6), today=date(2026, 10, 5))


if __name__ == "__main__":
    unittest.main()
