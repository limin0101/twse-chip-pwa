// 台股券商分點分類資料庫（隔日沖、外資、八大官股行庫）

export const DAY_TRADE_CODES = new Set([
  '9268', // 凱基-台北
  '9216', // 凱基-松山
  '9202', // 凱基-嘉義（虎尾/嘉義幫常客）
  '9658', // 富邦-建國
  '9692', // 富邦-嘉義
  '9636', // 富邦-仁愛
  '989S', // 元大-土城永寧
  '9800', // 元大總公司（部分量化/權證避險）
  '918R', // 群益-大安
  '918K', // 群益-中正
  '585M', // 統一-敦南
  '5850', // 統一
  '779C', // 國票-敦北法人
  '9A92', // 永豐金-松山
  '9A9P', // 永豐金-竹北
  '7003', // 兆豐-民生
  '1440', // 美林（常見高頻隔日沖）
  '8440', // 摩根大通（短線量化常客）
  '8880', // 國泰綜合-敦南
  '8888', // 國泰綜合-館前
]);

export const DAY_TRADE_KEYWORDS = [
  '凱基-台北', '凱基台北', '凱基-松山', '凱基松山',
  '富邦-建國', '富邦建國', '富邦-嘉義', '富邦嘉義',
  '土城永寧', '群益-大安', '群益大安', '統一-敦南', '統一敦南',
  '敦北法人', '虎尾', '美林', '永豐金-松山'
];

export const FOREIGN_CODES = new Set([
  '1440', // 美林
  '1470', // 台灣摩根士丹利
  '1480', // 美商高盛
  '1520', // 瑞士信貸
  '1560', // 野村
  '1590', // 花旗環球
  '1650', // 新加坡商瑞銀
  '8440', // 摩根大通
  '1360', // 港商麥格理
  '1380', // 台灣匯立
  '8900', // 法銀巴黎
  '8960', // 香港上海匯豐
  '1530', // 港商德意志
  '1570', // 港商法國興業
]);

export const FOREIGN_KEYWORDS = [
  '美林', '摩根', '高盛', '瑞銀', '花旗', '野村', '麥格理', '匯豐', '匯立', '法銀', '巴黎', '瑞士', '德意志', '法興', '外資'
];

export const GOV_BANK_PREFIXES = [
  '104', // 臺銀
  '103', // 土地銀行
  '102', // 合作金庫
  '538', // 第一金
  '930', // 華南永昌
  '511', // 彰化銀行
  '700', // 兆豐
  '111', // 臺灣企銀
];

export const GOV_BANK_KEYWORDS = [
  '臺銀', '台銀', '土銀', '合庫', '第一金', '華南', '彰銀', '兆豐', '臺企銀', '台企銀'
];

/**
 * 清理券商字串（移除全形空白、拆分代碼與名稱）
 */
export function parseBrokerLabel(raw) {
  const cleaned = String(raw || '')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 常見格式：1470摩根士丹利 / 9268 凱基-台北 / 9A9P永豐金
  const m = cleaned.match(/^([0-9A-Za-z]{4})\s*(.*)$/);
  if (m) {
    const id = m[1].toUpperCase();
    const name = (m[2] || '').replace(/\s+/g, '').trim() || id;
    return { id, name };
  }
  return { id: cleaned.slice(0, 6), name: cleaned || '未知分點' };
}

/**
 * 標記分點屬性：隔日沖、外資、官股、自訂關注
 */
export function classifyBroker(brokerId, brokerName, customWatchIds = new Set()) {
  const id = String(brokerId || '').toUpperCase().trim();
  const name = String(brokerName || '').trim();
  const tags = [];

  const isForeign =
    FOREIGN_CODES.has(id) ||
    FOREIGN_KEYWORDS.some((kw) => name.includes(kw));

  const isDayTrade =
    DAY_TRADE_CODES.has(id) ||
    DAY_TRADE_KEYWORDS.some((kw) => name.includes(kw));

  const isGov =
    GOV_BANK_PREFIXES.some((prefix) => id.startsWith(prefix)) ||
    GOV_BANK_KEYWORDS.some((kw) => name.includes(kw));

  const isCustom =
    customWatchIds.has(id) ||
    customWatchIds.has(name);

  if (isForeign) tags.push({ key: 'foreign', label: '外資' });
  if (isDayTrade) tags.push({ key: 'daytrade', label: '隔日沖' });
  if (isGov) tags.push({ key: 'gov', label: '官股' });
  if (isCustom) tags.push({ key: 'custom', label: '關注' });

  return {
    isForeign,
    isDayTrade,
    isGov,
    isCustom,
    tags
  };
}
