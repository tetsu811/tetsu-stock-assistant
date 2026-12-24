# Tetsu 台股助理

Claude Code 課程試教版。這個 repo 是學員安裝及更新 Skill 的共用入口。

## 安裝一次

開啟已登入的 Claude Code，依序執行：

~~~text
/plugin marketplace add tetsu811/tetsu-stock-assistant
/plugin install tetsu-stock@tetsu-market
~~~

在 /plugin 的 Marketplaces 分頁選 tetsu-market，開啟 Auto-update。第三方來源預設關閉。若目前會話提示更新，執行 /reload-plugins，也可重新開啟 Claude Code。所有命令沿用同一個外掛名稱，不必 fork repo。

| 指令 | 用途 |
|---|---|
| /tetsu-stock:market-report | 用官方來源整理盤後市場、VIX、外匯 |
| /tetsu-stock:stock-diagnosis | 用固定規則判讀台股日線 |
| /tetsu-stock:trade-review | 用月對帳資料與事前規則核對成交 |
| /tetsu-stock:version | 檢查目前安裝的版本 |
| /tetsu-stock:line-setup | 逐步完成個人 LINE 設定與交易日排程 |

## 更新

Tetsu 每次發布會更新 plugin.json 內的版本，並把相容變更合併到 repo 預設分支。已安裝的學員可透過 Auto-update 取得，或在終端機手動更新：

~~~sh
claude plugin marketplace update tetsu-market
claude plugin update tetsu-stock@tetsu-market
~~~

重新開啟 Claude Code 後，執行 claude plugin list 查看版本，輸入 /tetsu-stock: 查看可用 Skill。只更新 marketplace 清單時，也要確認已安裝的外掛本身跟著更新。

## 使用範圍

第一堂可從 /tetsu-stock:line-setup 開始。Claude Code 帶你完成 LINE 官方帳號憑證、安裝共用排程與驗收。排程在學員的私人 GitHub repo 執行，數據與送訊程式沿用本 repo，電腦關機也能跑。私人 repo 只保存自己的觸發設定與 GitHub Actions Secrets，不需要 fork 課程 repo。

第一版於交易日台北 18:23 開始檢查，19:23／20:23 補跑。交易日由證交所當日收盤紀錄確認。加權、櫃買、VIX 或當日 USD/TWD 缺少時跳過推播，後續時段重試。成功的同一交易日請求會由 LINE 重試金鑰去重。GitHub Actions 有時會延遲。USD/JPY 使用 Fed H.10 週發布的日資料，附原始觀測日。日報保留重要消息的官方標題與連結。

個股規則使用 Python 3。個股與復盤的 Claude Code 指令可以手動執行，LINE 收圖及券商檔案自動匯入仍待接入。把對帳單和 LINE 金鑰放在自己的私有位置。

後續若有會員功能，透過獨立服務驗證會員資格。基礎診斷仍以本外掛直接執行。

## 設計中的服務

- [AI 大盤晚報與 LINE 圖片個股分析 PRD（工作草稿）](docs/rfcs/ai-market-line-and-stock-image-analysis.md)：定義黃金 × 外資台指期、期間觀察主題，以及 LINE 收圖後的消息、供應鏈、籌碼與技術分析。此文件供 review，尚未代表功能已上線。
- [持股健診 v0.3 規格](docs/rfcs/stock-checkup.md) · [API 介接與限制](docs/rfcs/stock-checkup-api.md) · [查詢範例 JSON](docs/rfcs/examples/stock-checkup-endpoints.json)。目前供設計審查，尚未實作。

## 維護者發布檢查

1. 新能力加在 plugins/tetsu-stock/skills/，既有指令名稱保持相容。
2. 調升 plugins/tetsu-stock/.claude-plugin/plugin.json 的版本並更新 CHANGELOG。
3. 在 repo 根目錄執行 claude plugin validate . 和 claude plugin validate plugins/tetsu-stock。
4. 在測試環境安裝上一版，更新到新版本並確認新增指令可載入，再發布變更。
