# LINE＋Gemini 試作

在 LINE 傳「2330」，由 Cloudflare Worker 呼叫 Gemini 寫白話報告，再回覆到 LINE。這是驗證用的試作，不隨課程外掛發布。

- 只有 2330 和 2317 兩檔，數字是虛構的示範資料（`demo-stocks.js`）。
- 傳庫存截圖會列出讀到的股票，還不會分析。**只能用 `fake-screenshots/` 裡的假截圖**：Gemini 免費版的內容可能有真人審閱，不要傳真實的持股、成本或損益。

## 要驗證的事

| 問題 | 怎麼看 |
| --- | --- |
| 中文報告能不能接受 | 執行下方第 1 步，讀輸出 |
| 能否在 1 分鐘內回覆 | Worker 記錄裡的 `since_message_ms` |
| 免費版每次 10 ms 的 CPU 夠不夠 | Cloudflare 後台該 Worker 的 CPU time |

## 1. 只試 Gemini

需要 Node.js 22.19 以上。

1. 到 [Google AI Studio](https://aistudio.google.com/) 建立 API key，專案不綁定帳單。
2. 執行 `cp .dev.vars.example .dev.vars`，用編輯器把 key 填進 `.dev.vars`。這個檔案不會進 git。
3. 執行 `npm run try -- 2330`，再試資料不足的 `npm run try -- 2317`。

再執行 `npm run try-screenshots`，會讀三張假截圖並逐欄比對 `expected.json`。

`npm run try` 最後一行的 `ai` 是 `ok` 表示 AI 文字通過檢查；其他內容是改用程式文字的原因。

## 2. 接上 LINE

需要 Cloudflare 帳號，以及已開啟 Messaging API 的 LINE 官方帳號。建議用測試帳號，因為設定 Webhook 會取代原本的網址。

1. `npx wrangler login`
2. `npx wrangler deploy`，記下輸出的 `workers.dev` 網址。
3. 逐一執行下列指令，照提示貼上憑證：

   ```sh
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put LINE_CHANNEL_SECRET
   npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
   npx wrangler secret put LINE_USER_ID
   ```

   `LINE_USER_ID` 是 LINE Developers 後台 Basic settings 的「Your user ID」，Worker 只回應這個人。
4. 在 LINE Developers 後台把 Webhook URL 設成第 2 步的網址，按 Verify，開啟 Use webhook，並關閉自動回應訊息。
5. 執行 `npx wrangler tail`，再到 LINE 傳「2330」。

## 測試

`npm test`，不連網，也不需要安裝套件。
