---
name: version
description: 查目前安裝的 Tetsu 台股外掛版本。用於確認 Claude Code 外掛更新是否成功。
disable-model-invocation: true
---

# 外掛版本

1. 執行 claude plugin list --json，讀取 id 為 tetsu-stock@tetsu-market 的項目。僅回覆它的版本與啟用狀態。
2. 若尚未列出，請學員用原本安裝外掛的 Claude Code 設定重新開啟會話，再查一次。若只是更新尚未載入，提醒重新啟動 Claude Code。
