// 台股籌碼分析核心引擎：主力買賣超、買賣家數差、籌碼集中度、隔日沖與異常大量、多日囤貨追蹤、籌碼健檢評分

import { classifyBroker } from './brokers.js';

/**
 * 計算單日或多日區間的完整籌碼指標
 * @param {Array} dayRecords 按日期升序排列的每日分點紀錄 [{ date, brokers, totalVolumeLots, vwap, source }]
 * @param {number} windowDays 區間天數 (1, 5, 10, 20)
 * @param {object} options { currentClose, customWatchIds, institutionalDay, marginDay }
 */
export function analyzeChipWindow(dayRecords, windowDays = 1, options = {}) {
  const sorted = [...dayRecords].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) {
    return null;
  }

  const slice = sorted.slice(-Math.min(windowDays, sorted.length));
  const latest = slice[slice.length - 1];
  const customWatchIds = options.customWatchIds || new Set();
  const currentClose = Number(options.currentClose) || latest.vwap || 0;

  // 彙整區間內各分點買賣
  const brokerMap = new Map();
  let totalVolumeLots = 0;
  let totalTurnover = 0;

  for (const day of slice) {
    totalVolumeLots += Number(day.totalVolumeLots) || 0;
    for (const b of day.brokers || []) {
      let item = brokerMap.get(b.id);
      if (!item) {
        item = {
          id: b.id,
          name: b.name,
          buyShares: 0,
          sellShares: 0,
          buyAmount: 0,
          sellAmount: 0,
          activeDays: 0,
          buyDays: 0,
          sellDays: 0,
          dailyNetHistory: []
        };
        brokerMap.set(b.id, item);
      }
      item.buyShares += b.buyShares || 0;
      item.sellShares += b.sellShares || 0;
      item.buyAmount += b.buyAmount || 0;
      item.sellAmount += b.sellAmount || 0;
      item.activeDays += 1;
      if ((b.netShares || 0) > 0) item.buyDays += 1;
      if ((b.netShares || 0) < 0) item.sellDays += 1;
      item.dailyNetHistory.push({
        date: day.date,
        netLots: +(b.netShares / 1000).toFixed(2),
        buyLots: +(b.buyShares / 1000).toFixed(2),
        sellLots: +(b.sellShares / 1000).toFixed(2),
        avgBuyPrice: b.avgBuyPrice || 0,
        avgSellPrice: b.avgSellPrice || 0
      });
    }
  }

  // 計算每個分點在整個歷史中的「最新連續買超 / 連賣天數」（由最新一天往前推）
  const streakMap = computeBrokerStreaks(sorted);

  const enrichedBrokers = Array.from(brokerMap.values()).map((b) => {
    const netShares = b.buyShares - b.sellShares;
    const buyLots = +(b.buyShares / 1000).toFixed(2);
    const sellLots = +(b.sellShares / 1000).toFixed(2);
    const netLots = +(netShares / 1000).toFixed(2);
    const avgBuyPrice = b.buyShares > 0 ? +(b.buyAmount / b.buyShares).toFixed(2) : 0;
    const avgSellPrice = b.sellShares > 0 ? +(b.sellAmount / b.sellShares).toFixed(2) : 0;
    const netAmount = Math.round(b.buyAmount - b.sellAmount);
    const grossLots = buyLots + sellLots;
    const volumeSharePct = totalVolumeLots > 0 ? +((Math.abs(netLots) / totalVolumeLots) * 100).toFixed(2) : 0;
    const grossSharePct = totalVolumeLots > 0 ? +((grossLots / (totalVolumeLots * 2)) * 100).toFixed(2) : 0;

    // 均價成本 vs 現價未實現損益（針對淨買超分點）
    const costBasis = netLots > 0 ? avgBuyPrice : avgSellPrice;
    const unrealizedPct =
      netLots > 0 && avgBuyPrice > 0 && currentClose > 0
        ? +(((currentClose - avgBuyPrice) / avgBuyPrice) * 100).toFixed(2)
        : null;

    const classification = classifyBroker(b.id, b.name, customWatchIds);
    const isAbnormal = volumeSharePct >= 5.0 || grossSharePct >= 8.0;
    const streak = streakMap.get(b.id) || 0; // 正數=連買天數，負數=連賣天數

    totalTurnover += b.buyAmount + b.sellAmount;

    return {
      ...b,
      netShares,
      buyLots,
      sellLots,
      netLots,
      avgBuyPrice,
      avgSellPrice,
      costBasis,
      unrealizedPct,
      netAmount,
      volumeSharePct,
      grossSharePct,
      isAbnormal,
      streak,
      ...classification
    };
  });

  // 排序出買超與賣超榜單
  const netBuyers = enrichedBrokers
    .filter((b) => b.netLots > 0)
    .sort((a, b) => b.netLots - a.netLots);

  const netSellers = enrichedBrokers
    .filter((b) => b.netLots < 0)
    .sort((a, b) => a.netLots - b.netLots);

  const top5Buyers = netBuyers.slice(0, 5);
  const top5Sellers = netSellers.slice(0, 5);
  const top15Buyers = netBuyers.slice(0, 15);
  const top15Sellers = netSellers.slice(0, 15);

  const top5BuySum = sum(top5Buyers, (b) => b.netLots);
  const top5SellSum = sum(top5Sellers, (b) => Math.abs(b.netLots));
  const top15BuySum = sum(top15Buyers, (b) => b.netLots);
  const top15SellSum = sum(top15Sellers, (b) => Math.abs(b.netLots));

  // 核心籌碼指標
  const mainForceNetLots = +(top15BuySum - top15SellSum).toFixed(2);
  const top5NetLots = +(top5BuySum - top5SellSum).toFixed(2);
  const top5Concentration =
    totalVolumeLots > 0 ? +((top5NetLots / totalVolumeLots) * 100).toFixed(2) : 0;
  const top15Concentration =
    totalVolumeLots > 0 ? +((mainForceNetLots / totalVolumeLots) * 100).toFixed(2) : 0;

  const buyBrokerCount = netBuyers.length;
  const sellBrokerCount = netSellers.length;
  const brokerCountDiff = buyBrokerCount - sellBrokerCount; // 負值=籌碼集中，正值=籌碼發散

  // 隔日沖分析
  const dayTradeBrokers = enrichedBrokers.filter((b) => b.isDayTrade);
  const dayTradeNetLots = +sum(dayTradeBrokers, (b) => b.netLots).toFixed(2);
  const dayTradeBuySum = +sum(dayTradeBrokers.filter((b) => b.netLots > 0), (b) => b.netLots).toFixed(2);
  const dayTradeRatioOfMain =
    mainForceNetLots > 0 && dayTradeBuySum > 0
      ? +((dayTradeBuySum / Math.max(mainForceNetLots, top15BuySum)) * 100).toFixed(1)
      : 0;
  const dayTradeAlert =
    dayTradeBuySum >= 30 && (dayTradeRatioOfMain >= 25 || (totalVolumeLots > 0 && dayTradeBuySum / totalVolumeLots >= 0.08));

  // 外資與官股分點彙總
  const foreignBrokerNetLots = +sum(enrichedBrokers.filter((b) => b.isForeign), (b) => b.netLots).toFixed(2);
  const govBrokerNetLots = +sum(enrichedBrokers.filter((b) => b.isGov), (b) => b.netLots).toFixed(2);

  // 異常大量分點
  const abnormalBrokers = enrichedBrokers
    .filter((b) => b.isAbnormal)
    .sort((a, b) => Math.abs(b.netLots) - Math.abs(a.netLots));

  // 連買囤貨分點榜（連續買超 >= 2 天，依連買天數與區間淨買超排序）
  const hoardingBrokers = enrichedBrokers
    .filter((b) => b.streak >= 2 && b.netLots > 0)
    .sort((a, b) => (b.streak !== a.streak ? b.streak - a.streak : b.netLots - a.netLots))
    .slice(0, 8);

  // 籌碼健檢評分（0 ~ 100）與白話診斷
  const health = evaluateChipHealth({
    mainForceNetLots,
    brokerCountDiff,
    top5Concentration,
    top15Concentration,
    dayTradeAlert,
    dayTradeBuySum,
    dayTradeRatioOfMain,
    abnormalBrokers,
    foreignBrokerNetLots,
    institutionalDay: options.institutionalDay,
    marginDay: options.marginDay,
    hoardingBrokers
  });

  return {
    windowDays: slice.length,
    requestedWindow: windowDays,
    startDate: slice[0].date,
    endDate: latest.date,
    latestSource: latest.source || 'demo',
    totalVolumeLots: +totalVolumeLots.toFixed(2),
    vwap: latest.vwap || currentClose,
    currentClose,
    mainForceNetLots,
    top5NetLots,
    top5Concentration,
    top15Concentration,
    buyBrokerCount,
    sellBrokerCount,
    brokerCountDiff,
    top15Buyers,
    top15Sellers,
    allBrokers: enrichedBrokers,
    dayTradeBrokers: dayTradeBrokers.sort((a, b) => Math.abs(b.netLots) - Math.abs(a.netLots)),
    dayTradeNetLots,
    dayTradeBuySum,
    dayTradeRatioOfMain,
    dayTradeAlert,
    foreignBrokerNetLots,
    govBrokerNetLots,
    abnormalBrokers,
    hoardingBrokers,
    health
  };
}

/**
 * 計算每個分點截至最新交易日的連續買超 / 連賣天數
 */
function computeBrokerStreaks(sortedDays) {
  const streaks = new Map();
  if (sortedDays.length === 0) return streaks;

  // 建立每日查詢表
  const dayMaps = sortedDays.map((d) => {
    const m = new Map();
    for (const b of d.brokers || []) {
      m.set(b.id, b.netShares || 0);
    }
    return m;
  });

  const lastIdx = dayMaps.length - 1;
  const latestMap = dayMaps[lastIdx];

  for (const [brokerId, net] of latestMap.entries()) {
    if (net === 0) continue;
    const sign = net > 0 ? 1 : -1;
    let count = 1;
    for (let i = lastIdx - 1; i >= 0; i--) {
      const prevNet = dayMaps[i].get(brokerId) || 0;
      if ((sign > 0 && prevNet > 0) || (sign < 0 && prevNet < 0)) {
        count++;
      } else {
        break;
      }
    }
    streaks.set(brokerId, count * sign);
  }

  return streaks;
}

/**
 * 計算單日摘要序列（供主力趨勢圖表使用）
 */
export function buildDailyMainForceSeries(dayRecords) {
  const sorted = [...dayRecords].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((day) => {
    const res = analyzeChipWindow([day], 1);
    return {
      date: day.date,
      mainForceNetLots: res.mainForceNetLots,
      top5Concentration: res.top5Concentration,
      top15Concentration: res.top15Concentration,
      brokerCountDiff: res.brokerCountDiff,
      totalVolumeLots: res.totalVolumeLots,
      vwap: day.vwap || 0,
      source: day.source || 'demo'
    };
  });
}

/**
 * 規則式籌碼健檢評分與盤後重點解讀
 */
function evaluateChipHealth(ctx) {
  let score = 50;
  const signals = [];

  // 1. 主力買賣超與 Top 15 集中度
  if (ctx.top15Concentration >= 10) {
    score += 18;
    signals.push({
      type: 'bull',
      title: '主力大舉吸籌',
      detail: `主力買超 ${formatSigned(ctx.mainForceNetLots)} 張，Top 15 集中度達 +${ctx.top15Concentration}%，大戶承接意願強。`
    });
  } else if (ctx.top15Concentration >= 3) {
    score += 10;
    signals.push({
      type: 'bull',
      title: '主力溫和偏多',
      detail: `主力買超 ${formatSigned(ctx.mainForceNetLots)} 張，Top 15 集中度 +${ctx.top15Concentration}%。`
    });
  } else if (ctx.top15Concentration <= -10) {
    score -= 18;
    signals.push({
      type: 'bear',
      title: '主力明顯調節',
      detail: `主力賣超 ${formatSigned(ctx.mainForceNetLots)} 張，Top 15 集中度 ${ctx.top15Concentration}%，留意籌碼鬆動。`
    });
  } else if (ctx.top15Concentration <= -3) {
    score -= 10;
    signals.push({
      type: 'bear',
      title: '主力小幅偏空',
      detail: `主力賣超 ${formatSigned(ctx.mainForceNetLots)} 張，Top 15 集中度 ${ctx.top15Concentration}%。`
    });
  } else {
    signals.push({
      type: 'neutral',
      title: '主力多空拉鋸',
      detail: `主力淨進出 ${formatSigned(ctx.mainForceNetLots)} 張，區間換手整理為主。`
    });
  }

  // 2. 買賣家數差
  if (ctx.brokerCountDiff <= -15) {
    score += 12;
    signals.push({
      type: 'bull',
      title: '籌碼明顯集中',
      detail: `買賣家數差 ${ctx.brokerCountDiff} 家（負值），呈現少數大戶吸收散戶籌碼格局。`
    });
  } else if (ctx.brokerCountDiff >= 15) {
    score -= 12;
    signals.push({
      type: 'bear',
      title: '籌碼趨向發散',
      detail: `買賣家數差 +${ctx.brokerCountDiff} 家（正值），籌碼流向較多小額分點。`
    });
  }

  // 3. 隔日沖警訊
  if (ctx.dayTradeAlert) {
    score -= 8;
    signals.push({
      type: 'warn',
      title: '隔日沖分點介入偏高',
      detail: `常見隔日沖分點合計買超 ${ctx.dayTradeBuySum} 張（佔比 ${ctx.dayTradeRatioOfMain}%），慎防次日早盤沖銷賣壓。`
    });
  }

  // 4. 異常大量分點
  if (ctx.abnormalBrokers.length > 0) {
    const topAb = ctx.abnormalBrokers[0];
    signals.push({
      type: topAb.netLots > 0 ? 'bull' : 'bear',
      title: `異常大量分點：${topAb.name}`,
      detail: `${topAb.id} ${topAb.name} 淨${topAb.netLots > 0 ? '買超' : '賣超'} ${Math.abs(topAb.netLots)} 張（佔總量 ${topAb.volumeSharePct}%），均價 ${topAb.costBasis} 元。`
    });
  }

  // 5. 三大法人動向
  if (ctx.institutionalDay) {
    const totalInst = Number(ctx.institutionalDay.total) || 0;
    const foreign = Number(ctx.institutionalDay.foreign) || 0;
    const trust = Number(ctx.institutionalDay.trust) || 0;
    if (totalInst > 50) {
      score += 8;
      signals.push({
        type: 'bull',
        title: '三大法人同步買超',
        detail: `外資 ${formatSigned(foreign)} 張、投信 ${formatSigned(trust)} 張，合計 ${formatSigned(totalInst)} 張。`
      });
    } else if (totalInst < -50) {
      score -= 8;
      signals.push({
        type: 'bear',
        title: '三大法人偏空調節',
        detail: `外資 ${formatSigned(foreign)} 張、投信 ${formatSigned(trust)} 張，合計 ${formatSigned(totalInst)} 張。`
      });
    }
  }

  // 6. 融資增減
  if (ctx.marginDay) {
    const marginDiff = Number(ctx.marginDay.marginDiff) || 0;
    if (marginDiff < -20 && ctx.mainForceNetLots > 0) {
      score += 6;
      signals.push({
        type: 'bull',
        title: '融資減肥、籌碼沉澱',
        detail: `融資減少 ${Math.abs(marginDiff)} 張且主力買超，散戶浮額有效清洗。`
      });
    } else if (marginDiff > 40 && ctx.mainForceNetLots < 0) {
      score -= 6;
      signals.push({
        type: 'warn',
        title: '融資大增、主力賣超',
        detail: `融資增加 ${marginDiff} 張但主力站在賣方，留意高檔套牢浮額。`
      });
    }
  }

  // 7. 囤貨分點加分
  if (ctx.hoardingBrokers.length >= 2) {
    score += 5;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let verdict = '中性震盪';
  let verdictTone = 'neutral';
  if (score >= 70) {
    verdict = '籌碼偏多集中';
    verdictTone = 'bull';
  } else if (score >= 58) {
    verdict = '溫和偏多整理';
    verdictTone = 'bull';
  } else if (score <= 32) {
    verdict = '籌碼偏空發散';
    verdictTone = 'bear';
  } else if (score <= 44) {
    verdict = '偏弱警戒調節';
    verdictTone = 'bear';
  }

  return {
    score,
    verdict,
    verdictTone,
    signals: signals.slice(0, 5)
  };
}

function sum(arr, fn) {
  let s = 0;
  for (const item of arr) s += fn(item);
  return s;
}

export function formatSigned(val, decimals = 1) {
  const n = Number(val) || 0;
  const fixed = Number.isInteger(n) ? n.toLocaleString('zh-TW') : n.toFixed(decimals);
  return n > 0 ? `+${fixed}` : `${fixed}`;
}

/**
 * 自動偵測股價波段轉折點（波段低點轉折 🔺 / 波段高點轉折 🔻 / 帶量轉強或轉弱）
 * @param {Array} prices 按日期排序的日行情陣列 [{ date, open, high, low, close, changePct, volumeLots }]
 */
export function detectPriceTurningPoints(prices = []) {
  const sorted = [...prices]
    .filter((p) => p && p.date && Number(p.close) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (sorted.length < 3) return [];

  const rawPivots = [];
  const n = sorted.length;

  // 1. 偵測局部波段低點與波段高點（標準左右 2 交易日窗口，尾端放寬為左右 1 交易日）
  for (let i = 1; i < n - 1; i++) {
    const w = i >= 2 && i <= n - 3 ? 2 : 1;
    const cur = sorted[i];
    let isLow = true;
    let isHigh = true;

    for (let k = i - w; k <= i + w; k++) {
      if (k === i) continue;
      if (sorted[k].close < cur.close) isLow = false;
      if (sorted[k].close > cur.close) isHigh = false;
    }

    // 確認非平坦橫盤（至少與窗口內一側有實質價差 >= 1.2%）
    if (isLow) {
      const maxNeighbor = Math.max(...sorted.slice(i - w, i + w + 1).map((x) => x.close));
      const swingPct = ((maxNeighbor - cur.close) / cur.close) * 100;
      if (swingPct >= 1.2) {
        rawPivots.push({ idx: i, type: 'low', label: '波段低點轉折', ...cur });
      }
    } else if (isHigh) {
      const minNeighbor = Math.min(...sorted.slice(i - w, i + w + 1).map((x) => x.close));
      const swingPct = ((cur.close - minNeighbor) / cur.close) * 100;
      if (swingPct >= 1.2) {
        rawPivots.push({ idx: i, type: 'high', label: '波段高點轉折', ...cur });
      }
    }
  }

  // 2. 合併相鄰同方向轉折（同為 low 取最低價；同為 high 取最高價）
  const pivots = [];
  for (const p of rawPivots) {
    const prev = pivots[pivots.length - 1];
    if (prev && prev.type === p.type) {
      if ((p.type === 'low' && p.close <= prev.close) || (p.type === 'high' && p.close >= prev.close)) {
        pivots[pivots.length - 1] = p;
      }
    } else {
      pivots.push(p);
    }
  }

  // 3. 偵測最新交易日是否為「帶量表態／急轉日」（例如突破或急殺 >= 2.2% 且量增）
  const lastIdx = n - 1;
  const last = sorted[lastIdx];
  const avgVol5 =
    sorted.slice(Math.max(0, lastIdx - 5), lastIdx).reduce((a, b) => a + (b.volumeLots || 0), 0) /
    Math.max(1, Math.min(5, lastIdx));
  const lastPct = Number(last.changePct) || 0;
  const alreadyHasLast = pivots.some((p) => p.idx === lastIdx);

  if (!alreadyHasLast && Math.abs(lastPct) >= 2.2 && (!avgVol5 || (last.volumeLots || 0) >= avgVol5 * 1.1)) {
    pivots.push({
      idx: lastIdx,
      type: lastPct > 0 ? 'low' : 'high',
      isLatestSignal: true,
      label: lastPct > 0 ? '帶量轉強表態' : '帶量轉弱警戒',
      ...last
    });
  }

  // 4. 計算每個轉折點之後的波段漲跌幅（至下一個反向轉折點或最新收盤價）
  return pivots.map((p, pi) => {
    const nextPivot = pivots[pi + 1];
    const target = nextPivot || sorted[n - 1];
    const movePct =
      target && target.idx > p.idx
        ? +(((target.close - p.close) / p.close) * 100).toFixed(2)
        : p.isLatestSignal
          ? +(Number(p.changePct) || 0).toFixed(2)
          : 0;

    return {
      ...p,
      movePct,
      nextDate: target && target.idx > p.idx ? target.date : null,
      nextClose: target && target.idx > p.idx ? target.close : null
    };
  });
}

/**
 * 分析各股價轉折點誰買誰賣，並產出「低買高賣神準分點榜」
 * @param {Array} prices 日行情陣列
 * @param {Array} brokerDays 分點每日資料陣列
 * @param {object} options { windowRadius: 1 | 0, customWatchIds: Set, realOnly: boolean }
 */
export function analyzeTurningPointBrokers(prices = [], brokerDays = [], options = {}) {
  const windowRadius = options.windowRadius ?? 1;
  const customWatchIds = options.customWatchIds || new Set();
  const realOnly = Boolean(options.realOnly);

  const sortedPrices = [...prices]
    .filter((p) => p && p.date && Number(p.close) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const turningPoints = detectPriceTurningPoints(sortedPrices);
  const filteredBrokerDays = realOnly
    ? brokerDays.filter((d) => d.source !== 'demo')
    : brokerDays;

  const brokerByDate = new Map(filteredBrokerDays.map((d) => [d.date, d]));
  const smartMap = new Map();

  const detailedTurns = turningPoints.map((tp) => {
    const startIdx = Math.max(0, tp.idx - windowRadius);
    const endIdx = Math.min(sortedPrices.length - 1, tp.idx + windowRadius);
    const windowDates = sortedPrices.slice(startIdx, endIdx + 1).map((p) => p.date);

    const matchedDays = windowDates.map((d) => brokerByDate.get(d)).filter(Boolean);
    const hasRealCsv = matchedDays.some((d) => d.source === 'csv' || d.source === 'api');
    const hasDemoOnly = matchedDays.length > 0 && !hasRealCsv;

    // 彙整此轉折窗口內的各分點買賣
    const bMap = new Map();
    let totalVolLots = 0;

    for (const day of matchedDays) {
      totalVolLots += Number(day.totalVolumeLots) || 0;
      for (const b of day.brokers || []) {
        let entry = bMap.get(b.id);
        if (!entry) {
          entry = {
            id: b.id,
            name: b.name,
            buyShares: 0,
            sellShares: 0,
            buyAmount: 0,
            sellAmount: 0
          };
          bMap.set(b.id, entry);
        }
        entry.buyShares += b.buyShares || 0;
        entry.sellShares += b.sellShares || 0;
        entry.buyAmount += b.buyAmount || 0;
        entry.sellAmount += b.sellAmount || 0;
      }
    }

    const brokers = Array.from(bMap.values()).map((b) => {
      const netShares = b.buyShares - b.sellShares;
      const buyLots = +(b.buyShares / 1000).toFixed(2);
      const sellLots = +(b.sellShares / 1000).toFixed(2);
      const netLots = +(netShares / 1000).toFixed(2);
      const avgBuyPrice = b.buyShares > 0 ? +(b.buyAmount / b.buyShares).toFixed(1) : 0;
      const avgSellPrice = b.sellShares > 0 ? +(b.sellAmount / b.sellShares).toFixed(1) : 0;
      const cls = classifyBroker(b.id, b.name, customWatchIds);
      return {
        ...b,
        netShares,
        buyLots,
        sellLots,
        netLots,
        avgBuyPrice,
        avgSellPrice,
        avgPrice: netLots >= 0 ? avgBuyPrice : avgSellPrice,
        ...cls
      };
    });

    const topBuyers = brokers
      .filter((b) => b.netLots > 0)
      .sort((a, b) => b.netLots - a.netLots)
      .slice(0, 6);

    const topSellers = brokers
      .filter((b) => b.netLots < 0)
      .sort((a, b) => a.netLots - b.netLots)
      .slice(0, 6);

    // 累計進「低買高賣神準分點榜」（僅計入有實際進出且具代表性的分點）
    for (const b of brokers) {
      if (Math.abs(b.netLots) < 5) continue;
      let sm = smartMap.get(b.id);
      if (!sm) {
        const cls = classifyBroker(b.id, b.name, customWatchIds);
        sm = {
          id: b.id,
          name: b.name,
          lowBuyLots: 0,
          highSellLots: 0,
          highBuyLots: 0,
          lowSellLots: 0,
          hits: 0,
          misses: 0,
          events: [],
          ...cls
        };
        smartMap.set(b.id, sm);
      }

      const isGoodCall =
        (tp.type === 'low' && b.netLots > 0) || (tp.type === 'high' && b.netLots < 0);

      if (tp.type === 'low') {
        if (b.netLots > 0) sm.lowBuyLots += b.netLots;
        else sm.lowSellLots += Math.abs(b.netLots);
      } else {
        if (b.netLots < 0) sm.highSellLots += Math.abs(b.netLots);
        else sm.highBuyLots += b.netLots;
      }

      if (isGoodCall) sm.hits += 1;
      else sm.misses += 1;

      sm.events.push({
        date: tp.date,
        type: tp.type,
        label: tp.label,
        close: tp.close,
        movePct: tp.movePct,
        netLots: b.netLots,
        avgPrice: b.avgPrice,
        isGoodCall,
        hasRealCsv
      });
    }

    return {
      ...tp,
      windowDates,
      matchedDates: matchedDays.map((d) => d.date),
      hasRealCsv,
      hasDemoOnly,
      missingBrokerData: matchedDays.length === 0,
      totalVolLots: +totalVolLots.toFixed(1),
      topBuyers,
      topSellers,
      allBrokers: brokers
    };
  });

  // 計算神準分點分數與角色稱號
  const smartBrokers = Array.from(smartMap.values())
    .map((s) => {
      const totalEvents = s.hits + s.misses;
      const winRate = totalEvents > 0 ? Math.round((s.hits / totalEvents) * 100) : 0;
      const goodLots = +(s.lowBuyLots + s.highSellLots).toFixed(1);
      const badLots = +(s.highBuyLots + s.lowSellLots).toFixed(1);
      const netSmartLots = +(goodLots - badLots).toFixed(1);

      let badge = '';
      let badgeTone = 'neutral';
      if (s.lowBuyLots >= 20 && s.highSellLots >= 20 && netSmartLots > 0) {
        badge = '波段贏家';
        badgeTone = 'bull';
      } else if (s.lowBuyLots >= 25 && s.lowBuyLots > s.lowSellLots * 1.5) {
        badge = '低點抄底王';
        badgeTone = 'bull';
      } else if (s.highSellLots >= 25 && s.highSellLots > s.highBuyLots * 1.5) {
        badge = '高點先知';
        badgeTone = 'bear';
      } else if (netSmartLots < -30 && s.misses > s.hits) {
        badge = '反指標';
        badgeTone = 'warn';
      }

      return {
        ...s,
        lowBuyLots: +s.lowBuyLots.toFixed(1),
        highSellLots: +s.highSellLots.toFixed(1),
        goodLots,
        badLots,
        netSmartLots,
        totalEvents,
        winRate,
        badge,
        badgeTone
      };
    })
    .filter((s) => s.netSmartLots > 0 || s.badge === '反指標')
    .sort((a, b) => b.netSmartLots - a.netSmartLots);

  const smartById = new Map(Array.from(smartMap.values()).map((s) => [s.id, s]));

  return {
    turningPoints: detailedTurns,
    smartBrokers: smartBrokers.filter((s) => s.netSmartLots > 0).slice(0, 10),
    antiBrokers: smartBrokers.filter((s) => s.badge === '反指標').slice(0, 5),
    smartById
  };
}

/**
 * 16 種常見台股 K 線型態圖鑑（對應：上下影線／光頭／光腳／錘子／倒錘／大陽大陰／一字／T字／倒T／十字）
 */
export const CANDLESTICK_GUIDE = [
  { id: 'marubozu_red', name: '無上下影線紅K（大陽線）', short: '大陽線', color: 'up', tone: '偏多強勢', desc: '開盤即最低、一路買盤推升至最高點收盤，多方氣勢最強。', sample: [10, 90, 90, 10] },
  { id: 'hammer_red', name: '長下影線紅K（錘子紅K）', short: '錘子紅K', color: 'up', tone: '止跌偏多', desc: '盤中一度下殺但低檔承接強勁反紅，出現在低檔常見止跌反轉訊號。', sample: [70, 92, 95, 10] },
  { id: 'inv_hammer_red', name: '長上影線紅K（倒錘紅K）', short: '倒錘紅K', color: 'up', tone: '上檔遇壓', desc: '盤中衝高但遭獲利賣壓拉回，高檔出現需留意上方反壓。', sample: [10, 32, 94, 8] },
  { id: 'shaved_head_red', name: '下影線紅K（光頭紅K）', short: '光頭紅K', color: 'up', tone: '低檔有撐', desc: '盤中先跌後漲並收在最高點，買盤力道一路延續至尾盤。', sample: [45, 90, 90, 15] },
  { id: 'shaved_bottom_red', name: '上影線紅K（光腳紅K）', short: '光腳紅K', color: 'up', tone: '多方偏強', desc: '開盤即最低點往上攻，雖遇高檔調節但仍守住紅K漲勢。', sample: [14, 58, 90, 14] },
  { id: 'spinning_red', name: '上下影線紅K', short: '紅K', color: 'up', tone: '多空拉鋸', desc: '盤中上下震盪、多空來回交戰，最終由多方小幅勝出收紅。', sample: [35, 68, 88, 16] },

  { id: 'marubozu_green', name: '無上下影線黑K（大陰線）', short: '大陰線', color: 'down', tone: '偏空強勢', desc: '開盤即最高、一路壓低收在最低點，空方賣壓最強。', sample: [90, 10, 90, 10] },
  { id: 'hammer_green', name: '長下影線黑K（錘子黑K）', short: '錘子黑K', color: 'down', tone: '低檔試撐', desc: '雖收黑但下方留長影線，代表低檔開始出現逢低買盤承接。', sample: [92, 70, 95, 10] },
  { id: 'inv_hammer_green', name: '長上影線黑K（倒錘黑K）', short: '倒錘黑K', color: 'down', tone: '轉弱警訊', desc: '盤中上攻失敗遭大量賣壓打落收黑，高檔出現常為轉弱警訊。', sample: [32, 10, 94, 8] },
  { id: 'shaved_head_green', name: '下影線黑K（光頭黑K）', short: '光頭黑K', color: 'down', tone: '空勢收斂', desc: '開高走低但尾盤有撐、收盤高於最低價，下殺力道略有減緩。', sample: [90, 45, 90, 15] },
  { id: 'shaved_bottom_green', name: '上影線黑K（光腳黑K）', short: '光腳黑K', color: 'down', tone: '空方偏強', desc: '盤中先拉高後一路下殺並收在最低點，空方力道延續至尾盤。', sample: [58, 14, 90, 14] },
  { id: 'spinning_green', name: '上下影線黑K', short: '黑K', color: 'down', tone: '多空拉鋸', desc: '盤中多空交戰拉鋸，最終由空方勝出收黑。', sample: [68, 35, 88, 16] },

  { id: 'four_price_doji', name: '一字線', short: '一字線', color: 'neutral', tone: '極端一致', desc: '開高低收幾乎相同（常見漲停或跌停鎖死），單邊趨勢極強。', sample: [50, 50, 50, 50] },
  { id: 'dragonfly_doji', name: 'T字線', short: 'T字線', color: 'up', tone: '強力止跌', desc: '開收同在最高點且留長下影線，低檔買盤極強，常見波段止跌訊號。', sample: [86, 86, 88, 12] },
  { id: 'gravestone_doji', name: '倒T字線', short: '倒T字線', color: 'down', tone: '高檔反壓', desc: '開收同在最低點且留長上影線，拉高全數回吐，高檔慎防反轉。', sample: [14, 14, 88, 12] },
  { id: 'doji', name: '十字線', short: '十字線', color: 'neutral', tone: '變盤前兆', desc: '開盤與收盤幾乎相等且上下有影線，多空力道均衡，波段高低點常為變盤訊號。', sample: [50, 50, 88, 12] }
];

const GUIDE_MAP = new Map(CANDLESTICK_GUIDE.map((g) => [g.id, g]));

/**
 * 辨識單根日 K 棒屬於 16 種型態中的哪一種，並標記是否值得在 K 線圖上主動顯示標籤
 */
export function classifyCandlestickPattern(bar) {
  const close = Number(bar?.close) || 0;
  const open = Number(bar?.open) > 0 ? Number(bar.open) : close;
  const high = Math.max(Number(bar?.high) > 0 ? Number(bar.high) : close, open, close);
  const low = Math.min(Number(bar?.low) > 0 ? Number(bar.low) : close, open, close);

  const range = high - low;
  const body = Math.abs(close - open);
  const upperShadow = high - Math.max(open, close);
  const lowerShadow = Math.min(open, close) - low;
  const bodyPctOfPrice = close > 0 ? (body / close) * 100 : 0;

  // 1. 一字線（全天幾乎無波動）
  if (range <= close * 0.001) {
    return { ...GUIDE_MAP.get('four_price_doji'), notable: true };
  }

  const bodyRatio = body / range;
  const upperRatio = upperShadow / range;
  const lowerRatio = lowerShadow / range;

  // 2. 十字／T字／倒T字系列（實體極小：佔整根振幅 < 10% 且實體跌幅/漲幅 < 0.35%）
  if (bodyRatio <= 0.1 || bodyPctOfPrice <= 0.3) {
    if (lowerRatio >= 0.55 && upperRatio <= 0.18) {
      return { ...GUIDE_MAP.get('dragonfly_doji'), notable: true };
    }
    if (upperRatio >= 0.55 && lowerRatio <= 0.18) {
      return { ...GUIDE_MAP.get('gravestone_doji'), notable: true };
    }
    return { ...GUIDE_MAP.get('doji'), notable: true };
  }

  const isRed = close > open;
  const noUpper = upperRatio <= 0.08;
  const noLower = lowerRatio <= 0.08;

  // 3. 無上下影線（大陽線 / 大陰線）
  if (noUpper && noLower) {
    return { ...GUIDE_MAP.get(isRed ? 'marubozu_red' : 'marubozu_green'), notable: true };
  }

  // 4. 長下影線（錘子紅K / 錘子黑K）：下影線 >= 實體 1.5 倍且佔整根 >= 48%
  if (lowerShadow >= body * 1.5 && lowerRatio >= 0.48 && upperRatio <= 0.22) {
    return { ...GUIDE_MAP.get(isRed ? 'hammer_red' : 'hammer_green'), notable: true };
  }

  // 5. 長上影線（倒錘紅K / 倒錘黑K）：上影線 >= 實體 1.5 倍且佔整根 >= 48%
  if (upperShadow >= body * 1.5 && upperRatio >= 0.48 && lowerRatio <= 0.22) {
    return { ...GUIDE_MAP.get(isRed ? 'inv_hammer_red' : 'inv_hammer_green'), notable: true };
  }

  // 6. 光頭（僅下影線）
  if (noUpper && !noLower) {
    return { ...GUIDE_MAP.get(isRed ? 'shaved_head_red' : 'shaved_head_green'), notable: bodyPctOfPrice >= 1.5 || lowerRatio >= 0.3 };
  }

  // 7. 光腳（僅上影線）
  if (!noUpper && noLower) {
    return { ...GUIDE_MAP.get(isRed ? 'shaved_bottom_red' : 'shaved_bottom_green'), notable: bodyPctOfPrice >= 1.5 || upperRatio >= 0.3 };
  }

  // 8. 一般上下影線紅K / 黑K
  return { ...GUIDE_MAP.get(isRed ? 'spinning_red' : 'spinning_green'), notable: false };
}

/**
 * 偵測盤中分時走勢的顯著上下轉折（ZigZag 波段演算法），確保涵蓋盤中最高／最低與主要急拉急殺轉折點
 */
function detectIntradaySwings(enrichedBars, prevClose) {
  const n = enrichedBars.length;
  if (n < 3) return [];

  const highs = enrichedBars.map((b) => b.h);
  const lows = enrichedBars.map((b) => b.l);
  const dayHigh = Math.max(...highs);
  const dayLow = Math.min(...lows);
  const ref = prevClose > 0 ? prevClose : enrichedBars[0].c;
  const dayRangePct = ref > 0 ? ((dayHigh - dayLow) / ref) * 100 : 0;

  // 動態轉折門檻：至少 1.0%，並隨當日振幅調整（約為全日振幅的 30%，上限 2.2%）
  const thresholdPct = Math.max(1.0, Math.min(2.2, dayRangePct * 0.3));
  const threshold = ref * (thresholdPct / 100);

  const swings = [];
  let dir = 0; // 1 = 上漲段尋找高點, -1 = 下跌段尋找低點
  let extIdx = 0;
  let extPrice = enrichedBars[0].c;

  for (let i = 1; i < n; i++) {
    const b = enrichedBars[i];
    if (dir === 0) {
      if (b.h - extPrice >= threshold) {
        swings.push({ type: 'low', idx: extIdx, price: enrichedBars[extIdx].l });
        dir = 1;
        extIdx = i;
        extPrice = b.h;
      } else if (extPrice - b.l >= threshold) {
        swings.push({ type: 'high', idx: extIdx, price: enrichedBars[extIdx].h });
        dir = -1;
        extIdx = i;
        extPrice = b.l;
      } else if (b.l < enrichedBars[extIdx].l) {
        extIdx = i;
        extPrice = b.l;
      } else if (b.h > enrichedBars[extIdx].h) {
        extIdx = i;
        extPrice = b.h;
      }
    } else if (dir === 1) {
      if (b.h >= extPrice) {
        extIdx = i;
        extPrice = b.h;
      } else if (extPrice - b.l >= threshold) {
        swings.push({ type: 'high', idx: extIdx, price: extPrice });
        dir = -1;
        extIdx = i;
        extPrice = b.l;
      }
    } else if (dir === -1) {
      if (b.l <= extPrice) {
        extIdx = i;
        extPrice = b.l;
      } else if (b.h - extPrice >= threshold) {
        swings.push({ type: 'low', idx: extIdx, price: extPrice });
        dir = 1;
        extIdx = i;
        extPrice = b.h;
      }
    }
  }

  // 收尾最後一段極值（若不在最尾一根且具實質振幅）
  if (dir !== 0 && extIdx < n - 1) {
    const lastSwing = swings[swings.length - 1];
    if (!lastSwing || lastSwing.idx !== extIdx) {
      swings.push({ type: dir === 1 ? 'high' : 'low', idx: extIdx, price: extPrice });
    }
  }

  // 確保全日最低點與最高點一定在名單中
  let absLowIdx = 0;
  let absHighIdx = 0;
  for (let i = 1; i < n; i++) {
    if (enrichedBars[i].l < enrichedBars[absLowIdx].l) absLowIdx = i;
    if (enrichedBars[i].h > enrichedBars[absHighIdx].h) absHighIdx = i;
  }

  if (!swings.some((s) => s.type === 'low' && Math.abs(s.idx - absLowIdx) <= 2)) {
    swings.push({ type: 'low', idx: absLowIdx, price: enrichedBars[absLowIdx].l });
  }
  if (absHighIdx !== absLowIdx && !swings.some((s) => s.type === 'high' && Math.abs(s.idx - absHighIdx) <= 2)) {
    swings.push({ type: 'high', idx: absHighIdx, price: enrichedBars[absHighIdx].h });
  }

  // 依時間排序並去除重複點（相隔 < 20 分鐘或同方向且價差 < 0.4% 的重複高／低點合併為一個）
  swings.sort((a, b) => a.idx - b.idx);
  const cleaned = [];
  for (const s of swings) {
    const prev = cleaned[cleaned.length - 1];
    const sameSideNearPrice =
      prev &&
      prev.type === s.type &&
      (s.idx - prev.idx < 4 || Math.abs(s.price - prev.price) / Math.max(1, prev.price) < 0.004);

    if (sameSideNearPrice) {
      if ((s.type === 'low' && s.price < prev.price) || (s.type === 'high' && s.price > prev.price)) {
        cleaned[cleaned.length - 1] = s;
      }
    } else if (prev && s.idx - prev.idx < 2) {
      continue;
    } else {
      cleaned.push(s);
    }
  }

  // 若同一側（同為 high 或同為 low）超過 2 個，只保留最具代表性的 2 個（避免上下標註欄過度擁擠）
  const keepMaxPerSide = (list, side, extremeIdx) => {
    const sideItems = list.filter((x) => x.type === side);
    if (sideItems.length <= 2) return sideItems;
    return sideItems
      .map((s) => ({ ...s, prio: (s.idx === extremeIdx ? 1000 : 0) + Math.abs(s.price - (dayHigh + dayLow) / 2) }))
      .sort((a, b) => b.prio - a.prio)
      .slice(0, 2);
  };
  const finalSwings = [
    ...keepMaxPerSide(cleaned, 'low', absLowIdx),
    ...keepMaxPerSide(cleaned, 'high', absHighIdx)
  ].sort((a, b) => a.idx - b.idx);

  return finalSwings.map((s, k) => {
    const bar = enrichedBars[s.idx];
    const isAbsLow = s.idx === absLowIdx;
    const isAbsHigh = s.idx === absHighIdx;
    const title = isAbsLow
      ? '盤中最低轉折'
      : isAbsHigh
        ? '盤中最高轉折'
        : s.type === 'low'
          ? '盤中回測止跌'
          : '盤中急拉遇壓';
    return {
      id: `pv_${k}_${s.idx}`,
      type: s.type,
      idx: s.idx,
      time: bar.t,
      price: s.price,
      close: bar.c,
      vol: bar.v,
      title,
      label: `${title} ${bar.t}`
    };
  });
}

function matchBrokersNearPrice(brokerDay, targetPrice, band, customWatchIds) {
  const minP = +(targetPrice - band).toFixed(2);
  const maxP = +(targetPrice + band).toFixed(2);
  const buyers = [];
  const sellers = [];
  let hasExactLevels = false;

  if (!brokerDay || !Array.isArray(brokerDay.brokers)) {
    return { minP, maxP, buyers, sellers, hasExactLevels };
  }

  for (const b of brokerDay.brokers) {
    const cls = classifyBroker(b.id, b.name, customWatchIds);
    if (Array.isArray(b.levels) && b.levels.length > 0) {
      hasExactLevels = true;
      let bSh = 0;
      let bAmt = 0;
      let sSh = 0;
      let sAmt = 0;
      for (const lv of b.levels) {
        const p = Number(lv[0]);
        if (p >= minP && p <= maxP) {
          const buy = Number(lv[1]) || 0;
          const sell = Number(lv[2]) || 0;
          bSh += buy;
          bAmt += buy * p;
          sSh += sell;
          sAmt += sell * p;
        }
      }
      if (bSh >= 1000) {
        buyers.push({
          id: b.id,
          name: b.name,
          lots: +(bSh / 1000).toFixed(1),
          avgPrice: +(bAmt / bSh).toFixed(1),
          netLots: +(b.netShares / 1000).toFixed(1),
          ...cls
        });
      }
      if (sSh >= 1000) {
        sellers.push({
          id: b.id,
          name: b.name,
          lots: +(sSh / 1000).toFixed(1),
          avgPrice: +(sAmt / sSh).toFixed(1),
          netLots: +(b.netShares / 1000).toFixed(1),
          ...cls
        });
      }
    } else {
      // 向下相容尚未含 levels 的舊快取 CSV：依分點均價落點比對
      const netLots = +(b.netShares / 1000).toFixed(1);
      const tol = band * 1.8;
      if (netLots >= 2 && b.avgBuyPrice > 0 && Math.abs(b.avgBuyPrice - targetPrice) <= tol) {
        buyers.push({ id: b.id, name: b.name, lots: netLots, avgPrice: b.avgBuyPrice, netLots, ...cls });
      }
      if (netLots <= -2 && b.avgSellPrice > 0 && Math.abs(b.avgSellPrice - targetPrice) <= tol) {
        sellers.push({ id: b.id, name: b.name, lots: Math.abs(netLots), avgPrice: b.avgSellPrice, netLots, ...cls });
      }
    }
  }

  buyers.sort((a, b) => b.lots - a.lots);
  sellers.sort((a, b) => b.lots - a.lots);

  // 若舊版 CSV 均價區間過窄導致無資料，放寬取當日整體前 3 名買賣超並標記為推估
  if (!hasExactLevels && buyers.length === 0 && sellers.length === 0) {
    for (const b of brokerDay.brokers) {
      const cls = classifyBroker(b.id, b.name, customWatchIds);
      const netLots = +(b.netShares / 1000).toFixed(1);
      if (netLots > 0) buyers.push({ id: b.id, name: b.name, lots: netLots, avgPrice: b.avgBuyPrice, netLots, ...cls });
      if (netLots < 0) sellers.push({ id: b.id, name: b.name, lots: Math.abs(netLots), avgPrice: b.avgSellPrice, netLots, ...cls });
    }
    buyers.sort((a, b) => b.lots - a.lots);
    sellers.sort((a, b) => b.lots - a.lots);
  }

  return {
    minP,
    maxP,
    buyers: buyers.slice(0, 5),
    sellers: sellers.slice(0, 5),
    hasExactLevels
  };
}

function shortBrokerName(name) {
  const s = String(name || '').replace(/台灣|新加坡商|美商|港商|綜合/g, '').trim();
  return s.length > 4 ? s.slice(0, 4) : s;
}

/**
 * 分析當日盤中走勢（09:00–13:30）的所有顯著上下轉折點，
 * 並在每個轉折點自動對應當日 CSV 該價位區間的買超／賣超主力分點，供直接標示於走勢圖上。
 */
export function analyzeIntradayTurningPoints(intradayBars = [], priceDay = null, brokerDay = null, customWatchIds = new Set()) {
  const bars = Array.isArray(intradayBars) ? intradayBars.filter((b) => b && b.t && Number(b.c) > 0) : [];
  const prevClose =
    priceDay && Number(priceDay.close) > 0
      ? +(Number(priceDay.close) - (Number(priceDay.change) || 0)).toFixed(2)
      : bars.length > 0
        ? Number(bars[0].o || bars[0].c)
        : 0;

  let dayHigh = priceDay?.high ? Number(priceDay.high) : 0;
  let dayLow = priceDay?.low ? Number(priceDay.low) : Infinity;

  let cumPV = 0;
  let cumV = 0;
  const enrichedBars = bars.map((b) => {
    const c = Number(b.c);
    const h = Math.max(Number(b.h) || c, c);
    const l = Math.min(Number(b.l) || c, c);
    const v = Math.max(0, Number(b.v) || 0);
    cumPV += ((h + l + c) / 3) * (v > 0 ? v : 1);
    cumV += v > 0 ? v : 1;

    if (h > dayHigh) dayHigh = h;
    if (l < dayLow) dayLow = l;

    return {
      ...b,
      o: Number(b.o) || c,
      h,
      l,
      c,
      v,
      vwap: +(cumPV / Math.max(1, cumV)).toFixed(2)
    };
  });

  if (!Number.isFinite(dayLow)) dayLow = priceDay?.close || 0;
  if (dayHigh <= 0) dayHigh = priceDay?.close || 0;

  const span = Math.max(1, dayHigh - dayLow);
  const lowZoneMax = +(dayLow + span * 0.35).toFixed(2);
  const highZoneMin = +(dayHigh - span * 0.35).toFixed(2);
  const pivotBand = Math.max(5, +(span * 0.16).toFixed(2));

  const rawSwings = detectIntradaySwings(enrichedBars, prevClose);
  let hasExactLevels = false;

  const pivots = rawSwings.map((pv) => {
    const matched = matchBrokersNearPrice(brokerDay, pv.price, pivotBand, customWatchIds);
    if (matched.hasExactLevels) hasExactLevels = true;

    const topB = matched.buyers[0];
    const topS = matched.sellers[0];
    const tagParts = [];
    if (pv.type === 'low') {
      if (topB) tagParts.push(`買 ${shortBrokerName(topB.name)}+${Math.round(topB.lots)}`);
      if (topS) tagParts.push(`賣 ${shortBrokerName(topS.name)}-${Math.round(topS.lots)}`);
    } else {
      if (topS) tagParts.push(`賣 ${shortBrokerName(topS.name)}-${Math.round(topS.lots)}`);
      if (topB) tagParts.push(`買 ${shortBrokerName(topB.name)}+${Math.round(topB.lots)}`);
    }

    return {
      ...pv,
      bandMin: matched.minP,
      bandMax: matched.maxP,
      topBuyers: matched.buyers,
      topSellers: matched.sellers,
      calloutText: tagParts.length ? tagParts.join(' / ') : '待匯入CSV'
    };
  });

  // 向下相容欄位
  const lowPivot = pivots.find((p) => p.type === 'low') || pivots[0];
  const highPivot = pivots.find((p) => p.type === 'high') || pivots[pivots.length - 1];

  return {
    bars: enrichedBars,
    prevClose,
    dayHigh,
    dayLow,
    lowZoneMax,
    highZoneMin,
    pivots,
    hasExactLevels,
    lowZoneBuyers: lowPivot?.topBuyers || [],
    highZoneSellers: highPivot?.topSellers || []
  };
}



