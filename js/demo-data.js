// 6446 藥華藥 20 個交易日範例籌碼資料（初次開啟體驗用；匯入真實官方 CSV 或執行 GitHub Actions 後會自動覆蓋為實盤資料）

function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const DEMO_BROKERS = [
  { id: '1470', name: '摩根士丹利', bias: 1.5 },
  { id: '1480', name: '美商高盛', bias: 1.2 },
  { id: '1650', name: '新加坡商瑞銀', bias: 0.9 },
  { id: '1590', name: '花旗環球', bias: 0.7 },
  { id: '1560', name: '野村', bias: 0.5 },
  { id: '9268', name: '凱基-台北', bias: 0.4 },
  { id: '9658', name: '富邦-建國', bias: 0.2 },
  { id: '989S', name: '元大-土城永寧', bias: 0.3 },
  { id: '1440', name: '美林', bias: -0.2 },
  { id: '8440', name: '摩根大通', bias: -0.3 },
  { id: '9800', name: '元大', bias: 0.1 },
  { id: '9200', name: '凱基', bias: -0.2 },
  { id: '9600', name: '富邦', bias: -0.3 },
  { id: '9A00', name: '永豐金', bias: -0.2 },
  { id: '8880', name: '國泰綜合', bias: -0.4 },
  { id: '9100', name: '群益金鼎', bias: -0.1 },
  { id: '5920', name: '元富', bias: 0.2 },
  { id: '5850', name: '統一', bias: -0.2 },
  { id: '7000', name: '兆豐', bias: -0.3 },
  { id: '1020', name: '合庫', bias: -0.4 },
  { id: '1040', name: '臺銀', bias: -0.3 },
  { id: '5380', name: '第一金', bias: -0.3 },
  { id: '9300', name: '華南永昌', bias: -0.3 },
  { id: '6160', name: '中國信託', bias: -0.2 },
  { id: '8150', name: '台新', bias: -0.2 },
  { id: '779C', name: '國票-敦北法人', bias: 0.3 },
  { id: '918R', name: '群益-大安', bias: 0.1 },
  { id: '5110', name: '彰銀', bias: -0.3 },
  { id: '1110', name: '臺企銀', bias: -0.2 },
  { id: '8560', name: '新光', bias: -0.4 },
  { id: '5260', name: '美好', bias: -0.2 },
  { id: '6450', name: '永全', bias: -0.1 },
  { id: '585M', name: '統一-敦南', bias: 0.2 },
  { id: '9A92', name: '永豐金-松山', bias: 0.1 },
  { id: '7003', name: '兆豐-民生', bias: -0.1 },
  { id: '980A', name: '元大-松江', bias: -0.2 },
  { id: '9204', name: '凱基-市政', bias: -0.1 },
  { id: '9608', name: '富邦-仁愛', bias: -0.2 }
];

// 20 個近期交易日與貼近 2026 年 12 月 6446 藥華藥行情的示範價量
const DEMO_TRADING_DAYS = [
  { date: '2026-11-24', close: 1185, open: 1170, high: 1195, low: 1165, change: 15, vol: 1420, mood: 0.4 },
  { date: '2026-11-25', close: 1195, open: 1185, high: 1205, low: 1180, change: 10, vol: 1360, mood: 0.5 },
  { date: '2026-11-26', close: 1210, open: 1195, high: 1220, low: 1190, change: 15, vol: 1580, mood: 0.7 },
  { date: '2026-11-27', close: 1200, open: 1215, high: 1220, low: 1195, change: -10, vol: 1290, mood: -0.3 },
  { date: '2026-11-30', close: 1225, open: 1205, high: 1235, low: 1200, change: 25, vol: 1640, mood: 0.8 },
  { date: '2026-12-01', close: 1240, open: 1225, high: 1255, low: 1220, change: 15, vol: 1710, mood: 0.6 },
  { date: '2026-12-02', close: 1265, open: 1245, high: 1275, low: 1240, change: 25, vol: 1890, mood: 1.0 },
  { date: '2026-12-03', close: 1255, open: 1270, high: 1275, low: 1245, change: -10, vol: 1480, mood: -0.4 },
  { date: '2026-12-04', close: 1280, open: 1255, high: 1290, low: 1250, change: 25, vol: 1760, mood: 0.9 },
  { date: '2026-12-07', close: 1310, open: 1285, high: 1320, low: 1280, change: 30, vol: 2040, mood: 1.1 },
  { date: '2026-12-08', close: 1325, open: 1315, high: 1340, low: 1305, change: 15, vol: 1920, mood: 0.6 },
  { date: '2026-12-09', close: 1335, open: 1325, high: 1350, low: 1315, change: 10, vol: 1830, mood: 0.4 },
  { date: '2026-12-10', close: 1315, open: 1345, high: 1350, low: 1310, change: -20, vol: 2150, mood: -0.9 },
  { date: '2026-12-11', close: 1285, open: 1310, high: 1315, low: 1275, change: -30, vol: 1790, mood: -0.8 },
  { date: '2026-12-14', close: 1265, open: 1285, high: 1295, low: 1255, change: -20, vol: 1560, mood: -0.5 },
  { date: '2026-12-15', close: 1275, open: 1265, high: 1285, low: 1255, change: 10, vol: 1410, mood: 0.4 },
  { date: '2026-12-16', close: 1260, open: 1280, high: 1285, low: 1250, change: -15, vol: 1380, mood: -0.3 },
  { date: '2026-12-17', close: 1240, open: 1260, high: 1265, low: 1230, change: -20, vol: 1520, mood: -0.6 },
  { date: '2026-12-18', close: 1225, open: 1245, high: 1250, low: 1210, change: -15, vol: 1494, mood: 0.3 },
  { date: '2026-12-21', close: 1290, open: 1225, high: 1300, low: 1225, change: 65, vol: 1694, mood: 1.3 }
];

export function buildDemoDataset(stockCode = '6446', stockName = '藥華藥') {
  const rand = seededRandom(64462026);
  const prices = [];
  const institutional = [];
  const margin = [];
  const brokerDays = [];

  let marginBal = 3820;
  let shortBal = 148;

  DEMO_TRADING_DAYS.forEach((d, dayIdx) => {
    const prevClose = dayIdx > 0 ? DEMO_TRADING_DAYS[dayIdx - 1].close : d.close - d.change;
    const changePct = +((d.change / prevClose) * 100).toFixed(2);

    prices.push({
      date: d.date,
      open: d.open,
      high: d.high,
      low: d.low,
      close: d.close,
      change: d.change,
      changePct,
      volumeLots: d.vol
    });

    // 三大法人示範資料
    const foreign = Math.round(d.mood * 195 + (rand() - 0.45) * 90);
    const trust = Math.round(d.mood * 65 + (rand() - 0.4) * 35);
    const dealer = Math.round((rand() - 0.5) * 45);
    institutional.push({
      date: d.date,
      foreign,
      trust,
      dealer,
      total: foreign + trust + dealer
    });

    // 融資融券示範資料
    const mDiff = Math.round(-d.mood * 38 + (rand() - 0.5) * 40);
    const sDiff = Math.round(d.mood * 8 + (rand() - 0.5) * 14);
    marginBal = Math.max(1500, marginBal + mDiff);
    shortBal = Math.max(20, shortBal + sDiff);
    margin.push({
      date: d.date,
      marginBalance: marginBal,
      marginDiff: mDiff,
      shortBalance: shortBal,
      shortDiff: sDiff,
      shortMarginRatio: +((shortBal / Math.max(1, marginBal)) * 100).toFixed(2)
    });

    // 模擬各分點進出（讓主力分點與多數散戶分點呈現真實對手盤平衡，買賣總量接近 d.vol）
    const brokers = [];
    const totalTargetLots = d.vol;
    // 前 10 家偏大型主力/外資/隔日沖，其餘 28 家偏中小型券商/散戶對手盤
    const rawNet = [];
    let sumNet = 0;

    DEMO_BROKERS.forEach((b, bIdx) => {
      let net;
      if (bIdx < 10) {
        // 主力群：跟隨當日 mood 與本身偏好
        net = (d.mood * 34 + b.bias * 18 + (rand() - 0.45) * 42);
        if (dayIdx >= DEMO_TRADING_DAYS.length - 4 && (b.id === '1470' || b.id === '1480' || b.id === '1650')) {
          net = Math.abs(net) + 38 + rand() * 25;
        }
        if (dayIdx === DEMO_TRADING_DAYS.length - 1 && (b.id === '9268' || b.id === '9658')) {
          net = 46 + rand() * 32;
        }
        if (dayIdx === DEMO_TRADING_DAYS.length - 1 && b.id === '1470') {
          net = 112; // 呈現異常大量分點（約佔總量 6.6%）
        }
      } else {
        // 散戶/中小型分點對手盤：方向與 mood 相反，讓強勢日時「少數主力大買、多數小分點賣出」（負家數差）
        net = (-d.mood * 11 + b.bias * 6 + (rand() - 0.5) * 20);
      }
      rawNet.push(net);
      sumNet += net;
    });

    // 平移微調使全體淨買賣總和接近 0（真實市場買進總張數 = 賣出總張數）
    const adjustPerBroker = sumNet / DEMO_BROKERS.length;
    let totalBuy = 0;
    let totalSell = 0;

    DEMO_BROKERS.forEach((b, bIdx) => {
      const netLots = Math.round(rawNet[bIdx] - adjustPerBroker);
      const baseTurnover = Math.max(4, Math.round((bIdx < 10 ? 28 : 11) * (0.6 + rand() * 0.9)));
      const finalBuyLots = Math.max(0, netLots > 0 ? baseTurnover + netLots : baseTurnover);
      const finalSellLots = Math.max(0, netLots < 0 ? baseTurnover + Math.abs(netLots) : baseTurnover);

      const avgBuyPrice = +(d.close + (rand() - 0.52) * (d.high - d.low) * 0.55).toFixed(2);
      const avgSellPrice = +(d.close + (rand() - 0.48) * (d.high - d.low) * 0.55).toFixed(2);
      const buyShares = finalBuyLots * 1000;
      const sellShares = finalSellLots * 1000;

      totalBuy += buyShares;
      totalSell += sellShares;

      brokers.push({
        id: b.id,
        name: b.name,
        buyShares,
        sellShares,
        netShares: buyShares - sellShares,
        buyLots: finalBuyLots,
        sellLots: finalSellLots,
        netLots: finalBuyLots - finalSellLots,
        buyAmount: Math.round(buyShares * avgBuyPrice),
        sellAmount: Math.round(sellShares * avgSellPrice),
        avgBuyPrice,
        avgSellPrice
      });
    });

    const totalVolumeShares = Math.max(totalBuy, totalSell, totalTargetLots * 1000);
    brokerDays.push({
      stockCode,
      date: d.date,
      source: 'demo',
      vwap: +((d.open + d.high + d.low + d.close) / 4).toFixed(2),
      totalVolumeShares,
      totalVolumeLots: +(totalVolumeShares / 1000).toFixed(2),
      brokers
    });
  });

  return {
    stockCode,
    stockName,
    industry: '生技醫療業',
    updatedAt: '2026-12-21T18:30:00+08:00',
    isDemo: true,
    prices,
    institutional,
    margin,
    brokerDays
  };
}
