// 證交所 bsr.twse.com.tw 官方 CSV（Big5 / UTF-8、雙欄並排）與 FinMind CSV/JSON 解析器

import { parseBrokerLabel } from './brokers.js';

/**
 * 自動偵測編碼（優先 UTF-8，若偵測亂碼或找不到中文表頭則切 Big5 / CP950）
 */
export function decodeCsvBuffer(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);

  // Strip UTF-8 BOM if present
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }

  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const hasReplacement = utf8Text.includes('\uFFFD');
  const looksChinese = /券商|買進|賣出|序號|證券代號|broker_id/i.test(utf8Text);

  if (!hasReplacement && looksChinese) {
    return utf8Text;
  }

  try {
    const big5Text = new TextDecoder('big5', { fatal: false }).decode(bytes);
    if (/券商|買進|賣出|序號|證券代號/.test(big5Text)) {
      return big5Text;
    }
  } catch {
    // Fallback if runtime lacks big5 decoder
  }

  return utf8Text;
}

/**
 * 解析單行 CSV（支援雙引號與千分位逗號）
 */
export function splitCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseNumber(val) {
  if (val === undefined || val === null) return 0;
  const cleaned = String(val).replace(/[,"'\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 從檔名嘗試擷取股票代號與日期（如 6446_20261221.csv、2026-12-21_6446.csv、6446.csv）
 */
export function inferMetaFromFilename(filename = '') {
  const base = filename.replace(/\.[^.]+$/, '');
  let stockCode = null;
  let date = null;

  // Date: YYYY-MM-DD or YYYYMMDD
  const isoMatch = base.match(/(20\d{2})[-_]?(\d{2})[-_]?(\d{2})/);
  if (isoMatch) {
    date = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  } else {
    // ROC date: 1151221 or 115-12-21
    const rocMatch = base.match(/(1[012]\d)[-_]?(\d{2})[-_]?(\d{2})/);
    if (rocMatch) {
      const y = Number(rocMatch[1]) + 1911;
      date = `${y}-${rocMatch[2]}-${rocMatch[3]}`;
    }
  }

  // Stock code: 4~6 digit/alphanumeric Taiwan stock code not matching year
  const tokens = base.split(/[^0-9A-Za-z]+/).filter(Boolean);
  for (const t of tokens) {
    if (/^\d{4,6}[A-Za-z]?$/.test(t) && !/^20\d{2}/.test(t) && !/^20\d{6}$/.test(t)) {
      stockCode = t.toUpperCase();
      break;
    }
  }

  return { stockCode, date };
}

/**
 * 彙整逐價位分點明細為分點層級摘要
 */
export function aggregateBrokerRows(rawRows) {
  const map = new Map();
  let totalBuyShares = 0;
  let totalSellShares = 0;
  let totalBuyValue = 0;
  let totalSellValue = 0;

  for (const row of rawRows) {
    const id = row.brokerId;
    if (!id) continue;

    const buyShares = Math.max(0, Number(row.buyShares) || 0);
    const sellShares = Math.max(0, Number(row.sellShares) || 0);
    const price = Math.max(0, Number(row.price) || 0);

    if (buyShares === 0 && sellShares === 0) continue;

    totalBuyShares += buyShares;
    totalSellShares += sellShares;
    totalBuyValue += buyShares * price;
    totalSellValue += sellShares * price;

    let entry = map.get(id);
    if (!entry) {
      entry = {
        id,
        name: row.brokerName || id,
        buyShares: 0,
        sellShares: 0,
        buyAmount: 0,
        sellAmount: 0,
        levels: []
      };
      map.set(id, entry);
    }

    if (row.brokerName && entry.name === id) {
      entry.name = row.brokerName;
    }

    entry.buyShares += buyShares;
    entry.sellShares += sellShares;
    entry.buyAmount += buyShares * price;
    entry.sellAmount += sellShares * price;

    if (price > 0) {
      entry.levels.push({
        price,
        buyShares,
        sellShares
      });
    }
  }

  const brokers = Array.from(map.values()).map((b) => {
    const netShares = b.buyShares - b.sellShares;
    const avgBuyPrice = b.buyShares > 0 ? +(b.buyAmount / b.buyShares).toFixed(2) : 0;
    const avgSellPrice = b.sellShares > 0 ? +(b.sellAmount / b.sellShares).toFixed(2) : 0;

    // 合併同價位明細為精簡陣列 [price, buyShares, sellShares]
    const lvMap = new Map();
    for (const lv of b.levels) {
      const cur = lvMap.get(lv.price) || [lv.price, 0, 0];
      cur[1] += Math.round(lv.buyShares);
      cur[2] += Math.round(lv.sellShares);
      lvMap.set(lv.price, cur);
    }

    return {
      id: b.id,
      name: b.name,
      buyShares: Math.round(b.buyShares),
      sellShares: Math.round(b.sellShares),
      netShares: Math.round(netShares),
      buyLots: +(b.buyShares / 1000).toFixed(3),
      sellLots: +(b.sellShares / 1000).toFixed(3),
      netLots: +(netShares / 1000).toFixed(3),
      buyAmount: Math.round(b.buyAmount),
      sellAmount: Math.round(b.sellAmount),
      avgBuyPrice,
      avgSellPrice,
      levels: Array.from(lvMap.values()).sort((x, y) => x[0] - y[0])
    };
  });

  // TWSE 成交總股數 ≈ 單邊買進總股數（買賣雙邊加總會是兩倍）
  const totalVolumeShares = Math.max(totalBuyShares, totalSellShares);
  const vwap =
    totalBuyShares + totalSellShares > 0
      ? +((totalBuyValue + totalSellValue) / (totalBuyShares + totalSellShares)).toFixed(2)
      : 0;

  return {
    brokers,
    totalVolumeShares: Math.round(totalVolumeShares),
    totalVolumeLots: +(totalVolumeShares / 1000).toFixed(2),
    vwap
  };
}

/**
 * 解析證交所 bsr.twse.com.tw 官方 CSV、上櫃 TPEx CSV 或 FinMind CSV
 */
export function parseBrokerCsvText(text, options = {}) {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('CSV 內容過短，無法解析分點明細');
  }

  let detectedStockCode = options.stockCode || null;
  let detectedDate = options.date || null;
  const rawRows = [];

  // 檢查是否為 FinMind CSV 格式（表頭含 broker_id / trading_money / buy / sell）
  const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
  if (firstCols.includes('broker_id') || firstCols.includes('securities_trader_id')) {
    const idxId = firstCols.indexOf('broker_id') >= 0 ? firstCols.indexOf('broker_id') : firstCols.indexOf('securities_trader_id');
    const idxName = firstCols.indexOf('broker_name') >= 0 ? firstCols.indexOf('broker_name') : firstCols.indexOf('securities_trader');
    const idxPrice = firstCols.indexOf('price');
    const idxBuy = firstCols.indexOf('buy');
    const idxSell = firstCols.indexOf('sell');
    const idxStock = firstCols.indexOf('stock_id');
    const idxDate = firstCols.indexOf('date');

    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]);
      if (cols.length < 4) continue;
      if (!detectedStockCode && idxStock >= 0 && cols[idxStock]) detectedStockCode = cols[idxStock].trim();
      if (!detectedDate && idxDate >= 0 && cols[idxDate]) detectedDate = cols[idxDate].trim();
      rawRows.push({
        brokerId: (cols[idxId] || '').trim().toUpperCase(),
        brokerName: idxName >= 0 ? (cols[idxName] || '').trim() : (cols[idxId] || '').trim(),
        price: idxPrice >= 0 ? parseNumber(cols[idxPrice]) : 0,
        buyShares: parseNumber(cols[idxBuy]),
        sellShares: parseNumber(cols[idxSell])
      });
    }

    if (rawRows.length === 0) {
      throw new Error('FinMind CSV 內找不到有效分點資料列');
    }

    const aggregated = aggregateBrokerRows(rawRows);
    return {
      format: 'finmind-csv',
      stockCode: detectedStockCode,
      date: detectedDate,
      rawRowCount: rawRows.length,
      ...aggregated
    };
  }

  // 證交所 bsr.twse.com.tw 官方 CSV 格式解析
  // 前幾行可能包含：
  //   券商買賣證券日報表查詢系統
  //   證券代號,6446
  //   序號,券商,價格,買進股數,賣出股數,,序號,券商,價格,買進股數,賣出股數
  let headerIndex = -1;
  let isTwoColumn = false;

  for (let i = 0; i < Math.min(12, lines.length); i++) {
    const line = lines[i];
    const cols = splitCsvLine(line);

    if (/證券代號/.test(line)) {
      for (const c of cols) {
        const m = c.match(/^([0-9]{4,6}[A-Za-z]?)(?:\s|$)/);
        if (m) {
          detectedStockCode = m[1].toUpperCase();
          break;
        }
      }
    }

    if (/資料日期|交易日期/.test(line)) {
      const mIso = line.match(/(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
      const mRoc = line.match(/(1[012]\d)[\/\-年](\d{1,2})[\/\-月](\d{1,2})/);
      if (mIso) {
        detectedDate = `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
      } else if (mRoc) {
        detectedDate = `${Number(mRoc[1]) + 1911}-${mRoc[2].padStart(2, '0')}-${mRoc[3].padStart(2, '0')}`;
      }
    }

    if (cols.some((c) => c.includes('券商')) && cols.some((c) => c.includes('買進'))) {
      headerIndex = i;
      // 判斷是否為雙欄並排（出現兩次「券商」或欄位數 >= 10）
      const brokerColCount = cols.filter((c) => c.includes('券商')).length;
      isTwoColumn = brokerColCount >= 2 || cols.length >= 10;
      break;
    }
  }

  const startIdx = headerIndex >= 0 ? headerIndex + 1 : 0;

  for (let i = startIdx; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 5) continue;

    // 左半部：[0]=序號, [1]=券商, [2]=價格, [3]=買進股數, [4]=賣出股數
    const leftSeq = parseNumber(cols[0]);
    if (leftSeq > 0 && cols[1]) {
      const { id, name } = parseBrokerLabel(cols[1]);
      rawRows.push({
        brokerId: id,
        brokerName: name,
        price: parseNumber(cols[2]),
        buyShares: parseNumber(cols[3]),
        sellShares: parseNumber(cols[4])
      });
    }

    // 右半部（TWSE 雙欄格式）：[6]=序號, [7]=券商, [8]=價格, [9]=買進股數, [10]=賣出股數
    // 也相容無空白間隔欄的情況（10欄：[5]..[9]）
    if (isTwoColumn || cols.length >= 10) {
      const offset = cols.length >= 11 ? 6 : 5;
      const rightSeq = parseNumber(cols[offset]);
      if (rightSeq > 0 && cols[offset + 1]) {
        const { id, name } = parseBrokerLabel(cols[offset + 1]);
        rawRows.push({
          brokerId: id,
          brokerName: name,
          price: parseNumber(cols[offset + 2]),
          buyShares: parseNumber(cols[offset + 3]),
          sellShares: parseNumber(cols[offset + 4])
        });
      }
    }
  }

  if (rawRows.length === 0) {
    throw new Error('找不到符合證交所分點格式的資料列，請確認檔案為 bsr.twse.com.tw 下載之買賣日報表 CSV');
  }

  const aggregated = aggregateBrokerRows(rawRows);
  return {
    format: isTwoColumn ? 'twse-bshtm-2col' : 'twse-bshtm-1col',
    stockCode: detectedStockCode,
    date: detectedDate,
    rawRowCount: rawRows.length,
    ...aggregated
  };
}

/**
 * 產生一份標準證交所雙欄 CSV 範例檔（供使用者測試匯入流程）
 */
export function generateSampleTwseCsv(stockCode = '6446', basePrice = 1290) {
  const samplePairs = [
    ['1470摩根士丹利', basePrice - 5, 185000, 32000],
    ['1480美商高盛', basePrice, 142000, 28000],
    ['1650新加坡商瑞銀', basePrice - 10, 118000, 41000],
    ['9268凱基-台北', basePrice + 5, 156000, 48000],
    ['9658富邦-建國', basePrice + 5, 92000, 19000],
    ['9800元大', basePrice - 5, 84000, 65000],
    ['5920元富', basePrice, 61000, 22000],
    ['1590花旗環球', basePrice - 10, 58000, 14000],
    ['7000兆豐', basePrice - 5, 47000, 18000],
    ['9100群益金鼎', basePrice, 44000, 39000],
    ['8440摩根大通', basePrice + 10, 35000, 129000],
    ['1440美林', basePrice + 5, 42000, 116000],
    ['8880國泰綜合', basePrice, 28000, 94000],
    ['9A00永豐金', basePrice - 5, 31000, 88000],
    ['9200凱基', basePrice, 24000, 76000],
    ['9600富邦', basePrice - 5, 19000, 71000],
    ['1020合　庫', basePrice + 5, 12000, 62000],
    ['5380第一金', basePrice, 15000, 58000],
    ['9300華南永昌', basePrice - 10, 11000, 52000],
    ['5850統一', basePrice, 18000, 49000],
    ['989S元大-土城永寧', basePrice + 5, 68000, 11000],
    ['1040臺　銀', basePrice - 5, 8000, 44000],
    ['6160中國信託', basePrice, 14000, 41000],
    ['8150台新', basePrice - 5, 10000, 37000],
    ['5260美好', basePrice, 6000, 31000],
    ['8560新光', basePrice + 5, 9000, 29000],
    ['779C國票-敦北法人', basePrice + 5, 41000, 9000],
    ['1560野村', basePrice - 5, 53000, 12000],
    ['5110彰　銀', basePrice, 5000, 26000],
    ['1110臺企銀', basePrice - 5, 4000, 22000],
  ];

  const rows = [
    '券商買賣證券日報表查詢系統',
    `證券代號,${stockCode}`,
    '序號,券商,價格,買進股數,賣出股數,,序號,券商,價格,買進股數,賣出股數'
  ];

  const half = Math.ceil(samplePairs.length / 2);
  for (let i = 0; i < half; i++) {
    const left = samplePairs[i];
    const right = samplePairs[i + half];
    const leftStr = `${i + 1},${left[0]},${left[1].toFixed(2)},${left[2]},${left[3]}`;
    const rightStr = right
      ? `${i + half + 1},${right[0]},${right[1].toFixed(2)},${right[2]},${right[3]}`
      : ',,,,';
    rows.push(`${leftStr},,${rightStr}`);
  }

  return rows.join('\r\n');
}
