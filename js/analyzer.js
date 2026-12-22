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
