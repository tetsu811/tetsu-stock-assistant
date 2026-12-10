# 日報資料來源與口徑

| 欄位 | 來源 | 定義 |
|---|---|---|
| 上市與法人 | [證交所 OpenAPI](https://openapi.twse.com.tw/)、[三大法人買賣金額](https://www.twse.com.tw/zh/trading/foreign/bfi82u.html) | 加權、上市成交金額、上市外資與投信 |
| 上櫃 | [櫃買中心每日行情](https://www.tpex.org.tw/zh-tw/mainboard/trading/info/mi-pricing/historical.html) | 櫃買指數與上櫃成交金額 |
| 廣度 | [Tetsu 市場廣度](https://tetsu811.com/市場廣度/) | 上市櫃分開。站上 60MA 家數除以具足夠歷史的合格普通股家數。使用前 20 個交易日（不含當日）平均成交額超過新臺幣 2,000 萬元的母體，並註明價格口徑。 |
| VIX | [Cboe VIX 歷史資料](https://www.cboe.com/tradable_products/vix/vix_historical_data) | 最近可取得的美股交易日收盤。衡量 S&P 500 約未來 30 日隱含波動。日變動用點數，行情日用美國交易日。 |
| USD/TWD | [央行銀行間收盤匯率](https://www.cbc.gov.tw/tw/lp-382-1.html) | 一美元可兌多少新臺幣。發報時未更新就標前一筆日期。 |
| USD/JPY | [聯準會 H.10](https://www.federalreserve.gov/releases/h10/current/) | 紐約中午定點日資料，以週報發布。 |
| 市場新聞 | [Fed 貨幣政策](https://www.federalreserve.gov/feeds/feeds.htm)、[央行新聞稿](https://www.cbc.gov.tw/tw/lp-302-1.html)、[證交所新聞](https://www.twse.com.tw/zh/terms/rss.html) | 保留原始發布日和連結。收錄自前一個台股交易日起至本次截點的消息。 |
| 美元大方向（選配） | [Fed Broad Dollar Index](https://fred.stlouisfed.org/series/DTWEXBGS) | 廣義美元指數，與 ICE DXY 是不同序列。指定教 DXY 時使用有相應授權的 DXY 資料。 |
