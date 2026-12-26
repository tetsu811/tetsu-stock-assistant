// 假的 Tetsu API 資料：股票是真的，數字全是虛構的。
export const DEMO_STOCKS = {
  2330: {
    symbol: "2330",
    name: "台積電",
    as_of: "2026-12-24",
    close: 1085,
    technical: {
      ma20: 1062.5,
      ma60: 1018.3,
      ma20_direction: "向上",
      ma60_direction: "向上",
      k: 68.4,
      d: 63.1,
      k_previous: 59.7,
      d_previous: 61.2,
      reading: "上升趨勢中，短期動能增強",
    },
    chips: {
      foreign_net_5d_lots: 18250,
      trust_net_5d_lots: 1320,
      margin_balance_lots: 24310,
      margin_change_5d_lots: -860,
      margin_change_5d_percent: -3.42,
      reading: "法人買盤支持上漲",
    },
  },
  2317: {
    symbol: "2317",
    name: "鴻海",
    as_of: "2026-12-24",
    close: 198.5,
    technical: {
      ma20: 204.2,
      ma60: 196.8,
      ma20_direction: "向下",
      ma60_direction: "向上",
      k: 31.6,
      d: 38.9,
      k_previous: 35.2,
      d_previous: 40.7,
      reading: "均線方向不一致，K、D 值同步下滑",
    },
    chips: null,
  },
};

// 假的官方股名清單。股名是真的，正式版改由 Tetsu API 提供完整清單。
export const DEMO_NAMES = {
  "0050": "元大台灣50",
  "2303": "聯電",
  "2308": "台達電",
  "2317": "鴻海",
  "2330": "台積電",
  "2412": "中華電",
  "2454": "聯發科",
  "2603": "長榮",
  "2881": "富邦金",
};
