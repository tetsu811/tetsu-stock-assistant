from datetime import date, timedelta
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SKILL = Path(__file__).resolve().parents[1] / "plugins/tetsu-stock/skills/stock-diagnosis"
sys.path.insert(0, str(SKILL))
import diagnose  # noqa: E402

START = date(2026, 1, 1)


def bars(closes, volumes=None, start=START):
    """One bar per calendar day from start; volumes may contain None."""
    rows = []
    for i, close in enumerate(closes):
        row = {"date": (start + timedelta(days=i)).isoformat(), "close": close}
        if volumes is not None and volumes[i] is not None:
            row["volume"] = volumes[i]
        rows.append(row)
    return rows


def snapshot(closes, volumes=None, bench_closes=None, **overrides):
    stock = bars(closes, volumes)
    data = {
        "symbol": "2330",
        "market": "TWSE",
        "benchmark": "TAIEX",
        "as_of": stock[-1]["date"],
        "price_basis": "未還原收盤價",
        "sources": ["測試樣本"],
        "bars": stock,
        "benchmark_bars": bars(bench_closes if bench_closes is not None else [1000] * len(closes)),
    }
    data.update(overrides)
    return data


class TrendTests(unittest.TestCase):
    def test_above_both_averages(self):
        result = diagnose.diagnose(snapshot(list(range(1, 61))))
        self.assertEqual(result["trend"], "站上雙均線")
        self.assertEqual(result["sma_20"], 50.5)
        self.assertEqual(result["sma_60"], 30.5)

    def test_below_both_averages(self):
        result = diagnose.diagnose(snapshot(list(range(60, 0, -1))))
        self.assertEqual(result["trend"], "低於雙均線")

    def test_between_averages(self):
        # SMA20 = 147.5, SMA60 = 82.5, close 100 sits between them.
        result = diagnose.diagnose(snapshot([50] * 40 + [150] * 19 + [100]))
        self.assertEqual(result["sma_20"], 147.5)
        self.assertEqual(result["sma_60"], 82.5)
        self.assertEqual(result["trend"], "介於雙均線之間或貼近均線")

    def test_fewer_than_60_bars_is_insufficient(self):
        result = diagnose.diagnose(snapshot(list(range(1, 60))))
        self.assertEqual(result["trend"], "資料不足")
        self.assertIsNone(result["sma_60"])
        self.assertIsNotNone(result["sma_20"])

    def test_fewer_than_20_bars_has_no_averages(self):
        result = diagnose.diagnose(snapshot(list(range(1, 20))))
        self.assertIsNone(result["sma_20"])
        self.assertIsNone(result["sma_60"])


class RelativeStrengthTests(unittest.TestCase):
    def setUp(self):
        # 21 bars: stock 88 -> 100 ... 100 -> 110, benchmark 1000 ... 1050.
        self.closes = [88] + [100] * 19 + [110]
        self.benchmark = [1000] * 20 + [1050]

    def test_five_and_twenty_day_excess_return(self):
        result = diagnose.diagnose(snapshot(self.closes, bench_closes=self.benchmark))
        self.assertAlmostEqual(result["relative_pp"]["5"], 5.0)   # 110/100 vs 1050/1000
        self.assertAlmostEqual(result["relative_pp"]["20"], 20.0)  # 110/88 vs 1050/1000

    def test_missing_benchmark_start_date_is_null(self):
        data = snapshot(self.closes, bench_closes=self.benchmark)
        start = data["bars"][-6]["date"]
        data["benchmark_bars"] = [b for b in data["benchmark_bars"] if b["date"] != start]
        result = diagnose.diagnose(data)
        self.assertIsNone(result["relative_pp"]["5"])
        self.assertIsNotNone(result["relative_pp"]["20"])

    def test_missing_benchmark_cutoff_is_null(self):
        data = snapshot(self.closes, bench_closes=self.benchmark)
        data["benchmark_bars"] = data["benchmark_bars"][:-1]
        result = diagnose.diagnose(data)
        self.assertEqual(result["relative_pp"], {"5": None, "20": None})

    def test_not_comparable_returns_is_null(self):
        data = snapshot(self.closes, bench_closes=self.benchmark, comparable_returns=False)
        result = diagnose.diagnose(data)
        self.assertEqual(result["relative_pp"], {"5": None, "20": None})

    def test_short_history_is_null(self):
        result = diagnose.diagnose(snapshot([100] * 5))
        self.assertEqual(result["relative_pp"], {"5": None, "20": None})


class VolumeRatioTests(unittest.TestCase):
    def test_ratio_against_prior_twenty_bars(self):
        result = diagnose.diagnose(snapshot([100] * 21, volumes=[100] * 20 + [300]))
        self.assertEqual(result["volume_ratio_20"], 3.0)

    def test_null_when_a_prior_volume_is_missing(self):
        volumes = [100] * 20 + [300]
        volumes[5] = None
        result = diagnose.diagnose(snapshot([100] * 21, volumes=volumes))
        self.assertIsNone(result["volume_ratio_20"])

    def test_null_when_prior_average_is_zero(self):
        result = diagnose.diagnose(snapshot([100] * 21, volumes=[0] * 20 + [300]))
        self.assertIsNone(result["volume_ratio_20"])

    def test_null_with_fewer_than_twenty_prior_bars(self):
        result = diagnose.diagnose(snapshot([100] * 20, volumes=[100] * 20))
        self.assertIsNone(result["volume_ratio_20"])

    def test_null_when_today_volume_is_missing(self):
        result = diagnose.diagnose(snapshot([100] * 21, volumes=[100] * 20 + [None]))
        self.assertIsNone(result["volume_ratio_20"])


class InputValidationTests(unittest.TestCase):
    def assertRejected(self, data):
        with self.assertRaises(ValueError):
            diagnose.diagnose(data)

    def test_benchmark_must_match_market(self):
        self.assertRejected(snapshot([100] * 5, benchmark="TPEx"))
        self.assertRejected(snapshot([100] * 5, market="TPEx", benchmark="TAIEX"))
        self.assertRejected(snapshot([100] * 5, market="NYSE"))

    def test_as_of_must_have_a_stock_close(self):
        data = snapshot([100] * 5)
        data["as_of"] = (START + timedelta(days=10)).isoformat()
        self.assertRejected(data)

    def test_duplicate_dates_are_rejected(self):
        data = snapshot([100] * 5)
        data["bars"].insert(0, dict(data["bars"][0]))
        self.assertRejected(data)

    def test_non_positive_or_non_finite_close_is_rejected(self):
        for bad in (0, -1, float("nan"), float("inf")):
            with self.subTest(close=bad):
                self.assertRejected(snapshot([100] * 4 + [bad]))

    def test_negative_or_non_finite_volume_is_rejected(self):
        for bad in (-1, float("nan")):
            with self.subTest(volume=bad):
                self.assertRejected(snapshot([100] * 5, volumes=[100] * 4 + [bad]))

    def test_price_basis_and_sources_are_required(self):
        self.assertRejected(snapshot([100] * 5, price_basis=""))
        self.assertRejected(snapshot([100] * 5, sources=[]))
        self.assertRejected(snapshot([100] * 5, sources="測試樣本"))


class OutputTests(unittest.TestCase):
    def test_bars_after_as_of_are_ignored(self):
        data = snapshot(list(range(1, 61)))
        data["bars"].append({"date": (START + timedelta(days=60)).isoformat(), "close": 9999})
        result = diagnose.diagnose(data)
        self.assertEqual(result["close"], 60)
        self.assertEqual(result["trend"], "站上雙均線")

    def test_metadata_and_rules_version(self):
        version = json.loads((SKILL.parents[1] / ".claude-plugin/plugin.json").read_text(encoding="utf-8"))["version"]
        result = diagnose.diagnose(snapshot([100] * 5, market="TPEx", benchmark="TPEx"))
        self.assertEqual(result["rules_version"], version)
        self.assertEqual(result["benchmark"], "TPEx")
        self.assertEqual(result["as_of"], (START + timedelta(days=4)).isoformat())
        self.assertEqual(result["sources"], ["測試樣本"])

    def test_values_are_rounded_to_four_decimals(self):
        result = diagnose.diagnose(snapshot([1] * 19 + [2]))
        self.assertEqual(result["sma_20"], 1.05)
        result = diagnose.diagnose(snapshot([1] * 2 + [1 / 3] * 18))
        self.assertEqual(result["close"], 0.3333)


class CommandLineTests(unittest.TestCase):
    def run_cli(self, payload):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "input.json"
            path.write_text(payload, encoding="utf-8")
            return subprocess.run([sys.executable, str(SKILL / "diagnose.py"), str(path)],
                                  capture_output=True, text=True)

    def test_prints_json_result(self):
        done = self.run_cli(json.dumps(snapshot(list(range(1, 61))), ensure_ascii=False))
        self.assertEqual(done.returncode, 0)
        self.assertEqual(json.loads(done.stdout)["trend"], "站上雙均線")

    def test_reports_input_errors(self):
        done = self.run_cli(json.dumps(snapshot([100] * 5, sources=[]), ensure_ascii=False))
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("行情輸入錯誤", done.stderr)

    def test_missing_field_is_an_input_error(self):
        data = snapshot([100] * 5)
        del data["benchmark"]
        done = self.run_cli(json.dumps(data, ensure_ascii=False))
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("行情輸入錯誤", done.stderr)


if __name__ == "__main__":
    unittest.main()
