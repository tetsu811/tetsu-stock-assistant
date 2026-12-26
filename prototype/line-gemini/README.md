# LINE＋Gemini 試作

在 LINE 傳上市櫃股票的代號或股名，會收到 Gemini 寫的白話報告；傳假的庫存截圖，會收到多檔健診。這是驗證用的試作，不隨課程外掛發布。

截圖流程：讀出股票 → 按「只分析股票」或「加入成本與損益」→ 收到每檔摘要 → 在每一檔底下點「看完整」或「同業比較」。

- Gemini 只負責讀截圖和寫單檔的白話說明。摘要、成本說明和比較圖都由程式產生。
- 確認中的持股放在 LINE 按鈕的內容裡，Worker 不儲存。成本與損益不會再傳給 Gemini。

- 行情與籌碼來自 [FinMind](https://finmindtrade.com/)，指標由 Worker 計算（`indicators.js`）。每人用自己的 token，限個人非商業使用，不轉發資料。
- 均線與 KD 用還原除權息後的股價。遇到減資、分割等查不到原因的價格調整，就不判讀。
- 同業名單（`market.js` 的 `PEERS`）是試作用的，還沒有人工核對，只有 7 檔股票有比較圖。
- 還沒做：個股期貨、集保、外資持股、融券與借券、20／60 日籌碼、營收與消息。
- 截圖**只能用 `fake-screenshots/` 裡的假截圖**：Gemini 免費版的內容可能有真人審閱，不要傳真實的持股、成本或損益。

## 要驗證的事

| 問題 | 怎麼看 |
| --- | --- |
| 中文報告能不能接受 | 執行下方第 1 步，讀輸出 |
| 能否在 1 分鐘內回覆 | Worker 記錄裡的 `since_message_ms` |
| 免費版每次 10 ms 的 CPU 夠不夠 | Cloudflare 後台該 Worker 的 CPU time |

## 1. 先在電腦上試

需要 Node.js 22.19 以上。

1. 到 [Google AI Studio](https://aistudio.google.com/) 建立 API key，專案不綁定帳單。
2. 執行 `cp .dev.vars.example .dev.vars`，用編輯器把 key 填進 `.dev.vars`。這個檔案不會進 git。
3. 到 FinMind 註冊，把 token 填進 `FINMIND_TOKEN`。在電腦上試可以留空，每小時上限 300 次；有 token 是 600 次。
4. 執行 `npm run try -- 2330`，換成任何上市櫃代號都可以。

再執行 `npm run try-screenshots`，會讀三張假截圖並逐欄比對 `expected.json`。

`npm run try` 最後一行的 `ai` 是 `ok` 表示 AI 文字通過檢查；其他內容是改用程式文字的原因。

## 2. 接上 LINE

需要 Cloudflare 帳號，以及已開啟 Messaging API 的 LINE 官方帳號。建議用測試帳號，因為設定 Webhook 會取代原本的網址。

1. `npx wrangler login`
2. `npx wrangler deploy`，記下輸出的 `workers.dev` 網址。
3. 逐一執行下列指令，照提示貼上憑證：

   ```sh
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put FINMIND_TOKEN
   npx wrangler secret put LINE_CHANNEL_SECRET
   npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
   npx wrangler secret put LINE_USER_ID
   ```

   `LINE_USER_ID` 是 LINE Developers 後台 Basic settings 的「Your user ID」，Worker 只回應這個人。
4. 在 LINE Developers 後台把 Webhook URL 設成第 2 步的網址，按 Verify，開啟 Use webhook，並關閉自動回應訊息。
5. 執行 `npx wrangler tail`，再到 LINE 傳「2330」。

部署後，平日台北時間 21:30、22:00、22:30 會各檢查一次，資料齊了就推播大盤晚報，同一天只送一則。22:30 仍缺的項目標「尚未更新」照送；休市，或指數、法人不是當天資料時不送。在 LINE 傳「晚報」可隨時看最近一份，不扣推播額度。要停用推播，把 `wrangler.jsonc` 的 `crons` 改成 `[]` 再部署。

## 測試

`npm test`，不連網，也不需要安裝套件。

新股上市或改名後，執行 `node update-names.js` 更新股名對照表。
