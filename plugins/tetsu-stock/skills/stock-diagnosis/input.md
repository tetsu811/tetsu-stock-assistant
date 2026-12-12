# 行情輸入

輸入一個 JSON 物件。必要鍵：

- symbol、market（TWSE 或 TPEx）、as_of（ISO 日期）、price_basis、sources（非空清單）。
- bars 與 benchmark_bars 均為日線陣列。每筆具有 date（ISO 日期）和正數 close，個股另可帶非負的 volume。兩者按各自交易日整理，不填補停牌日期。
- benchmark 帶 TAIEX（上市）或 TPEx（上櫃）。兩邊的報酬採同一口徑。遇到除權息造成不可比時，設 comparable_returns 為 false。

外掛的 scripts/stock_bars.py 會從證交所、櫃買中心產出此格式：未還原收盤價，成交量單位為股，截止日往前 20 個交易日內有除權息時 comparable_returns 為 false。另附 name、ex_rights_dates、volume_unit 等參考鍵，計算程式會忽略。

個股在指定日期須有一筆收盤。至少 60 筆個股日線可算兩條均線。量比需要當日及前 20 筆日線的成交量。歷史不足回傳 null。基準未覆蓋個股使用的起訖日，該段相對強弱回傳 null。
