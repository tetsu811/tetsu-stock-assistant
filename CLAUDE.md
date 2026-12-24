# Tetsu 台股助理

Tetsu 台股課程的 Claude Code 外掛（marketplace `tetsu-market`、外掛 `tetsu-stock`）。安裝方式、指令與發布檢查見 [README.md](README.md)。

## 重要：`main` 會直接影響學員

- 學員私人 repo 的排程以 `@main` 呼叫 `.github/workflows/line-report.yml`，`main` 一變更，下一個排程時段（交易日台北 18:23／19:23／20:23）就會套用到所有學員的 LINE 推播。
- 學員本機的外掛要等 `plugins/tetsu-stock/.claude-plugin/plugin.json` 的版本調升後，才會透過更新取得新版。

## 協作規則

- 不直接 push `main`。每項改動開分支、送 PR，由 Cindy（`cindyhohua`）審核並合併。
- 分支命名：`<類型>/<卡號>-<簡述>`，例如 `feat/1-claude-md`。類型用 `feat`、`fix`、`test`、`docs`。
- PR 內文以 `Closes #<卡號>` 關聯卡片，合併後卡片自動關閉。
- 改到 `plugins/tetsu-stock/` 內學員會用到的內容時，依 README「維護者發布檢查」調升版本並更新 `CHANGELOG.md`。

## 任務管理

任務以本 repo 的 GitHub Issues 追蹤，看板在 https://github.com/users/Chuweii/projects/1 。

- **階段**用 Milestone 表示：`1. 現在可做`、`2. 待 Tetsu 回覆`、`3. 方案決定後`、`4. 上線前`。
- **類別**用 label 表示：`維運`、`測試`、`個股診斷`、`交易復盤`、`日報`、`實驗`、`LINE 互動`、`待 Tetsu 決定`。
- 卡片內文的「依賴」列出要先完成的卡；「請 Tetsu 回答」的勾選清單是等 Tetsu 回覆的問題。
- **看板狀態**：`待辦` → `進行中`（開始動手）→ `審核中`（PR 已開，等待合併）→ `完成`；等待他人回覆或外部條件時設為 `卡住`。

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

## 工作流程

每件事都依下列順序進行：

1. **先有卡**：動手前確認有對應的卡片；沒有就先開卡（格式見「任務管理」）。開始動手時把卡片移到 `進行中`。
2. **先寫測試**：依「測試驅動開發」先寫會失敗的測試。不需要寫測試的工作（例如純文件），先向使用者說明打算怎麼驗證。
3. **實作**。
4. **確認後才送出**：實作完先把本機的改動交給使用者確認。確認沒問題後，才 commit、push、開 PR，並把卡片移到 `審核中`。PR 合併後卡片移到 `完成`。

改卡片狀態可以在看板網頁拖曳，或用指令：

```sh
gh project item-list 1 --owner Chuweii --format json    # 查卡片的項目 ID
gh project field-list 1 --owner Chuweii --format json   # 查 Status 欄位 ID 與選項 ID
gh project item-edit --project-id <看板 ID> --id <項目 ID> --field-id <欄位 ID> --single-select-option-id <選項 ID>
```

看板 ID 可用 `gh project view 1 --owner Chuweii --format json --jq .id` 查詢。

## 開發

- 程式只用 Python 3 標準函式庫（需 3.9 以上），抓資料依賴系統的 `curl`。
- 測試：`python3 -m unittest discover -s tests -v`。push 改到 `plugins/tetsu-stock/`、`tests/` 或 workflow 時，CI（`course-check.yml`）會自動執行。
- 驗證外掛：`claude plugin validate .` 與 `claude plugin validate plugins/tetsu-stock`。

## 測試驅動開發（TDD）

新功能與修正一律先寫測試，再寫程式：

1. **紅燈**：依卡片的「完成條件」寫測試，執行並確認測試失敗，而且失敗原因是功能尚未實作，不是測試本身寫錯。
2. **綠燈**：寫最少的程式讓測試通過。
3. **整理**：整理程式碼，測試保持通過。

規則：

- 測試的預期值來自需求、卡片或官方資料，不照程式的實際輸出抄。
- 修 bug 時先寫一個能重現該 bug 的失敗測試，再修正。
- 單元測試不連網：外部資料用固定樣本字串，或以 `unittest.mock.patch` 替換 `market_sources.read_all`。
- 為既有程式補測試時無法先看到紅燈，改為刻意改壞程式，確認測試會失敗後再還原。
- 改壞檢查時先設 `export PYTHONDONTWRITEBYTECODE=1`：macOS 內建 Python 的 `.pyc` 快取（在 `~/Library/Caches/com.apple.python`）只以修改時間（秒）與檔案大小判斷是否過期，同一秒內的改壞與還原會讓測試跑到舊版程式。結果可疑時先刪除該處對應本 repo 的快取再重跑。
- PR 說明列出先失敗、後通過的測試。

## 不可提交

- LINE token、User ID、`.env*` 等任何憑證。
- 學員的對帳單、交易明細與截圖（`.gitignore` 已排除 `private/`、`statements/`）。
