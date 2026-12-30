import { BillSource, Transaction, TransactionType } from '../types/ledger';

export interface DedupCandidate {
  type: TransactionType;
  amount: number;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm
  timestamp?: number;
  source?: BillSource;
  merchant?: string;
  product?: string;
  title?: string;
  externalId?: string;
}

export interface DedupMatchResult {
  matched: Transaction;
  reason: string;
}

const GENERIC_MERCHANT_RE =
  /^(?:美团|美团外卖|美团闪购|美团平台商户|饿了么|财付通|微信支付|微信|支付宝|alipay|扫二维码付款|扫码付款|收钱吧|银联|银联消费|网联|银行卡|快捷支付|网上支付|消费|支出|收入|转账|红包|手动|截图消费|截图收入|外卖订单|闪购订单|拼多多平台商户|淘宝平台商户|京东平台商户|(?:美团|饿了么|拼多多|淘宝|天猫|京东|抖音|微信|支付宝|财付通|银行卡|银联|先用后付)[\s\-_:：/]*(?:订单|平台商户|商户|消费|付款|支付|先用后付|自动扣款)[0-9a-z\-_]*)$/i;

const BANK_PROXY_WECHAT_RE = /财付通|微信|tenpay|wechat/i;
const BANK_PROXY_ALIPAY_RE = /支付宝|alipay/i;

function normExternalId(id?: string): string {
  return (id || '').trim().replace(/^[\s'"]+/, '');
}

function normText(s?: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[(（][^()（）]*[)）]/g, '')
    .replace(/[\s·\-_/\\.,，。:：;；!！?？【】[\]"'“”‘’]+/g, '');
}

function isGenericLabel(s?: string): boolean {
  const clean = (s || '').trim();
  if (!clean || clean.length <= 1) return true;
  return GENERIC_MERCHANT_RE.test(clean);
}

function hasClockTime(time?: string): boolean {
  const t = (time || '').trim();
  return /^\d{1,2}:\d{2}$/.test(t) && t !== '00:00';
}

function parseMinutesOfDay(time?: string): number | null {
  if (!hasClockTime(time)) return null;
  const [hh, mm] = (time || '').split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

function textHasOverlap(a: string, b: string): boolean {
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 2 && nb.includes(na)) return true;
  if (nb.length >= 2 && na.includes(nb)) return true;

  const gramsA = new Set<string>();
  for (let i = 0; i <= na.length - 2; i++) {
    gramsA.add(na.slice(i, i + 2));
  }
  let hits = 0;
  for (let i = 0; i <= nb.length - 2; i++) {
    if (gramsA.has(nb.slice(i, i + 2))) {
      hits++;
      if (hits >= 2) return true;
    }
  }
  return false;
}

export interface DedupIndex {
  byExternalId: Map<string, Transaction>;
  byDateTypeAmount: Map<string, Transaction[]>;
}

function makeDateTypeAmountKey(date: string, type: TransactionType, amount: number): string {
  return `${date}|${type}|${Math.round(Math.abs(amount) * 100)}`;
}

/**
 * 构建 O(1) 去重索引，支持跨渠道、改名/AI补全后、切换支付卡后与日期型银行流水的智能防重
 */
export function buildDedupIndex(transactions: Transaction[]): DedupIndex {
  const byExternalId = new Map<string, Transaction>();
  const byDateTypeAmount = new Map<string, Transaction[]>();

  for (let i = 0; i < transactions.length; i++) {
    addTransactionToDedupIndex({ byExternalId, byDateTypeAmount }, transactions[i]);
  }
  return { byExternalId, byDateTypeAmount };
}

export function addTransactionToDedupIndex(index: DedupIndex, tx: Transaction): void {
  const ext = normExternalId(tx.externalId);
  if (ext && !index.byExternalId.has(ext)) {
    index.byExternalId.set(ext, tx);
  }
  const effectiveAmt = tx.originalAmount ?? tx.amount;
  if (effectiveAmt > 0) {
    const key = makeDateTypeAmountKey(tx.date, tx.type, effectiveAmt);
    let bucket = index.byDateTypeAmount.get(key);
    if (!bucket) {
      bucket = [];
      index.byDateTypeAmount.set(key, bucket);
    }
    bucket.push(tx);
  }
}

/**
 * 多层精准重复检测：
 * 1. 同订单号 externalId（不限渠道，哪怕用户改了支付卡/改了商品名也能准确去重）
 * 2. 若双方都有明确且不同的 externalId，则明确属于两笔独立订单，绝不误判重复
 * 3. 同日 + 同收支类型 + 同金额：
 *    - 双方都有具体时间且相隔 <= 3 分钟（同分钟或非明确冲突商户）-> 同时间同金额重复
 *    - 双方相隔 <= 20 分钟且商户/商品名有重叠 -> 同商户同金额重复
 *    - 任一方无具体时刻（如银行 PDF 00:00 或无时钟截图）且商户/商品名重叠或符合跨渠道代付特征 -> 跨账单同笔重复
 * 4. 双方都有具体时刻且相隔 > 20 分钟（如早晚两次 ¥3 地铁）-> 绝不误判重复
 */
export function findDuplicateTransaction(
  candidate: DedupCandidate,
  indexOrList: DedupIndex | Transaction[]
): DedupMatchResult | null {
  const index = Array.isArray(indexOrList) ? buildDedupIndex(indexOrList) : indexOrList;

  // Tier 1: 跨渠道同订单号精确去重
  const candExt = normExternalId(candidate.externalId);
  if (candExt) {
    const hit = index.byExternalId.get(candExt);
    if (hit) {
      return { matched: hit, reason: '同订单号' };
    }
  }

  if (!candidate.date || !Number.isFinite(candidate.amount) || candidate.amount <= 0) {
    return null;
  }

  const bucket = index.byDateTypeAmount.get(
    makeDateTypeAmountKey(candidate.date, candidate.type, candidate.amount)
  );
  if (!bucket || bucket.length === 0) {
    return null;
  }

  const candMins = parseMinutesOfDay(candidate.time);
  const candText = `${candidate.merchant || ''} ${candidate.product || ''} ${candidate.title || ''}`.trim();
  const candMerchantClean = (candidate.merchant || candidate.title || '').trim();
  const candIsGeneric = isGenericLabel(candMerchantClean) && isGenericLabel(candidate.product);

  for (let i = 0; i < bucket.length; i++) {
    const existing = bucket[i];
    const exExt = normExternalId(existing.externalId);

    // 双方都有明确且不同的官方交易单号 -> 必然是两笔独立订单，绝不误判重复
    if (candExt && exExt && candExt !== exExt) {
      continue;
    }

    const exMins = parseMinutesOfDay(existing.time);
    const exText = `${existing.merchant || ''} ${existing.product || ''} ${existing.title || ''}`.trim();
    const exMerchantClean = (existing.merchant || existing.title || '').trim();
    const exIsGeneric = isGenericLabel(exMerchantClean) && isGenericLabel(existing.product);
    const overlap = textHasOverlap(candText, exText);

    // 场景 A：双方都有具体时钟时间（HH:mm 且非 00:00）
    if (candMins !== null && exMins !== null) {
      const diffMins = Math.abs(candMins - exMins);

      // 超过 20 分钟（如早晚两次同金额地铁/外卖）不判为重复
      if (diffMins > 20) {
        continue;
      }

      // 文本重叠且 20 分钟内 -> 高置信度重复（兼容截图下单时间与微信扣款时间相差几分钟）
      if (overlap) {
        const crossChannel =
          candidate.source && existing.source && candidate.source !== existing.source;
        return {
          matched: existing,
          reason: crossChannel ? '跨渠道同笔' : diffMins === 0 ? '完全一致' : '同商户同金额',
        };
      }

      // 同分钟或 ±3 分钟内：若任一方为平台泛化名称（如美团订单/财付通/扫码付款），或属于跨渠道同金额（如截图/手动 vs 微信/银行卡），判定重复
      const crossChannel = Boolean(
        candidate.source && existing.source && candidate.source !== existing.source
      );
      if (diffMins === 0 || (diffMins <= 3 && (candIsGeneric || exIsGeneric || crossChannel))) {
        return {
          matched: existing,
          reason: crossChannel ? '跨账单同笔' : '同时间同金额',
        };
      }

      continue;
    }

    // 场景 B：至少一方没有具体时刻（如银行流水 PDF 仅有日期 00:00，或未带时间的截图/手动记账）
    if (overlap) {
      return {
        matched: existing,
        reason: '同日同商户同金额',
      };
    }

    // 银行流水代付特征（财付通 -> 微信、支付宝 -> 支付宝）且同日同精准金额
    const isBankToWechatProxy =
      (BANK_PROXY_WECHAT_RE.test(candText) && existing.source === 'wechat') ||
      (BANK_PROXY_WECHAT_RE.test(exText) && candidate.source === 'wechat');
    const isBankToAlipayProxy =
      (BANK_PROXY_ALIPAY_RE.test(candText) && existing.source === 'alipay') ||
      (BANK_PROXY_ALIPAY_RE.test(exText) && candidate.source === 'alipay');
    const hasNonRoundCents = Math.round(candidate.amount * 100) % 100 !== 0;

    if (
      isBankToWechatProxy ||
      isBankToAlipayProxy ||
      ((candIsGeneric || exIsGeneric) && hasNonRoundCents)
    ) {
      return {
        matched: existing,
        reason: '跨账单同笔',
      };
    }
  }

  return null;
}
