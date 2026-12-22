// 零相依輕量 SVG 圖表元件（離線 PWA 友善，支援台股紅買綠賣色彩與響應式寬度）

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function shortDate(d) {
  return d ? d.slice(5) : '';
}

/**
 * 主力買賣超柱狀圖 + 股價走勢折線
 */
export function renderMainForceChart(series, priceMap = new Map()) {
  if (!series || series.length === 0) {
    return '<div class="empty-chart">尚無足夠每日分點資料</div>';
  }

  const data = series.slice(-20);
  const W = 560;
  const H = 196;
  const padL = 42;
  const padR = 44;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = data.map((d) => d.mainForceNetLots || 0);
  const maxAbs = Math.max(10, ...vals.map((v) => Math.abs(v))) * 1.15;
  const zeroY = padT + plotH / 2;

  const prices = data.map((d) => priceMap.get(d.date) || d.vwap || 0).filter((p) => p > 0);
  const minP = prices.length ? Math.min(...prices) * 0.985 : 0;
  const maxP = prices.length ? Math.max(...prices) * 1.015 : 1;
  const pSpan = Math.max(1, maxP - minP);

  const step = plotW / Math.max(1, data.length);
  const barW = Math.max(5, Math.min(18, step * 0.56));

  let barsSvg = '';
  let labelsSvg = '';
  const linePts = [];

  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const v = d.mainForceNetLots || 0;
    const barH = (Math.abs(v) / maxAbs) * (plotH / 2);
    const y = v >= 0 ? zeroY - barH : zeroY;
    const cls = v >= 0 ? 'fill-up' : 'fill-down';

    barsSvg += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, barH).toFixed(1)}" rx="2" class="${cls}">
      <title>${esc(d.date)} 主力: ${v > 0 ? '+' : ''}${v} 張</title>
    </rect>`;

    const p = priceMap.get(d.date) || d.vwap || 0;
    if (p > 0) {
      const py = padT + plotH - ((p - minP) / pSpan) * plotH;
      linePts.push({ x: cx, y: py, p, date: d.date });
    }

    if (idx === 0 || idx === data.length - 1 || idx === Math.floor(data.length / 2)) {
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  let priceLineSvg = '';
  if (linePts.length >= 2) {
    const pathD = linePts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
    priceLineSvg = `<path d="${pathD}" fill="none" class="stroke-price" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    priceLineSvg += linePts
      .map(
        (pt) =>
          `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.6" class="fill-price"><title>${esc(pt.date)} 參考價: ${pt.p}</title></circle>`
      )
      .join('');
  }

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="主力買賣超與股價趨勢">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" class="chart-zero"/>
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" class="chart-grid"/>
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" class="chart-axis">+${Math.round(maxAbs)}</text>
      <text x="${padL - 6}" y="${zeroY + 4}" text-anchor="end" class="chart-axis">0</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" class="chart-axis">-${Math.round(maxAbs)}</text>
      ${prices.length ? `<text x="${W - padR + 6}" y="${padT + 4}" text-anchor="start" class="chart-axis-price">${Math.round(maxP)}</text>
      <text x="${W - padR + 6}" y="${H - padB + 4}" text-anchor="start" class="chart-axis-price">${Math.round(minP)}</text>` : ''}
      ${barsSvg}
      ${priceLineSvg}
      ${labelsSvg}
    </svg>
  `;
}

/**
 * 三大法人每日買賣超群組柱狀圖
 */
export function renderInstitutionalChart(instList) {
  if (!instList || instList.length === 0) {
    return '<div class="empty-chart">尚無三大法人資料</div>';
  }

  const data = instList.slice(-15);
  const W = 560;
  const H = 192;
  const padL = 44;
  const padR = 14;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const zeroY = padT + plotH / 2;

  const allVals = data.flatMap((d) => [d.foreign || 0, d.trust || 0, d.dealer || 0]);
  const maxAbs = Math.max(10, ...allVals.map((v) => Math.abs(v))) * 1.15;

  const step = plotW / Math.max(1, data.length);
  const subW = Math.max(3, Math.min(8, (step * 0.72) / 3));

  let barsSvg = '';
  let labelsSvg = '';

  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const cols = [
      { v: d.foreign || 0, cls: 'fill-foreign', name: '外資' },
      { v: d.trust || 0, cls: 'fill-trust', name: '投信' },
      { v: d.dealer || 0, cls: 'fill-dealer', name: '自營商' }
    ];

    cols.forEach((c, ci) => {
      const x = cx + (ci - 1) * (subW + 1.5) - subW / 2;
      const h = (Math.abs(c.v) / maxAbs) * (plotH / 2);
      const y = c.v >= 0 ? zeroY - h : zeroY;
      barsSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${subW.toFixed(1)}" height="${Math.max(1.2, h).toFixed(1)}" rx="1.5" class="${c.cls}">
        <title>${esc(d.date)} ${c.name}: ${c.v > 0 ? '+' : ''}${c.v} 張</title>
      </rect>`;
    });

    if (idx === 0 || idx === data.length - 1 || idx === Math.floor(data.length / 2)) {
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="三大法人買賣超趨勢">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" class="chart-zero"/>
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" class="chart-grid"/>
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" class="chart-axis">+${Math.round(maxAbs)}</text>
      <text x="${padL - 6}" y="${zeroY + 4}" text-anchor="end" class="chart-axis">0</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" class="chart-axis">-${Math.round(maxAbs)}</text>
      ${barsSvg}
      ${labelsSvg}
    </svg>
  `;
}

/**
 * 融資餘額折線 + 融資日增減柱狀圖
 */
export function renderMarginChart(marginList) {
  if (!marginList || marginList.length === 0) {
    return '<div class="empty-chart">尚無融資融券資料</div>';
  }

  const data = marginList.slice(-15);
  const W = 560;
  const H = 176;
  const padL = 48;
  const padR = 44;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const balances = data.map((d) => d.marginBalance || 0);
  const minB = Math.min(...balances) * 0.96;
  const maxB = Math.max(...balances) * 1.04;
  const bSpan = Math.max(10, maxB - minB);

  const diffs = data.map((d) => d.marginDiff || 0);
  const maxDiff = Math.max(10, ...diffs.map((v) => Math.abs(v))) * 1.2;
  const zeroY = padT + plotH * 0.65;

  const step = plotW / Math.max(1, data.length);
  const barW = Math.max(5, Math.min(14, step * 0.45));

  let barsSvg = '';
  let labelsSvg = '';
  const pts = [];

  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const diff = d.marginDiff || 0;
    const bh = (Math.abs(diff) / maxDiff) * (plotH * 0.32);
    const by = diff >= 0 ? zeroY - bh : zeroY;
    barsSvg += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.2, bh).toFixed(1)}" rx="1.5" class="${diff >= 0 ? 'fill-up-soft' : 'fill-down-soft'}">
      <title>${esc(d.date)} 融資增減: ${diff > 0 ? '+' : ''}${diff} 張</title>
    </rect>`;

    const byLine = padT + plotH - (((d.marginBalance || 0) - minB) / bSpan) * plotH;
    pts.push({ x: cx, y: byLine, val: d.marginBalance || 0, date: d.date });

    if (idx === 0 || idx === data.length - 1 || idx === Math.floor(data.length / 2)) {
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  const lineD = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const dotsSvg = pts
    .map(
      (pt) =>
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.5" class="fill-margin"><title>${esc(pt.date)} 融資餘額: ${pt.val.toLocaleString()} 張</title></circle>`
    )
    .join('');

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="融資餘額與增減趨勢">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" class="chart-zero"/>
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" class="chart-grid"/>
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" class="chart-axis">${Math.round(maxB).toLocaleString()}</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" class="chart-axis">${Math.round(minB).toLocaleString()}</text>
      <text x="${W - padR + 6}" y="${zeroY + 4}" text-anchor="start" class="chart-axis">±${Math.round(maxDiff)}</text>
      ${barsSvg}
      <path d="${lineD}" fill="none" class="stroke-margin" stroke-width="2" stroke-linejoin="round"/>
      ${dotsSvg}
      ${labelsSvg}
    </svg>
  `;
}

/**
 * 單一分點歷史進出迷你柱狀圖（詳情抽屜內使用）
 */
export function renderBrokerHistoryChart(history) {
  if (!history || history.length === 0) return '';
  const data = history.slice(-15);
  const W = 360;
  const H = 110;
  const padL = 34;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const zeroY = padT + plotH / 2;
  const maxAbs = Math.max(5, ...data.map((d) => Math.abs(d.netLots || 0))) * 1.15;
  const step = plotW / Math.max(1, data.length);
  const barW = Math.max(6, Math.min(18, step * 0.58));

  let bars = '';
  let labels = '';
  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const v = d.netLots || 0;
    const h = (Math.abs(v) / maxAbs) * (plotH / 2);
    const y = v >= 0 ? zeroY - h : zeroY;
    bars += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, h).toFixed(1)}" rx="2" class="${v >= 0 ? 'fill-up' : 'fill-down'}">
      <title>${esc(d.date)}: ${v > 0 ? '+' : ''}${v} 張</title>
    </rect>`;
    if (idx === 0 || idx === data.length - 1) {
      labels += `<text x="${cx.toFixed(1)}" y="${H - 5}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart">
      <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" class="chart-zero"/>
      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="chart-axis">+${Math.round(maxAbs)}</text>
      <text x="${padL - 5}" y="${H - padB + 4}" text-anchor="end" class="chart-axis">-${Math.round(maxAbs)}</text>
      ${bars}
      ${labels}
    </svg>
  `;
}

/**
 * 股價轉折點台股 K 線圖（支援 MA5/10/20、布林通道 BB(20,2) 主圖疊加，以及 VOL / KD / MACD / RSI 副圖切換）
 */
export function renderTurningPointsChart(indicatorRows, turningPoints = [], selectedDate = null, options = {}) {
  if (!indicatorRows || indicatorRows.length < 2) {
    return '<div class="empty-chart">尚無足夠日行情資料繪製 K 線圖</div>';
  }

  const overlay = options.overlay || 'ma';   // 'ma' | 'bb' | 'both'
  const subChart = options.subChart || 'vol'; // 'vol' | 'kd' | 'macd' | 'rsi'

  const data = indicatorRows.slice(-37);
  const W = 560;
  const H = 266;
  const padL = 46;
  const padR = 14;
  const padT = 26;
  const priceBottom = 176;
  const subTop = 188;
  const subBottom = 244;
  const plotW = W - padL - padR;
  const priceH = priceBottom - padT;
  const subH = subBottom - subTop;

  // 若開啟布林通道，價格上下界需納入上下軌
  const priceCandidatesLow = data.map((d) => d.low);
  const priceCandidatesHigh = data.map((d) => d.high);
  if (overlay === 'bb' || overlay === 'both') {
    data.forEach((d) => {
      if (d.bbLower !== null) priceCandidatesLow.push(d.bbLower);
      if (d.bbUpper !== null) priceCandidatesHigh.push(d.bbUpper);
    });
  }

  const rawMin = Math.min(...priceCandidatesLow);
  const rawMax = Math.max(...priceCandidatesHigh);
  const padSpan = Math.max(5, (rawMax - rawMin) * 0.12);
  const minP = rawMin - padSpan;
  const maxP = rawMax + padSpan;
  const pSpan = Math.max(1, maxP - minP);

  const step = plotW / Math.max(1, data.length);
  const bodyW = Math.max(4, Math.min(11, step * 0.62));
  const yOfPrice = (p) => padT + priceH - ((p - minP) / pSpan) * priceH;

  const tpMap = new Map(turningPoints.map((tp) => [tp.date, tp]));
  const coordByDate = new Map();

  let highlightSvg = '';
  let candlesSvg = '';
  let labelsSvg = '';
  const ma5Pts = [];
  const ma10Pts = [];
  const ma20Pts = [];
  const bbUpPts = [];
  const bbLoPts = [];
  const bbMidPts = [];

  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const yOpen = yOfPrice(d.open);
    const yClose = yOfPrice(d.close);
    const yHigh = yOfPrice(d.high);
    const yLow = yOfPrice(d.low);

    const isUp = d.close > d.open || (d.close === d.open && (Number(d.change) || 0) >= 0);
    const color = isUp ? 'var(--up)' : 'var(--down)';
    coordByDate.set(d.date, { x: cx, yHigh, yLow, yClose, close: d.close, color });

    if (d.date === selectedDate) {
      const colW = Math.max(bodyW + 6, step * 0.9);
      highlightSvg += `
        <rect x="${(cx - colW / 2).toFixed(1)}" y="${padT - 6}" width="${colW.toFixed(1)}" height="${(subBottom - padT + 8).toFixed(1)}" rx="3" fill="${color}" opacity="0.09"/>
        <line x1="${cx.toFixed(1)}" y1="${padT - 6}" x2="${cx.toFixed(1)}" y2="${subBottom + 2}" stroke="${color}" stroke-width="1" stroke-dasharray="3 2" opacity="0.55"/>
      `;
    }

    const bodyTop = Math.min(yOpen, yClose);
    const bodyH = Math.max(1.8, Math.abs(yClose - yOpen));
    const tp = tpMap.get(d.date);
    const clickAttr = tp ? `class="tp-marker" data-tp-date="${esc(d.date)}" style="cursor:pointer;"` : '';

    candlesSvg += `
      <g ${clickAttr}>
        <line x1="${cx.toFixed(1)}" y1="${yHigh.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yLow.toFixed(1)}" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>
        <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="0.8" fill="${color}"/>
        <title>${esc(d.date)} 開:${d.open} 高:${d.high} 低:${d.low} 收:${d.close} 量:${Math.round(d.volumeLots)}張</title>
      </g>
    `;

    if (d.ma5 !== null) ma5Pts.push(`${cx.toFixed(1)},${yOfPrice(d.ma5).toFixed(1)}`);
    if (d.ma10 !== null) ma10Pts.push(`${cx.toFixed(1)},${yOfPrice(d.ma10).toFixed(1)}`);
    if (d.ma20 !== null) ma20Pts.push(`${cx.toFixed(1)},${yOfPrice(d.ma20).toFixed(1)}`);
    if (d.bbUpper !== null && d.bbLower !== null) {
      bbUpPts.push({ x: cx, y: yOfPrice(d.bbUpper) });
      bbLoPts.push({ x: cx, y: yOfPrice(d.bbLower) });
      bbMidPts.push(`${cx.toFixed(1)},${yOfPrice(d.bbMid).toFixed(1)}`);
    }

    if (idx === 0 || idx === Math.floor(data.length / 2) || idx === data.length - 1) {
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  // 主圖疊加層：布林通道與均線
  let overlaySvg = '';
  if ((overlay === 'bb' || overlay === 'both') && bbUpPts.length >= 2) {
    const poly = [
      ...bbUpPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`),
      ...[...bbLoPts].reverse().map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    ].join(' ');
    overlaySvg += `<polygon points="${poly}" fill="var(--foreign)" opacity="0.08"/>`;
    overlaySvg += `<polyline points="${bbUpPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.8"/>`;
    overlaySvg += `<polyline points="${bbLoPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.2" stroke-dasharray="3 2" opacity="0.8"/>`;
    overlaySvg += `<polyline points="${bbMidPts.join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.2" opacity="0.55"/>`;
  }
  if (overlay === 'ma' || overlay === 'both') {
    if (ma20Pts.length >= 2) overlaySvg += `<polyline points="${ma20Pts.join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.35" opacity="0.85" stroke-linejoin="round"/>`;
    if (ma10Pts.length >= 2) overlaySvg += `<polyline points="${ma10Pts.join(' ')}" fill="none" stroke="var(--margin-line)" stroke-width="1.25" opacity="0.85" stroke-linejoin="round"/>`;
    if (ma5Pts.length >= 2) overlaySvg += `<polyline points="${ma5Pts.join(' ')}" fill="none" stroke="var(--trust)" stroke-width="1.35" opacity="0.92" stroke-linejoin="round"/>`;
  }

  // 副圖繪製：VOL / KD / MACD / RSI
  let subSvg = '';
  if (subChart === 'vol') {
    const maxVol = Math.max(10, ...data.map((d) => d.volumeLots));
    subSvg += `<text x="${padL - 5}" y="${subTop + 8}" text-anchor="end" class="chart-axis">${Math.round(maxVol).toLocaleString()}</text>`;
    subSvg += `<text x="${padL - 5}" y="${subBottom}" text-anchor="end" class="chart-axis">量</text>`;
    data.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      const color = coordByDate.get(d.date).color;
      const vh = Math.max(1.2, (d.volumeLots / maxVol) * subH);
      subSvg += `<rect x="${(cx - bodyW / 2).toFixed(1)}" y="${(subBottom - vh).toFixed(1)}" width="${bodyW.toFixed(1)}" height="${vh.toFixed(1)}" rx="0.8" fill="${color}" opacity="0.5"/>`;
    });
  } else if (subChart === 'kd') {
    const yOf = (v) => subBottom - (Math.max(0, Math.min(100, v)) / 100) * subH;
    const y80 = yOf(80);
    const y20 = yOf(20);
    subSvg += `<line x1="${padL}" y1="${y80.toFixed(1)}" x2="${W - padR}" y2="${y80.toFixed(1)}" class="chart-grid"/>`;
    subSvg += `<line x1="${padL}" y1="${y20.toFixed(1)}" x2="${W - padR}" y2="${y20.toFixed(1)}" class="chart-grid"/>`;
    subSvg += `<text x="${padL - 5}" y="${y80 + 3}" text-anchor="end" class="chart-axis">80</text>`;
    subSvg += `<text x="${padL - 5}" y="${y20 + 3}" text-anchor="end" class="chart-axis">20</text>`;
    const kPts = [];
    const dPts = [];
    data.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      if (d.k !== null) kPts.push(`${cx.toFixed(1)},${yOf(d.k).toFixed(1)}`);
      if (d.d !== null) dPts.push(`${cx.toFixed(1)},${yOf(d.d).toFixed(1)}`);
    });
    if (kPts.length >= 2) subSvg += `<polyline points="${kPts.join(' ')}" fill="none" stroke="var(--up)" stroke-width="1.6" stroke-linejoin="round"/>`;
    if (dPts.length >= 2) subSvg += `<polyline points="${dPts.join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.5" stroke-linejoin="round"/>`;
  } else if (subChart === 'macd') {
    const vals = data.flatMap((d) => [d.dif || 0, d.dea || 0, d.osc || 0]);
    const maxAbs = Math.max(2, ...vals.map((v) => Math.abs(v))) * 1.15;
    const zeroY = subTop + subH / 2;
    const yOf = (v) => zeroY - (v / maxAbs) * (subH / 2);
    subSvg += `<line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" class="chart-zero"/>`;
    subSvg += `<text x="${padL - 5}" y="${subTop + 6}" text-anchor="end" class="chart-axis">+${Math.round(maxAbs)}</text>`;
    subSvg += `<text x="${padL - 5}" y="${subBottom}" text-anchor="end" class="chart-axis">-${Math.round(maxAbs)}</text>`;
    const difPts = [];
    const deaPts = [];
    data.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      const osc = d.osc || 0;
      const bh = (Math.abs(osc) / maxAbs) * (subH / 2);
      const by = osc >= 0 ? zeroY - bh : zeroY;
      subSvg += `<rect x="${(cx - bodyW / 2).toFixed(1)}" y="${by.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" rx="0.8" fill="${osc >= 0 ? 'var(--up)' : 'var(--down)'}" opacity="0.55"/>`;
      difPts.push(`${cx.toFixed(1)},${yOf(d.dif || 0).toFixed(1)}`);
      deaPts.push(`${cx.toFixed(1)},${yOf(d.dea || 0).toFixed(1)}`);
    });
    if (difPts.length >= 2) subSvg += `<polyline points="${difPts.join(' ')}" fill="none" stroke="var(--trust)" stroke-width="1.5" stroke-linejoin="round"/>`;
    if (deaPts.length >= 2) subSvg += `<polyline points="${deaPts.join(' ')}" fill="none" stroke="var(--foreign)" stroke-width="1.4" stroke-linejoin="round"/>`;
  } else if (subChart === 'rsi') {
    const yOf = (v) => subBottom - (Math.max(0, Math.min(100, v)) / 100) * subH;
    const y70 = yOf(70);
    const y30 = yOf(30);
    subSvg += `<line x1="${padL}" y1="${y70.toFixed(1)}" x2="${W - padR}" y2="${y70.toFixed(1)}" class="chart-grid"/>`;
    subSvg += `<line x1="${padL}" y1="${y30.toFixed(1)}" x2="${W - padR}" y2="${y30.toFixed(1)}" class="chart-grid"/>`;
    subSvg += `<text x="${padL - 5}" y="${y70 + 3}" text-anchor="end" class="chart-axis">70</text>`;
    subSvg += `<text x="${padL - 5}" y="${y30 + 3}" text-anchor="end" class="chart-axis">30</text>`;
    const r6Pts = [];
    const r12Pts = [];
    data.forEach((d, idx) => {
      const cx = padL + step * idx + step / 2;
      if (d.rsi6 !== null) r6Pts.push(`${cx.toFixed(1)},${yOf(d.rsi6).toFixed(1)}`);
      if (d.rsi12 !== null) r12Pts.push(`${cx.toFixed(1)},${yOf(d.rsi12).toFixed(1)}`);
    });
    if (r6Pts.length >= 2) subSvg += `<polyline points="${r6Pts.join(' ')}" fill="none" stroke="var(--up)" stroke-width="1.6" stroke-linejoin="round"/>`;
    if (r12Pts.length >= 2) subSvg += `<polyline points="${r12Pts.join(' ')}" fill="none" stroke="var(--margin-line)" stroke-width="1.45" stroke-linejoin="round"/>`;
  }

  // 轉折點 ▲ / ▼ 箭頭與日期標記
  let markersSvg = '';
  for (const tp of turningPoints) {
    const c = coordByDate.get(tp.date);
    if (!c) continue;
    const isSel = tp.date === selectedDate;
    const isLow = tp.type === 'low';
    const color = isLow ? 'var(--up)' : 'var(--down)';
    const triY = isLow ? Math.min(priceBottom - 6, c.yLow + 9) : Math.max(padT + 2, c.yHigh - 9);
    const triPts = isLow
      ? `${c.x.toFixed(1)},${(triY - 5).toFixed(1)} ${(c.x - 5).toFixed(1)},${(triY + 4).toFixed(1)} ${(c.x + 5).toFixed(1)},${(triY + 4).toFixed(1)}`
      : `${c.x.toFixed(1)},${(triY + 5).toFixed(1)} ${(c.x - 5).toFixed(1)},${(triY - 4).toFixed(1)} ${(c.x + 5).toFixed(1)},${(triY - 4).toFixed(1)}`;
    const lblY = isLow ? Math.min(priceBottom + 7, triY + 13) : Math.max(12, triY - 7);

    markersSvg += `
      <g class="tp-marker" data-tp-date="${esc(tp.date)}" style="cursor:pointer;">
        ${isSel ? `<circle cx="${c.x.toFixed(1)}" cy="${triY.toFixed(1)}" r="8.5" fill="none" stroke="${color}" stroke-width="1.6" opacity="0.8"/>` : ''}
        <polygon points="${triPts}" fill="${color}"/>
        <text x="${c.x.toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="middle" class="chart-axis" style="font-weight:700;fill:${color};">${esc(shortDate(tp.date))}</text>
        <title>${esc(tp.date)} ${esc(tp.label)} 收盤 ${tp.close}</title>
      </g>
    `;
  }

  const midP = (maxP + minP) / 2;

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="股價轉折點 K 線與技術指標圖">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${(padT + priceH / 2).toFixed(1)}" x2="${W - padR}" y2="${(padT + priceH / 2).toFixed(1)}" class="chart-grid"/>
      <line x1="${padL}" y1="${priceBottom}" x2="${W - padR}" y2="${priceBottom}" class="chart-zero"/>
      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="chart-axis">${Math.round(maxP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${(padT + priceH / 2 + 4).toFixed(1)}" text-anchor="end" class="chart-axis">${Math.round(midP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${priceBottom + 3}" text-anchor="end" class="chart-axis">${Math.round(minP).toLocaleString()}</text>
      <line x1="${padL}" y1="${subBottom}" x2="${W - padR}" y2="${subBottom}" class="chart-grid"/>

      ${highlightSvg}
      ${overlaySvg}
      ${candlesSvg}
      ${subSvg}
      ${markersSvg}
      ${labelsSvg}
    </svg>
  `;
}

/**
 * 當日盤中分時走勢圖（09:00–13:30，含昨收基準線、VWAP 均價線、高低點價區帶、盤中轉折標記與 5 分鐘量能）
 */
export function renderIntradayTurningChart(intra, dateStr = '') {
  const bars = intra?.bars || [];
  if (bars.length < 2) {
    return `
      <div class="empty-chart">
        ${esc(dateStr || '當日')} 尚無 5 分鐘盤中分時走勢資料（GitHub Actions 更新後將自動顯示近 5 個交易日 09:00–13:30 盤中走勢）。
      </div>
    `;
  }

  const W = 560;
  const H = 240;
  const padL = 46;
  const padR = 14;
  const padT = 24;
  const priceBottom = 166;
  const volTop = 178;
  const volBottom = 218;
  const plotW = W - padL - padR;
  const priceH = priceBottom - padT;
  const volH = volBottom - volTop;

  const prevClose = intra.prevClose || bars[0].o;
  const allP = [prevClose, ...bars.flatMap((b) => [b.h, b.l, b.c])];
  const rawMin = Math.min(...allP);
  const rawMax = Math.max(...allP);
  const padP = Math.max(3, (rawMax - rawMin) * 0.16);
  const minP = rawMin - padP;
  const maxP = rawMax + padP;
  const pSpan = Math.max(1, maxP - minP);
  const yOfPrice = (p) => padT + priceH - ((p - minP) / pSpan) * priceH;

  const maxVol = Math.max(5, ...bars.map((b) => b.v || 0));
  const step = plotW / Math.max(1, bars.length - 1);
  const barW = Math.max(3, Math.min(8, (plotW / Math.max(1, bars.length)) * 0.65));

  const yPrev = yOfPrice(prevClose);
  const yHighBandTop = yOfPrice(intra.dayHigh);
  const yHighBandBot = yOfPrice(intra.highZoneMin);
  const yLowBandTop = yOfPrice(intra.lowZoneMax);
  const yLowBandBot = yOfPrice(intra.dayLow);

  const linePts = [];
  const vwapPts = [];
  let volsSvg = '';
  let timeLabelsSvg = '';

  const lastClose = bars[bars.length - 1].c;
  const dayColor = lastClose >= prevClose ? 'var(--up)' : 'var(--down)';

  bars.forEach((b, idx) => {
    const cx = padL + step * idx;
    const cy = yOfPrice(b.c);
    linePts.push(`${cx.toFixed(1)},${cy.toFixed(1)}`);
    vwapPts.push(`${cx.toFixed(1)},${yOfPrice(b.vwap).toFixed(1)}`);

    const vh = Math.max(1, ((b.v || 0) / maxVol) * volH);
    const barCol = b.c >= prevClose ? 'var(--up)' : 'var(--down)';
    volsSvg += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(volBottom - vh).toFixed(1)}" width="${barW.toFixed(1)}" height="${vh.toFixed(1)}" rx="0.8" fill="${barCol}" opacity="0.48">
      <title>${esc(b.t)} 價:${b.c} 均:${b.vwap} 量:${Math.round(b.v)}張</title>
    </rect>`;

    if (idx === 0 || idx === Math.floor(bars.length / 3) || idx === Math.floor((bars.length * 2) / 3) || idx === bars.length - 1) {
      timeLabelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" class="chart-axis">${esc(b.t)}</text>`;
    }
  });

  const areaD = `M${linePts[0]} L${linePts.join(' L')} L${(padL + step * (bars.length - 1)).toFixed(1)},${yPrev.toFixed(1)} L${padL},${yPrev.toFixed(1)} Z`;

  // 盤中低點 / 高點轉折標記
  let pivotsSvg = '';
  for (const pv of intra.pivots || []) {
    const cx = padL + step * pv.idx;
    const cy = yOfPrice(pv.price);
    const isLow = pv.type === 'low';
    const col = isLow ? 'var(--up)' : 'var(--down)';
    const triY = isLow ? Math.min(priceBottom - 6, cy + 9) : Math.max(padT + 4, cy - 9);
    const triPts = isLow
      ? `${cx.toFixed(1)},${(triY - 5).toFixed(1)} ${(cx - 5).toFixed(1)},${(triY + 4).toFixed(1)} ${(cx + 5).toFixed(1)},${(triY + 4).toFixed(1)}`
      : `${cx.toFixed(1)},${(triY + 5).toFixed(1)} ${(cx - 5).toFixed(1)},${(triY - 4).toFixed(1)} ${(cx + 5).toFixed(1)},${(triY - 4).toFixed(1)}`;
    const lblY = isLow ? Math.min(priceBottom + 7, triY + 12) : Math.max(12, triY - 6);
    const anchor = cx < padL + 55 ? 'start' : cx > W - padR - 55 ? 'end' : 'middle';

    pivotsSvg += `
      <g>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.6" fill="${col}"/>
        <polygon points="${triPts}" fill="${col}"/>
        <text x="${cx.toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="${anchor}" class="chart-axis" style="font-weight:700;fill:${col};">${esc(pv.time)} (${pv.price})</text>
      </g>
    `;
  }

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="當日盤中分時走勢與轉折圖">
      <!-- 高點賣壓區與低點抄底區淡色價帶 -->
      <rect x="${padL}" y="${yHighBandTop.toFixed(1)}" width="${plotW}" height="${Math.max(2, yHighBandBot - yHighBandTop).toFixed(1)}" fill="var(--down)" opacity="0.06"/>
      <rect x="${padL}" y="${yLowBandTop.toFixed(1)}" width="${plotW}" height="${Math.max(2, yLowBandBot - yLowBandTop).toFixed(1)}" fill="var(--up)" opacity="0.06"/>

      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${yPrev.toFixed(1)}" x2="${W - padR}" y2="${yPrev.toFixed(1)}" stroke="var(--text-muted)" stroke-width="1.1" stroke-dasharray="4 3"/>
      <line x1="${padL}" y1="${priceBottom}" x2="${W - padR}" y2="${priceBottom}" class="chart-zero"/>
      <line x1="${padL}" y1="${volBottom}" x2="${W - padR}" y2="${volBottom}" class="chart-grid"/>

      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="chart-axis">${Math.round(maxP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${(yPrev + 3).toFixed(1)}" text-anchor="end" class="chart-axis" style="font-weight:700;">${Math.round(prevClose).toLocaleString()}</text>
      <text x="${padL - 5}" y="${priceBottom + 3}" text-anchor="end" class="chart-axis">${Math.round(minP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volTop + 8}" text-anchor="end" class="chart-axis">${Math.round(maxVol).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volBottom}" text-anchor="end" class="chart-axis">量</text>

      <path d="${areaD}" fill="${dayColor}" opacity="0.1"/>
      <polyline points="${vwapPts.join(' ')}" fill="none" stroke="var(--trust)" stroke-width="1.3" stroke-dasharray="3 2" opacity="0.9"/>
      <polyline points="${linePts.join(' ')}" fill="none" stroke="${dayColor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${volsSvg}
      ${pivotsSvg}
      ${timeLabelsSvg}
    </svg>
  `;
}

