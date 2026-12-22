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
 * 乾淨台股日 K 線型態圖（無技術指標，純紅綠 K 棒＋成交量＋K 線型態直接標示，點擊任一根 K 棒看解讀）
 */
export function renderTurningPointsChart(patternRows, selectedDate = null) {
  if (!patternRows || patternRows.length < 2) {
    return '<div class="empty-chart">尚無足夠日行情資料繪製 K 線圖</div>';
  }

  const data = patternRows.slice(-28);
  const W = 560;
  const H = 256;
  const padL = 46;
  const padR = 14;
  const padT = 28;
  const priceBottom = 180;
  const volTop = 192;
  const volBottom = 234;
  const plotW = W - padL - padR;
  const priceH = priceBottom - padT;
  const volH = volBottom - volTop;

  const rawMin = Math.min(...data.map((d) => d.low));
  const rawMax = Math.max(...data.map((d) => d.high));
  const padSpan = Math.max(5, (rawMax - rawMin) * 0.16);
  const minP = rawMin - padSpan;
  const maxP = rawMax + padSpan;
  const pSpan = Math.max(1, maxP - minP);

  const maxVol = Math.max(10, ...data.map((d) => d.volumeLots || 0));
  const step = plotW / Math.max(1, data.length);
  const bodyW = Math.max(5, Math.min(12, step * 0.62));
  const yOfPrice = (p) => padT + priceH - ((p - minP) / pSpan) * priceH;

  let highlightSvg = '';
  let candlesSvg = '';
  let volsSvg = '';
  let labelsSvg = '';
  let patternTagsSvg = '';

  let lastTopTagX = -999;
  let lastBotTagX = -999;

  data.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const yOpen = yOfPrice(d.open);
    const yClose = yOfPrice(d.close);
    const yHigh = yOfPrice(d.high);
    const yLow = yOfPrice(d.low);

    const isDoji = d.pattern?.color === 'neutral';
    const isUp = d.close > d.open || (d.close === d.open && (Number(d.change) || 0) >= 0);
    const color = isDoji ? 'var(--text-muted)' : isUp ? 'var(--up)' : 'var(--down)';
    const isSel = d.date === selectedDate;

    if (isSel) {
      const colW = Math.max(bodyW + 6, step * 0.92);
      highlightSvg += `
        <rect x="${(cx - colW / 2).toFixed(1)}" y="${padT - 8}" width="${colW.toFixed(1)}" height="${(volBottom - padT + 10).toFixed(1)}" rx="3" fill="${color}" opacity="0.11"/>
        <line x1="${cx.toFixed(1)}" y1="${padT - 8}" x2="${cx.toFixed(1)}" y2="${volBottom + 2}" stroke="${color}" stroke-width="1" stroke-dasharray="3 2" opacity="0.6"/>
      `;
    }

    const bodyTop = Math.min(yOpen, yClose);
    const bodyH = Math.max(2, Math.abs(yClose - yOpen));

    candlesSvg += `
      <g class="k-candle" data-k-date="${esc(d.date)}" style="cursor:pointer;">
        <rect x="${(cx - step / 2).toFixed(1)}" y="${padT - 6}" width="${step.toFixed(1)}" height="${(volBottom - padT + 10).toFixed(1)}" fill="transparent"/>
        <line x1="${cx.toFixed(1)}" y1="${yHigh.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yLow.toFixed(1)}" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/>
        <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="0.9" fill="${color}"/>
        <title>${esc(d.date)} ${esc(d.pattern?.name || '')} 開:${d.open} 高:${d.high} 低:${d.low} 收:${d.close}</title>
      </g>
    `;

    // 成交量柱
    const vh = Math.max(1.2, ((d.volumeLots || 0) / maxVol) * volH);
    volsSvg += `<rect x="${(cx - bodyW / 2).toFixed(1)}" y="${(volBottom - vh).toFixed(1)}" width="${bodyW.toFixed(1)}" height="${vh.toFixed(1)}" rx="0.8" fill="${color}" opacity="0.46"/>`;

    // K 線型態標籤：選中K棒一律顯示；其餘顯著型態避開文字重疊顯示
    const pat = d.pattern;
    if (pat && (isSel || pat.notable)) {
      const placeBottom =
        pat.id.includes('hammer') && !pat.id.includes('inv') ||
        pat.id === 'dragonfly_doji' ||
        pat.id === 'shaved_head_red';
      const minGap = 44;
      const canPlace = isSel || (placeBottom ? cx - lastBotTagX >= minGap : cx - lastTopTagX >= minGap);

      if (canPlace) {
        if (placeBottom) lastBotTagX = cx;
        else lastTopTagX = cx;

        const tagY = placeBottom ? Math.min(priceBottom - 2, yLow + 14) : Math.max(13, yHigh - 6);
        const anchor = cx < padL + 36 ? 'start' : cx > W - padR - 36 ? 'end' : 'middle';
        const weight = isSel ? '800' : '700';
        patternTagsSvg += `<text x="${cx.toFixed(1)}" y="${tagY.toFixed(1)}" text-anchor="${anchor}" class="chart-axis k-candle" data-k-date="${esc(d.date)}" style="cursor:pointer;font-weight:${weight};fill:${color};">${esc(pat.short)}</text>`;
      }
    }

    if (idx === 0 || idx === Math.floor(data.length / 2) || idx === data.length - 1) {
      labelsSvg += `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" class="chart-axis">${esc(shortDate(d.date))}</text>`;
    }
  });

  const midP = (maxP + minP) / 2;

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="台股 K 線型態圖">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${(padT + priceH / 2).toFixed(1)}" x2="${W - padR}" y2="${(padT + priceH / 2).toFixed(1)}" class="chart-grid"/>
      <line x1="${padL}" y1="${priceBottom}" x2="${W - padR}" y2="${priceBottom}" class="chart-zero"/>
      <line x1="${padL}" y1="${volBottom}" x2="${W - padR}" y2="${volBottom}" class="chart-grid"/>

      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="chart-axis">${Math.round(maxP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${(padT + priceH / 2 + 4).toFixed(1)}" text-anchor="end" class="chart-axis">${Math.round(midP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${priceBottom + 3}" text-anchor="end" class="chart-axis">${Math.round(minP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volTop + 8}" text-anchor="end" class="chart-axis">${Math.round(maxVol).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volBottom}" text-anchor="end" class="chart-axis">量</text>

      ${highlightSvg}
      ${candlesSvg}
      ${volsSvg}
      ${patternTagsSvg}
      ${labelsSvg}
    </svg>
  `;
}

/**
 * 單根 K 線開高低收結構示意圖（對照最高價／收盤價／開盤價／最低價）
 */
export function renderCandleAnatomySvg(bar) {
  const close = Number(bar?.close) || 0;
  const open = Number(bar?.open) > 0 ? Number(bar.open) : close;
  const high = Math.max(Number(bar?.high) > 0 ? Number(bar.high) : close, open, close);
  const low = Math.min(Number(bar?.low) > 0 ? Number(bar.low) : close, open, close);
  const isDoji = bar?.pattern?.color === 'neutral';
  const isRed = close >= open;
  const color = isDoji ? 'var(--text-muted)' : isRed ? 'var(--up)' : 'var(--down)';

  const W = 136;
  const H = 112;
  const top = 14;
  const bot = 98;
  const span = Math.max(0.01, high - low);
  const yOf = (p) => (high === low ? (top + bot) / 2 : bot - ((p - low) / span) * (bot - top));

  const cx = 32;
  const bw = 20;
  const yH = yOf(high);
  const yL = yOf(low);
  const yO = yOf(open);
  const yC = yOf(close);
  const bTop = Math.min(yO, yC);
  const bH = Math.max(2.5, Math.abs(yC - yO));

  // 右側 4 個價位標註（最高 / 實體上緣 / 實體下緣 / 最低）
  const topBodyLabel = isRed ? `收 ${close}` : `開 ${open}`;
  const botBodyLabel = isRed ? `開 ${open}` : `收 ${close}`;

  return `
    <svg viewBox="0 0 ${W} ${H}" width="128" height="106" style="flex-shrink:0;display:block;" aria-label="K線結構圖">
      <line x1="${cx}" y1="${yH.toFixed(1)}" x2="${cx}" y2="${yL.toFixed(1)}" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="${cx - bw / 2}" y="${bTop.toFixed(1)}" width="${bw}" height="${bH.toFixed(1)}" rx="1.5" fill="${color}"/>
      <text x="54" y="18" class="chart-axis" style="fill:var(--text-muted);">高 ${high}</text>
      <text x="54" y="44" class="chart-axis" style="font-weight:700;fill:${color};">${topBodyLabel}</text>
      <text x="54" y="70" class="chart-axis" style="font-weight:700;fill:${color};">${botBodyLabel}</text>
      <text x="54" y="96" class="chart-axis" style="fill:var(--text-muted);">低 ${low}</text>
    </svg>
  `;
}

/**
 * 16 種 K 線型態圖鑑用的迷你型態圖示
 */
export function renderPatternIconSvg(item) {
  const [o, c, h, l] = item.sample; // 0..100 座標
  const color = item.color === 'up' ? 'var(--up)' : item.color === 'down' ? 'var(--down)' : 'var(--text)';
  const y = (v) => 34 - (v / 100) * 30;
  const yO = y(o);
  const yC = y(c);
  const yH = y(h);
  const yL = y(l);

  if (item.id === 'four_price_doji') {
    return `<svg viewBox="0 0 28 38" width="24" height="34" style="flex-shrink:0;"><line x1="4" y1="19" x2="24" y2="19" stroke="${color}" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
  if (item.color === 'neutral' || o === c) {
    return `<svg viewBox="0 0 28 38" width="24" height="34" style="flex-shrink:0;">
      <line x1="14" y1="${yH.toFixed(1)}" x2="14" y2="${yL.toFixed(1)}" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>
      <line x1="5" y1="${yO.toFixed(1)}" x2="23" y2="${yO.toFixed(1)}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    </svg>`;
  }

  const bTop = Math.min(yO, yC);
  const bH = Math.max(3, Math.abs(yC - yO));
  return `<svg viewBox="0 0 28 38" width="24" height="34" style="flex-shrink:0;">
    <line x1="14" y1="${yH.toFixed(1)}" x2="14" y2="${yL.toFixed(1)}" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>
    <rect x="8" y="${bTop.toFixed(1)}" width="12" height="${bH.toFixed(1)}" rx="1" fill="${color}"/>
  </svg>`;
}

/**
 * 當日盤中分時走勢圖（09:00–13:30，左價位／右漲跌幅％，上下獨立標註區完全不遮擋走勢線）
 */
export function renderIntradayTurningChart(intra, dateStr = '', selectedPivotId = null) {
  const bars = intra?.bars || [];
  if (bars.length < 2) {
    return `
      <div class="empty-chart">
        ${esc(dateStr || '當日')} 尚無 5 分鐘盤中分時走勢資料（GitHub Actions 更新後將自動顯示近 5 個交易日 09:00–13:30 盤中走勢）。
      </div>
    `;
  }

  const W = 560;
  const H = 332;
  const padL = 44;
  const padR = 46;

  // 上方高點標註獨立區：y = 4 .. 38（完全在走勢圖上方）
  const topLaneY = 4;
  const padT = 50;
  const priceBottom = 196;
  // 下方低點標註獨立區：y = 208 .. 242（完全在走勢圖下方）
  const botLaneY = 208;
  // 成交量獨立副圖：y = 254 .. 308
  const volTop = 254;
  const volBottom = 308;

  const plotW = W - padL - padR;
  const priceH = priceBottom - padT;
  const volH = volBottom - volTop;

  const prevClose = intra.prevClose || bars[0].o;
  const allP = [prevClose, ...bars.flatMap((b) => [b.h, b.l, b.c])];
  const rawMin = Math.min(...allP);
  const rawMax = Math.max(...allP);
  const padP = Math.max(3, (rawMax - rawMin) * 0.12);
  const minP = rawMin - padP;
  const maxP = rawMax + padP;
  const pSpan = Math.max(1, maxP - minP);
  const yOfPrice = (p) => padT + priceH - ((p - minP) / pSpan) * priceH;

  const maxVol = Math.max(5, ...bars.map((b) => b.v || 0));
  const step = plotW / Math.max(1, bars.length - 1);
  const barW = Math.max(3, Math.min(7.5, (plotW / Math.max(1, bars.length)) * 0.65));

  const yPrev = yOfPrice(prevClose);
  const linePts = [];
  const vwapPts = [];
  let volsSvg = '';
  let hourLinesSvg = '';

  const lastClose = bars[bars.length - 1].c;
  const dayColor = lastClose >= prevClose ? 'var(--up)' : 'var(--down)';
  const seenHours = new Set();

  bars.forEach((b, idx) => {
    const cx = padL + step * idx;
    const cy = yOfPrice(b.c);
    linePts.push(`${cx.toFixed(1)},${cy.toFixed(1)}`);
    vwapPts.push(`${cx.toFixed(1)},${yOfPrice(b.vwap).toFixed(1)}`);

    const vh = Math.max(1, ((b.v || 0) / maxVol) * volH);
    const barCol = b.c >= prevClose ? 'var(--up)' : 'var(--down)';
    volsSvg += `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(volBottom - vh).toFixed(1)}" width="${barW.toFixed(1)}" height="${vh.toFixed(1)}" rx="0.8" fill="${barCol}" opacity="0.52">
      <title>${esc(b.t)} 價:${b.c} 均:${b.vwap} 量:${Math.round(b.v)}張</title>
    </rect>`;

    const hr = b.t.slice(0, 2);
    if (!seenHours.has(hr) && ['09', '10', '11', '12', '13'].includes(hr)) {
      seenHours.add(hr);
      hourLinesSvg += `<line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${priceBottom}" class="chart-grid" opacity="0.5"/>`;
      hourLinesSvg += `<line x1="${cx.toFixed(1)}" y1="${volTop}" x2="${cx.toFixed(1)}" y2="${volBottom}" class="chart-grid" opacity="0.45"/>`;
      hourLinesSvg += `<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" class="chart-axis">${esc(hr)}</text>`;
    }
  });

  const areaD = `M${linePts[0]} L${linePts.join(' L')} L${(padL + step * (bars.length - 1)).toFixed(1)},${yPrev.toFixed(1)} L${padL},${yPrev.toFixed(1)} Z`;

  // 將高點／低點轉折標籤排在走勢圖外部的上下獨立標註區，並水平防重疊
  const boxH = 34;
  const layoutSideLane = (sidePivots, laneY) => {
    const items = sidePivots.map((pv) => {
      const cx = padL + step * pv.idx;
      const line1 = `${pv.type === 'low' ? '▲' : '▼'} ${pv.time} ${pv.price}`;
      const line2 = pv.calloutText || '';
      const estW = Math.max(line1.length * 6.8, line2.length * 8.4) + 14;
      const w = Math.max(112, Math.min(214, estW));
      const x = Math.max(padL, Math.min(W - padR - w, cx - w / 2));
      return { pv, cx, cy: yOfPrice(pv.price), line1, line2, w, x, y: laneY };
    });

    // 若同欄有兩個框，水平推開避免彼此重疊
    if (items.length === 2) {
      const gap = 8;
      if (items[0].x + items[0].w + gap > items[1].x) {
        const totalW = items[0].w + items[1].w + gap;
        if (totalW <= plotW) {
          const mid = (items[0].cx + items[1].cx) / 2;
          let startX = Math.max(padL, Math.min(W - padR - totalW, mid - totalW / 2));
          items[0].x = startX;
          items[1].x = startX + items[0].w + gap;
        } else {
          items[0].x = padL;
          items[1].x = W - padR - items[1].w;
        }
      }
    }
    return items;
  };

  const highItems = layoutSideLane((intra.pivots || []).filter((p) => p.type === 'high'), topLaneY);
  const lowItems = layoutSideLane((intra.pivots || []).filter((p) => p.type === 'low'), botLaneY);

  let pivotsSvg = '';
  for (const it of [...highItems, ...lowItems]) {
    const { pv, cx, cy, line1, line2, w, x, y } = it;
    const isLow = pv.type === 'low';
    const isSel = pv.id === selectedPivotId;
    const col = isLow ? 'var(--up)' : 'var(--down)';
    const boxCenterX = x + w / 2;
    const attachY = isLow ? y : y + boxH;
    const strokeW = isSel ? 1.8 : 1.1;

    pivotsSvg += `
      <g class="intra-pivot" data-intra-pivot="${esc(pv.id)}" style="cursor:pointer;">
        ${isSel ? `<line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${priceBottom}" stroke="${col}" stroke-width="1" stroke-dasharray="3 2" opacity="0.55"/>` : ''}
        <path d="M${cx.toFixed(1)},${cy.toFixed(1)} L${cx.toFixed(1)},${(isLow ? priceBottom + 4 : padT - 4).toFixed(1)} L${boxCenterX.toFixed(1)},${attachY.toFixed(1)}" fill="none" stroke="${col}" stroke-width="1.15" stroke-dasharray="2.5 2" opacity="0.85"/>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isSel ? 5 : 3.8}" fill="${col}" stroke="var(--surface)" stroke-width="1.4"/>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${boxH}" rx="6" fill="var(--surface)" stroke="${col}" stroke-width="${strokeW}"/>
        <text x="${(x + 7).toFixed(1)}" y="${(y + 13.5).toFixed(1)}" class="chart-axis" style="font-weight:800;fill:${col};font-size:10px;">${esc(line1)}</text>
        <text x="${(x + 7).toFixed(1)}" y="${(y + 27).toFixed(1)}" class="chart-axis" style="font-weight:700;fill:var(--text);font-size:10px;">${esc(line2)}</text>
        <title>${esc(pv.title)} ${esc(pv.time)} (${pv.price}) ${esc(line2)}</title>
      </g>
    `;
  }

  const pctStr = (p) => {
    if (!prevClose) return '';
    const v = ((p - prevClose) / prevClose) * 100;
    return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
  };

  return `
    <svg viewBox="0 0 ${W} ${H}" class="svg-chart" role="img" aria-label="當日盤中分時走勢與分點轉折標示圖">
      ${hourLinesSvg}
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" class="chart-grid"/>
      <line x1="${padL}" y1="${yPrev.toFixed(1)}" x2="${W - padR}" y2="${yPrev.toFixed(1)}" stroke="var(--text-muted)" stroke-width="1.1" stroke-dasharray="4 3"/>
      <line x1="${padL}" y1="${priceBottom}" x2="${W - padR}" y2="${priceBottom}" class="chart-zero"/>
      <line x1="${padL}" y1="${volBottom}" x2="${W - padR}" y2="${volBottom}" class="chart-grid"/>

      <!-- 左側價位軸 -->
      <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="chart-axis" style="fill:var(--up);">${Math.round(maxP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${(yPrev + 3).toFixed(1)}" text-anchor="end" class="chart-axis" style="font-weight:700;">${Math.round(prevClose).toLocaleString()}</text>
      <text x="${padL - 5}" y="${priceBottom + 3}" text-anchor="end" class="chart-axis" style="fill:var(--down);">${Math.round(minP).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volTop + 8}" text-anchor="end" class="chart-axis">${Math.round(maxVol).toLocaleString()}</text>
      <text x="${padL - 5}" y="${volBottom}" text-anchor="end" class="chart-axis">量</text>

      <!-- 右側漲跌幅軸 -->
      <text x="${W - padR + 5}" y="${padT + 4}" text-anchor="start" class="chart-axis" style="fill:var(--up);">${esc(pctStr(maxP))}</text>
      <text x="${W - padR + 5}" y="${(yPrev + 3).toFixed(1)}" text-anchor="start" class="chart-axis">0.00%</text>
      <text x="${W - padR + 5}" y="${priceBottom + 3}" text-anchor="start" class="chart-axis" style="fill:var(--down);">${esc(pctStr(minP))}</text>

      <path d="${areaD}" fill="${dayColor}" opacity="0.13"/>
      <polyline points="${vwapPts.join(' ')}" fill="none" stroke="var(--trust)" stroke-width="1.35" opacity="0.9"/>
      <polyline points="${linePts.join(' ')}" fill="none" stroke="${dayColor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${volsSvg}
      ${pivotsSvg}
    </svg>
  `;
}

