import { BankLatestBalance, BillSource, TransactionType } from '../types/ledger';

export interface RawPaymentNotification {
  id: string;
  packageName: string;
  title: string;
  text: string;
  timestamp: number;
}

export interface ParsedPaymentNotification {
  externalId: string;
  type: TransactionType;
  amount: number;
  title: string;
  merchant?: string;
  product?: string;
  date: string;
  time: string;
  timestamp: number;
  source: BillSource;
  bankName?: string;
  latestBankBalance?: BankLatestBalance;
}

const IGNORE_NOTIFICATION_RE =
  /(验证码|动态密码|校验码|登录确认|安全提醒|红包雨|优惠券|满减|立减金|免费领|抽奖|广告|余额不足提醒)/;

const BANK_PATTERNS: Array<[string, RegExp]> = [
  ['招商银行', /招商银行|招行|cmb\.pb/i],
  ['工商银行', /工商银行|工行|com\.icbc/i],
  ['建设银行', /建设银行|建行|chinamworld\.main/i],
  ['农业银行', /农业银行|农行|bankabc/i],
  ['中国银行', /中国银行|中行|bocmbci/i],
  ['交通银行', /交通银行|交行|bankcomm/i],
  ['邮储银行', /邮储银行|邮政储蓄|psbc/i],
  ['浦发银行', /浦发银行|spdb/i],
  ['兴业银行', /兴业银行|cibmb/i],
  ['中信银行', /中信银行|ecitic/i],
  ['光大银行', /光大银行|cebbank/i],
  ['民生银行', /民生银行|cmbc/i],
  ['平安银行', /平安银行|pingan/i],
  ['广发银行', /广发银行|cgbchina/i],
];

const INCOME_RE =
  /(收款|收到|入账|转入|到账|存入|收入|工资|退款|退回|返现|红包\s*[+¥￥]?\d|向你转账|给你转了一笔账)/;

const EXPENSE_RE =
  /(支出|消费|支付|付款|扣款|代扣|花呗|转出|买单|已付|已支付|刷卡)/;

function detectSourceAndBank(
  pkg: string,
  combined: string
): { source: BillSource; bankName?: string } {
  const pkgLower = (pkg || '').toLowerCase();
  if (pkgLower === 'com.tencent.mm' || /微信支付|微信红包|财付通/.test(combined)) {
    return { source: 'wechat' };
  }
  if (pkgLower === 'com.eg.android.alipaygphone' || /支付宝|花呗|余额宝/.test(combined)) {
    return { source: 'alipay' };
  }
  for (const [bankName, re] of BANK_PATTERNS) {
    if (re.test(pkgLower) || re.test(combined)) {
      return { source: 'bank', bankName };
    }
  }
  if (/银行|尾号\d{4}|云闪付|信用卡|储蓄卡/.test(combined)) {
    return { source: 'bank', bankName: '银行卡' };
  }
  return { source: 'manual' };
}

function parseNumericAmount(raw: string): number {
  const cleaned = raw.replace(/[,¥￥\s元人民币RMB|CNY]/gi, '');
  const val = Number.parseFloat(cleaned);
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Math.round(val * 100) / 100;
}

function extractBalanceFromText(text: string): number | undefined {
  const m = text.match(/(?:余额|活期余额|可用余额)[为是：:\s]*(?:人民币|RMB|CNY|[¥￥])?\s*(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)\s*元?/i);
  if (!m) return undefined;
  const cleaned = m[1].replace(/,/g, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : undefined;
}

function extractTransactionAmount(text: string): number {
  // 先去掉「余额xxx元」避免把账户余额当成交易金额
  const withoutBalance = text.replace(
    /(?:余额|活期余额|可用余额)[为是：:\s]*(?:人民币|RMB|CNY|[¥￥])?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s*元?/gi,
    ' '
  );

  // 1. 优先匹配带明确动账词紧邻的金额（如 消费人民币58.00元、支付了18.50元、收款12.50元）
  const contextual = withoutBalance.match(
    /(?:消费|支出|支付了?|付款|扣款|收款|收到|收入|入账|转入|转出|到账|存入|转账|红包|退款)(?:人民币|RMB|CNY|[¥￥]|金额|了|\([^)]*\)|（[^）]*）|\s)*(\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?)\s*元?/i
  );
  if (contextual) {
    const val = parseNumericAmount(contextual[1]);
    if (val > 0) return val;
  }

  // 2. 匹配带 ¥ / ￥ 或 元 的金额
  const currency = withoutBalance.match(
    /(?:[¥￥]|人民币|RMB|CNY)\s*(\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?)|(\d{1,7}(?:,\d{3})*(?:\.\d{1,2})?)\s*元/i
  );
  if (currency) {
    const val = parseNumericAmount(currency[1] || currency[2] || '');
    if (val > 0) return val;
  }

  return 0;
}

function extractMerchant(title: string, text: string, source: BillSource, bankName?: string): string | undefined {
  // 1. 明确「商户：xxx」「收款方：xxx」「向xxx支付」
  const explicit =
    text.match(/(?:商户|商家|交易对方|收款方|付款方|对方户名)[：:\s]*([^\s，,。；;（(]{2,24})/) ||
    text.match(/向([^\s，,。；;]{2,20}?)(?:支付|付款|转账)/) ||
    text.match(/在([^\s，,。；;]{2,20}?)(?:消费|支付|付款)/);
  if (explicit && explicit[1]) {
    const cleaned = explicit[1].trim();
    if (cleaned && !/^(人民币|微信支付|支付宝|银行卡)$/.test(cleaned)) {
      return cleaned;
    }
  }

  // 2. 微信/支付宝通知标题本身常是对方昵称或商户名（排除泛标题）
  const cleanTitle = title.replace(/^【[^】]+】/, '').trim();
  if (
    cleanTitle.length >= 2 &&
    cleanTitle.length <= 24 &&
    !/^(微信|微信支付|支付宝|服务通知|动账通知|交易提醒|支付助手|短信|\d{4,})$/.test(cleanTitle) &&
    cleanTitle !== bankName
  ) {
    return cleanTitle;
  }

  if (source === 'wechat') return '微信支付';
  if (source === 'alipay') return '支付宝消费';
  if (bankName) return `${bankName}消费`;
  return undefined;
}

function formatDateTimeFromTs(ts: number): { date: string; time: string } {
  const d = new Date(ts > 0 ? ts : Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/**
 * 纯本地解析安卓通知栏推送的微信 / 支付宝 / 银行动账通知
 */
export function parsePaymentNotification(
  raw: RawPaymentNotification
): ParsedPaymentNotification | null {
  const title = (raw.title || '').trim();
  const text = (raw.text || '').trim();
  const combined = `${title} ${text}`.trim();
  if (!combined || IGNORE_NOTIFICATION_RE.test(combined)) return null;

  const amount = extractTransactionAmount(combined);
  if (amount <= 0) return null;

  const { source, bankName } = detectSourceAndBank(raw.packageName, combined);

  // 判断支出还是收入（优先检查明确收入/支出词）
  const hasIncome = INCOME_RE.test(combined);
  const hasExpense = EXPENSE_RE.test(combined);
  if (!hasIncome && !hasExpense) return null;

  let type: TransactionType = 'expense';
  if (hasIncome && !hasExpense) {
    type = 'income';
  } else if (hasIncome && hasExpense) {
    // 例如「微信支付收款12.50元」同时含「支付」与「收款」，以「收款/入账/退款/转入/收到」优先判断为收入
    if (/(收款|收到|入账|转入|到账|退款|工资|返现)/.test(combined)) {
      type = 'income';
    }
  }

  const merchant = extractMerchant(title, text, source, bankName);
  const { date, time } = formatDateTimeFromTs(raw.timestamp);

  // 银行动账通知若带有最新账户余额，顺手提取同步到钱包银行卡
  const balanceVal = source === 'bank' ? extractBalanceFromText(combined) : undefined;
  const latestBankBalance: BankLatestBalance | undefined =
    balanceVal !== undefined && bankName
      ? {
          bankName,
          balance: balanceVal,
          timestamp: raw.timestamp > 0 ? raw.timestamp : Date.now(),
          date,
        }
      : undefined;

  const summaryTitle =
    merchant ||
    (type === 'income'
      ? source === 'wechat'
        ? '微信收款'
        : source === 'alipay'
        ? '支付宝收款'
        : `${bankName || '银行卡'}入账`
      : source === 'wechat'
      ? '微信支付'
      : source === 'alipay'
      ? '支付宝支付'
      : `${bankName || '银行卡'}消费`);

  return {
    externalId: raw.id,
    type,
    amount,
    title: summaryTitle.slice(0, 32),
    merchant,
    product: text.slice(0, 48),
    date,
    time,
    timestamp: raw.timestamp > 0 ? raw.timestamp : Date.now(),
    source,
    bankName,
    latestBankBalance,
  };
}
