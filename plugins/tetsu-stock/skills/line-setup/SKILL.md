---
name: line-setup
description: 帶學員建立個人 LINE 官方帳號、確認收件者與憑證、預覽並測試台股盤後日報，以及部署每個交易日推播的排程。用於「幫我設定 LINE」或「我要每天收盤後收日報」。
disable-model-invocation: true
---

# LINE 盤後日報設定

從第一個尚未完成的階段開始，一次請學員完成一個瀏覽器操作。用 [設定與驗收指引](setup.md) 查對畫面與命令。

1. 確認 Claude Code 已安裝本外掛且版本至少 0.2.0。協助確認 GitHub 登入。使用者有私有部署 repo 時沿用，否則經使用者同意後在自己的 GitHub 名下建一個私人 repo。勿在課程 repo 或其他人的 repo 設定。
2. 指引學員在 LINE Official Account Manager 啟用 Messaging API，進 Developers Console 取得 Channel access token 和自己的 User ID，然後加自己的官方帳號為好友。課堂使用一對一主動推播，不需要 webhook。
3. 指引學員直接在 GitHub 步驟頁輸入憑證。確認兩個 Secret 名稱存在即可。切勿要求把 token 或 User ID 貼到 Claude Code，勿讀取或列印任何值。
4. 保存 [個人工作流程](learner-line-report.yml) 到學員私有 repo 的預設分支。保留共用工作流程來源，先執行 preview，確認有真實日期、台股、VIX、台幣與新聞。
5. 取得學員同意再執行 test 模式，請本人確認 LINE 手機實際收到測試訊息。上游的 API 受理狀態與實收是兩個檢查。
6. 驗收排程和測試結果，清楚列出下一個預定盤後時段及實際時區。留給學員查 Actions 執行紀錄與手動測試的位置。沒有看到手機實收時標記「等待本人確認」。
