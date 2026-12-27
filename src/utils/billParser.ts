import {
  BankLatestBalance,
  Category,
  CategoryRule,
  ExistingRefundOffset,
  ParsedBillItem,
  ParsedBillResult,
  Transaction,
  TransactionType,
} from '../types/ledger';
import { buildLocalLearningIndex, categorizeTransaction } from './categorizer';

const GENERIC_MERCHANT_NAMES = new Set([
  '',
  '/',
  '-',
  '淘宝平台商户',
  '拼多多平台商户',
  '京东平台商户',
  '淘宝',
  '天猫',
  '拼多多',
  '京东',
  '抖音电商',
  '快手小店',
  '商户消费',
]);

const NEUTRAL_HINTS = [
  '不计收支',
  '零钱通',
  '余额宝',
  '朝朝宝',
  '活期宝',
  '理财通',
  '理财申购',
  '理财赎回',
  '基金申购',
  '基金赎回',
  '基金',
  '信用卡还款',
  '花呗还款',
  '白条还款',
  '零钱提现',
  '零钱充值',
  '转入零钱通',
  '转出到银行卡',
  '银行卡转入',
  '本人账户',
  '同名转账',
  '自动转存',
  '通知存款',
  '余利宝',
  '亲情卡',
  '信用借还',
];

/** 明确属于真实消费的「充值」（绝不误当成银行资金划转过滤掉） */
const BANK_REAL_CONSUMPTION_RECHARGE_RE =
  /(加油卡?|油卡|话费|手机|流量|宽带|游戏|点券|q币|qb|会员|vip|饭卡|校园卡|公交卡|地铁卡|交通卡|羊城通|深圳通|一卡通|水费|电费|燃气|物业|etc)/i;

/** 银行卡「充值 / 提现 / 转出」资金划转特征（默认标记为不计收支并取消勾选） */
const BANK_TRANSFER_OR_TOPUP_RE =
  /(微信充值|零钱充值|支付宝充值|财付通充值|余额宝充值|钱包充值|云闪付充值|银行卡充值|账户充值|快捷充值|网银充值|提现|充值|转出到|跨行转出|行内转出|预约转出|自动转出|电子汇出|网银转出|手机银行转出|银联转出|账户转出|资金转出|理财转出|活期转出|定期转出|转账转出|内部转出|汇出|转出)/;

function isBankRechargeOrTransferOut(text: string): boolean {
  if (!BANK_TRANSFER_OR_TOPUP_RE.test(text)) return false;
  // 含加油卡/话费/游戏/公交卡等明确消费词的充值，保留作为真实消费
  if (/(充值)/.test(text) && !/(转出|汇出|提现)/.test(text) && BANK_REAL_CONSUMPTION_RECHARGE_RE.test(text)) {
    return false;
  }
  return true;
}

const BANK_NAME_PATTERNS: Array<[string, RegExp]> = [
  ['招商银行', /招商银行|招行|\bcmb\b/i],
  ['工商银行', /工商银行|工行|\bicbc\b/i],
  ['建设银行', /建设银行|建行|\bccb\b/i],
  ['农业银行', /农业银行|农行|\babc\b/i],
  ['中国银行', /中国银行|中行|\bboc\b/i],
  ['交通银行', /交通银行|交行|\bbocom\b/i],
  ['邮储银行', /邮储银行|邮政储蓄|\bpsbc\b/i],
  ['浦发银行', /浦发银行|上海浦东发展|\bspdb\b/i],
  ['兴业银行', /兴业银行|\bcib\b/i],
  ['中信银行', /中信银行|\bcitic\b/i],
  ['光大银行', /光大银行|\bceb\b/i],
  ['民生银行', /民生银行|\bcmbc\b/i],
  ['平安银行', /平安银行|\bpab\b/i],
  ['广发银行', /广发银行|\bcgb\b/i],
  ['华夏银行', /华夏银行|\bhxb\b/i],
  ['浙商银行', /浙商银行|\bczb\b/i],
  ['北京银行', /北京银行/],
  ['上海银行', /上海银行/],
  ['微众银行', /微众银行/],
  ['网商银行', /网商银行/],
];

function detectBankName(rows: string[][], fileName: string, headerIndex: number): string {
  const preamble = rows
    .slice(0, Math.min(headerIndex + 1, 25))
    .map((r) => r.join(' '))
    .join(' ');
  const haystack = `${preamble} ${fileName}`;
  for (const [bankName, re] of BANK_NAME_PATTERNS) {
    if (re.test(haystack)) return bankName;
  }
  return '银行卡';
}

const CLOSED_ONLY_STATUS = [
  '交易关闭',
  '已关闭',
  '已撤销',
  '付款失败',
  '支付失败',
];

const FULL_REFUND_STATUS = [
  '已全额退款',
  '全额退款',
  '对方已退还',
];

const ECOMMERCE_FAMILY_PATTERNS: Array<[string, RegExp]> = [
  ['pdd', /拼多多|上海寻梦/],
  ['taobao', /淘宝|天猫|支付宝电商/],
  ['jd', /京东/],
  ['douyin', /抖音/],
  ['meituan', /美团/],
];

function getEcommerceFamily(text: string): string | null {
  for (const [key, re] of ECOMMERCE_FAMILY_PATTERNS) {
    if (re.test(text)) return key;
  }
  return null;
}

function normalizeMerchantForRefund(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[(（][^()（）]{0,20}[)）]/g, '')
    .replace(/(退款|退货|售后|平台商户|官方旗舰店|旗舰店|官方店|专营店|专卖店|自营店|商户|有限|责任|公司)/g, '')
    .replace(/[\s\-_/·.,，。]/g, '')
    .trim();
}

function normalizeProductForRefund(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/^(退款|退货退款|退货|售后退款|交易退款|商品退款|退款退回)[:：\-\s]*/g, '')
    .replace(/[\s\-_/·.,，。]/g, '')
    .trim();
}

function parsePartialRefundAmount(status: string): number | null {
  const m = status.match(/已退款[（(][¥￥]?\s*(\d+(?:\.\d{1,2})?)[)）]/);
  if (!m) return null;
  const val = Number.parseFloat(m[1]);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
}

function isSeparateRefundRow(params: {
  rawFlow: string;
  rawStatus: string;
  rawCategory?: string;
  merchant?: string;
  product?: string;
  note?: string;
}): boolean {
  const { rawFlow, rawStatus, rawCategory, merchant, product, note } = params;
  // 独立退款流水通常是「收入」或支付宝的「不计收支 / 退款成功」
  if (rawFlow === '支出') return false;
  const text = `${rawCategory || ''} ${rawStatus} ${merchant || ''} ${product || ''} ${note || ''}`;
  if (/(退款|退货退款|售后退款|退票|交易退款|商户退款|原路退回)/.test(text)) {
    return true;
  }
  return false;
}

function isSameRefundOrigin(
  expense: Pick<Transaction, 'merchant' | 'product' | 'title' | 'externalId'>,
  refund: Pick<Transaction, 'merchant' | 'product' | 'title' | 'externalId'>
): boolean {
  // 1. 订单号共享长前缀（支付宝/微信部分退款单号与原订单号前缀一致）
  if (
    expense.externalId &&
    refund.externalId &&
    expense.externalId.length >= 14 &&
    refund.externalId.length >= 14 &&
    expense.externalId.slice(0, 14) === refund.externalId.slice(0, 14)
  ) {
    return true;
  }

  // 2. 商户名一致或归一化后包含
  if (expense.merchant && refund.merchant && expense.merchant === refund.merchant) {
    return true;
  }
  const nmE = normalizeMerchantForRefund(expense.merchant || expense.title);
  const nmR = normalizeMerchantForRefund(refund.merchant || refund.title);
  if (nmE.length >= 2 && nmR.length >= 2 && (nmE.includes(nmR) || nmR.includes(nmE))) {
    return true;
  }

  // 3. 同一大型电商/生活服务平台（如 拼多多平台商户 <-> 上海寻梦/拼多多退款）
  const famE = getEcommerceFamily(`${expense.merchant || ''} ${expense.product || ''}`);
  const famR = getEcommerceFamily(`${refund.merchant || ''} ${refund.product || ''}`);
  if (famE && famR && famE === famR) {
    return true;
  }

  // 4. 商品说明去除「退款-」前缀后高度重合
  const npE = normalizeProductForRefund(expense.product || expense.title);
  const npR = normalizeProductForRefund(refund.product || refund.title);
  if (npE.length >= 3 && npR.length >= 3 && (npE.includes(npR) || npR.includes(npE))) {
    return true;
  }

  return false;
}

/**
 * 自动解码 ArrayBuffer：优先按严格 UTF-8 解码（微信 CSV），失败则自动回退到 GB18030/GBK（支付宝 CSV）
 */
export function decodeTextAuto(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);

  // 检测 UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    const text = new TextDecoder('utf-8').decode(bytes.subarray(3));
    return { text, encoding: 'UTF-8 (BOM)' };
  }

  // 尝试严格 UTF-8
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, encoding: 'UTF-8' };
  } catch {
    // 支付宝导出的 CSV 普遍为 GBK / GB18030 编码
    try {
      const text = new TextDecoder('gb18030').decode(bytes);
      return { text, encoding: 'GB18030 / GBK' };
    } catch {
      const text = new TextDecoder('utf-8').decode(bytes);
      return { text, encoding: 'UTF-8 (fallback)' };
    }
  }
}

/**
 * RFC-4180 兼容 CSV 解析器，支持双引号内逗号、转义双引号与 CRLF/LF
 */
export function parseCsvRows(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\t/g, '').trim();
}

function cleanOptionalText(value: string): string | undefined {
  const trimmed = cleanCell(value);
  if (!trimmed || trimmed === '/' || trimmed === '-' || trimmed === '无') {
    return undefined;
  }
  return trimmed;
}

function parseAmount(raw: string): number {
  const cleaned = cleanCell(raw).replace(/[¥￥,\s+元]|CNY|RMB/gi, '');
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(Math.abs(num) * 100) / 100;
}

function parseSignedAmount(raw: string): { value: number; sign: -1 | 0 | 1 } {
  const text = cleanCell(raw);
  if (!text || text === '-' || text === '--' || text === '/') {
    return { value: 0, sign: 0 };
  }
  const isParenNegative = /^[（(].*[)）]$/.test(text);
  const isDebitTag = /(借|dr|debit|支出|付出|出账)\s*$/i.test(text);
  const isCreditTag = /(贷|cr|credit|收入|存入|入账)\s*$/i.test(text);
  const isLeadingMinus = /^[-－−]\s*/.test(text);
  const isLeadingPlus = /^\+\s*/.test(text);
  const cleaned = text
    .replace(/[¥￥,\s元（）()－−]|CNY|RMB|USD|HKD|EUR|JPY|借方?|贷方?|debit|credit|\bdr\b|\bcr\b|支出|收入|付出|存入|出账|入账/gi, '')
    .replace(/^\+/, '');
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num === 0) {
    return { value: 0, sign: 0 };
  }
  const val = Math.round(Math.abs(num) * 100) / 100;
  if (isParenNegative || isLeadingMinus || isDebitTag || num < 0) return { value: val, sign: -1 };
  if (isLeadingPlus || isCreditTag) return { value: val, sign: 1 };
  return { value: val, sign: 1 };
}

function parseDateTime(raw: string): { date: string; time: string; timestamp: number } | null {
  const text = cleanCell(raw);
  if (!text) return null;

  const pad = (n: number) => String(n).padStart(2, '0');

  // 0. 兼容银行常见紧凑日期时间格式 YYYYMMDD / YYYYMMDDHHmmss（如 20261225 / 20261225143012）
  const compactMatch = text.match(/^(20\d{2})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/);
  if (compactMatch) {
    const year = Number(compactMatch[1]);
    const month = Number(compactMatch[2]);
    const day = Number(compactMatch[3]);
    const hour = Number(compactMatch[4] ?? 0);
    const minute = Number(compactMatch[5] ?? 0);
    const second = Number(compactMatch[6] ?? 0);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const date = `${year}-${pad(month)}-${pad(day)}`;
      const time = `${pad(hour)}:${pad(minute)}`;
      const timestamp = new Date(year, month - 1, day, hour, minute, second).getTime();
      return Number.isFinite(timestamp) ? { date, time, timestamp } : null;
    }
  }

  // 1. 支持 YYYY-MM-DD HH:mm:ss / YYYY/MM/DD HH:mm / YYYY年MM月DD日
  const isoMatch = text.match(
    /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const hour = Number(isoMatch[4] ?? 0);
    const minute = Number(isoMatch[5] ?? 0);
    const second = Number(isoMatch[6] ?? 0);

    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = `${year}-${pad(month)}-${pad(day)}`;
    const time = `${pad(hour)}:${pad(minute)}`;
    const timestamp = new Date(year, month - 1, day, hour, minute, second).getTime();
    return Number.isFinite(timestamp) ? { date, time, timestamp } : null;
  }

  // 2. 兼容 Excel 美式短日期格式 M/D/YY HH:mm（微信 .xlsx 在部分区域设置下会出现）
  const usMatch = text.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
  );
  if (usMatch) {
    const month = Number(usMatch[1]);
    const day = Number(usMatch[2]);
    const rawYear = Number(usMatch[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const hour = Number(usMatch[4] ?? 0);
    const minute = Number(usMatch[5] ?? 0);
    const second = Number(usMatch[6] ?? 0);

    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = `${year}-${pad(month)}-${pad(day)}`;
    const time = `${pad(hour)}:${pad(minute)}`;
    const timestamp = new Date(year, month - 1, day, hour, minute, second).getTime();
    return Number.isFinite(timestamp) ? { date, time, timestamp } : null;
  }

  // 3. 兼容 Excel 数值序列日期（如 46016.5125）
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number.parseFloat(text);
    if (serial > 25000 && serial < 80000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      const year = d.getUTCFullYear();
      const month = d.getUTCMonth() + 1;
      const day = d.getUTCDate();
      const hour = d.getUTCHours();
      const minute = d.getUTCMinutes();
      const second = d.getUTCSeconds();
      const date = `${year}-${pad(month)}-${pad(day)}`;
      const time = `${pad(hour)}:${pad(minute)}`;
      const timestamp = new Date(year, month - 1, day, hour, minute, second).getTime();
      return Number.isFinite(timestamp) ? { date, time, timestamp } : null;
    }
  }

  return null;
}

interface DetectedHeader {
  platform: 'wechat' | 'alipay' | 'bank' | 'unknown';
  headerIndex: number;
  cols: {
    time: number;
    timeOnly?: number;
    tradeType: number;
    merchant: number;
    product: number;
    flow: number;
    amount: number;
    expenseAmount?: number;
    incomeAmount?: number;
    direction?: number;
    balance?: number;
    paymentMethod: number;
    status: number;
    orderId: number;
    note: number;
  };
}

function normalizeHeaderCell(raw: string): string {
  return cleanCell(raw)
    .replace(/[\u200b\ufeff\s]+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}

function findColumnIndex(headers: string[], candidates: string[], excludeRe?: RegExp): number {
  for (const cand of candidates) {
    const exact = headers.findIndex((h) => h === cand && (!excludeRe || !excludeRe.test(h)));
    if (exact !== -1) return exact;
  }
  for (const cand of candidates) {
    const partial = headers.findIndex((h) => h.includes(cand) && (!excludeRe || !excludeRe.test(h)));
    if (partial !== -1) return partial;
  }
  return -1;
}

function detectHeader(rows: string[][]): DetectedHeader | null {
  const scanLimit = Math.min(rows.length, 120);

  for (let i = 0; i < scanLimit; i++) {
    const headers = rows[i].map(normalizeHeaderCell);
    if (headers.length < 3) continue;

    const hasWeChat =
      headers.some((h) => h.includes('交易时间')) &&
      headers.some((h) => h.includes('交易类型')) &&
      headers.some((h) => h.includes('交易对方')) &&
      headers.some((h) => h.includes('金额'));

    if (hasWeChat) {
      return {
        platform: 'wechat',
        headerIndex: i,
        cols: {
          time: findColumnIndex(headers, ['交易时间']),
          tradeType: findColumnIndex(headers, ['交易类型']),
          merchant: findColumnIndex(headers, ['交易对方']),
          product: findColumnIndex(headers, ['商品', '商品说明']),
          flow: findColumnIndex(headers, ['收/支', '收支']),
          amount: findColumnIndex(headers, ['金额(元)', '金额（元）', '金额']),
          paymentMethod: findColumnIndex(headers, ['支付方式']),
          status: findColumnIndex(headers, ['当前状态', '交易状态']),
          orderId: findColumnIndex(headers, ['交易单号', '交易订单号']),
          note: findColumnIndex(headers, ['备注']),
        },
      };
    }

    const hasAlipayNew =
      headers.some((h) => h.includes('交易时间')) &&
      headers.some((h) => h.includes('交易分类')) &&
      headers.some((h) => h.includes('交易对方')) &&
      headers.some((h) => h.includes('金额'));

    if (hasAlipayNew) {
      return {
        platform: 'alipay',
        headerIndex: i,
        cols: {
          time: findColumnIndex(headers, ['交易时间']),
          tradeType: findColumnIndex(headers, ['交易分类']),
          merchant: findColumnIndex(headers, ['交易对方']),
          product: findColumnIndex(headers, ['商品说明', '商品名称', '商品']),
          flow: findColumnIndex(headers, ['收/支', '收支']),
          amount: findColumnIndex(headers, ['金额', '金额(元)', '金额（元）']),
          paymentMethod: findColumnIndex(headers, ['收/付款方式', '付款方式', '支付方式']),
          status: findColumnIndex(headers, ['交易状态', '当前状态']),
          orderId: findColumnIndex(headers, ['交易订单号', '交易号']),
          note: findColumnIndex(headers, ['备注']),
        },
      };
    }

    const hasAlipayLegacy =
      headers.some((h) => h.includes('交易创建时间') || h.includes('付款时间')) &&
      headers.some((h) => h.includes('交易对方')) &&
      headers.some((h) => h.includes('金额'));

    if (hasAlipayLegacy) {
      return {
        platform: 'alipay',
        headerIndex: i,
        cols: {
          time: findColumnIndex(headers, ['付款时间', '交易创建时间']),
          tradeType: findColumnIndex(headers, ['类型', '交易分类']),
          merchant: findColumnIndex(headers, ['交易对方']),
          product: findColumnIndex(headers, ['商品名称', '商品说明']),
          flow: findColumnIndex(headers, ['收/支', '收支']),
          amount: findColumnIndex(headers, ['金额（元）', '金额(元)', '金额']),
          paymentMethod: findColumnIndex(headers, ['交易来源地', '支付方式']),
          status: findColumnIndex(headers, ['交易状态', '资金状态']),
          orderId: findColumnIndex(headers, ['交易号', '交易订单号']),
          note: findColumnIndex(headers, ['备注']),
        },
      };
    }

    // 4. 各大银行卡储蓄卡/信用卡导出账单通用识别（招行/工行/建行/农行/中行/交行/邮储/股份制银行）
    const bankDateIdx = findColumnIndex(headers, [
      '交易日期',
      '记账日期',
      '交易日期/时间',
      '记账日期/时间',
      '交易时间(北京时间)',
      '交易时间',
      '入账日期',
      '发生日期',
      '业务日期',
      '日期',
    ]);
    const bankExpenseIdx = findColumnIndex(headers, [
      '支出金额(元)',
      '支出金额',
      '发生额(支出)',
      '交易金额(支出)',
      '借方发生额(元)',
      '借方发生额',
      '借方金额',
      '出账金额',
      '付出金额',
      '转出金额',
      '减少金额',
      '支出',
    ]);
    const bankIncomeIdx = findColumnIndex(headers, [
      '收入金额(元)',
      '收入金额',
      '发生额(收入)',
      '交易金额(收入)',
      '贷方发生额(元)',
      '贷方发生额',
      '贷方金额',
      '入账金额',
      '存入金额',
      '转入金额',
      '增加金额',
      '收入',
    ]);
    const bankAmountExcludeRe = /(余额|手续费|积分|汇率|笔数|总额|小计|合计|剩余)/;
    const bankAmountIdx = findColumnIndex(
      headers,
      [
        '交易金额(元)',
        '交易金额(人民币)',
        '交易金额',
        '发生额(元)',
        '发生额',
        '发生金额',
        '人民币金额',
        '记账金额',
        '入账金额',
        '结算金额',
        '金额(元)',
        '金额',
      ],
      bankAmountExcludeRe
    );
    const hasBankSplitCols = bankExpenseIdx !== -1 && bankIncomeIdx !== -1 && bankExpenseIdx !== bankIncomeIdx;
    const hasBankHintCols = headers.some((h) =>
      /(摘要|对手|对方户名|对方名称|对方账户|对方姓名|账户余额|联机余额|本次余额|可用余额|余额|交易地点|借贷|收支标志|收支方向|币种|货币|卡号|渠道|附言)/.test(h)
    );

    if (bankDateIdx !== -1 && (hasBankSplitCols || bankAmountIdx !== -1) && hasBankHintCols) {
      const timeOnlyIdx = headers.findIndex(
        (h, idx) =>
          idx !== bankDateIdx &&
          (h === '交易时间' || h === '时间' || h === '记账时间' || h === '发生时间')
      );
      return {
        platform: 'bank',
        headerIndex: i,
        cols: {
          time: bankDateIdx,
          timeOnly: timeOnlyIdx >= 0 ? timeOnlyIdx : undefined,
          tradeType: findColumnIndex(headers, ['交易类型', '业务类型', '交易类别', '业务名称', '分类']),
          merchant: findColumnIndex(headers, [
            '对手信息',
            '对手名称',
            '对方户名',
            '对方名称',
            '对方账户名称',
            '对方姓名',
            '对方账号名称',
            '交易商户',
            '交易对方',
            '商户名称',
            '交易地点',
          ]),
          product: findColumnIndex(headers, [
            '交易摘要',
            '业务摘要',
            '摘要',
            '交易附言',
            '附言',
            '备注/附言',
            '用途',
            '说明',
            '商品',
          ]),
          flow: findColumnIndex(headers, ['收/支', '收支', '收支标志', '收支方向', '收付方向']),
          amount: bankAmountIdx,
          expenseAmount: hasBankSplitCols ? bankExpenseIdx : undefined,
          incomeAmount: hasBankSplitCols ? bankIncomeIdx : undefined,
          direction: findColumnIndex(headers, ['借贷标志', '借贷方向', '借/贷', '借贷', '交易方向', '交易标志']),
          balance: findColumnIndex(headers, ['联机余额', '账户余额', '本次余额', '可用余额', '交易后余额', '余额(元)', '余额']),
          paymentMethod: findColumnIndex(headers, ['卡号', '交易账号', '交易卡号', '交易渠道', '支付方式']),
          status: findColumnIndex(headers, ['交易状态', '状态']),
          orderId: findColumnIndex(headers, ['流水号', '交易流水号', '参考号', '交易订单号', '凭证号', '日志号']),
          note: findColumnIndex(headers, ['备注', '备注/附言', '附言', '交易附言', '用途']),
        },
      };
    }
  }

  return null;
}

function buildDisplayTitle(merchant?: string, product?: string, rawCategory?: string): string {
  const m = (merchant || '').trim();
  const p = (product || '').trim();

  if (m && !GENERIC_MERCHANT_NAMES.has(m)) {
    return m.slice(0, 32);
  }
  if (p) {
    return p.slice(0, 32);
  }
  if (m) {
    return m.slice(0, 32);
  }
  return rawCategory || '账单消费';
}

function makeFingerprint(
  date: string,
  time: string,
  amount: number,
  type: TransactionType,
  merchant?: string,
  product?: string
): string {
  return `${date}|${time}|${amount.toFixed(2)}|${type}|${merchant || ''}|${product || ''}`;
}

export function parseBillRows(
  rows: string[][],
  fileName: string,
  encoding: string,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[]
): ParsedBillResult {
  const warnings: string[] = [];
  const detected = detectHeader(rows);

  if (!detected) {
    return {
      platform: 'unknown',
      fileName,
      encoding,
      items: [],
      stats: {
        totalRows: rows.length,
        validCount: 0,
        expenseCount: 0,
        incomeCount: 0,
        duplicateCount: 0,
        neutralCount: 0,
        refundOrClosedCount: 0,
        refundedOffsetCount: 0,
        autoCategorizedCount: 0,
        needsReviewCount: 0,
      },
      warnings: [
        '未识别到标准的微信支付、支付宝或常见银行账单表头。请确认上传的是导出的 CSV / XLSX / XLS 对账单文件。',
      ],
    };
  }

  const { platform, headerIndex, cols } = detected;
  const detectedBankName =
    platform === 'bank' ? detectBankName(rows, fileName, headerIndex) : undefined;
  let bankProxyPaymentCount = 0;
  let latestBankBalance: BankLatestBalance | undefined;
  let firstBankRowTs: number | null = null;

  const existingExternalKeys = new Set<string>();
  const existingFingerprints = new Set<string>();
  for (const tx of existingTransactions) {
    if (tx.externalId) {
      existingExternalKeys.add(`${tx.source}:${tx.externalId}`);
    }
    const effectiveAmt = tx.originalAmount ?? tx.amount;
    existingFingerprints.add(
      makeFingerprint(tx.date, tx.time, effectiveAmt, tx.type, tx.merchant, tx.product)
    );
  }

  const seenInBatchExternal = new Set<string>();
  const seenInBatchFingerprint = new Set<string>();
  const learningIndex = buildLocalLearningIndex(existingTransactions);
  const items: ParsedBillItem[] = [];

  let minDate = '';
  let maxDate = '';

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !cleanCell(c))) continue;

    const firstCell = cleanCell(row[0]);
    // 跳过支付宝尾部汇总分割线及说明行
    if (firstCell.startsWith('---') || firstCell.startsWith('共') || firstCell.startsWith('注')) {
      continue;
    }

    const rawDateCell = cols.time >= 0 ? cleanCell(row[cols.time]) : '';
    const rawTimeOnly =
      cols.timeOnly !== undefined && cols.timeOnly >= 0 ? cleanCell(row[cols.timeOnly]) : '';
    const rawTimeInput =
      rawDateCell && rawTimeOnly && !rawDateCell.includes(':')
        ? `${rawDateCell} ${rawTimeOnly}`
        : rawDateCell;
    const parsedTime = parseDateTime(rawTimeInput);
    if (!parsedTime) continue;

    // 银行流水提取最新一笔余额（自动兼容升序与降序排列，用于同步到钱包银行卡）
    if (platform === 'bank' && cols.balance !== undefined && cols.balance >= 0) {
      const rawBalCell = cleanCell(row[cols.balance]);
      if (rawBalCell && rawBalCell !== '-' && rawBalCell !== '--' && rawBalCell !== '/') {
        const balParsed = parseSignedAmount(rawBalCell);
        const signedBal = balParsed.sign === -1 ? -balParsed.value : balParsed.value;
        if (firstBankRowTs === null) firstBankRowTs = parsedTime.timestamp;
        const isAscending = parsedTime.timestamp >= firstBankRowTs;
        if (
          !latestBankBalance ||
          parsedTime.timestamp > latestBankBalance.timestamp ||
          (parsedTime.timestamp === latestBankBalance.timestamp && isAscending)
        ) {
          latestBankBalance = {
            bankName: detectedBankName || '银行卡',
            balance: signedBal,
            timestamp: parsedTime.timestamp,
            date: parsedTime.date,
          };
        }
      }
    }

    // 金额与方向解析：兼容微信/支付宝单列金额，以及银行「收入/支出双列」「借贷方向」「带正负号金额」
    let amount = 0;
    let bankFlowResolved: 'income' | 'expense' | null = null;
    if (
      platform === 'bank' &&
      cols.expenseAmount !== undefined &&
      cols.incomeAmount !== undefined
    ) {
      const expVal = parseAmount(row[cols.expenseAmount] ?? '');
      const incVal = parseAmount(row[cols.incomeAmount] ?? '');
      if (expVal > 0 && incVal === 0) {
        amount = expVal;
        bankFlowResolved = 'expense';
      } else if (incVal > 0 && expVal === 0) {
        amount = incVal;
        bankFlowResolved = 'income';
      } else if (incVal > 0 && expVal > 0) {
        amount = Math.round(Math.abs(incVal - expVal) * 100) / 100;
        bankFlowResolved = incVal >= expVal ? 'income' : 'expense';
      }
    } else if (platform === 'bank' && cols.amount >= 0) {
      const signed = parseSignedAmount(row[cols.amount]);
      amount = signed.value;
      const dirCell =
        (cols.direction !== undefined && cols.direction >= 0 ? cleanCell(row[cols.direction]) : '') ||
        (cols.flow >= 0 ? cleanCell(row[cols.flow]) : '');
      const rawAmtText = cleanCell(row[cols.amount]);
      if (/^(借|借方|支出|付|付出|出账|dr|debit|-)$/i.test(dirCell) || /(支出|借方)/.test(dirCell)) {
        bankFlowResolved = 'expense';
      } else if (/^(贷|贷方|收入|收|存入|入账|cr|credit|\+)$/i.test(dirCell) || /(收入|贷方)/.test(dirCell)) {
        bankFlowResolved = 'income';
      } else if (signed.sign === -1 || /^[-－−]/.test(rawAmtText)) {
        bankFlowResolved = 'expense';
      } else if (rawAmtText.startsWith('+') || /(贷|cr|credit|存入|入账)$/i.test(rawAmtText)) {
        bankFlowResolved = 'income';
      }
    } else {
      amount = cols.amount >= 0 ? parseAmount(row[cols.amount]) : 0;
    }
    if (amount <= 0) continue;

    const rawFlowCell = cols.flow >= 0 ? cleanCell(row[cols.flow]) : '';
    const rawFlow =
      platform === 'bank' && bankFlowResolved
        ? bankFlowResolved === 'income'
          ? '收入'
          : '支出'
        : rawFlowCell;
    const rawStatus = cols.status >= 0 ? cleanCell(row[cols.status]) : '';
    const rawCategory = cols.tradeType >= 0 ? cleanOptionalText(row[cols.tradeType]) : undefined;
    const merchant = cols.merchant >= 0 ? cleanOptionalText(row[cols.merchant]) : undefined;
    const product = cols.product >= 0 ? cleanOptionalText(row[cols.product]) : undefined;
    const paymentMethod =
      cols.paymentMethod >= 0 ? cleanOptionalText(row[cols.paymentMethod]) : undefined;
    const externalId = cols.orderId >= 0 ? cleanOptionalText(row[cols.orderId]) : undefined;
    const note = cols.note >= 0 ? cleanOptionalText(row[cols.note]) : undefined;

    const combinedText = `${rawFlow} ${rawCategory || ''} ${merchant || ''} ${product || ''}`;

    if (
      platform === 'bank' &&
      /(财付通|微信支付|支付宝|美团支付|抖音支付)/.test(combinedText)
    ) {
      bankProxyPaymentCount++;
    }

    const isSeparateRefund = isSeparateRefundRow({
      rawFlow,
      rawStatus,
      rawCategory,
      merchant,
      product,
      note,
    });

    const isNeutral =
      !isSeparateRefund &&
      (platform === 'bank'
        ? NEUTRAL_HINTS.some((hint) => combinedText.includes(hint)) ||
          isBankRechargeOrTransferOut(combinedText)
        : rawFlow === '不计收支' ||
          rawFlow === '/' ||
          rawFlow === '其他' ||
          rawFlow === '' ||
          (rawFlow !== '支出' && rawFlow !== '收入') ||
          (rawFlow !== '收入' &&
            NEUTRAL_HINTS.some(
              (hint) =>
                (rawCategory && rawCategory.includes(hint)) ||
                (merchant && merchant.includes(hint))
            )));

    const type: TransactionType =
      platform === 'bank' && bankFlowResolved
        ? bankFlowResolved
        : rawFlow === '收入' ||
          isSeparateRefund ||
          (platform === 'bank' && /(工资|薪资|入账|退税|分红|利息|结息)/.test(combinedText))
        ? 'income'
        : 'expense';

    const isClosed = CLOSED_ONLY_STATUS.some((s) => rawStatus.includes(s));

    // 检测微信/支付宝单行直接标明的全额退款或部分退款（如「已全额退款」「已退款(￥30.00)」）
    let effectiveAmount = amount;
    let isRefunded = false;
    let originalAmount: number | undefined;
    let refundedAmount: number | undefined;
    let refundNote: string | undefined;

    if (type === 'expense' && !isClosed) {
      const isFullRefundStatus = FULL_REFUND_STATUS.some((s) => rawStatus.includes(s));
      const partialRefundVal = parsePartialRefundAmount(rawStatus);

      if (isFullRefundStatus || (rawStatus.includes('已退款') && partialRefundVal === null)) {
        effectiveAmount = 0;
        isRefunded = true;
        originalAmount = amount;
        refundedAmount = amount;
        refundNote = rawStatus || '已全额退款';
      } else if (partialRefundVal !== null) {
        if (partialRefundVal >= amount - 0.005) {
          effectiveAmount = 0;
          isRefunded = true;
          originalAmount = amount;
          refundedAmount = amount;
          refundNote = rawStatus;
        } else {
          effectiveAmount = Math.round((amount - partialRefundVal) * 100) / 100;
          originalAmount = amount;
          refundedAmount = partialRefundVal;
          refundNote = `部分退款 ¥${partialRefundVal.toFixed(2)}`;
        }
      }
    }

    const isRefundOrClosed = isClosed;

    const externalKey = externalId ? `${platform}:${externalId}` : '';
    const fingerprint = makeFingerprint(
      parsedTime.date,
      parsedTime.time,
      amount,
      type,
      merchant,
      product
    );

    const isDuplicate = Boolean(
      (externalKey && (existingExternalKeys.has(externalKey) || seenInBatchExternal.has(externalKey))) ||
        existingFingerprints.has(fingerprint) ||
        seenInBatchFingerprint.has(fingerprint)
    );

    if (externalKey) seenInBatchExternal.add(externalKey);
    seenInBatchFingerprint.add(fingerprint);

    const categorization = categorizeTransaction(
      {
        type,
        amount: effectiveAmount,
        merchant,
        product,
        note,
        rawCategory,
      },
      customRules,
      categories,
      learningIndex
    );

    const title = buildDisplayTitle(merchant, product, rawCategory);
    // 已全额退款的支出行保留并默认勾选（计入支出 ¥0 并标注退款）；仅交易关闭/重复/中性交易默认取消勾选
    const selected = !isDuplicate && !isNeutral && !isClosed;

    if (!minDate || parsedTime.date < minDate) minDate = parsedTime.date;
    if (!maxDate || parsedTime.date > maxDate) maxDate = parsedTime.date;

    items.push({
      id: `imp_${platform}_${i}_${parsedTime.timestamp}_${Math.random().toString(36).slice(2, 7)}`,
      type,
      amount: effectiveAmount,
      categoryId: categorization.categoryId,
      title,
      merchant,
      product,
      note: note || (product && product !== title ? product : undefined),
      date: parsedTime.date,
      time: parsedTime.time,
      timestamp: parsedTime.timestamp,
      source:
        platform === 'wechat'
          ? 'wechat'
          : platform === 'alipay'
          ? 'alipay'
          : 'bank',
      bankName: detectedBankName,
      paymentMethod:
        paymentMethod || (platform === 'bank' ? detectedBankName : undefined),
      externalId,
      rawCategory,
      matchReason: categorization.matchReason,
      matchedKeyword: categorization.matchedKeyword,
      needsDetail: !isRefunded && categorization.matchReason === 'missing_detail',
      isRefunded,
      originalAmount,
      refundedAmount,
      refundNote,
      selected,
      isDuplicate,
      isRefundOrClosed,
      isNeutral,
      rawStatus,
      rawFlow: rawFlow || (combinedText.includes('收入') ? '收入' : '/'),
      confidence: isRefunded ? 'high' : categorization.confidence,
    });
  }

  // ==================== 二次扫描：自动识别「购买消费 + 独立退款」相同流水并冲抵为支出 ¥0 ====================
  const pairedExpenseIds = new Set<string>();
  const pairedExistingIds = new Set<string>();
  const matchedExistingRefunds: ExistingRefundOffset[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;

  for (const item of items) {
    if (item.isDuplicate || item.isRefundOrClosed) continue;
    const isRefundCandidate =
      item.type === 'income' &&
      isSeparateRefundRow({
        rawFlow: item.rawFlow || '收入',
        rawStatus: item.rawStatus || '',
        rawCategory: item.rawCategory,
        merchant: item.merchant,
        product: item.product,
        note: item.note,
      });
    if (!isRefundCandidate) continue;

    // 1. 优先在本次导入的账单内寻找相同金额 + 同商户/商品的购买支出（退款在购买后 60 天内）
    const inBatchCandidates = items
      .filter(
        (exp) =>
          exp.type === 'expense' &&
          !exp.isRefunded &&
          !exp.isNeutral &&
          !exp.isRefundOrClosed &&
          !pairedExpenseIds.has(exp.id) &&
          Math.abs(exp.amount - item.amount) < 0.005 &&
          item.timestamp >= exp.timestamp - DAY_MS &&
          item.timestamp <= exp.timestamp + 60 * DAY_MS &&
          isSameRefundOrigin(exp, item)
      )
      .sort(
        (a, b) =>
          Math.abs(item.timestamp - a.timestamp) - Math.abs(item.timestamp - b.timestamp)
      );

    if (inBatchCandidates.length > 0) {
      const targetExp = inBatchCandidates[0];
      pairedExpenseIds.add(targetExp.id);

      targetExp.originalAmount = targetExp.amount;
      targetExp.refundedAmount = item.amount;
      targetExp.amount = 0;
      targetExp.isRefunded = true;
      targetExp.needsDetail = false;
      targetExp.confidence = 'high';
      targetExp.refundNote = `已自动匹配退款（${item.date} ¥${item.amount.toFixed(2)}）`;

      // 独立退款流水本身已冲抵，默认取消勾选避免虚增「收入」
      item.isPairedRefund = true;
      item.pairedExpenseId = targetExp.id;
      item.selected = false;
      item.refundNote = `已冲抵 ${targetExp.date} 支出「${targetExp.title}」`;
      continue;
    }

    // 2. 跨账单/跨月退款：尝试匹配已入账的历史支出
    const existingCandidates = existingTransactions
      .filter(
        (exp) =>
          exp.type === 'expense' &&
          !exp.isRefunded &&
          exp.amount > 0 &&
          !pairedExistingIds.has(exp.id) &&
          Math.abs(exp.amount - item.amount) < 0.005 &&
          item.timestamp >= exp.timestamp - DAY_MS &&
          item.timestamp <= exp.timestamp + 60 * DAY_MS &&
          isSameRefundOrigin(exp, item)
      )
      .sort(
        (a, b) =>
          Math.abs(item.timestamp - a.timestamp) - Math.abs(item.timestamp - b.timestamp)
      );

    if (existingCandidates.length > 0) {
      const targetExisting = existingCandidates[0];
      pairedExistingIds.add(targetExisting.id);

      item.isPairedRefund = true;
      item.pairedExistingTransactionId = targetExisting.id;
      item.selected = false;
      item.refundNote = `确认导入后将冲抵历史支出 ${targetExisting.date}「${targetExisting.title}」为 ¥0`;

      matchedExistingRefunds.push({
        transactionId: targetExisting.id,
        refundDate: item.date,
        refundAmount: item.amount,
        refundTitle: item.title,
      });
    } else if (item.rawFlow === '不计收支' || item.rawFlow === '/') {
      // 未匹配到支出且原本为中性流水的退款行，默认不计入
      item.isNeutral = true;
      item.selected = false;
    }
  }

  // 按时间倒序排列
  items.sort((a, b) => b.timestamp - a.timestamp);

  const validItems = items.filter(
    (item) => !item.isNeutral && !item.isRefundOrClosed && !item.isPairedRefund
  );
  const refundedOffsetCount =
    items.filter((i) => i.isRefunded).length + matchedExistingRefunds.length;

  const stats = {
    totalRows: items.length,
    validCount: validItems.length,
    expenseCount: validItems.filter((i) => i.type === 'expense').length,
    incomeCount: validItems.filter((i) => i.type === 'income').length,
    duplicateCount: items.filter((i) => i.isDuplicate).length,
    neutralCount: items.filter((i) => i.isNeutral).length,
    refundOrClosedCount: items.filter((i) => i.isRefundOrClosed).length,
    refundedOffsetCount,
    autoCategorizedCount: validItems.filter((i) => i.confidence !== 'low').length,
    needsReviewCount: validItems.filter((i) => !i.isRefunded && i.confidence === 'low').length,
  };

  if (items.length === 0) {
    warnings.push('已识别到账单表头，但未解析出有效金额的交易记录。');
  } else if (platform === 'bank' && bankProxyPaymentCount > 0) {
    warnings.push(
      `检测到 ${bankProxyPaymentCount} 笔经「微信支付/支付宝/财付通」代扣的银行流水；若你已导入过微信或支付宝账单，建议取消勾选这些代扣行以免重复计算。`
    );
  }

  return {
    platform,
    bankName: detectedBankName,
    fileName,
    encoding,
    items,
    stats,
    matchedExistingRefunds:
      matchedExistingRefunds.length > 0 ? matchedExistingRefunds : undefined,
    latestBankBalance,
    dateRange: minDate && maxDate ? { start: minDate, end: maxDate } : undefined,
    warnings,
  };
}

export function parseBillText(
  text: string,
  fileName: string,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  encoding = 'UTF-8'
): ParsedBillResult {
  const rows = parseCsvRows(text);
  return parseBillRows(rows, fileName, encoding, existingTransactions, customRules, categories);
}

function isZipOrXlsx(bytes: Uint8Array, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return true;
  // ZIP magic bytes (XLSX) or OLE2 magic bytes (XLS)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return true;
  }
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return true;
  }
  return false;
}

function isPdfFile(bytes: Uint8Array, fileName: string): boolean {
  if (/\.pdf$/i.test(fileName)) return true;
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d    // -
  ) {
    return true;
  }
  return false;
}

export interface ParseBillOptions {
  pdfPassword?: string;
}

export async function parseBillArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  options?: ParseBillOptions
): Promise<ParsedBillResult> {
  const bytes = new Uint8Array(buffer);

  if (isPdfFile(bytes, fileName)) {
    const { extractRowsFromPdfBuffer } = await import('./pdfBillParser');
    const pdfRes = await extractRowsFromPdfBuffer(buffer, options?.pdfPassword);

    if (pdfRes.isScannedLikely) {
      return {
        platform: 'unknown',
        fileName,
        encoding: `PDF (${pdfRes.pageCount} 页扫描件)`,
        items: [],
        stats: {
          totalRows: 0,
          validCount: 0,
          expenseCount: 0,
          incomeCount: 0,
          duplicateCount: 0,
          neutralCount: 0,
          refundOrClosedCount: 0,
          refundedOffsetCount: 0,
          autoCategorizedCount: 0,
          needsReviewCount: 0,
        },
        warnings: [
          '该 PDF 似乎是纯图片扫描件（几乎不含可选中文字）。建议在银行 App 重新导出「电子版 PDF / Excel / CSV」，或把账单截图用「视觉 AI」识别。',
        ],
      };
    }

    const parsed = parseBillRows(
      pdfRes.rows,
      fileName,
      pdfRes.usedFallback ? `PDF (${pdfRes.pageCount} 页 · 智能行解析)` : `PDF (${pdfRes.pageCount} 页)`,
      existingTransactions,
      customRules,
      categories
    );

    if (parsed.items.length === 0 && parsed.warnings.length === 0) {
      parsed.warnings.push('已读取 PDF 文本，但未找到可解析的银行流水记录。');
    }
    return parsed;
  }

  if (isZipOrXlsx(bytes, fileName)) {
    // 仅在真正上传 Excel 账单时按需动态加载 xlsx，大幅减小首屏包体积
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
    if (!workbook.SheetNames.length) {
      return {
        platform: 'unknown',
        fileName,
        encoding: 'Excel (XLSX)',
        items: [],
        stats: {
          totalRows: 0,
          validCount: 0,
          expenseCount: 0,
          incomeCount: 0,
          duplicateCount: 0,
          neutralCount: 0,
          refundOrClosedCount: 0,
          refundedOffsetCount: 0,
          autoCategorizedCount: 0,
          needsReviewCount: 0,
        },
        warnings: ['Excel 文件中未找到可用工作表。'],
      };
    }

    // 兼容部分银行 Excel 第 1 个工作表是封面/汇总，第 2 个工作表才是流水明细
    let bestRows: string[][] | null = null;
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: '',
      });
      const stringRows = rawRows.map((row) =>
        Array.isArray(row) ? row.map((cell) => cleanCell(cell)) : []
      );
      if (!bestRows) bestRows = stringRows;
      if (detectHeader(stringRows)) {
        bestRows = stringRows;
        break;
      }
    }

    return parseBillRows(
      bestRows || [],
      fileName,
      'Excel (XLSX)',
      existingTransactions,
      customRules,
      categories
    );
  }

  const { text, encoding } = decodeTextAuto(buffer);
  return parseBillText(text, fileName, existingTransactions, customRules, categories, encoding);
}

export async function parseBillFile(
  file: File,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  options?: ParseBillOptions
): Promise<ParsedBillResult> {
  const buffer = await file.arrayBuffer();
  return parseBillArrayBuffer(
    buffer,
    file.name,
    existingTransactions,
    customRules,
    categories,
    options
  );
}
