"""Send one personal LINE push and recognize accepted retries."""

import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid5


def send(text, run_key, open_url=urlopen):
    token = os.environ.get("LINE_CHANNEL_ACCESS_TOKEN", "").strip()
    recipient = os.environ.get("LINE_RECIPIENT_ID", "").strip()
    if not token or not re.fullmatch(r"U[0-9a-fA-F]{32}", recipient):
        raise ValueError("缺少 LINE token 或個人 User ID 格式不符")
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
