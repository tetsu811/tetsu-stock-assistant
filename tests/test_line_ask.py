from datetime import date
from email.message import Message
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

ROOT = Path(__file__).resolve().parents[1] / "plugins/tetsu-stock"
sys.path.insert(0, str(ROOT / "scripts"))
import line_ask  # noqa: E402
import line_delivery  # noqa: E402

LEARNER = "U" + "a" * 32
STRANGER = "U" + "b" * 32
NAMES = {"2330": "台積電", "2449": "京元電子", "0050": "元大台灣50", "00631L": "元大台灣50正2", "6488": "環球晶"}
DIAGNOSIS = {
    "symbol": "2330", "market": "TWSE", "as_of": "2026-12-18", "price_basis": "未還原收盤價",
    "sources": ["證交所 個股日成交資訊 https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY"],
    "rules_version": "0.4.0", "benchmark": "TAIEX", "close": 1485.0, "sma_20": 1450.25,
    "sma_60": 1390.5, "trend": "站上雙均線", "relative_pp": {"5": 1.2345, "20": -0.5},
    "volume_ratio_20": 1.1,
}


def event(text="2330", user=LEARNER, kind="message", message_type="text", source="user", stamp=1_000_000):
    message = {"type": message_type, "id": "1"}
    if message_type == "text":
        message["text"] = text
    data = {"type": kind, "webhookEventId": f"01EVENT{stamp}", "timestamp": stamp,
            "replyToken": f"token-{stamp}", "source": {"type": source},
            "deliveryContext": {"isRedelivery": False}, "mode": "active"}
    if source == "user":
        data["source"]["userId"] = user
    else:
        data["source"]["groupId"] = "C" + "c" * 32
        data["source"]["userId"] = user
    if kind == "message":
        data["message"] = message
    return data


def http_error(code, body):
    return HTTPError("https://api.line.me", code, "error", Message(), io.BytesIO(json.dumps(body).encode()))


class SignatureTests(unittest.TestCase):
    # RFC 4231 test case 2: HMAC-SHA256(key="Jefe", data="what do ya want for nothing?").
    RFC_SIGNATURE = "W9zBRr9gdU5qBCQmCJV1x1oAPwidJzmDnexYuWTsOEM="

    def test_accepts_official_hmac_sha256_vector(self):
        self.assertTrue(line_ask.verify("Jefe", b"what do ya want for nothing?", self.RFC_SIGNATURE))

    def test_rejects_changed_body_missing_signature_or_secret(self):
        self.assertFalse(line_ask.verify("Jefe", b"what do ya want for nothing!", self.RFC_SIGNATURE))
        self.assertFalse(line_ask.verify("Jefe", b"what do ya want for nothing?", ""))
        self.assertFalse(line_ask.verify("", b"what do ya want for nothing?", self.RFC_SIGNATURE))
        self.assertFalse(line_ask.verify("Jefe", b"what do ya want for nothing?", "簽章"))


class QuestionTests(unittest.TestCase):
    def test_only_learners_own_one_to_one_messages_count(self):
        payload = {"destination": "Ubot", "events": [
            event("2330", stamp=1),
            event("2330", user=STRANGER, stamp=2),
            event("2330", source="group", stamp=3),
            event(kind="follow", stamp=4),
            event(message_type="sticker", stamp=5),
        ]}
        found = line_ask.questions(payload, LEARNER)
        self.assertEqual([q["event_id"] for q in found], ["01EVENT1", "01EVENT5"])
        self.assertEqual(found[0], {"event_id": "01EVENT1", "reply_token": "token-1", "timestamp": 1, "text": "2330"})
        self.assertIsNone(found[1]["text"])

    def test_verify_request_with_no_events_has_no_questions(self):
        self.assertEqual(line_ask.questions({"destination": "Ubot", "events": []}, LEARNER), [])


class ResolveTests(unittest.TestCase):
    def test_codes_are_used_without_loading_the_name_list(self):
        def never():
            raise AssertionError("代號不需要查名稱清單")

        self.assertEqual(line_ask.resolve("2330", never), "2330")
        self.assertEqual(line_ask.resolve(" ２３３０ ", never), "2330")
        self.assertEqual(line_ask.resolve("00631l", never), "00631L")

    def test_exact_official_name_after_normalising(self):
        self.assertEqual(line_ask.resolve("台積電", lambda: NAMES), "2330")
        self.assertEqual(line_ask.resolve("京元電子 ", lambda: NAMES), "2449")
        self.assertEqual(line_ask.resolve("元大臺灣50", lambda: NAMES), "0050")

    def test_unknown_or_partial_text_is_not_a_stock(self):
        for text in ("謝謝", "台積", "台積電 2330", "", "12345"):
            self.assertIsNone(line_ask.resolve(text, lambda: NAMES), text)


class ReserveTests(unittest.TestCase):
    def test_reserve_counts_weekdays_left_in_the_month(self):
        # 2026-12-21 is a Monday; weekdays left: 21-25 and 28-31.
        self.assertEqual(line_ask.reserve(date(2026, 12, 21)), 9)
        self.assertEqual(line_ask.reserve(date(2026, 12, 31)), 1)
        # 2027-01-30 and 31 are a Saturday and a Sunday.
        self.assertEqual(line_ask.reserve(date(2027, 1, 30)), 0)


class FakeLine:
    def __init__(self, reply=None, left=100):
        self.reply_result, self.left = reply, left
        self.replies, self.pushes = [], []

    def reply(self, token, text):
        self.replies.append((token, text))
        if self.reply_result:
            raise self.reply_result

    def push(self, text, run_key):
        self.pushes.append((text, run_key))
        return "LINE API 已受理"

    def remaining(self):
        return self.left


class DeliverTests(unittest.TestCase):
    question = {"event_id": "01EVENT", "reply_token": "token", "timestamp": 1_000_000, "text": "2330"}

    def test_replies_inside_one_minute(self):
        line = FakeLine()
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 30_000, line, reserved=9), "replied")
        self.assertEqual(line.replies, [("token", "分析")])
        self.assertEqual(line.pushes, [])

    def test_invalid_token_inside_one_minute_means_already_answered(self):
        line = FakeLine(reply=line_delivery.ReplyTokenInvalid())
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 30_000, line, reserved=9), "duplicate")
        self.assertEqual(line.pushes, [])

    def test_after_one_minute_pushes_with_event_key(self):
        line = FakeLine(left=50)
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 61_000, line, reserved=9), "pushed")
        self.assertEqual(line.replies, [])
        self.assertEqual(line.pushes, [("分析", "line-ask/01EVENT")])

    def test_push_never_eats_the_daily_report_reserve(self):
        line = FakeLine(left=9)
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 61_000, line, reserved=9), "reserved")
        self.assertEqual(line.pushes, [])
        line = FakeLine(left=10)
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 61_000, line, reserved=9), "pushed")

    def test_unlimited_plan_always_pushes(self):
        line = FakeLine(left=None)
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 61_000, line, reserved=9), "pushed")

    def test_reply_timeout_is_not_resent(self):
        line = FakeLine(reply=line_delivery.DeliveryUnknown())
        self.assertEqual(line_ask.deliver("分析", self.question, 1_000_000 + 30_000, line, reserved=9), "unknown")
        self.assertEqual(line.pushes, [])


class LineApiTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(os.environ, {"LINE_CHANNEL_ACCESS_TOKEN": "test-token", "LINE_RECIPIENT_ID": LEARNER})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_reply_request_matches_messaging_api(self):
        sent = []

        class Ok:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def open_url(request, timeout):
            sent.append(request)
            return Ok()

        line_delivery.reply("token-1", "你好", open_url)
        request = sent[0]
        self.assertEqual(request.full_url, "https://api.line.me/v2/bot/message/reply")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-token")
        self.assertEqual(json.loads(request.data), {"replyToken": "token-1", "messages": [{"type": "text", "text": "你好"}]})

    def test_reply_errors_are_classified(self):
        def invalid(request, timeout):
            raise http_error(400, {"message": "Invalid reply token"})

        def other(request, timeout):
            raise http_error(400, {"message": "The request body has 1 error(s)"})

        def offline(request, timeout):
            raise URLError("timed out")

        with self.assertRaises(line_delivery.ReplyTokenInvalid):
            line_delivery.reply("t", "x", invalid)
        with self.assertRaises(ValueError):
            line_delivery.reply("t", "x", other)
        with self.assertRaises(line_delivery.DeliveryUnknown):
            line_delivery.reply("t", "x", offline)

    def test_loading_animation_request(self):
        sent = []

        class Accepted:
            status = 202

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def open_url(request, timeout):
            sent.append(request)
            return Accepted()

        self.assertTrue(line_delivery.start_loading(60, open_url))
        self.assertEqual(sent[0].full_url, "https://api.line.me/v2/bot/chat/loading/start")
        self.assertEqual(json.loads(sent[0].data), {"chatId": LEARNER, "loadingSeconds": 60})

    def test_remaining_quota(self):
        def answers(values):
            def open_url(request, timeout):
                body = values[request.full_url.rsplit("/", 1)[-1]]

                class Response(io.BytesIO):
                    status = 200

                    def __enter__(self):
                        return self

                    def __exit__(self, *args):
                        return False

                return Response(json.dumps(body).encode())
            return open_url

        self.assertEqual(line_delivery.remaining_quota(answers(
            {"quota": {"type": "limited", "value": 200}, "consumption": {"totalUsage": 23}})), 177)
        self.assertIsNone(line_delivery.remaining_quota(answers(
            {"quota": {"type": "none"}, "consumption": {"totalUsage": 23}})))


class ComposeTests(unittest.TestCase):
    def good_text(self):
        return ("2330 台積電\n資料日 2026-12-18\n收盤價 1,485\n趨勢：站上雙均線\n"
                "5 日相對大盤 +1.23 個百分點\n規則版本 0.4.0")

    def test_claude_text_with_all_facts_is_kept(self):
        result = {"type": "result", "is_error": False, "result": self.good_text()}
        self.assertEqual(line_ask.analysis_text(result, DIAGNOSIS, "台積電"), self.good_text())

    def test_wrong_or_failed_claude_output_falls_back_to_program_text(self):
        wrong = {"is_error": False, "result": self.good_text().replace("1,485", "1,480")}
        failed = {"is_error": True, "result": "Not logged in"}
        for result in (wrong, failed, None):
            text = line_ask.analysis_text(result, DIAGNOSIS, "台積電")
            self.assertEqual(line_ask.problems(text, DIAGNOSIS), [])
            self.assertIn("台積電", text)

    def test_fallback_marks_missing_values(self):
        sparse = dict(DIAGNOSIS, trend="資料不足", relative_pp={"5": None, "20": None}, volume_ratio_20=None)
        text = line_ask.fallback(sparse, "台積電")
        self.assertIn("資料不足或不可比", text)
        self.assertEqual(line_ask.problems(text, sparse), [])

    def test_failed_claude_run_keeps_its_reason(self):
        def run(args, **kwargs):
            class Failed:
                returncode = 1
                stdout = json.dumps({"is_error": True, "api_error": "no_credential", "result": "Not logged in"})
            return Failed()

        with tempfile.TemporaryDirectory() as work:
            result = line_ask.run_claude(DIAGNOSIS, "台積電", Path(work), run)
        self.assertEqual(result["api_error"], "no_credential")
        self.assertIn("no_credential", line_ask.failure(result))

    def test_claude_runs_without_line_credentials(self):
        seen = {}

        def run(args, **kwargs):
            seen.update(kwargs)

            class Done:
                returncode = 0
                stdout = json.dumps({"is_error": False, "result": "x"})
            return Done()

        env = {"PATH": "/usr/bin", "HOME": "/home/runner", "CLAUDE_CODE_OAUTH_TOKEN": "c",
               "LINE_CHANNEL_ACCESS_TOKEN": "l", "LINE_CHANNEL_SECRET": "s", "LINE_RECIPIENT_ID": LEARNER}
        with patch.dict(os.environ, env, clear=True), tempfile.TemporaryDirectory() as work:
            line_ask.run_claude(DIAGNOSIS, "台積電", Path(work), run)
        self.assertEqual(seen["env"].get("CLAUDE_CODE_OAUTH_TOKEN"), "c")
        for key in ("LINE_CHANNEL_ACCESS_TOKEN", "LINE_CHANNEL_SECRET", "LINE_RECIPIENT_ID"):
            self.assertNotIn(key, seen["env"])
        self.assertIn("台積電", json.loads(seen["input"])["name"])

    def test_message_fits_one_line_text(self):
        news = "【2330 近期公司公告】\n" + "公告" * 3000
        text = line_ask.message("分析", news)
        self.assertLessEqual(len(text.encode("utf-16-le")) // 2, 5000)
        self.assertTrue(text.startswith("分析"))
        self.assertTrue(text.endswith("不構成買賣建議。"))


class ReceiveTests(unittest.TestCase):
    def setUp(self):
        self.calls = []

    def line(self):
        test = self

        class Line(FakeLine):
            def reply(self, token, text):
                test.calls.append(("reply", token, text))

            def start_loading(self):
                test.calls.append(("loading",))

        return Line()

    def run_receive(self, body, signature, secret="secret"):
        env = {"LINE_CHANNEL_SECRET": secret, "LINE_RECIPIENT_ID": LEARNER}
        with patch.dict(os.environ, env):
            return line_ask.receive(body, signature, self.line(), lambda: NAMES)

    def signed(self, payload, secret="secret"):
        import base64
        import hashlib
        import hmac
        body = json.dumps(payload, ensure_ascii=False).encode()
        return body, base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest()).decode()

    def test_bad_signature_calls_no_line_api(self):
        body, _ = self.signed({"destination": "Ubot", "events": [event("2330")]})
        with self.assertRaises(ValueError):
            self.run_receive(body, "forged")
        self.assertEqual(self.calls, [])

    def test_stranger_calls_no_line_api(self):
        body, signature = self.signed({"destination": "Ubot", "events": [event("2330", user=STRANGER)]})
        self.assertEqual(self.run_receive(body, signature), [])
        self.assertEqual(self.calls, [])

    def test_stocks_start_loading_and_others_get_a_hint(self):
        body, signature = self.signed({"destination": "Ubot", "events": [
            event("台積電", stamp=1), event("謝謝", stamp=2), event(message_type="image", stamp=3)]})
        stocks = self.run_receive(body, signature)
        self.assertEqual([(q["event_id"], q["symbol"]) for q in stocks], [("01EVENT1", "2330")])
        self.assertEqual(self.calls[0], ("loading",))
        hints = {token: text for kind, token, text in (c for c in self.calls if c[0] == "reply")}
        self.assertIn("謝謝", hints["token-2"])
        self.assertIn("2330", hints["token-2"])
        self.assertIn("截圖", hints["token-3"])


class ReceiveStepTests(unittest.TestCase):
    def test_reads_relay_inputs_from_the_event_file(self):
        import base64
        import hashlib
        import hmac
        body = json.dumps({"destination": "Ubot", "events": [event("京元電子", stamp=7)]}, ensure_ascii=False).encode()
        signature = base64.b64encode(hmac.new(b"secret", body, hashlib.sha256).digest()).decode()
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            event_file, output = folder / "event.json", folder / "output"
            # The learner workflow's dispatch inputs, as the Worker sends them.
            event_file.write_text(json.dumps({"inputs": {"body": base64.b64encode(body).decode(),
                                                         "signature": signature}}))
            env = {"GITHUB_EVENT_PATH": str(event_file), "GITHUB_OUTPUT": str(output),
                   "LINE_CHANNEL_SECRET": "secret", "LINE_RECIPIENT_ID": LEARNER}
            with patch.dict(os.environ, env), patch.object(line_ask, "Line", FakeLine), \
                    patch.object(line_ask, "official_names", lambda: NAMES), \
                    patch.object(FakeLine, "start_loading", lambda self: None, create=True), \
                    patch.object(sys, "argv", ["line_ask.py", "receive", str(folder / "ask")]), \
                    patch("sys.stdout", io.StringIO()):
                self.assertEqual(line_ask.main(), 0)
            stocks = json.loads((folder / "ask" / "questions.json").read_text())
            self.assertEqual([(q["event_id"], q["symbol"]) for q in stocks], [("01EVENT7", "2449")])
            self.assertEqual(output.read_text(), "stocks=1\n")


if __name__ == "__main__":
    unittest.main()
