// 台股分點籌碼日報 PWA 主應用程式

import {
  analyzeChipWindow,
  analyzeIntradayTurningPoints,
  analyzeTurningPointBrokers,
  buildDailyMainForceSeries,
  CANDLESTICK_GUIDE,
  classifyCandlestickPattern,
  formatSigned
} from './analyzer.js';
import {
  renderBrokerHistoryChart,
  renderCandleAnatomySvg,
  renderInstitutionalChart,
  renderIntradayTurningChart,
  renderMainForceChart,
  renderMarginChart,
  renderPatternIconSvg,
  renderTurningPointsChart
} from './charts.js';
import {
  clearAllBrokerDays,
  deleteBrokerDay,
  exportFullBackup,
  getBrokerDaysByStock,
  getMeta,
  importFullBackup,
  saveBrokerDay,
  setMeta
} from './db.js';
import { buildDemoDataset } from './demo-data.js';
import {
  decodeCsvBuffer,
  generateSampleTwseCsv,
  inferMetaFromFilename,
  parseBrokerCsvText,
  parseBrokerXlsxBuffer
} from './parser.js';

const APP_VERSION = 'v1.9';
const APP_BUILD_DATE = '2026-12-25';

const DEFAULT_WATCHLIST = [
  { code: '6446', name: '藥華藥', industry: '生技醫療業' }
];

const state = {
  watchlist: [...DEFAULT_WATCHLIST],
  stockCode: '6446',
  activeTab: 'overview',
  windowDays: 1,
  selectedDate: null,
  brokerFilter: 'all',
  brokerSide: 'buy',
  turningView: 'intraday',       // 'intraday' = 當日分時走勢 | 'kline' = 日K線型態
  selectedIntradayPivotId: null, // 當日分時圖選中的轉折點 ID
  selectedKlineDate: null,       // K線圖中點擊選取的日期
  showPatternGuide: false,       // 展開 16 種 K 線型態圖鑑
  turningRadius: 1,              // 1 = 前後 ±1 日, 0 = 僅當日
  turningRealOnly: false,        // true = 只看實盤 CSV / API
  selectedTurningDate: null,
  customWatchIds: new Set(['1470', '9268']),
  theme: 'light',
  remoteData: null,          // 來自 data/{code}.json（GitHub Actions 每日產出）
  localBrokerDays: [],       // 來自 IndexedDB（手機匯入的官方 CSV）
  merged: null               // 合併後的完整股價、法人、資券與分點資料
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let toastTimer = null;
function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTodayTaipeiDate() {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

async function init() {
  // 註冊 PWA Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // 載入本地設定
  const savedTheme = await getMeta('theme', null);
  if (savedTheme) {
    state.theme = savedTheme;
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    state.theme = 'dark';
  }
  applyTheme();

  const savedWatchlist = await getMeta('watchlist', null);
  if (Array.isArray(savedWatchlist) && savedWatchlist.length > 0) {
    state.watchlist = savedWatchlist;
  }
  const savedCustom = await getMeta('custom_brokers', null);
  if (Array.isArray(savedCustom)) {
    state.customWatchIds = new Set(savedCustom);
  }

  // 嘗試讀取 repo 的 data/index.json 補充追蹤清單
  try {
    const idxRes = await fetch('./data/index.json', { cache: 'no-cache' });
    if (idxRes.ok) {
      const idxJson = await idxRes.json();
      for (const s of idxJson.stocks || []) {
        if (!state.watchlist.some((w) => w.code === s.code)) {
          state.watchlist.push({ code: s.code, name: s.name || s.code, industry: s.industry || '' });
        }
      }
    }
  } catch {
    // Offline or first load without index.json
  }

  state.stockCode = state.watchlist[0]?.code || '6446';
  bindGlobalEvents();
  renderStockSelect();
  await loadStockData(state.stockCode);
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
}

function bindGlobalEvents() {
  $('#stockSelect').addEventListener('change', async (e) => {
    state.stockCode = e.target.value;
    state.selectedDate = null;
    state.selectedTurningDate = null;
    await loadStockData(state.stockCode);
  });

  $('#dateSelect').addEventListener('change', (e) => {
    state.selectedDate = e.target.value;
    renderAll();
  });

  $('#btnQuickImport').addEventListener('click', () => switchTab('import'));
  $('#btnBannerImport').addEventListener('click', () => switchTab('import'));

  $('#btnThemeToggle').addEventListener('click', async () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    await setMeta('theme', state.theme);
  });

  // 底部導覽列切換
  $$('.bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // 統計天數區間切換（總覽與分點同步）
  ['#overviewWindowBar', '#brokerWindowBar'].forEach((barSel) => {
    $(barSel).addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.windowDays = Number(btn.dataset.window) || 1;
      syncWindowButtons();
      renderAll();
    });
  });

  // 分點屬性篩選
  $('#brokerFilterBar').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    state.brokerFilter = btn.dataset.filter;
    $$('#brokerFilterBar .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBrokersTab();
  });

  // 買超 / 賣超 / 連買囤貨榜 切換
  $('#brokerSideBar').addEventListener('click', (e) => {
    const btn = e.target.closest('.side-btn');
    if (!btn) return;
    state.brokerSide = btn.dataset.side;
    $$('#brokerSideBar .side-btn').forEach((b) => b.classList.toggle('active', b === btn));
    renderBrokersTab();
  });

  // 關閉分點詳情抽屜
  $('#brokerDrawerBackdrop').addEventListener('click', (e) => {
    if (e.target === $('#brokerDrawerBackdrop')) {
      closeBrokerDrawer();
    }
  });
}

function syncWindowButtons() {
  $$('.window-bar .seg-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.window) === state.windowDays);
  });
}

function switchTab(tabName) {
  state.activeTab = tabName;
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  $$('.bottom-nav .nav-item').forEach((n) => n.classList.toggle('active', n.dataset.tab === tabName));
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderStockSelect() {
  const sel = $('#stockSelect');
  sel.innerHTML = state.watchlist
    .map((s) => `<option value="${escapeHtml(s.code)}" ${s.code === state.stockCode ? 'selected' : ''}>${escapeHtml(s.code)} ${escapeHtml(s.name || '')}</option>`)
    .join('');
}

async function loadStockData(code) {
  // 1. 讀取 GitHub Actions 每日產出的靜態 JSON（若存在）
  let remote = null;
  try {
    const res = await fetch(`./data/${encodeURIComponent(code)}.json`, { cache: 'no-cache' });
    if (res.ok) {
      remote = await res.json();
    }
  } catch {
    remote = null;
  }
  // 單檔版（Muse 空間）：改用內嵌資料
  if (!remote && window.__EMBEDDED_DATA__ && window.__EMBEDDED_DATA__.stockCode === code) {
    remote = window.__EMBEDDED_DATA__;
  }
  state.remoteData = remote;

  // 2. 讀取手機 IndexedDB 裡匯入的官方 CSV 分點紀錄
  state.localBrokerDays = await getBrokerDaysByStock(code);

  // 3. 合併資料：優先使用實盤（本地匯入 CSV > 遠端 API 分點 > 6446 內建範例資料）
  const watchMeta = state.watchlist.find((w) => w.code === code) || { code, name: code };
  const demo = code === '6446' ? buildDemoDataset('6446', '藥華藥') : null;

  const prices = remote?.prices?.length ? remote.prices : demo?.prices || [];
  const institutional = remote?.institutional?.length ? remote.institutional : demo?.institutional || [];
  const margin = remote?.margin?.length ? remote.margin : demo?.margin || [];

  const brokerByDate = new Map();
  if (demo?.brokerDays) {
    for (const d of demo.brokerDays) brokerByDate.set(d.date, d);
  }
  if (remote?.brokerDays) {
    for (const d of remote.brokerDays) brokerByDate.set(d.date, d);
  }
  // 本地手動匯入的官方 CSV 永遠覆蓋同日示範資料
  for (const d of state.localBrokerDays) {
    brokerByDate.set(d.date, d);
  }

  // 若使用者已匯入任何真實 CSV，且該股票同時有 demo 資料，提供切換或以實盤日期為最新預設
  const brokerDays = Array.from(brokerByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const hasRealBroker = brokerDays.some((d) => d.source !== 'demo');
  const hasRealMarket = Boolean(remote && !remote.isDemo && remote.prices?.length);

  state.merged = {
    stockCode: code,
    stockName: remote?.stockName || watchMeta.name || demo?.stockName || code,
    industry: remote?.industry || watchMeta.industry || demo?.industry || '',
    updatedAt: remote?.updatedAt || null,
    hasRealBroker,
    hasRealMarket,
    prices,
    intraday: remote?.intraday || {},
    institutional,
    margin,
    brokerDays
  };

  // 預設選取最新交易日（優先最新真實資料日）
  const realDays = brokerDays.filter((d) => d.source !== 'demo');
  const defaultDate =
    realDays.length > 0
      ? realDays[realDays.length - 1].date
      : brokerDays.length > 0
        ? brokerDays[brokerDays.length - 1].date
        : prices.length > 0
          ? prices[prices.length - 1].date
          : getTodayTaipeiDate();

  if (!state.selectedDate || !brokerByDate.has(state.selectedDate)) {
    state.selectedDate = defaultDate;
  }

  renderDateSelect();
  renderAll();
}

function renderDateSelect() {
  const sel = $('#dateSelect');
  const dates = Array.from(
    new Set([
      ...state.merged.brokerDays.map((d) => d.date),
      ...state.merged.prices.map((p) => p.date)
    ])
  ).sort((a, b) => b.localeCompare(a));

  if (dates.length === 0) {
    sel.innerHTML = `<option value="">無資料</option>`;
    return;
  }

  const brokerMap = new Map(state.merged.brokerDays.map((d) => [d.date, d]));
  sel.innerHTML = dates
    .map((d) => {
      const b = brokerMap.get(d);
      const tag = b ? (b.source === 'csv' ? ' [CSV]' : b.source === 'api' ? ' [API]' : ' [範例]') : '';
      return `<option value="${escapeHtml(d)}" ${d === state.selectedDate ? 'selected' : ''}>${escapeHtml(d)}${tag}</option>`;
    })
    .join('');
}

function getAnalysisForCurrentView() {
  const { brokerDays, prices, institutional, margin } = state.merged;
  const cutoff = state.selectedDate;
  const eligible = cutoff ? brokerDays.filter((d) => d.date <= cutoff) : brokerDays;
  const exactPriceDay = cutoff ? prices.find((p) => p.date === cutoff) || null : prices[prices.length - 1] || null;
  const prevPriceDay = cutoff
    ? [...prices].filter((p) => p.date < cutoff).sort((a, b) => a.date.localeCompare(b.date)).at(-1) || null
    : null;
  const instDay =
    (cutoff ? institutional.find((x) => x.date === cutoff) : null) || institutional[institutional.length - 1] || null;
  const marginDay =
    (cutoff ? margin.find((x) => x.date === cutoff) : null) || margin[margin.length - 1] || null;

  const latestBrokerDay = eligible[eligible.length - 1] || null;
  const refClose = exactPriceDay?.close || latestBrokerDay?.vwap || 0;

  const analysis = analyzeChipWindow(eligible, state.windowDays, {
    currentClose: refClose,
    customWatchIds: state.customWatchIds,
    institutionalDay: cutoff && instDay?.date === cutoff ? instDay : null,
    marginDay: cutoff && marginDay?.date === cutoff ? marginDay : null
  });

  return { analysis, eligible, priceDay: exactPriceDay, prevPriceDay, instDay, marginDay };
}

function renderAll() {
  renderHeader();
  renderOverviewTab();
  renderBrokersTab();
  renderInstitutionalTab();
  renderImportTab();
  renderSettingsTab();
}

function renderHeader() {
  const { priceDay, prevPriceDay, analysis } = getAnalysisForCurrentView();
  const badge = $('#dataBadge');
  const isLive = analysis && analysis.latestSource !== 'demo';

  if (isLive) {
    badge.textContent = analysis.latestSource === 'csv' ? '實盤 CSV' : 'API 同步';
    badge.className = 'data-badge live';
  } else if (state.merged.hasRealMarket) {
    badge.textContent = '法人實盤 / 分點範例';
    badge.className = 'data-badge demo';
  } else {
    badge.textContent = '示範資料';
    badge.className = 'data-badge demo';
  }

  $('#demoBanner').classList.toggle('hidden', Boolean(state.merged.hasRealBroker));

  const titleEl = $('#headerTitle');
  const changeEl = $('#headerChange');
  const volEl = $('#headerVol');

  if (priceDay) {
    const ch = Number(priceDay.change) || 0;
    const pct = Number(priceDay.changePct) || 0;
    const cls = ch > 0 ? 'text-up' : ch < 0 ? 'text-down' : '';
    titleEl.textContent = Number(priceDay.close).toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
    titleEl.className = `quote-price tabular ${cls}`;
    changeEl.textContent = `${ch > 0 ? '▲' : ch < 0 ? '▼' : ''} ${ch > 0 ? '+' : ''}${ch} (${pct > 0 ? '+' : ''}${pct}%)`;
    changeEl.className = `quote-change tabular ${cls}`;
    volEl.textContent = `量 ${Math.round(priceDay.volumeLots || 0).toLocaleString('zh-TW')} 張`;
  } else if (analysis && analysis.vwap > 0) {
    const vwap = Number(analysis.vwap);
    const estCh = prevPriceDay?.close ? +(vwap - Number(prevPriceDay.close)).toFixed(1) : null;
    const estPct = prevPriceDay?.close ? +((estCh / Number(prevPriceDay.close)) * 100).toFixed(2) : null;
    const cls = estCh !== null ? (estCh > 0 ? 'text-up' : estCh < 0 ? 'text-down' : '') : '';

    titleEl.textContent = vwap.toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    titleEl.className = `quote-price tabular ${cls}`;
    changeEl.textContent =
      estCh !== null
        ? `CSV均價 ${estCh >= 0 ? '+' : ''}${estCh} (${estPct >= 0 ? '+' : ''}${estPct}%)`
        : 'CSV 均價（收盤待同步）';
    changeEl.className = `quote-change tabular ${cls || 'text-muted'}`;
    volEl.textContent = `量 ${Math.round(analysis.totalVolumeLots || 0).toLocaleString('zh-TW')} 張`;
  } else {
    titleEl.textContent = '--';
    changeEl.textContent = '請先匯入分點 CSV';
    changeEl.className = 'quote-change text-muted';
    volEl.textContent = '';
  }
}

function renderOverviewTab() {
  const container = $('#overviewContent');
  const { analysis, eligible, instDay, marginDay } = getAnalysisForCurrentView();

  if (!analysis) {
    container.innerHTML = `
      <div class="card">
        <h2 class="card-title">尚無 ${escapeHtml(state.stockCode)} 的分點資料</h2>
        <p class="card-sub" style="margin:6px 0 12px;">前往證交所下載官方買賣日報表 CSV 並匯入，即可立即產出完整籌碼健檢。</p>
        <button class="btn-primary" id="btnEmptyGoImport" type="button">立即匯入官方 CSV</button>
      </div>
    `;
    $('#btnEmptyGoImport')?.addEventListener('click', () => switchTab('import'));
    return;
  }

  const h = analysis.health;
  const mainCls = analysis.mainForceNetLots > 0 ? 'text-up' : analysis.mainForceNetLots < 0 ? 'text-down' : '';
  // 買賣家數差：負值代表籌碼集中（台股慣例以紅色標示利多集中）
  const diffCls = analysis.brokerCountDiff < 0 ? 'text-up' : analysis.brokerCountDiff > 0 ? 'text-down' : '';
  const c5Cls = analysis.top5Concentration > 0 ? 'text-up' : analysis.top5Concentration < 0 ? 'text-down' : '';
  const c15Cls = analysis.top15Concentration > 0 ? 'text-up' : analysis.top15Concentration < 0 ? 'text-down' : '';

  const priceMap = new Map(state.merged.prices.map((p) => [p.date, p.close]));
  const dailySeries = buildDailyMainForceSeries(eligible);

  const rangeLabel =
    analysis.windowDays === 1
      ? `${analysis.endDate} 單日`
      : `${analysis.startDate} ~ ${analysis.endDate}（共 ${analysis.windowDays} 日）`;

  const dayTradeHtml = analysis.dayTradeAlert
    ? `<div class="alert-box">
        <strong>隔日沖分點介入警訊</strong>
        常見隔日沖分點合計買超 <b class="tabular">${analysis.dayTradeBuySum}</b> 張（約佔主力買盤 ${analysis.dayTradeRatioOfMain}%），留意次一交易日早盤沖銷賣壓。
      </div>`
    : '';

  const signalsHtml = h.signals
    .map(
      (s) => `
      <div class="signal-item">
        <span class="signal-dot ${s.type}"></span>
        <div>
          <div class="signal-title">${escapeHtml(s.title)}</div>
          <div class="signal-detail">${escapeHtml(s.detail)}</div>
        </div>
      </div>`
    )
    .join('');

  const top3BuyHtml = analysis.top15Buyers
    .slice(0, 3)
    .map(
      (b) => `
      <div class="history-item">
        <div>
          <b>${escapeHtml(b.name)}</b>
          <span class="broker-id">${escapeHtml(b.id)}</span>
          ${b.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`).join(' ')}
        </div>
        <div class="tabular text-up" style="font-weight:700;">+${b.netLots} 張 <span class="text-muted" style="font-weight:400;">@${b.avgBuyPrice}</span></div>
      </div>`
    )
    .join('');

  const top3SellHtml = analysis.top15Sellers
    .slice(0, 3)
    .map(
      (b) => `
      <div class="history-item">
        <div>
          <b>${escapeHtml(b.name)}</b>
          <span class="broker-id">${escapeHtml(b.id)}</span>
          ${b.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`).join(' ')}
        </div>
        <div class="tabular text-down" style="font-weight:700;">${b.netLots} 張 <span class="text-muted" style="font-weight:400;">@${b.avgSellPrice}</span></div>
      </div>`
    )
    .join('');

  container.innerHTML = `
    <div class="card">
      <div class="health-row">
        <div class="score-ring ${h.verdictTone}">
          <span class="score-num tabular">${h.score}</span>
          <span class="score-unit">籌碼分</span>
        </div>
        <div class="health-meta">
          <div class="health-verdict ${h.verdictTone === 'bull' ? 'text-up' : h.verdictTone === 'bear' ? 'text-down' : ''}">${escapeHtml(h.verdict)}</div>
          <div class="health-range">${escapeHtml(rangeLabel)}</div>
          <div class="health-range tabular">外資分點 ${formatSigned(analysis.foreignBrokerNetLots)} 張 ・ 官股 ${formatSigned(analysis.govBrokerNetLots)} 張</div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-cell">
          <div class="kpi-label"><span>主力買賣超</span><span>Top 15</span></div>
          <div class="kpi-value tabular ${mainCls}">${formatSigned(analysis.mainForceNetLots)} 張</div>
          <div class="kpi-foot tabular">區間總量 ${Math.round(analysis.totalVolumeLots).toLocaleString('zh-TW')} 張</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>買賣家數差</span><span>${analysis.brokerCountDiff < 0 ? '籌碼集中' : analysis.brokerCountDiff > 0 ? '籌碼發散' : '平衡'}</span></div>
          <div class="kpi-value tabular ${diffCls}">${analysis.brokerCountDiff > 0 ? '+' : ''}${analysis.brokerCountDiff} 家</div>
          <div class="kpi-foot tabular">買 ${analysis.buyBrokerCount} 家 / 賣 ${analysis.sellBrokerCount} 家</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>Top 5 集中度</span><span>大戶力道</span></div>
          <div class="kpi-value tabular ${c5Cls}">${formatSigned(analysis.top5Concentration, 2)}%</div>
          <div class="kpi-foot tabular">前 5 淨額 ${formatSigned(analysis.top5NetLots)} 張</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>Top 15 集中度</span><span>主力佔比</span></div>
          <div class="kpi-value tabular ${c15Cls}">${formatSigned(analysis.top15Concentration, 2)}%</div>
          <div class="kpi-foot tabular">隔日沖淨買 ${formatSigned(analysis.dayTradeNetLots)} 張</div>
        </div>
      </div>
    </div>

    ${dayTradeHtml}

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">每日籌碼重點診斷</h2>
        <span class="card-sub">規則式盤後解讀</span>
      </div>
      <div class="signal-list">${signalsHtml}</div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">主力買賣超與股價趨勢</h2>
        <span class="card-sub">近 ${Math.min(20, dailySeries.length)} 個交易日</span>
      </div>
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--up)"></i>主力買超</span>
        <span><i class="legend-dot" style="background:var(--down)"></i>主力賣超</span>
        <span><i class="legend-dot" style="background:var(--price-line)"></i>收盤價</span>
      </div>
      ${renderMainForceChart(dailySeries, priceMap)}
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">主力買超 / 賣超前 3 大快覽</h2>
        <button class="link-btn" id="btnMoreBrokers" type="button" style="font-size:12px;">看完整前 15 大 →</button>
      </div>
      <div class="card-sub" style="margin-bottom:4px;">買超主力</div>
      ${top3BuyHtml || '<div class="card-sub">無淨買超分點</div>'}
      <div class="card-sub" style="margin:10px 0 4px;">賣超主力</div>
      ${top3SellHtml || '<div class="card-sub">無淨賣超分點</div>'}
    </div>

    ${instDay || marginDay ? `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">三大法人與資券快覽</h2>
        <button class="link-btn" id="btnMoreInst" type="button" style="font-size:12px;">看趨勢圖 →</button>
      </div>
      <div class="kpi-grid">
        <div class="kpi-cell">
          <div class="kpi-label"><span>外資</span><span>${escapeHtml(instDay?.date || '')}</span></div>
          <div class="kpi-value tabular ${(instDay?.foreign || 0) >= 0 ? 'text-up' : 'text-down'}">${formatSigned(instDay?.foreign || 0, 0)} 張</div>
          <div class="kpi-foot tabular">投信 ${formatSigned(instDay?.trust || 0, 0)} ・ 自營 ${formatSigned(instDay?.dealer || 0, 0)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>融資日增減</span><span>餘額 ${Math.round(marginDay?.marginBalance || 0).toLocaleString('zh-TW')}</span></div>
          <div class="kpi-value tabular ${(marginDay?.marginDiff || 0) >= 0 ? 'text-up' : 'text-down'}">${formatSigned(marginDay?.marginDiff || 0, 0)} 張</div>
          <div class="kpi-foot tabular">融券 ${Math.round(marginDay?.shortBalance || 0)} 張 ・ 券資比 ${marginDay?.shortMarginRatio ?? '--'}%</div>
        </div>
      </div>
    </div>` : ''}
  `;

  $('#btnMoreBrokers')?.addEventListener('click', () => switchTab('brokers'));
  $('#btnMoreInst')?.addEventListener('click', () => switchTab('institutional'));
}

function filterBrokerList(list) {
  switch (state.brokerFilter) {
    case 'foreign':
      return list.filter((b) => b.isForeign);
    case 'daytrade':
      return list.filter((b) => b.isDayTrade);
    case 'gov':
      return list.filter((b) => b.isGov);
    case 'abnormal':
      return list.filter((b) => b.isAbnormal);
    case 'custom':
      return list.filter((b) => b.isCustom);
    default:
      return list;
  }
}

function renderBrokersTab() {
  const container = $('#brokersContent');
  const isTurning = state.brokerSide === 'turning';

  // 轉折買賣模式獨立控制轉折窗口，隱藏一般天數列與屬性篩選（仍可在轉折清單內篩選）
  $('#brokerWindowBar').classList.toggle('hidden', isTurning);

  if (isTurning) {
    renderTurningPointsView(container);
    return;
  }

  const { analysis } = getAnalysisForCurrentView();

  if (!analysis) {
    container.innerHTML = `<div class="card"><div class="empty-chart">尚無分點進出資料，請先至「匯入」頁籤上傳 CSV。</div></div>`;
    return;
  }

  let list = [];
  if (state.brokerSide === 'buy') {
    list = filterBrokerList(analysis.allBrokers.filter((b) => b.netLots > 0).sort((a, b) => b.netLots - a.netLots)).slice(0, 15);
  } else if (state.brokerSide === 'sell') {
    list = filterBrokerList(analysis.allBrokers.filter((b) => b.netLots < 0).sort((a, b) => a.netLots - b.netLots)).slice(0, 15);
  } else {
    list = filterBrokerList(analysis.hoardingBrokers);
  }

  if (list.length === 0) {
    container.innerHTML = `<div class="card"><div class="empty-chart">目前篩選條件下無符合的分點資料（試著切回「全部」或「近 5 日」）。</div></div>`;
    return;
  }

  const maxAbs = Math.max(1, ...list.map((b) => Math.abs(b.netLots)));

  const rowsHtml = list
    .map((b, idx) => {
      const isBuy = b.netLots >= 0;
      const pctBar = Math.min(100, Math.round((Math.abs(b.netLots) / maxAbs) * 100));
      const tagsHtml = [
        ...b.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`),
        b.isAbnormal ? `<span class="tag abnormal">異常大量</span>` : '',
        b.streak >= 2 ? `<span class="tag streak">連買 ${b.streak} 日</span>` : '',
        b.streak <= -2 ? `<span class="tag gov">連賣 ${Math.abs(b.streak)} 日</span>` : ''
      ].join('');

      const avgPriceLabel = isBuy
        ? `買均價 ${b.avgBuyPrice ? b.avgBuyPrice.toFixed(1) : '--'}`
        : `賣均價 ${b.avgSellPrice ? b.avgSellPrice.toFixed(1) : '--'}`;

      const plText =
        b.unrealizedPct !== null
          ? `<span class="${b.unrealizedPct >= 0 ? 'text-up' : 'text-down'}">成本損益 ${b.unrealizedPct >= 0 ? '+' : ''}${b.unrealizedPct}%</span>`
          : `佔總量 ${b.volumeSharePct}%`;

      return `
        <button class="broker-row" data-broker-id="${escapeHtml(b.id)}" type="button">
          <div class="broker-row-top">
            <div class="broker-name-group">
              <span class="broker-rank">${String(idx + 1).padStart(2, '0')}</span>
              <span class="broker-name">${escapeHtml(b.name)}</span>
              <span class="broker-id">${escapeHtml(b.id)}</span>
              ${tagsHtml}
            </div>
            <span class="broker-net tabular ${isBuy ? 'text-up' : 'text-down'}">${formatSigned(b.netLots)} 張</span>
          </div>
          <div class="broker-bar-track">
            <div class="broker-bar-fill ${isBuy ? 'up' : 'down'}" style="width:${pctBar}%"></div>
          </div>
          <div class="broker-row-foot tabular">
            <span>買 ${b.buyLots} / 賣 ${b.sellLots} ・ ${avgPriceLabel}</span>
            <span>${plText}</span>
          </div>
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="card-sub" style="padding:0 2px;">點擊任一分點可展開歷史進出與加入「關注分點」</div>
    <div class="broker-list">${rowsHtml}</div>
  `;

  container.querySelectorAll('.broker-row').forEach((row) => {
    row.addEventListener('click', () => openBrokerDrawer(row.dataset.brokerId));
  });
}

function renderTurningPointsView(container) {
  const { prices, intraday, brokerDays } = state.merged;

  const modeToggleHtml = `
    <div class="window-bar" style="grid-template-columns:repeat(2,1fr);margin-bottom:0;" role="tablist" aria-label="轉折圖表模式">
      <button class="seg-btn ${state.turningView === 'intraday' ? 'active' : ''}" data-tp-view="intraday" type="button">當日分時走勢</button>
      <button class="seg-btn ${state.turningView === 'kline' ? 'active' : ''}" data-tp-view="kline" type="button">日 K 線型態</button>
    </div>
  `;

  if (state.turningView === 'intraday') {
    const availIntraDates = Object.keys(intraday || {}).sort();
    const targetDate =
      (intraday && intraday[state.selectedDate]?.length ? state.selectedDate : null) ||
      availIntraDates[availIntraDates.length - 1] ||
      state.selectedDate ||
      prices[prices.length - 1]?.date ||
      '';

    const priceDay = prices.find((p) => p.date === targetDate) || prices[prices.length - 1] || null;
    const brokerDay = brokerDays.find((d) => d.date === targetDate) || null;
    const intraBars = (intraday && intraday[targetDate]) || [];
    const intra = analyzeIntradayTurningPoints(intraBars, priceDay, brokerDay, state.customWatchIds);

    const pivots = intra.pivots || [];
    if (!state.selectedIntradayPivotId || !pivots.some((p) => p.id === state.selectedIntradayPivotId)) {
      state.selectedIntradayPivotId = pivots[0]?.id || null;
    }
    const activePivot = pivots.find((p) => p.id === state.selectedIntradayPivotId) || pivots[0] || null;

    const renderZoneRow = (b, side) => `
      <button class="tp-broker-item" data-broker-id="${escapeHtml(b.id)}" type="button">
        <div style="min-width:0;">
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <b style="font-size:13px;">${escapeHtml(b.name)}</b>
            <span class="broker-id">${escapeHtml(b.id)}</span>
            ${b.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`).join('')}
          </div>
          <div class="card-sub tabular">${side === 'buy' ? '此價區買進均價' : '此價區賣出均價'} ${b.avgPrice} 元 ・ 全日淨 ${formatSigned(b.netLots)} 張</div>
        </div>
        <div class="tabular ${side === 'buy' ? 'text-up' : 'text-down'}" style="font-weight:800;font-size:14px;white-space:nowrap;">
          ${side === 'buy' ? '+' : '-'}${b.lots} 張
        </div>
      </button>
    `;

    const pivotPillsHtml = pivots
      .map((pv) => {
        const isSel = activePivot && pv.id === activePivot.id;
        const tone = pv.type === 'low' ? 'text-up' : 'text-down';
        const activeCls = isSel ? `active ${pv.type}` : '';
        return `
          <button class="tp-pill ${activeCls}" data-intra-pivot="${escapeHtml(pv.id)}" type="button">
            <div class="tp-pill-head">
              <span class="${tone}">${pv.type === 'low' ? '▲' : '▼'} ${escapeHtml(pv.time)} (${pv.price})</span>
            </div>
            <div class="tp-pill-sub tabular">${escapeHtml(pv.title)}</div>
          </button>
        `;
      })
      .join('');

    const selBuyers = activePivot ? filterBrokerList(activePivot.topBuyers) : [];
    const selSellers = activePivot ? filterBrokerList(activePivot.topSellers) : [];

    const zoneNote = !brokerDay
      ? `<div class="empty-chart" style="margin-top:6px;">
          ${escapeHtml(targetDate)} 尚未匯入官方分點 CSV，匯入後即可在走勢圖轉折點直接標示買賣主力。
          <div style="margin-top:8px;"><button id="btnTpGoImport" class="btn-secondary" type="button">前往匯入 CSV</button></div>
        </div>`
      : !activePivot
        ? `<div class="card-sub">尚無盤中顯著轉折點</div>`
        : `
          <div class="card-sub tabular" style="margin-bottom:4px;">
            價位區間 ${activePivot.bandMin} ~ ${activePivot.bandMax} 元 ・
            ${intra.hasExactLevels ? '依證交所 CSV 逐價位明細精準比對' : '依分點均價推估（重新匯入今日 CSV 可啟用逐價位精準比對）'}
          </div>
          <div class="tp-split-head">
            <span class="text-up">▲ 此轉折價位買超主力</span>
            <span class="card-sub">點擊看分點詳情</span>
          </div>
          <div>${selBuyers.length ? selBuyers.map((b) => renderZoneRow(b, 'buy')).join('') : '<div class="card-sub">此價位區間無符合買超分點</div>'}</div>

          <div class="tp-split-head">
            <span class="text-down">▼ 此轉折價位賣超主力</span>
            <span class="card-sub">點擊看分點詳情</span>
          </div>
          <div>${selSellers.length ? selSellers.map((b) => renderZoneRow(b, 'sell')).join('') : '<div class="card-sub">此價位區間無符合賣超分點</div>'}</div>
        `;

    container.innerHTML = `
      ${modeToggleHtml}
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">當日盤中走勢與轉折分點（${escapeHtml(targetDate)}）</h2>
            <div class="card-sub tabular">開 ${priceDay?.open ?? '--'} ・ 高 ${intra.dayHigh || '--'} ・ 低 ${intra.dayLow || '--'} ・ 收 ${priceDay?.close ?? '--'}</div>
          </div>
          <span class="card-sub">點圖上標籤切換</span>
        </div>
        <div class="chart-legend">
          <span><i class="legend-dot" style="background:var(--up)"></i>▲ 低點轉折</span>
          <span><i class="legend-dot" style="background:var(--down)"></i>▼ 高點轉折</span>
          <span><i class="legend-dot" style="background:var(--trust)"></i>均價線</span>
          <span><i class="legend-dot" style="background:var(--text-muted)"></i>昨收 ${intra.prevClose || '--'}</span>
        </div>
        ${renderIntradayTurningChart(intra, targetDate, activePivot?.id)}
        ${pivotPillsHtml ? `<div class="tp-pill-strip" style="margin-top:8px;">${pivotPillsHtml}</div>` : ''}
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title ${activePivot?.type === 'low' ? 'text-up' : activePivot?.type === 'high' ? 'text-down' : ''}">
            ${activePivot ? `${activePivot.type === 'low' ? '▲' : '▼'} ${escapeHtml(activePivot.time)} ${escapeHtml(activePivot.title)}（${activePivot.price} 元）` : '當日轉折分點明細'}
          </h2>
          <span class="card-sub">${brokerDay?.source === 'csv' ? '實盤 CSV' : brokerDay ? '範例' : '待匯入'}</span>
        </div>
        ${zoneNote}
      </div>
    `;

    bindTurningCommonEvents(container);
    return;
  }

  // ---- 日 K 線型態（無技術指標，直接標示 16 種型態＋簡易說明＋對應分點進出） ----
  const sortedPrices = [...prices]
    .filter((p) => p && p.date && Number(p.close) > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (sortedPrices.length < 2) {
    container.innerHTML = `${modeToggleHtml}<div class="card"><div class="empty-chart">尚無足夠日行情資料繪製日 K 線型態圖。</div></div>`;
    bindTurningCommonEvents(container);
    return;
  }

  const patternRows = sortedPrices.map((p) => ({
    ...p,
    open: Number(p.open) > 0 ? Number(p.open) : Number(p.close),
    high: Math.max(Number(p.high) > 0 ? Number(p.high) : Number(p.close), Number(p.open) || Number(p.close), Number(p.close)),
    low: Math.min(Number(p.low) > 0 ? Number(p.low) : Number(p.close), Number(p.open) || Number(p.close), Number(p.close)),
    close: Number(p.close),
    pattern: classifyCandlestickPattern(p)
  }));

  if (!state.selectedKlineDate || !patternRows.some((r) => r.date === state.selectedKlineDate)) {
    state.selectedKlineDate = patternRows[patternRows.length - 1].date;
  }

  const activeBar =
    patternRows.find((r) => r.date === state.selectedKlineDate) || patternRows[patternRows.length - 1];
  const pat = activeBar.pattern;
  const patToneCls = pat.color === 'up' ? 'text-up' : pat.color === 'down' ? 'text-down' : '';
  const patTagCls = pat.color === 'up' ? 'streak' : pat.color === 'down' ? 'smart-bear' : 'gov';

  // 近期出現的顯著型態快速切換卡片
  const recentNotable = [...patternRows]
    .slice(-28)
    .reverse()
    .filter((r) => r.pattern.notable || r.date === activeBar.date)
    .slice(0, 12);

  const notablePillsHtml = recentNotable
    .map((r) => {
      const isAct = r.date === activeBar.date;
      const tone = r.pattern.color === 'up' ? 'text-up' : r.pattern.color === 'down' ? 'text-down' : '';
      const activeCls = isAct ? `active ${r.pattern.color === 'down' ? 'high' : 'low'}` : '';
      return `
        <button class="tp-pill ${activeCls}" data-k-date="${escapeHtml(r.date)}" type="button">
          <div class="tp-pill-head">
            <span class="${tone}">${escapeHtml(r.pattern.short)}</span>
            <span class="card-sub tabular">${escapeHtml(r.date.slice(5))}</span>
          </div>
          <div class="tp-pill-sub tabular">收 ${r.close} (${r.changePct >= 0 ? '+' : ''}${r.changePct}%)</div>
        </button>
      `;
    })
    .join('');

  // 該 K 線日的分點進出（支援當日或前後 ±1 日）
  const activeIdx = patternRows.findIndex((r) => r.date === activeBar.date);
  const wStart = Math.max(0, activeIdx - state.turningRadius);
  const wEnd = Math.min(patternRows.length - 1, activeIdx + state.turningRadius);
  const winDates = patternRows.slice(wStart, wEnd + 1).map((r) => r.date);
  const brokerByDate = new Map(brokerDays.map((d) => [d.date, d]));
  const matchedBrokerDays = winDates.map((d) => brokerByDate.get(d)).filter(Boolean);
  const dayChip = matchedBrokerDays.length
    ? analyzeChipWindow(matchedBrokerDays, matchedBrokerDays.length, {
        currentClose: activeBar.close,
        customWatchIds: state.customWatchIds
      })
    : null;

  const dayBuyers = dayChip ? filterBrokerList(dayChip.top15Buyers).slice(0, 5) : [];
  const daySellers = dayChip ? filterBrokerList(dayChip.top15Sellers).slice(0, 5) : [];

  const renderDayBrokerRow = (b, side) => `
    <button class="tp-broker-item" data-broker-id="${escapeHtml(b.id)}" type="button">
      <div style="min-width:0;">
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
          <b style="font-size:13px;">${escapeHtml(b.name)}</b>
          <span class="broker-id">${escapeHtml(b.id)}</span>
          ${b.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`).join('')}
        </div>
        <div class="card-sub tabular">買 ${b.buyLots} / 賣 ${b.sellLots} ・ 均價 ${b.costBasis || '--'}</div>
      </div>
      <div class="tabular ${side === 'buy' ? 'text-up' : 'text-down'}" style="font-weight:800;font-size:14px;white-space:nowrap;">
        ${formatSigned(b.netLots)} 張
      </div>
    </button>
  `;

  const dayChipBody = !dayChip
    ? `<div class="empty-chart" style="margin-top:6px;">
        ${escapeHtml(winDates.join('、'))} 尚未匯入分點 CSV。
        <div style="margin-top:8px;"><button id="btnTpGoImport" class="btn-secondary" type="button">前往匯入 CSV</button></div>
      </div>`
    : `
      <div class="tp-split-head">
        <span class="text-up">▲ 買超前 5 大分點</span>
        <span class="card-sub">${matchedBrokerDays.some((d) => d.source === 'csv') ? '含實盤 CSV' : '範例資料'}</span>
      </div>
      <div>${dayBuyers.length ? dayBuyers.map((b) => renderDayBrokerRow(b, 'buy')).join('') : '<div class="card-sub">無符合分點</div>'}</div>
      <div class="tp-split-head">
        <span class="text-down">▼ 賣超前 5 大分點</span>
        <span class="card-sub">點擊看歷史明細</span>
      </div>
      <div>${daySellers.length ? daySellers.map((b) => renderDayBrokerRow(b, 'sell')).join('') : '<div class="card-sub">無符合分點</div>'}</div>
    `;

  // 16 種 K 線型態快速對照圖鑑
  const guideItemsHtml = state.showPatternGuide
    ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
        ${CANDLESTICK_GUIDE.map(
          (g) => `
          <div style="display:flex;align-items:flex-start;gap:10px;padding:8px;border-radius:10px;background:var(--surface-alt);">
            ${renderPatternIconSvg(g)}
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <b class="${g.color === 'up' ? 'text-up' : g.color === 'down' ? 'text-down' : ''}" style="font-size:12.5px;">${escapeHtml(g.name)}</b>
                <span class="tag ${g.color === 'up' ? 'streak' : g.color === 'down' ? 'smart-bear' : 'gov'}">${escapeHtml(g.tone)}</span>
              </div>
              <div class="card-sub" style="margin-top:2px;line-height:1.45;">${escapeHtml(g.desc)}</div>
            </div>
          </div>`
        ).join('')}
      </div>`
    : '';

  container.innerHTML = `
    ${modeToggleHtml}
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">日 K 線型態圖</h2>
        <span class="card-sub">點擊任一根 K 棒看解讀</span>
      </div>
      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--up)"></i>紅K（收 &gt; 開）</span>
        <span><i class="legend-dot" style="background:var(--down)"></i>黑K（收 &lt; 開）</span>
        <span><i class="legend-dot" style="background:var(--text-muted)"></i>十字／一字線</span>
      </div>
      ${renderTurningPointsChart(patternRows, activeBar.date)}
      <div class="tp-pill-strip" style="margin-top:8px;">${notablePillsHtml}</div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title ${patToneCls}">${escapeHtml(pat.name)}</h2>
          <div class="card-sub tabular">${escapeHtml(activeBar.date)} ・ 漲跌 ${activeBar.change >= 0 ? '+' : ''}${activeBar.change} (${activeBar.changePct >= 0 ? '+' : ''}${activeBar.changePct}%)</div>
        </div>
        <span class="tag ${patTagCls}">${escapeHtml(pat.tone)}</span>
      </div>
      <div style="display:flex;align-items:center;gap:12px;">
        ${renderCandleAnatomySvg(activeBar)}
        <div style="flex:1;min-width:0;font-size:13px;line-height:1.55;color:var(--text);">
          <div style="font-weight:700;margin-bottom:4px;">型態簡易說明</div>
          <div class="text-muted">${escapeHtml(pat.desc)}</div>
          <div class="card-sub tabular" style="margin-top:6px;">成交量 ${Math.round(activeBar.volumeLots || 0).toLocaleString('zh-TW')} 張</div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(activeBar.date)} 誰在買賣</h2>
          <div class="card-sub tabular">窗口：${escapeHtml(winDates.join('、'))}</div>
        </div>
        <div class="tp-mini-seg" role="group" aria-label="分點統計窗口">
          <button class="tp-mini-btn ${state.turningRadius === 0 ? 'active' : ''}" data-tp-radius="0" type="button">當日</button>
          <button class="tp-mini-btn ${state.turningRadius === 1 ? 'active' : ''}" data-tp-radius="1" type="button">±1日</button>
        </div>
      </div>
      ${dayChipBody}
    </div>

    <div class="card">
      <div class="card-header" style="margin-bottom:0;">
        <div>
          <h2 class="card-title">16 種 K 線型態圖鑑</h2>
          <div class="card-sub">紅K、黑K、一字／T字／倒T／十字線快速對照</div>
        </div>
        <button id="btnToggleGuide" class="btn-secondary" type="button" style="padding:5px 10px;font-size:12px;">
          ${state.showPatternGuide ? '收合 ▲' : '展開 ▼'}
        </button>
      </div>
      ${guideItemsHtml}
    </div>
  `;

  bindTurningCommonEvents(container);
}

function bindTurningCommonEvents(container) {
  container.querySelectorAll('[data-tp-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.turningView = btn.dataset.tpView;
      renderBrokersTab();
    });
  });

  container.querySelectorAll('[data-intra-pivot]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedIntradayPivotId = el.dataset.intraPivot;
      renderBrokersTab();
    });
  });

  container.querySelectorAll('[data-k-date]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedKlineDate = el.dataset.kDate;
      renderBrokersTab();
    });
  });

  container.querySelectorAll('[data-tp-radius]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.turningRadius = Number(btn.dataset.tpRadius);
      renderBrokersTab();
    });
  });

  container.querySelectorAll('.tp-broker-item').forEach((btn) => {
    btn.addEventListener('click', () => openBrokerDrawer(btn.dataset.brokerId));
  });

  $('#btnToggleGuide')?.addEventListener('click', () => {
    state.showPatternGuide = !state.showPatternGuide;
    renderBrokersTab();
  });

  $('#btnTpGoImport')?.addEventListener('click', () => switchTab('import'));
}

function openBrokerDrawer(brokerId) {
  const { analysis, eligible } = getAnalysisForCurrentView();
  const tpRes = analyzeTurningPointBrokers(state.merged.prices, state.merged.brokerDays, {
    windowRadius: state.turningRadius,
    customWatchIds: state.customWatchIds,
    realOnly: state.turningRealOnly
  });
  const brokerTurnInfo = tpRes.smartById.get(brokerId) || null;

  let broker = analysis?.allBrokers.find((b) => b.id === brokerId) || null;
  if (!broker && brokerTurnInfo) {
    broker = {
      id: brokerTurnInfo.id,
      name: brokerTurnInfo.name,
      netLots: 0,
      buyLots: 0,
      sellLots: 0,
      costBasis: 0,
      unrealizedPct: null,
      volumeSharePct: 0,
      streak: 0,
      isAbnormal: false,
      tags: brokerTurnInfo.tags || []
    };
  }
  if (!broker) return;

  // 取得該分點完整歷史（跨所有已儲存交易日）
  const fullHistory = [];
  for (const d of eligible) {
    const found = (d.brokers || []).find((x) => x.id === brokerId);
    if (found) {
      fullHistory.push({
        date: d.date,
        buyLots: +(found.buyShares / 1000).toFixed(2),
        sellLots: +(found.sellShares / 1000).toFixed(2),
        netLots: +(found.netShares / 1000).toFixed(2),
        avgBuyPrice: found.avgBuyPrice || 0,
        avgSellPrice: found.avgSellPrice || 0
      });
    }
  }

  const turnEventsHtml =
    brokerTurnInfo && brokerTurnInfo.events?.length
      ? `
      <div style="margin-bottom:12px;">
        <div class="card-sub" style="margin-bottom:5px;">股價轉折點操作紀錄（命中 ${brokerTurnInfo.hits}/${brokerTurnInfo.hits + brokerTurnInfo.misses}）</div>
        <div class="signal-list">
          ${[...brokerTurnInfo.events]
            .reverse()
            .map(
              (ev) => `
            <div class="signal-item" style="justify-content:space-between;align-items:center;">
              <div>
                <div class="signal-title">${ev.type === 'low' ? '▲' : '▼'} ${escapeHtml(ev.date)} ${escapeHtml(ev.label)}（收 ${ev.close}）</div>
                <div class="signal-detail tabular">
                  ${ev.isGoodCall ? '✓ 抓對轉折' : '✕ 逆向操作'} ・ 均價 ${ev.avgPrice || '--'}${ev.hasRealCsv ? ' ・ 實盤 CSV' : ''}
                </div>
              </div>
              <div class="tabular ${ev.netLots >= 0 ? 'text-up' : 'text-down'}" style="font-weight:800;white-space:nowrap;">
                ${formatSigned(ev.netLots)} 張
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>`
      : '';

  const isPinned = state.customWatchIds.has(brokerId);
  const body = $('#brokerDrawerBody');
  body.innerHTML = `
    <div class="card-header">
      <div>
        <h2 id="drawerTitle" class="card-title" style="font-size:17px;">${escapeHtml(broker.name)} <span class="broker-id">${escapeHtml(broker.id)}</span></h2>
        <div class="card-sub" style="margin-top:3px;">
          ${broker.tags.map((t) => `<span class="tag ${t.key}">${t.label}</span>`).join(' ')}
          ${broker.isAbnormal ? '<span class="tag abnormal">異常大量</span>' : ''}
          ${broker.streak >= 2 ? `<span class="tag streak">連買 ${broker.streak} 日</span>` : ''}
          ${broker.streak <= -2 ? `<span class="tag gov">連賣 ${Math.abs(broker.streak)} 日</span>` : ''}
        </div>
      </div>
      <button id="btnTogglePinBroker" class="btn-secondary" type="button" style="padding:6px 10px;font-size:12px;">
        ${isPinned ? '★ 已關注' : '☆ 加入關注'}
      </button>
    </div>

    <div class="kpi-grid" style="margin-bottom:12px;">
      <div class="kpi-cell">
        <div class="kpi-label"><span>區間淨買賣超</span><span>${analysis?.windowDays || 1} 日</span></div>
        <div class="kpi-value tabular ${broker.netLots >= 0 ? 'text-up' : 'text-down'}">${formatSigned(broker.netLots)} 張</div>
        <div class="kpi-foot tabular">買 ${broker.buyLots} / 賣 ${broker.sellLots} 張</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label"><span>均價成本</span><span>參考價 ${analysis?.currentClose || '--'}</span></div>
        <div class="kpi-value tabular">${broker.costBasis ? broker.costBasis.toFixed(1) : '--'} 元</div>
        <div class="kpi-foot tabular">${broker.unrealizedPct !== null ? `未實現 ${broker.unrealizedPct >= 0 ? '+' : ''}${broker.unrealizedPct}%` : `佔量 ${broker.volumeSharePct}%`}</div>
      </div>
    </div>

    ${turnEventsHtml}

    <div class="card-sub" style="margin-bottom:4px;">近期每日進出趨勢（張）</div>
    ${renderBrokerHistoryChart(fullHistory)}

    <div class="data-table-wrap" style="margin-top:10px;">
      <table class="data-table tabular">
        <thead>
          <tr><th>日期</th><th>買進</th><th>賣出</th><th>淨買賣</th><th>買均價</th></tr>
        </thead>
        <tbody>
          ${[...fullHistory].reverse().slice(0, 12).map((r) => `
            <tr>
              <td>${escapeHtml(r.date)}</td>
              <td>${r.buyLots}</td>
              <td>${r.sellLots}</td>
              <td class="${r.netLots >= 0 ? 'text-up' : 'text-down'}" style="font-weight:700;">${formatSigned(r.netLots)}</td>
              <td>${r.avgBuyPrice ? r.avgBuyPrice.toFixed(1) : '--'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  $('#btnTogglePinBroker').addEventListener('click', async () => {
    if (state.customWatchIds.has(brokerId)) {
      state.customWatchIds.delete(brokerId);
      showToast(`已取消關注 ${broker.name}`);
    } else {
      state.customWatchIds.add(brokerId);
      showToast(`已將 ${broker.name} 加入關注分點`);
    }
    await setMeta('custom_brokers', Array.from(state.customWatchIds));
    openBrokerDrawer(brokerId);
    renderBrokersTab();
  });

  $('#brokerDrawerBackdrop').classList.remove('hidden');
}

function closeBrokerDrawer() {
  $('#brokerDrawerBackdrop').classList.add('hidden');
}

function renderInstitutionalTab() {
  const container = $('#institutionalContent');
  const { institutional, margin } = state.merged;

  if (institutional.length === 0 && margin.length === 0) {
    container.innerHTML = `
      <div class="card">
        <h2 class="card-title">尚無三大法人與融資融券資料</h2>
        <p class="card-sub" style="margin-top:6px;">請將 ${escapeHtml(state.stockCode)} 加入 <code>config/watchlist.json</code> 並執行 GitHub Actions，即可每日自動從證交所更新。</p>
      </div>
    `;
    return;
  }

  const recent5Inst = institutional.slice(-5);
  const sum5Foreign = recent5Inst.reduce((a, b) => a + (b.foreign || 0), 0);
  const sum5Trust = recent5Inst.reduce((a, b) => a + (b.trust || 0), 0);
  const sum5Dealer = recent5Inst.reduce((a, b) => a + (b.dealer || 0), 0);
  const sum5Total = sum5Foreign + sum5Trust + sum5Dealer;

  const latestMargin = margin[margin.length - 1] || {};
  const recent5MarginDiff = margin.slice(-5).reduce((a, b) => a + (b.marginDiff || 0), 0);

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">三大法人近 5 日累積買賣超</h2>
        <span class="card-sub">單位：張</span>
      </div>
      <div class="kpi-grid" style="margin-bottom:12px;">
        <div class="kpi-cell">
          <div class="kpi-label"><span>外資及陸資</span><span>5 日累計</span></div>
          <div class="kpi-value tabular ${sum5Foreign >= 0 ? 'text-up' : 'text-down'}">${formatSigned(sum5Foreign, 0)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>投信</span><span>5 日累計</span></div>
          <div class="kpi-value tabular ${sum5Trust >= 0 ? 'text-up' : 'text-down'}">${formatSigned(sum5Trust, 0)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>自營商</span><span>5 日累計</span></div>
          <div class="kpi-value tabular ${sum5Dealer >= 0 ? 'text-up' : 'text-down'}">${formatSigned(sum5Dealer, 0)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>三大法人合計</span><span>5 日累計</span></div>
          <div class="kpi-value tabular ${sum5Total >= 0 ? 'text-up' : 'text-down'}">${formatSigned(sum5Total, 0)}</div>
        </div>
      </div>

      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--foreign)"></i>外資</span>
        <span><i class="legend-dot" style="background:var(--trust)"></i>投信</span>
        <span><i class="legend-dot" style="background:var(--dealer)"></i>自營商</span>
      </div>
      ${renderInstitutionalChart(institutional)}

      <div class="data-table-wrap" style="margin-top:10px;">
        <table class="data-table tabular">
          <thead>
            <tr><th>日期</th><th>外資</th><th>投信</th><th>自營</th><th>合計</th></tr>
          </thead>
          <tbody>
            ${[...institutional].reverse().slice(0, 10).map((r) => `
              <tr>
                <td>${escapeHtml(r.date)}</td>
                <td class="${r.foreign >= 0 ? 'text-up' : 'text-down'}">${formatSigned(r.foreign, 0)}</td>
                <td class="${r.trust >= 0 ? 'text-up' : 'text-down'}">${formatSigned(r.trust, 0)}</td>
                <td class="${r.dealer >= 0 ? 'text-up' : 'text-down'}">${formatSigned(r.dealer, 0)}</td>
                <td class="${r.total >= 0 ? 'text-up' : 'text-down'}" style="font-weight:700;">${formatSigned(r.total, 0)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">融資融券餘額與變化</h2>
        <span class="card-sub">券資比 ${latestMargin.shortMarginRatio ?? '--'}%</span>
      </div>
      <div class="kpi-grid" style="margin-bottom:12px;">
        <div class="kpi-cell">
          <div class="kpi-label"><span>融資餘額</span><span>近 5 日 ${formatSigned(recent5MarginDiff, 0)}</span></div>
          <div class="kpi-value tabular">${Math.round(latestMargin.marginBalance || 0).toLocaleString('zh-TW')} 張</div>
          <div class="kpi-foot tabular">最新日增減 ${formatSigned(latestMargin.marginDiff || 0, 0)} 張</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label"><span>融券餘額</span><span>空單力道</span></div>
          <div class="kpi-value tabular">${Math.round(latestMargin.shortBalance || 0).toLocaleString('zh-TW')} 張</div>
          <div class="kpi-foot tabular">最新日增減 ${formatSigned(latestMargin.shortDiff || 0, 0)} 張</div>
        </div>
      </div>

      <div class="chart-legend">
        <span><i class="legend-dot" style="background:var(--margin-line)"></i>融資餘額</span>
        <span><i class="legend-dot" style="background:var(--up);opacity:.6"></i>融資增加</span>
        <span><i class="legend-dot" style="background:var(--down);opacity:.6"></i>融資減少</span>
      </div>
      ${renderMarginChart(margin)}
    </div>
  `;
}

function renderImportTab() {
  const container = $('#importContent');
  const todayStr = getTodayTaipeiDate();
  const importedList = [...state.localBrokerDays].sort((a, b) => b.date.localeCompare(a.date));

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">步驟一：至證交所下載官方分點 CSV</h2>
        <span class="card-sub">每日 16:30 後更新</span>
      </div>
      <ol class="step-list" style="margin-bottom:12px;">
        <li>點下方「複製代號並前往證交所」開啟 <code>bsr.twse.com.tw</code>。</li>
        <li>貼上股票代號 <b>${escapeHtml(state.stockCode)}</b>、手動輸入頁面圖形驗證碼後按「查詢」。</li>
        <li>點選頁面上的「<b>下載 CSV</b>」儲存到手機，再回到此頁匯入。</li>
      </ol>
      <div class="btn-row">
        <button id="btnOpenTwse" class="btn-primary" type="button">複製 ${escapeHtml(state.stockCode)} 並前往證交所 ↗</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">步驟二：匯入分點 CSV / Excel (.xlsx) 建檔</h2>
        <span class="card-sub">支援多工作表整月匯入</span>
      </div>
      <div style="margin-bottom:10px;">
        <label class="card-sub" for="importDateInput" style="display:block;margin-bottom:4px;">交易日期（若檔名或 Excel 工作表含日期會自動帶入，否則套用此日期）</label>
        <input id="importDateInput" type="date" class="text-input tabular" value="${escapeHtml(todayStr)}" />
      </div>

      <div id="csvDropzone" class="dropzone" tabindex="0" role="button" aria-label="選擇或拖曳證交所分點 CSV 或 Excel">
        <div style="font-weight:700;margin-bottom:4px;">點此選擇 CSV 或 .xlsx 檔（支援多檔 / 整月一次匯入）</div>
        <div class="card-sub">相容 bsr.twse.com.tw 雙欄 CSV（Big5/UTF-8）、多工作表 Excel (.xlsx) 及 FinMind CSV</div>
        <input id="csvFileInput" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple class="hidden" />
      </div>

      <div class="btn-row" style="margin-top:10px;">
        <button id="btnDownloadSampleCsv" class="btn-secondary" type="button">下載 6446 測試用 CSV</button>
        <button id="btnQuickTestImport" class="btn-secondary" type="button">模擬匯入今日 CSV</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">已匯入本機的分點紀錄（${importedList.length} 日）</h2>
        <span class="card-sub">存於手機 IndexedDB</span>
      </div>
      ${
        importedList.length === 0
          ? `<div class="card-sub">目前尚未匯入任何本機 CSV，匯入後將自動取代同日範例資料並永久保存於此裝置。</div>`
          : importedList
              .map(
                (d) => `
          <div class="history-item">
            <div>
              <b class="tabular">${escapeHtml(d.date)}</b>
              <span class="card-sub tabular"> ・ ${d.brokers?.length || 0} 家分點 ・ 量 ${Math.round(d.totalVolumeLots || 0).toLocaleString('zh-TW')} 張</span>
            </div>
            <button class="btn-danger btn-del-day" data-date="${escapeHtml(d.date)}" type="button">刪除</button>
          </div>`
              )
              .join('')
      }
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">換機備份與還原</h2>
        <span class="card-sub">JSON 完整匯出</span>
      </div>
      <div class="btn-row">
        <button id="btnExportBackup" class="btn-secondary" type="button">匯出備份檔</button>
        <button id="btnImportBackup" class="btn-secondary" type="button">還原備份檔</button>
        <input id="backupFileInput" type="file" accept=".json,application/json" class="hidden" />
      </div>
    </div>
  `;

  $('#btnOpenTwse').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.stockCode);
      showToast(`已複製代號 ${state.stockCode}，正在開啟證交所`);
    } catch {
      showToast('正在開啟證交所買賣日報表查詢系統');
    }
    window.open('https://bsr.twse.com.tw/bshtm/', '_blank', 'noopener,noreferrer');
  });

  const dropzone = $('#csvDropzone');
  const fileInput = $('#csvFileInput');

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) {
      handleCsvFiles(e.dataTransfer.files);
    }
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.length) {
      handleCsvFiles(fileInput.files);
      fileInput.value = '';
    }
  });

  $('#btnDownloadSampleCsv').addEventListener('click', () => {
    const csv = generateSampleTwseCsv(state.stockCode, 1290);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.stockCode}_${$('#importDateInput').value.replace(/-/g, '')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已下載標準證交所雙欄 CSV 範例檔');
  });

  $('#btnQuickTestImport').addEventListener('click', async () => {
    const dateVal = $('#importDateInput').value || getTodayTaipeiDate();
    const csvText = generateSampleTwseCsv(state.stockCode, 1295);
    const parsed = parseBrokerCsvText(csvText, { stockCode: state.stockCode, date: dateVal });
    await saveBrokerDay({
      stockCode: parsed.stockCode || state.stockCode,
      date: parsed.date || dateVal,
      source: 'csv',
      vwap: parsed.vwap,
      totalVolumeShares: parsed.totalVolumeShares,
      totalVolumeLots: parsed.totalVolumeLots,
      brokers: parsed.brokers
    });
    state.selectedDate = parsed.date || dateVal;
    await loadStockData(state.stockCode);
    showToast(`已成功解析並匯入 ${state.stockCode}（${state.selectedDate}）${parsed.brokers.length} 家分點`);
    switchTab('overview');
  });

  container.querySelectorAll('.btn-del-day').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await deleteBrokerDay(state.stockCode, btn.dataset.date);
      await loadStockData(state.stockCode);
      showToast(`已刪除 ${btn.dataset.date} 分點紀錄`);
    });
  });

  $('#btnExportBackup').addEventListener('click', async () => {
    const backup = await exportFullBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `twse-chip-backup-${getTodayTaipeiDate()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出本機完整備份檔');
  });

  $('#btnImportBackup').addEventListener('click', () => $('#backupFileInput').click());
  $('#backupFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importFullBackup(JSON.parse(text));
      await loadStockData(state.stockCode);
      showToast(`已還原 ${res.brokerDaysCount} 天分點紀錄`);
    } catch (err) {
      showToast(`還原失敗：${err.message}`);
    }
    e.target.value = '';
  });
}

async function handleCsvFiles(fileList) {
  const fallbackDate = $('#importDateInput')?.value || getTodayTaipeiDate();
  let successDays = 0;
  let lastDate = null;
  let lastCode = state.stockCode;

  for (const file of Array.from(fileList)) {
    try {
      const buf = await file.arrayBuffer();
      const head = new Uint8Array(buf.slice(0, 4));
      const isZip = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
      const isXlsx = /\.xlsx$/i.test(file.name) || isZip;
      const inferred = inferMetaFromFilename(file.name);

      let parsedList = [];
      if (isXlsx) {
        showToast(`正在解析 ${file.name}…`);
        parsedList = await parseBrokerXlsxBuffer(buf, {
          stockCode: inferred.stockCode || state.stockCode,
          date: inferred.date || fallbackDate
        });
      } else {
        const text = decodeCsvBuffer(buf);
        const parsed = parseBrokerCsvText(text, {
          stockCode: inferred.stockCode || state.stockCode,
          date: inferred.date || fallbackDate
        });
        parsedList = [parsed];
      }

      for (const parsed of parsedList) {
        const targetCode = parsed.stockCode || state.stockCode;
        const targetDate = parsed.date || fallbackDate;

        // 若匯入新股票代號，自動加入自選股清單
        if (!state.watchlist.some((w) => w.code === targetCode)) {
          state.watchlist.push({ code: targetCode, name: targetCode, industry: '' });
          await setMeta('watchlist', state.watchlist);
          renderStockSelect();
        }

        await saveBrokerDay({
          stockCode: targetCode,
          date: targetDate,
          source: isXlsx ? 'xlsx' : 'csv',
          vwap: parsed.vwap,
          totalVolumeShares: parsed.totalVolumeShares,
          totalVolumeLots: parsed.totalVolumeLots,
          brokers: parsed.brokers
        });

        successDays++;
        if (!lastDate || targetDate > lastDate) {
          lastDate = targetDate;
        }
        lastCode = targetCode;
      }
    } catch (err) {
      showToast(`${file.name} 解析失敗：${err.message}`);
    }
  }

  if (successDays > 0) {
    state.stockCode = lastCode;
    state.selectedDate = lastDate;
    renderStockSelect();
    await loadStockData(state.stockCode);
    showToast(`成功匯入 ${successDays} 個交易日（最新日期 ${lastDate}）`);
    switchTab('overview');
  }
}

function renderSettingsTab() {
  const container = $('#settingsContent');
  const watchHtml = state.watchlist
    .map(
      (s) => `
      <div class="history-item">
        <div>
          <b class="tabular">${escapeHtml(s.code)}</b> ${escapeHtml(s.name || '')}
          ${s.industry ? `<span class="card-sub">・${escapeHtml(s.industry)}</span>` : ''}
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn-secondary btn-switch-stock" data-code="${escapeHtml(s.code)}" type="button" style="padding:4px 9px;font-size:12px;">檢視</button>
          ${state.watchlist.length > 1 ? `<button class="btn-danger btn-remove-stock" data-code="${escapeHtml(s.code)}" type="button" style="padding:4px 8px;">移除</button>` : ''}
        </div>
      </div>`
    )
    .join('');

  const customTagsHtml = Array.from(state.customWatchIds)
    .map(
      (id) => `<span class="tag custom" style="margin:2px;cursor:pointer;" data-remove-broker="${escapeHtml(id)}">${escapeHtml(id)} ×</span>`
    )
    .join('');

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2 class="card-title">追蹤個股清單</h2>
        <span class="card-sub">預設 6446 藥華藥</span>
      </div>
      <div style="margin-bottom:10px;">${watchHtml}</div>
      <div class="field-row">
        <input id="newStockCode" class="text-input tabular" placeholder="代號（如 2330）" maxlength="8" style="max-width:120px;" />
        <input id="newStockName" class="text-input" placeholder="名稱（選填）" maxlength="12" />
        <button id="btnAddStock" class="btn-primary" type="button" style="width:auto;padding:9px 14px;white-space:nowrap;">新增</button>
      </div>
      <p class="card-sub" style="margin:8px 0 0;">提示：要讓 GitHub Actions 也每日自動抓新股票的三大法人與融資融券，請一併加到 repo 的 <code>config/watchlist.json</code>。</p>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">自訂關注／地緣分點</h2>
        <span class="card-sub">點擊標籤可移除</span>
      </div>
      <div style="margin-bottom:10px;">${customTagsHtml || '<span class="card-sub">尚未設定</span>'}</div>
      <div class="field-row">
        <input id="newWatchBroker" class="text-input" placeholder="輸入券商代碼或名稱（如 9268、摩根士丹利）" />
        <button id="btnAddWatchBroker" class="btn-secondary" type="button" style="white-space:nowrap;">加入</button>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">安裝到手機主畫面（PWA）</h2>
      </div>
      <ul class="step-list">
        <li><b>iPhone (Safari)</b>：點底部「分享」圖示 → 選擇「<b>加入主畫面</b>」。</li>
        <li><b>Android (Chrome)</b>：點右上角「⋮」選單 → 選擇「<b>安裝應用程式</b>」或「加入主畫面」。</li>
      </ul>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">版本與資料管理</h2>
        <span class="version-tag tabular">${APP_VERSION} ・ ${APP_BUILD_DATE}</span>
      </div>
      <div class="btn-row">
        <button id="btnForceReload" class="btn-secondary" type="button">強制更新至最新版</button>
        <button id="btnClearLocal" class="btn-danger" type="button">清除本機 CSV</button>
      </div>
    </div>
  `;

  const verEl = $('#appVersion');
  if (verEl) verEl.textContent = APP_VERSION;

  container.querySelectorAll('.btn-switch-stock').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.stockCode = btn.dataset.code;
      state.selectedDate = null;
      state.selectedTurningDate = null;
      renderStockSelect();
      await loadStockData(state.stockCode);
      switchTab('overview');
    });
  });

  container.querySelectorAll('.btn-remove-stock').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.code;
      state.watchlist = state.watchlist.filter((w) => w.code !== code);
      await setMeta('watchlist', state.watchlist);
      if (state.stockCode === code) {
        state.stockCode = state.watchlist[0].code;
      }
      renderStockSelect();
      await loadStockData(state.stockCode);
      showToast(`已移除 ${code}`);
    });
  });

  $('#btnAddStock').addEventListener('click', async () => {
    const code = ($('#newStockCode').value || '').trim().toUpperCase();
    const name = ($('#newStockName').value || '').trim() || code;
    if (!/^[0-9A-Z]{4,6}$/.test(code)) {
      showToast('請輸入正確的台股代號（4~6 碼）');
      return;
    }
    if (!state.watchlist.some((w) => w.code === code)) {
      state.watchlist.push({ code, name, industry: '' });
      await setMeta('watchlist', state.watchlist);
    }
    state.stockCode = code;
    state.selectedDate = null;
    state.selectedTurningDate = null;
    renderStockSelect();
    await loadStockData(code);
    showToast(`已新增並切換至 ${code} ${name}`);
    switchTab('overview');
  });

  container.querySelectorAll('[data-remove-broker]').forEach((el) => {
    el.addEventListener('click', async () => {
      state.customWatchIds.delete(el.dataset.removeBroker);
      await setMeta('custom_brokers', Array.from(state.customWatchIds));
      renderAll();
    });
  });

  $('#btnAddWatchBroker').addEventListener('click', async () => {
    const val = ($('#newWatchBroker').value || '').trim().toUpperCase();
    if (!val) return;
    state.customWatchIds.add(val);
    await setMeta('custom_brokers', Array.from(state.customWatchIds));
    renderAll();
    showToast(`已加入關注分點：${val}`);
  });

  $('#btnForceReload').addEventListener('click', async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // Ignore cache clear errors
    }
    const base = window.location.href.split('?')[0];
    window.location.replace(`${base}?t=${Date.now()}`);
  });

  $('#btnClearLocal').addEventListener('click', async () => {
    if (!window.confirm('確定要清除此裝置上所有手動匯入的分點 CSV 紀錄嗎？')) return;
    await clearAllBrokerDays();
    await loadStockData(state.stockCode);
    showToast('已清除本機匯入紀錄');
  });
}

init();
