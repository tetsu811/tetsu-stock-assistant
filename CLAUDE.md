# Tetsu 台股助理

Tetsu 台股課程的 Claude Code 外掛（marketplace `tetsu-market`、外掛 `tetsu-stock`）。安裝方式、指令與發布檢查見 [README.md](README.md)。

## 重要：`main` 會直接影響學員

- 學員私人 repo 的排程以 `@main` 呼叫 `.github/workflows/line-report.yml`，`main` 一變更，下一個排程時段（交易日台北 18:23／19:23／20:23）就會套用到所有學員的 LINE 推播。
- 學員本機的外掛要等 `plugins/tetsu-stock/.claude-plugin/plugin.json` 的版本調升後，才會透過更新取得新版。

## 協作規則

- 不直接 push `main`。每項改動開分支、送 PR，由 Tetsu 合併。
- 分支命名：`<類型>/<卡號>-<簡述>`，例如 `feat/1-claude-md`。類型用 `feat`、`fix`、`test`、`docs`。
- PR 內文以 `Closes #<卡號>` 關聯卡片，合併後卡片自動關閉。
- 改到 `plugins/tetsu-stock/` 內學員會用到的內容時，依 README「維護者發布檢查」調升版本並更新 `CHANGELOG.md`。

## 任務管理

任務以本 repo 的 GitHub Issues 追蹤，看板在 https://github.com/users/Chuweii/projects/1 。

- **階段**用 Milestone 表示：`1. 現在可做`、`2. 待 Tetsu 回覆`、`3. 方案決定後`、`4. 上線前`。
- **類別**用 label 表示：`維運`、`測試`、`個股診斷`、`交易復盤`、`日報`、`實驗`、`LINE 互動`、`待 Tetsu 決定`。
- 卡片內文的「依賴」列出要先完成的卡；「請 Tetsu 回答」的勾選清單是等 Tetsu 回覆的問題。

常用指令：

```sh
gh issue list --milestone "1. 現在可做"
gh issue list --label "待 Tetsu 決定"
gh issue view <卡號>
```

開新卡時：

- 標題寫要做的事，內文分「背景」「要做」「完成條件」，有前置卡時加「依賴」。
- 加上 label 與 milestone。
- 加進看板：`gh project item-add 1 --owner Chuweii --url <issue 網址>`（需要 `gh auth refresh -h github.com -s project` 的權限）。

## 開發

- 程式只用 Python 3 標準函式庫（需 3.9 以上），抓資料依賴系統的 `curl`。
- 測試：`python3 -m unittest discover -s tests -v`。push 改到 `plugins/tetsu-stock/`、`tests/` 或 workflow 時，CI（`course-check.yml`）會自動執行。
- 驗證外掛：`claude plugin validate .` 與 `claude plugin validate plugins/tetsu-stock`。

## 不可提交

- LINE token、User ID、`.env*` 等任何憑證。
- 學員的對帳單、交易明細與截圖（`.gitignore` 已排除 `private/`、`statements/`）。
