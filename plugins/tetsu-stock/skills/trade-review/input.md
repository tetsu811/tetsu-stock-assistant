# 對帳明細輸入

輸入一個 JSON 物件，存在學員自己的電腦，不放進課程 repo。券商匯出的 CSV、Excel 或 PDF 先轉成此格式，再交給復盤。

## 去識別

不得包含帳號、姓名、身分證字號、地址、電話、Email。發現這些內容時先停止，請學員刪除後再繼續，也不寫進復盤結果。

## 必要鍵

- period：對帳帳期，格式 YYYY-MM，依對帳單上的月份。
- trades：成交明細陣列，每筆一次成交，同一筆委託分次成交時逐筆列出。
- strategies：策略版本陣列，至少一個版本。

## trades 每筆欄位

| 鍵 | 必要 | 說明 |
|---|---|---|
| trade_date | 是 | 成交日，ISO 日期 |
| symbol | 是 | 股票代號，字串，保留開頭的 0 與英文字母，例如 "0050"、"00679B" |
| side | 是 | buy 或 sell |
| quantity | 是 | 成交股數，正整數，以股為單位，零股照實填 |
| price | 是 | 每股成交價，新台幣，正數 |
| fee | 否 | 手續費，新台幣，非負數 |
| tax | 否 | 證券交易稅，新台幣，非負數，照對帳單填，不自行計算 |
| trade_id | 否 | 委託書號或成交序號，照對帳單填 |
| trade_time | 否 | 成交時間，HH:MM:SS |
| category | 否 | 對帳單上的交易類別原文，例如「現股」「融資」「融券」「當沖」 |

沒有的欄位直接省略，不填 0 或空字串。

## 重複匯入

- 同一帳期再次匯入時，與已匯入的明細逐筆比對。內容相同就略過；有差異時列出差異，請學員確認以哪份為準。
- 有 trade_id 時，以 trade_date、trade_id 比對。
- 沒有 trade_id 時，以 trade_date、symbol、side、quantity、price 比對，並計算筆數。同一檔內兩筆完全相同的成交是兩次分筆，不合併。

## strategies

每個版本包含：

- version：版本名稱，字串。
- effective_from：生效日，ISO 日期；可另帶 effective_time（HH:MM:SS）。
- rules：規則陣列，每條有 id（版本內不重複）與 condition（觸發條件原文）；可另帶 action（buy 或 sell）與 symbols（適用代號陣列，省略表示全部）。

成交適用「成交前已生效」的最新版本：生效日早於成交日；同一天時，兩邊都有時間且生效時間早於成交時間才算。其餘同日情況列為無法判定。

## 選填鍵

- opening_positions：期初持倉陣列，每筆有 symbol、quantity（股）、cost（含費用的總成本，新台幣）。有它才能算已實現損益。
- signals：訊號紀錄物件，含 from、to（紀錄涵蓋的起訖日）與 records 陣列；每筆有 date、symbol、rule_id、version，可另帶 source（訊號來源）。沒有 signals 或成交日不在 from 到 to 之間，該筆無法判定規則遵守；也不能偵測「有訊號卻沒交易」。

## 範例

以下為虛構資料，不是真實交易。

```json
{
  "period": "2026-11",
  "trades": [
    {"trade_date": "2026-11-03", "symbol": "2330", "side": "buy", "quantity": 100, "price": 1000, "fee": 142, "trade_id": "A0001"},
    {"trade_date": "2026-11-20", "symbol": "2330", "side": "sell", "quantity": 100, "price": 1050, "fee": 149, "tax": 315, "trade_id": "A0002"}
  ],
  "strategies": [
    {"version": "v1", "effective_from": "2026-10-01", "rules": [
      {"id": "R1", "condition": "收盤站上 20 日均線且量比大於 1.5", "action": "buy"},
      {"id": "R2", "condition": "收盤跌破 20 日均線", "action": "sell"}
    ]}
  ],
  "signals": {"from": "2026-11-01", "to": "2026-11-30", "records": [
    {"date": "2026-11-03", "symbol": "2330", "rule_id": "R1", "version": "v1"}
  ]}
}
```
