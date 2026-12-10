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

## 更新

Tetsu 每次發布會更新 plugin.json 內的版本，並把相容變更合併到 repo 預設分支。已安裝的學員可透過 Auto-update 取得，或在終端機手動更新：

~~~sh
claude plugin marketplace update tetsu-market
claude plugin update tetsu-stock@tetsu-market
~~~

重新開啟 Claude Code 後，執行 claude plugin list 查看版本，輸入 /tetsu-stock: 查看可用 Skill。只更新 marketplace 清單時，也要確認已安裝的外掛本身跟著更新。

## 使用範圍

這版提供在 Claude Code 內手動呼叫的工作流程。市場日報可依當下資料工具取得事實，查不到時標記缺值，或使用學員提供的資料。個股規則以 Python 3 標準函式庫執行，輸入需先轉為附日期的日線 JSON。券商格式轉換、LINE 收圖／推播與背景排程需要另外設定執行環境。把對帳單和 LINE 金鑰放在自己的私有位置。公開 repo 用於發版。

後續若有會員功能，透過獨立服務驗證會員資格。基礎診斷仍以本外掛直接執行。

## 維護者發布檢查

1. 新能力加在 plugins/tetsu-stock/skills/，既有指令名稱保持相容。
2. 調升 plugins/tetsu-stock/.claude-plugin/plugin.json 的版本並更新 CHANGELOG。
3. 在 repo 根目錄執行 claude plugin validate . 和 claude plugin validate plugins/tetsu-stock。
4. 在測試環境安裝上一版，更新到新版本並確認新增指令可載入，再發布變更。
