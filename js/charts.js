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
 * 股價走勢與轉折點標記圖（🔺 波段低點 / 🔻 波段高點）
 */
export function renderTurningPointsChart(prices, turningPoints = [], selectedDate = null) {
  if (!prices || prices.length < 2) {
    return '<div class="empty-chart">尚無足夠日行情資料偵測轉折點</div>';
  }

  const data = prices.slice(-37);
  const W = 560;
  const H = 190;
  const padL = 46;
  const padR = 16;
  const padT = 22;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const closes = data.map((p) => p.close);
  const minP = Math.min(...closes) * 0.985;
  const maxP = Math.max(...closes) * 1.015;
  const span = Math.max(1, maxP - minP);
  const step = plotW / Math.max(1, data.length - 1);

  const coordByDate = new Map();
  const pts = data.map((p, idx) => {
    const x = padL + step * idx;
    const y = padT + plotH - ((p.close - minP) / span) * plotH;
    coordByDate.set(p.date, { x, y, close: p.close });
    return { x, y, date: p.date };
  });

  const lineD = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${(H - padB).toFixed(1)} L${pts[0].x.toFixed(1)},${(H - padB).toFixed(1)} Z`;

  let labelsSvg = '';
  [0, Math.floor(data.length / 2), data.length - 1].forEach((idx) => {
    const pt = pts[idx];
    if (pt) {
      labelsSvg += `<text x="${pt.x.toFixed(1)}" y="${H - 7}" text-anchor="middle" class="chart-axis">${esc(shortDate(pt.date))}</text>`;
    }
  });

  let markersSvg = '';
  for (const tp of turningPoints) {
    const c = coordByDate.get(tp.date);
    if (!c) continue;
    const isSel = tp.date === selectedDate;
    const isLow = tp.type === 'low';
    const cls = isLow ? 'fill-up' : 'fill-down';
    const triY = isLow ? c.y + 11 : c.y - 11;
    const triPts = isLow
      ? `${c.x.toFixed(1)},${(triY - 6).toFixed(1)} ${(c.x - 5.5).toFixed(1)},${(triY + 4).toFixed(1)} ${(c.x + 5.5).toFixed(1)},${(triY + 4).toFixed(1)}`
      : `${c.x.toFixed(1)},${(triY + 6).toFixed(1)} ${(c.x - 5.5).toFixed(1)},${(triY - 4).toFixed(1)} ${(c.x + 5.5).toFixed(1)},${(triY - 4).toFixed(1)}`;
    const lblY = isLow ? triY + 14 : triY - 7;

    markersSvg += `
      <g class="tp-marker" data-tp-date="${esc(tp.date)}" style="cursor:pointer;">
        ${isSel ? `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="9" fill="none" stroke="${isLow ? 'var(--up)' : 'var(--down)'}" stroke-width="2" opacity="0.75"/>` : ''}
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" class="${cls}"/>
        <polygon points="${triPts}" class="${cls}"/>
        <text x="${c.x.toFixed(1)}" y="${Math.max(12, Math.min(H - 16, lblY)).toFixed(1)}" text-anchor="middle" class="chart-axis" style="font-weight:700;fill:${isLow ? 'var(--up)' : 'var(--down)'};">${esc(shortDate(tp.date))}</text>
        <title>${esc(tp.date)} ${esc(tp.label)} 收盤 ${tp.close}</title>
      </g>
    `;
  }

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="股價轉折點走勢圖">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${W - padR}" y2="${(padT + plotH / 2).toFixed(1)}" class="chart-grid"/>
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" class="chart-grid"/>
      <text x="${padL - 6}" y="${padT + 4}" text-anchor="end" class="chart-axis">${Math.round(maxP).toLocaleString()}</text>
      <text x="${padL - 6}" y="${(padT + plotH / 2 + 4).toFixed(1)}" text-anchor="end" class="chart-axis">${Math.round((maxP + minP) / 2).toLocaleString()}</text>
      <text x="${padL - 6}" y="${H - padB + 4}" text-anchor="end" class="chart-axis">${Math.round(minP).toLocaleString()}</text>
      <path d="${areaD}" fill="var(--price-line)" opacity="0.06"/>
      <path d="${lineD}" fill="none" class="stroke-price" stroke-width="2" stroke-linejoin="round"/>
      ${markersSvg}
      ${labelsSvg}
    </svg>
  `;
}

