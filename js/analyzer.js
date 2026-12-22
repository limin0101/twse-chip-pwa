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
 * 計算台股常用日 K 技術分析指標：
 * - MA5, MA10, MA20
 * - 布林通道 BB(20, 2)：upper / mid / lower
 * - KD(9, 3, 3)：RSV / K / D
 * - MACD(12, 26, 9)：DIF / DEA / OSC
 * - RSI(6, 12)
 */
export function computeTechnicalIndicators(prices = []) {
  const sorted = [...prices]
    .filter((p) => p && p.date && Number(p.close) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const n = sorted.length;
  if (n === 0) return [];

  const rows = sorted.map((p) => {
    const close = Number(p.close);
    const open = Number(p.open) > 0 ? Number(p.open) : close;
    const high = Math.max(Number(p.high) > 0 ? Number(p.high) : close, open, close);
    const low = Math.min(Number(p.low) > 0 ? Number(p.low) : close, open, close);
    return {
      ...p,
      open,
      high,
      low,
      close,
      volumeLots: Number(p.volumeLots) || 0,
      ma5: null,
      ma10: null,
      ma20: null,
      bbUpper: null,
      bbMid: null,
      bbLower: null,
      k: null,
      d: null,
      dif: null,
      dea: null,
      osc: null,
      rsi6: null,
      rsi12: null
    };
  });

  // 1. MA5 / MA10 / MA20 & Bollinger Bands (20, 2)
  for (let i = 0; i < n; i++) {
    const avg = (period) => {
      if (i + 1 < period) return null;
      let s = 0;
      for (let j = i - period + 1; j <= i; j++) s += rows[j].close;
      return +(s / period).toFixed(2);
    };
    rows[i].ma5 = avg(5);
    rows[i].ma10 = avg(10);
    rows[i].ma20 = avg(20);

    if (i + 1 >= 20) {
      const mean = rows[i].ma20;
      let sq = 0;
      for (let j = i - 19; j <= i; j++) {
        const diff = rows[j].close - mean;
        sq += diff * diff;
      }
      const std = Math.sqrt(sq / 20);
      rows[i].bbMid = mean;
      rows[i].bbUpper = +(mean + 2 * std).toFixed(2);
      rows[i].bbLower = +(mean - 2 * std).toFixed(2);
    }
  }

  // 2. KD(9, 3, 3)
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 8);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let j = start; j <= i; j++) {
      if (rows[j].low < lowest) lowest = rows[j].low;
      if (rows[j].high > highest) highest = rows[j].high;
    }
    const rsv = highest > lowest ? ((rows[i].close - lowest) / (highest - lowest)) * 100 : 50;
    const k = (2 / 3) * prevK + (1 / 3) * rsv;
    const d = (2 / 3) * prevD + (1 / 3) * k;
    rows[i].k = +k.toFixed(1);
    rows[i].d = +d.toFixed(1);
    prevK = k;
    prevD = d;
  }

  // 3. MACD(12, 26, 9)
  let ema12 = rows[0].close;
  let ema26 = rows[0].close;
  let dea = 0;
  const a12 = 2 / 13;
  const a26 = 2 / 27;
  const a9 = 2 / 10;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      ema12 = rows[i].close * a12 + ema12 * (1 - a12);
      ema26 = rows[i].close * a26 + ema26 * (1 - a26);
    }
    const dif = ema12 - ema26;
    dea = i === 0 ? dif : dif * a9 + dea * (1 - a9);
    const osc = dif - dea;
    rows[i].dif = +dif.toFixed(2);
    rows[i].dea = +dea.toFixed(2);
    rows[i].osc = +osc.toFixed(2);
  }

  // 4. RSI(6) & RSI(12)（Wilder 平滑）
  const calcRsiSeries = (period, key) => {
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = 1; i < n; i++) {
      const ch = rows[i].close - rows[i - 1].close;
      const gain = ch > 0 ? ch : 0;
      const loss = ch < 0 ? -ch : 0;
      if (i < period) {
        avgGain += gain;
        avgLoss += loss;
      } else if (i === period) {
        avgGain = (avgGain + gain) / period;
        avgLoss = (avgLoss + loss) / period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        rows[i][key] = +(100 - 100 / (1 + rs)).toFixed(1);
      } else {
        avgGain = (avgGain * (period - 1) + gain) / period;
        avgLoss = (avgLoss * (period - 1) + loss) / period;
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        rows[i][key] = +(100 - 100 / (1 + rs)).toFixed(1);
      }
    }
  };
  calcRsiSeries(6, 'rsi6');
  calcRsiSeries(12, 'rsi12');

  return rows;
}

/**
 * 分析當日盤中走勢（09:00–13:30）的盤中高低點轉折，
 * 並比對該日分點 CSV 的逐價位明細（或均價落點），找出在低點價區抄底與高點價區出貨的主力。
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

  // 計算盤中累計 VWAP 與找出盤中高低點轉折
  let cumPV = 0;
  let cumV = 0;
  let highIdx = -1;
  let lowIdx = -1;

  const enrichedBars = bars.map((b, idx) => {
    const c = Number(b.c);
    const h = Math.max(Number(b.h) || c, c);
    const l = Math.min(Number(b.l) || c, c);
    const v = Math.max(0, Number(b.v) || 0);
    cumPV += ((h + l + c) / 3) * (v > 0 ? v : 1);
    cumV += v > 0 ? v : 1;

    if (highIdx === -1 || h >= bars[highIdx].h) highIdx = idx;
    if (lowIdx === -1 || l <= bars[lowIdx].l) lowIdx = idx;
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

  // 盤中轉折事件清單：盤中最低點轉折 + 盤中最高點轉折（依時間順序）
  const pivots = [];
  if (enrichedBars.length >= 2) {
    if (lowIdx >= 0) {
      const lb = enrichedBars[lowIdx];
      pivots.push({
        id: 'low',
        type: 'low',
        time: lb.t,
        price: lb.l,
        close: lb.c,
        label: `盤中低點 ${lb.t}`,
        idx: lowIdx
      });
    }
    if (highIdx >= 0 && highIdx !== lowIdx) {
      const hb = enrichedBars[highIdx];
      pivots.push({
        id: 'high',
        type: 'high',
        time: hb.t,
        price: hb.h,
        close: hb.c,
        label: `盤中高點 ${hb.t}`,
        idx: highIdx
      });
    }
    pivots.sort((a, b) => a.idx - b.idx);
  }

  // 定義當日「低點價區」（最低價 ~ 下緣 35%）與「高點價區」（上緣 35% ~ 最高價）
  const span = Math.max(1, dayHigh - dayLow);
  const lowZoneMax = +(dayLow + span * 0.35).toFixed(2);
  const highZoneMin = +(dayHigh - span * 0.35).toFixed(2);

  // 統計低點價區誰買最多、高點價區誰賣最多
  const lowZoneBuyers = [];
  const highZoneSellers = [];
  let hasExactLevels = false;

  if (brokerDay && Array.isArray(brokerDay.brokers)) {
    for (const b of brokerDay.brokers) {
      const cls = classifyBroker(b.id, b.name, customWatchIds);
      if (Array.isArray(b.levels) && b.levels.length > 0) {
        hasExactLevels = true;
        let lowBuySh = 0;
        let lowBuyAmt = 0;
        let highSellSh = 0;
        let highSellAmt = 0;

        for (const lv of b.levels) {
          const p = Number(lv[0]);
          const bSh = Number(lv[1]) || 0;
          const sSh = Number(lv[2]) || 0;
          if (p <= lowZoneMax && bSh > 0) {
            lowBuySh += bSh;
            lowBuyAmt += bSh * p;
          }
          if (p >= highZoneMin && sSh > 0) {
            highSellSh += sSh;
            highSellAmt += sSh * p;
          }
        }

        if (lowBuySh >= 1000) {
          lowZoneBuyers.push({
            id: b.id,
            name: b.name,
            lots: +(lowBuySh / 1000).toFixed(2),
            avgPrice: +(lowBuyAmt / lowBuySh).toFixed(1),
            netLots: +(b.netShares / 1000).toFixed(2),
            ...cls
          });
        }
        if (highSellSh >= 1000) {
          highZoneSellers.push({
            id: b.id,
            name: b.name,
            lots: +(highSellSh / 1000).toFixed(2),
            avgPrice: +(highSellAmt / highSellSh).toFixed(1),
            netLots: +(b.netShares / 1000).toFixed(2),
            ...cls
          });
        }
      } else {
        // 向下相容舊版已存 IndexedDB（尚無 levels 欄位）：改用分點買均價／賣均價判斷是否落在低點／高點價區
        const netLots = +(b.netShares / 1000).toFixed(2);
        if (netLots >= 3 && b.avgBuyPrice > 0 && b.avgBuyPrice <= lowZoneMax + span * 0.15) {
          lowZoneBuyers.push({
            id: b.id,
            name: b.name,
            lots: netLots,
            avgPrice: b.avgBuyPrice,
            netLots,
            ...cls
          });
        }
        if (netLots <= -3 && b.avgSellPrice > 0 && b.avgSellPrice >= highZoneMin - span * 0.15) {
          highZoneSellers.push({
            id: b.id,
            name: b.name,
            lots: Math.abs(netLots),
            avgPrice: b.avgSellPrice,
            netLots,
            ...cls
          });
        }
      }
    }
  }

  lowZoneBuyers.sort((a, b) => b.lots - a.lots);
  highZoneSellers.sort((a, b) => b.lots - a.lots);

  return {
    bars: enrichedBars,
    prevClose,
    dayHigh,
    dayLow,
    lowZoneMax,
    highZoneMin,
    pivots,
    hasExactLevels,
    lowZoneBuyers: lowZoneBuyers.slice(0, 6),
    highZoneSellers: highZoneSellers.slice(0, 6)
  };
}


