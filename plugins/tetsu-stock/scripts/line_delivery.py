"""Call the LINE Messaging API for one learner: push, reply, loading animation and quota."""

import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid5


def send(text, run_key, open_url=urlopen):
    token, recipient = credentials()
    body = {"to": recipient, "messages": [{"type": "text", "text": text}]}
    retry_key = uuid5(NAMESPACE_URL, f"tetsu-stock-assistant/{recipient}/{run_key}")
    request = Request(
        "https://api.line.me/v2/bot/message/push",
        data=json.dumps(body, ensure_ascii=False).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "X-Line-Retry-Key": str(retry_key),
        },
    )
    try:
        with open_url(request, timeout=20) as response:
            if response.status == 200:
                return "LINE API 已受理"
            raise ValueError(f"LINE API 回傳非預期狀態 {response.status}")
    except HTTPError as error:
        if error.code == 409 and error.headers.get("X-Line-Accepted-Request-Id"):
            return "同一則 LINE 推播已受理，本次略過"
        raise ValueError(f"LINE API HTTP {error.code}，請確認憑證、好友關係或用量") from None
    except URLError:
        raise ValueError("LINE API 連線失敗，補跑時會沿用同一組重試金鑰") from None


API = "https://api.line.me/v2/bot"


class ReplyTokenInvalid(Exception):
    """The reply token was used already or has expired."""


class DeliveryUnknown(Exception):
    """LINE did not answer, so the message may or may not have arrived."""


def credentials():
    token = os.environ.get("LINE_CHANNEL_ACCESS_TOKEN", "").strip()
    recipient = os.environ.get("LINE_RECIPIENT_ID", "").strip()
    if not token or not re.fullmatch(r"U[0-9a-fA-F]{32}", recipient):
        raise ValueError("缺少 LINE token 或個人 User ID 格式不符")
    return token, recipient


def call(path, body=None, open_url=urlopen):
    token, _ = credentials()
    headers = {"Authorization": f"Bearer {token}"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False).encode()
    with open_url(Request(f"{API}/{path}", data=data, headers=headers), timeout=20) as response:
        if response.status not in (200, 202):
            raise ValueError(f"LINE API 回傳非預期狀態 {response.status}")
        return json.loads(response.read() or b"{}") if body is None else None


def reply(reply_token, text, open_url=urlopen):
    body = {"replyToken": reply_token, "messages": [{"type": "text", "text": text}]}
    try:
        call("message/reply", body, open_url)
    except HTTPError as error:
        try:
            message = json.loads(error.read() or b"{}").get("message", "")
        except ValueError:
            message = ""
        if error.code == 400 and message == "Invalid reply token":
            raise ReplyTokenInvalid() from None
        raise ValueError(f"LINE 回覆 HTTP {error.code}：{message}") from None
    except (URLError, TimeoutError):
        raise DeliveryUnknown() from None


def start_loading(seconds=60, open_url=urlopen):
    """Show the typing dots while the learner is looking at the chat; failure is harmless."""
    _, recipient = credentials()
    try:
        call("chat/loading/start", {"chatId": recipient, "loadingSeconds": seconds}, open_url)
        return True
    except (HTTPError, URLError, TimeoutError, ValueError):
        return False


def remaining_quota(open_url=urlopen):
    """Messages that can still be pushed this month, or None when the plan has no limit."""
    quota = call("message/quota", open_url=open_url)
    if quota.get("type") != "limited":
        return None
    used = call("message/quota/consumption", open_url=open_url)["totalUsage"]
    return int(quota["value"]) - int(used)
