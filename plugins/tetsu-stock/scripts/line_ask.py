"""Answer a learner's LINE question about one stock inside their own GitHub Actions.

The relay forwards LINE's webhook untouched, so this program verifies it first and
then works in four steps that each get only the credentials they need:
receive (LINE secret) → analyze (none) → compose (Claude) → deliver (LINE token).
"""

import argparse
import base64
from datetime import date, datetime, timedelta
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import unicodedata

import line_delivery
import market_sources as source

HERE = Path(__file__).resolve().parent
PROMPT = HERE / "line_ask_prompt.md"
TWSE_NAMES = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"
TPEX_NAMES = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes"
# Ordinary and preferred shares, then ETFs. Warrants share company names and are left out.
STOCK = re.compile(r"[1-9]\d{3}[A-Z]?|00\d{2,4}[A-Z]?")
# A reply token lasts one minute from when the webhook arrives, which is after the event.
REPLY_WINDOW_MS = 55_000
LINE_TEXT_LIMIT = 5000
DISCLAIMER = "以上依課程規則與公開資料產生，不構成買賣建議。"
HINT_UNKNOWN = "查不到「{text}」。請傳股票代號或完整名稱，例如 2330 或 台積電。"
HINT_NOT_TEXT = "目前只能傳股票代號或名稱查詢，例如 2330 或 台積電；截圖分析還沒開放。"
HINT_NO_NAMES = "暫時無法查詢股票名稱，請改傳代號，例如 2330。"
MISSING = "資料不足或不可比"


def verify(secret, body, signature):
    if not secret or not signature:
        return False
    expected = base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest())
    return hmac.compare_digest(expected, signature.encode())


def questions(payload, recipient):
    """Messages the learner sent in a one-to-one chat; text is None for stickers or images."""
    found = []
    for event in payload.get("events") or []:
        sender = event.get("source") or {}
        if event.get("type") != "message" or sender.get("type") != "user" or sender.get("userId") != recipient:
            continue
        message = event.get("message") or {}
        found.append({
            "event_id": event["webhookEventId"],
            "reply_token": event["replyToken"],
            "timestamp": event["timestamp"],
            "text": message.get("text") if message.get("type") == "text" else None,
        })
    return found


def normalise(name):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", name or "")).replace("臺", "台").upper()


def official_names():
    twse = json.loads(source.fetch(TWSE_NAMES))
    tpex = json.loads(source.fetch(TPEX_NAMES))
    pairs = [(r["Code"], r["Name"]) for r in twse]
    pairs += [(r["SecuritiesCompanyCode"], r["CompanyName"]) for r in tpex]
    return {code.strip(): name.strip() for code, name in pairs if STOCK.fullmatch(code.strip())}


def resolve(text, load_names):
    """Return the stock code for a code or an exact official name, otherwise None."""
    wanted = normalise(text)
    if STOCK.fullmatch(wanted):
        return wanted
    if not wanted:
        return None
    codes = [code for code, name in load_names().items() if normalise(name) == wanted]
    return codes[0] if len(codes) == 1 else None


def reserve(today):
    """Pushes kept for the daily report: the weekdays left in this month, today included."""
    days, day = 0, today
    while day.month == today.month:
        days += day.weekday() < 5
        day += timedelta(days=1)
    return days


def deliver(text, question, now_ms, line, reserved):
    if now_ms - question["timestamp"] < REPLY_WINDOW_MS:
        try:
            line.reply(question["reply_token"], text)
            return "replied"
        except line_delivery.ReplyTokenInvalid:
            # The token cannot have expired yet, so another run has used it.
            return "duplicate"
        except line_delivery.DeliveryUnknown:
            return "unknown"
    left = line.remaining()
    if left is not None and left - 1 < reserved:
        return "reserved"
    line.push(text, f"line-ask/{question['event_id']}")
    return "pushed"


def problems(text, diagnosis):
    """List the diagnose.py facts that the text is missing or got wrong."""
    numbers = {float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)}
    checks = {
        "代號": re.search(rf"(?<!\d){re.escape(diagnosis['symbol'])}(?!\d)", text),
        "資料日": diagnosis["as_of"] in text,
        "收盤價": float(diagnosis["close"]) in numbers,
        "趨勢": diagnosis["trend"] in text,
        "規則版本": diagnosis["rules_version"] in text,
    }
    return [f"{name}與 diagnose.py 不符" for name, ok in checks.items() if not ok]


def fallback(diagnosis, name):
    relative = diagnosis["relative_pp"]

    def points(n):
        value = relative.get(n)
        return MISSING if value is None else f"{value:+.2f} 個百分點"

    ratio = diagnosis["volume_ratio_20"]
    sources = "、".join(s.split(" http")[0] for s in diagnosis["sources"])
    return "\n".join([
        f"{diagnosis['symbol']} {name}｜個股診斷",
        f"資料日 {diagnosis['as_of']}（{diagnosis['price_basis']}）",
        f"收盤價 {diagnosis['close']:,.2f}",
        f"趨勢：{diagnosis['trend']}",
        f"相對{diagnosis['benchmark']}：5 日 {points('5')}；20 日 {points('20')}",
        f"量比（對前 20 日均量）：{MISSING if ratio is None else f'{ratio:.2f}'}",
        f"來源：{sources}",
        f"規則版本 {diagnosis['rules_version']}",
    ])


def analysis_text(result, diagnosis, name):
    """Claude's text when it states every fact correctly, otherwise the program's own."""
    text = str((result or {}).get("result") or "").strip()
    if (result or {}).get("is_error") or not text or len(text) > 1000 or problems(text, diagnosis):
        return fallback(diagnosis, name)
    return text


def message(analysis, news):
    def size(text):
        return len(text.encode("utf-16-le")) // 2

    room = LINE_TEXT_LIMIT - size(analysis) - size(DISCLAIMER) - 6
    if size(news) > room:
        news = news[:max(room - 1, 0)] + "…"
    return "\n\n".join(part for part in (analysis, news, DISCLAIMER) if part)


def run_claude(diagnosis, name, work, run=subprocess.run):
    """Ask Claude to write the analysis from numbers only; it gets no tools and no LINE keys."""
    keep = ("PATH", "HOME", "CLAUDE_CODE_OAUTH_TOKEN", "DISABLE_AUTOUPDATER")
    env = {key: os.environ[key] for key in keep if key in os.environ}
    args = ["claude", "-p", PROMPT.read_text(encoding="utf-8"), "--model", "sonnet",
            "--output-format", "json", "--no-session-persistence", "--setting-sources", "project",
            "--strict-mcp-config", "--permission-mode", "dontAsk", "--tools", ""]
    try:
        done = run(args, input=json.dumps(dict(diagnosis, name=name), ensure_ascii=False),
                   capture_output=True, text=True, timeout=120, cwd=work, env=env)
        return json.loads(done.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        return {"is_error": True, "result": f"{type(error).__name__}: {error}"[:200]}


def failure(result):
    """Why Claude produced nothing usable, without printing the analysis itself."""
    if not result:
        return "沒有輸出"
    if not result.get("is_error"):
        return ""
    return f"{result.get('api_error') or ''} {str(result.get('result') or '')[:80]}".strip()


class Line:
    def reply(self, token, text):
        line_delivery.reply(token, text)

    def push(self, text, run_key):
        return line_delivery.send(text, run_key)

    def remaining(self):
        return line_delivery.remaining_quota()

    def start_loading(self):
        return line_delivery.start_loading(60)


def receive(body, signature, line, load_names):
    """Verify the webhook, answer non-stock messages at once, and return the stock questions."""
    if not verify(os.environ.get("LINE_CHANNEL_SECRET", ""), body, signature):
        raise ValueError("LINE 簽章不符，略過這次請求")
    found = questions(json.loads(body), os.environ.get("LINE_RECIPIENT_ID", "").strip())
    if not found:
        return []
    line.start_loading()
    names = {}

    def cached():
        if not names:
            names.update(load_names())
        return names

    stocks = []
    for question in found:
        hint = HINT_NOT_TEXT
        if question["text"] is not None:
            try:
                symbol = resolve(question["text"], cached)
                hint = None if symbol else HINT_UNKNOWN.format(text=question["text"].strip()[:20])
            except (OSError, ValueError, KeyError, subprocess.SubprocessError):
                symbol, hint = None, HINT_NO_NAMES
        if hint:
            try:
                line.reply(question["reply_token"], hint)
            except (line_delivery.ReplyTokenInvalid, line_delivery.DeliveryUnknown, ValueError):
                pass
        else:
            stocks.append(dict(question, symbol=symbol))
    return stocks


def analyze(stock, now):
    sys.path.insert(0, str(HERE.parent / "skills" / "stock-diagnosis"))
    import diagnose
    import market_report
    import stock_bars

    try:
        bars = stock_bars.fetch(stock["symbol"])
        result = {"diagnosis": diagnose.diagnose(bars), "name": bars["name"]}
    except stock_bars.FetchError as error:
        return {"error": f"查不到 {stock['symbol']} 的日線資料：{error}"}
    except (ValueError, KeyError, TypeError):
        return {"error": f"{stock['symbol']} 的資料不足，暫時無法分析。"}
    try:
        result["news"] = market_report.stock_news(stock["symbol"], now)
    except (OSError, ValueError, KeyError, TypeError):
        result["news"] = ""
    return result


def main():
    parser = argparse.ArgumentParser(description="回答學員在 LINE 傳來的個股問題")
    parser.add_argument("step", choices=("receive", "analyze", "compose", "deliver"))
    parser.add_argument("folder", type=Path, help="這次執行的暫存資料夾")
    args = parser.parse_args()
    folder = args.folder
    folder.mkdir(parents=True, exist_ok=True)
    state = folder / "questions.json"
    if args.step == "receive":
        inputs = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))["inputs"]
        stocks = receive(base64.b64decode(inputs["body"], validate=True), inputs["signature"],
                         Line(), official_names)
        state.write_text(json.dumps(stocks, ensure_ascii=False), encoding="utf-8")
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
                output.write(f"stocks={len(stocks)}\n")
        print(f"收到 {len(stocks)} 個個股問題")
        return 0
    stocks = json.loads(state.read_text(encoding="utf-8"))
    for i, stock in enumerate(stocks):
        data_file, claude_file = folder / f"{i}.json", folder / f"{i}.claude.json"
        if args.step == "analyze":
            data = analyze(stock, datetime.now(source.TAIPEI))
            data_file.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            print(f"{stock['symbol']}：{'資料不足' if 'error' in data else data['diagnosis']['as_of']}")
        elif args.step == "compose":
            data = json.loads(data_file.read_text(encoding="utf-8"))
            if "error" not in data:
                work = folder / "claude"
                work.mkdir(exist_ok=True)
                result = run_claude(data["diagnosis"], data["name"], work)
                claude_file.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
                reason = failure(result)
                print(f"{stock['symbol']}：Claude {'失敗（' + reason + '），改用程式文字' if reason else '完成'}")
        else:
            data = json.loads(data_file.read_text(encoding="utf-8"))
            if "error" in data:
                text = data["error"]
            else:
                result = json.loads(claude_file.read_text(encoding="utf-8")) if claude_file.exists() else None
                analysis = analysis_text(result, data["diagnosis"], data["name"])
                text = message(analysis, data["news"])
                if analysis != str((result or {}).get("result") or "").strip():
                    print(f"{stock['symbol']}：Claude 文字未通過檢查，改用程式文字")
            status = deliver(text, stock, int(time.time() * 1000), Line(),
                             reserve(datetime.now(source.TAIPEI).date()))
            print(f"{stock['symbol']}：{status}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError) as error:
        sys.exit(str(error))
