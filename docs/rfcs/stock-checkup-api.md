# 持股健診 v0.3｜工程介接清單

2026/12/25 台北時間實測。所有下列範例都用 HTTPS GET，未帶帳號、Cookie 或 API key。測到的是樣本可讀性。官網報表、正式 OpenAPI、CSV 下載與第三方服務分開列示，不能據此認定可免費商用或再散布。樣本日期是重現測試用的固定值，正式服務要動態替換。

[持股健診規格](stock-checkup.md) · [52 筆 GET 範例](examples/stock-checkup-endpoints.json)（41 筆官方、11 筆第三方）

## 開發順序

1. 先接第 01、02、03 節。上市 2330、上櫃 6488 各取 2026 年 9–12 月至 12/24 的日線，各 78 筆，日期與相應指數一致。已試算 SMA20、SMA60、前五日均線、KD 遞迴。此項只驗資料長度和計算，不表示跨權息的訊號有效。
2. 歷史法人、外資持股、融資融券、借券賣出共八份報表皆在 2026/11/20 找到對應個股。日期欄需匹配，歷史覆蓋未逐日保證。交易日累計 60 日需 60 筆，60 日差額或報酬需 61 筆。以市場、報表及日期作學員端快取鍵，避免多檔多次重抓。限速、退避、分批回補，無需建立常駐通知服務。
3. 期貨 CSV 驗證 2026/11/12–11/20。CDF 202612 一般時段共七筆，11/20 未平倉 25,025 口，與前五個交易日 11/13 的 17,681 口相差 +7,344 口。不可跨契約、月份或交易時段相減。口數增減不代表多空方向。[期交所歷史下載說明](https://www.taifex.com.tw/cht/3/dlFutDailyMarketView)與[契約規格](https://www.taifex.com.tw/cht/2/sTF)。
4. 集保先顯示最新持股分布。以[集保查詢頁](https://s.tdcc.com.tw/portal/zh/smWeb/qryStock)確認級距與歷史。API 沒回歷史時可由學員本機保存各期，按實際日期比對，避免把重複一期視為新一週。未實測可靠的任意日期免金鑰回補途徑，缺週就顯示不足。[政府資料目錄及授權](https://data.gov.tw/dataset/11452)。
5. 第 05 節用於選同業候選、查公告與財報摘要。直接同業需要版本化清單，公開數據未提供可靠的一對一競爭關係。法說及供應鏈由學員 AI 查[公開資訊觀測站](https://mops.twse.com.tw/)、[證交所影音](https://webpro.twse.com.tw/WebPortal/vod/101/?categoryId=101)與公司 IR。回附日期、網址、事實與推論。產業新聞全文、公司公告原始文件、完整法說及全部業別財報未驗證有一站式免費 API。
6. 成本、股數及損益只從學員授權的截圖取得，不傳進行情 API。挑最大虧損與最大獲利各一檔後，用同起訖日的公開報酬製作 5／20／60 日圖，至少三家有效同業。法人力道分母用同期間成交股數，來源僅有整張量時改採全市場日報。均線、KD、法人力道及加速度、價差、同業中位數與出圖都在本機計算。

## 解析與使用限制

- 正式介面定義可查 [TWSE](https://openapi.twse.com.tw/v1/swagger.json)、[TPEx](https://www.tpex.org.tw/openapi/swagger.json)、[TAIFEX](https://openapi.taifex.com.tw/swagger.json)、[TDCC](https://openapi.tdcc.com.tw/tdcc-opendata-api-docs)。官網報表是網站使用的查詢網址，另設解析器和欄位測試。
- 除 HTTP 狀態外，還要檢查 JSON 格式、stat、日期、欄位、標的及筆數。遇 HTML、空回應或異常時回 null 及原因，不把缺漏當零。民國 1151224 轉 2026-12-24。股票代碼保留字串。分辨股、張、口、百分比及百分點。
- 這次部分 TWSE 與 TAIFEX 快照落在 12/23、上櫃多為 12/24、集保為 12/18。分別留存 as_of、fetched_at、source_url、unit、status。不同日不能直接算期現價差或同期資金比較。尚未公布的資料明示未公布。
- 適用授權依各資料集和部署方式而定。付費課程、學員自用及由主辦方統一再發布須分別確認。[證交所條款](https://www.twse.com.tw/zh/terms/use.html)、[櫃買條款](https://www.tpex.org.tw/web/inc/gtsm_disclaimer.php?l=zh-tw)、[期交所條款](https://www.taifex.com.tw/cht/edu/userTerms)、[政府資料開放授權](https://data.gov.tw/license)。[FinMind 商業使用問答](https://finmind.github.io/CommercialUse/)將商業 AI／付費服務列入 Sponsor Pro 適用情形。學員自有帳號不自動解決授權問題。
- 沒有做連續更新、可用率或大量並發測試。未驗證所有歷史日期、級距變更、各類公司及全市場完整率。範例不含學員資料。

## 01　歷史行情、基準及權息

報表可指定日期。上市日期用 YYYYMMDD，上櫃用 YYYY/MM/DD。月查詢以該月 1 日為例，回傳多個交易日。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [上市個股日線](https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=20261101&stockNo=2330&response=json) | 官網報表 JSON・逐月 | stockNo=2330。data 依序為日期、股數、金額、開、高、低、收等。 |
| [上櫃個股日線](https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=6488&date=2026/11/01&response=json) | 官網報表 JSON・逐月 | code=6488。tables[0].data 的成交量是張。需要精確股數時優先取全市場日報。 |
| [加權指數](https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=20261101&response=json) | 官網報表 JSON・逐月 | 讀發行量加權股價指數，按日期對齊。 |
| [櫃買指數](https://www.tpex.org.tw/www/zh-tw/indexInfo/inx?date=2026/11/01&response=json) | 官網報表 JSON・逐月 | 取收盤指數，樣本日期為西元年。 |
| [上市全市場行情](https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=20261120&type=ALLBUT0999&response=json) | 官網報表 JSON・逐日 | 按 fields 找證券代號和收盤價，不要固定取第一表。成交股數可算法人占比。 |
| [上櫃全市場行情](https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=2026/11/20&response=json) | 官網報表 JSON・逐日 | 上櫃股票行情表有成交股數。排除權證等非同類證券。 |
| [上市除權息結果](https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=20261101&endDate=20261130&response=json) | 官網報表 JSON・區間 | 依 startDate、endDate 查結果，股票代號在第 2 欄。 |
| [上櫃除權息結果](https://www.tpex.org.tw/openapi/v1/tpex_exright_daily) | OpenAPI JSON・快照 | 僅確認快照。歷史另核對上櫃月線的漲跌註記，不能將今天的清單當完整歷史。 |
| [上市最新日線](https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL) | OpenAPI JSON・快照 | 全市場快照。先讀 Date，實測與部分市場相差一個交易日。 |
| [上櫃最新日線](https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes) | OpenAPI JSON・快照 | Date、SecuritiesCompanyCode、High、Low、Close、TradingShares。 |

## 02　歷史籌碼，優先用這八條

範例都是 2026/11/20。每個網址取整個市場一天，再依代號篩選，勿為每檔重複下載。索引由 0 起算，欄位異動時要停用舊對應。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [上市三大法人](https://www.twse.com.tw/rwd/zh/fund/T86?date=20261120&selectType=ALLBUT0999&response=json) | 官網報表 JSON・逐日 | data。外陸資不含外資自營商、投信、自營商淨額索引 4、10、11。自行與避險索引 14、17。 |
| [上櫃三大法人](https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&date=2026/11/20&sect=AL&response=json) | 官網報表 JSON・逐日 | tables[0].data，25 欄樣本的外陸資不含外資自營商、投信、自營商合計淨額索引 4、13、22。自行與避險索引 16、19，上線前比對表頭分組。 |
| [上市外陸資持股比](https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date=20261120&selectType=ALLBUT0999&response=json) | 官網報表 JSON・逐日 | data[列][7] 為持股比，勿用尚可投資比率。變化用百分點。 |
| [上櫃僑外資及陸資持股比](https://www.tpex.org.tw/www/zh-tw/insti/qfii?date=2026/11/20&response=json) | 官網報表 JSON・逐日 | tables[0].data。代號在 [1]，持股比 [7] 有百分號。 |
| [上市融資融券](https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=20261120&selectType=ALL&response=json) | 官網報表 JSON・逐日 | tables[1].data 才是個股。融資今餘 [6]，融券今餘 [12]。tables[0] 是總表。 |
| [上櫃融資融券](https://www.tpex.org.tw/www/zh-tw/margin/balance?date=2026/11/20&response=json) | 官網報表 JSON・逐日 | tables[0].data。融資餘額 [6]，融券餘額 [14]，單位張。 |
| [上市借券賣出餘額](https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U?date=20261120&response=json) | 官網報表 JSON・逐日 | data[列][12] 借券賣出餘額，與 [6] 融券餘額不同。以股為單位，勿取可借限額。 |
| [上櫃借券賣出餘額](https://www.tpex.org.tw/www/zh-tw/margin/sbl?date=2026/11/20&response=json) | 官網報表 JSON・逐日 | tables[0].data，借券賣出當日餘額 [12]，股。另表的融券餘額可能是張。 |

## 03　個股期貨及大盤背景

先由 StockCode 找所有 Contract，再查契約名稱、月份及交易時段。參考價差用同日結算價減現股收盤，兩者取價時點不同。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [股票期貨標的](https://openapi.taifex.com.tw/v1/SSFLists) | OpenAPI JSON・快照 | 2330 實測對應 CDF、QFF。名單是當前快照，查詢失敗不能視為未掛牌。 |
| [標準型與小型辨識](https://openapi.taifex.com.tw/v1/SingleStockFuturesMargining) | OpenAPI JSON・快照 | 用 Contract、UnderlyingSecurityCode、ContractName 交叉核對。契約股數依規格和調整公告。 |
| [期貨行情](https://openapi.taifex.com.tw/v1/DailyMarketReportFut) | OpenAPI JSON・快照 | Contract、ContractMonth(Week)、TradingSession、SettlementPrice、Volume、OpenInterest。一般時段與盤後分開。含 GDF 可作黃金期貨背景。 |
| [調整型契約](https://openapi.taifex.com.tw/v1/SSFAdjustedInfo) | OpenAPI JSON・快照 | 依 Futures/Options 篩股票期貨，查 UnderlyingSecurityShares、DeliveryMonths，切勿混入選擇權。 |
| [歷史日行情及 OI](https://www.taifex.com.tw/cht/3/futDataDown?down_type=1&commodity_id=all&queryStartDate=2026/11/12&queryEndDate=2026/11/20&commodity_idt=all&market_code=0) | 官方下載 CSV・區間，最長一個月 | 首列含交易日期、契約、到期月份、結算價、未沖銷契約數、交易時段。去空白。實測同時含一般、盤後，即使參數 market_code=0 仍須篩。 |
| [外資台指期淨未平倉](https://openapi.taifex.com.tw/v1/MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate) | OpenAPI JSON・快照 | 篩 ContractCode=臺股期貨、Item=外資及陸資，讀 OpenInterest(Net)。這是大盤背景，不能解作個別股票的法人部位。 |

## 04　股權分散

兩個入口皆只見 2026/12/18 一期。1／4／12 週變化需對應上期、4 週前、12 週前，連續週資料需 2／5／13 個時間點。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [集保分級 JSON](https://openapi.tdcc.com.tw/v1/opendata/1-5) | OpenAPI JSON・快照 | 鍵名可能含 U+FEFF，證券代號有尾端空格。資料日期與持股分級要一起留存。 |
| [集保分級 CSV](https://opendata.tdcc.com.tw/getOD.ashx?id=1-5) | 官方下載 CSV・快照 | 與 JSON 為同一資料來源，UTF-8 BOM。先去 BOM 再修剪欄名、代號。 |

## 05　公司、同業與消息

公告是每日快照，財報是彙總欄位。當日有資料不代表最新季已公告，需保存發言日期、資料年月、年度及季度。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [上市公司和產業](https://openapi.twse.com.tw/v1/opendata/t187ap03_L) | OpenAPI JSON・快照 | 產業代碼只能初篩。直接同業、上下游、產品營收占比仍需公司揭露佐證。 |
| [上櫃公司和產業](https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O) | OpenAPI JSON・快照 | 產業代碼只能初篩。直接同業、上下游、產品營收占比仍需公司揭露佐證。 |
| [上市每日重大訊息](https://openapi.twse.com.tw/v1/opendata/t187ap04_L) | OpenAPI JSON・快照 | 可定位事件與法說通知。不能替代最近 30 天全量歷史、法說內容或新聞全文。 |
| [上櫃每日重大訊息](https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O) | OpenAPI JSON・快照 | 可定位事件與法說通知。不能替代最近 30 天全量歷史、法說內容或新聞全文。 |
| [上市月營收](https://openapi.twse.com.tw/v1/opendata/t187ap05_L) | OpenAPI JSON・快照 | 依資料年月比對月增、年增。不按出表日期當營收月份。 |
| [上櫃月營收](https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O) | OpenAPI JSON・快照 | 依資料年月比對月增、年增。不按出表日期當營收月份。 |
| [上市綜合損益表](https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci) | OpenAPI JSON・快照 | 一般業摘要，銀行、金控、保險等另查各業別格式。 |
| [上櫃綜合損益表](https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci) | OpenAPI JSON・快照 | 一般業摘要，銀行、金控、保險等另查各業別格式。 |
| [上市資產負債表](https://openapi.twse.com.tw/v1/opendata/t187ap07_L_ci) | OpenAPI JSON・快照 | 一般業摘要，不等於完整財報、附註或現金流量表。 |
| [上櫃資產負債表](https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap07_O_ci) | OpenAPI JSON・快照 | 一般業摘要，不等於完整財報、附註或現金流量表。 |

## 06　其他可用的官方快照

若要回補歷史請用第 02 節。快照不能直接當成指定日期的歷史資料。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [上市融資融券](https://openapi.twse.com.tw/v1/exchangeReport/MI_MARGN) | OpenAPI JSON・快照 | 本次回傳未見明確交易日，請與有日期的報表校核。 |
| [上櫃法人](https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading) | OpenAPI JSON・快照 | 欄名包含空格與相似鍵，拆分自行及避險建議優先用日報表。 |
| [上櫃外資持股](https://www.tpex.org.tw/openapi/v1/tpex_3insti_qfii) | OpenAPI JSON・快照 | 持股比例欄位為 PercentageOfSharesOC/FMIHeld。 |
| [上櫃融資融券](https://www.tpex.org.tw/openapi/v1/tpex_mainboard_margin_balance) | OpenAPI JSON・快照 | MarginPurchaseBalance、ShortSaleBalance。 |
| [上櫃借券賣出](https://www.tpex.org.tw/openapi/v1/tpex_margin_sbl) | OpenAPI JSON・快照 | SecuritiesBorrowingBalanceOfTheMarketDay。 |

## 07　FinMind，僅作開發驗證備選

以下皆為未帶 token 收到資料的樣本。商業整合另有方案要求，未納入免費商用清單。股權分級 TaiwanStockHoldingSharesPer 的長短兩種區間皆回 HTTP 400 要求升級，未列為可用。

| 直接試查 | 類型及期間 | 解析重點 |
|---|---|---|
| [上市法人](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInstitutionalInvestorsBuySell&data_id=2330&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 以 2330 測試。 |
| [上櫃法人](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInstitutionalInvestorsBuySell&data_id=6488&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 以 6488 測試。 |
| [融資融券](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockMarginPurchaseShortSale&data_id=2330&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 台股信用交易資料。 |
| [外資持股](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockShareholding&data_id=2330&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 持股資料。 |
| [借券成交明細](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockSecuritiesLending&data_id=2330&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 只有成交，不能用來代替借券賣出餘額。 |
| [期貨日報](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanFuturesDaily&data_id=CDF&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 按契約代碼與月份過濾。 |
| [損益表](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockFinancialStatements&data_id=2330&start_date=2026-08-01&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 核對期間及會計項目。 |
| [現金流量表](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockCashFlowsStatement&data_id=2330&start_date=2026-08-01&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 驗證有資料，商用需另核授權。 |
| [新聞索引](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockNews&data_id=2330&start_date=2026-11-20) | 第三方試查 JSON・單日 | 單日查詢不可傳 end_date。標題及連結不代表可轉載全文。 |
| [股價](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=2330&start_date=2026-11-18&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 原始價格須處理除權息。 |
| [月營收](https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockMonthRevenue&data_id=2330&start_date=2026-08-01&end_date=2026-11-20) | 第三方試查 JSON・按區間 | 核對資料年月。 |
