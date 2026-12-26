import {
  Category,
  CategoryRule,
  Transaction,
} from '../types/ledger';
import { categorizeTransaction, isMissingProductDetail } from './categorizer';

export interface ExtractedOrder {
  id: string;
  productName: string;
  shopName?: string;
  amount: number;
  orderDate?: string; // YYYY-MM-DD
  sourceImage?: string;
}

export interface OrderMatchCandidate {
  order: ExtractedOrder;
  matchedTransactionId: string | null;
  candidateTransactionIds: string[];
  suggestedCategoryId: string;
  suggestedKeyword?: string;
  confidence: 'high' | 'medium' | 'low';
  selected: boolean;
}

const NOISE_LINE_PATTERNS = [
  /^(交易成功|已签收|待收货|待发货|待评价|已完成|退款成功|交易关闭|拼单成功)$/,
  /^(申请售后|查看物流|再来一单|立即评价|去评价|评价|删除订单|确认收货|延长收货|更多|联系客服|找相似|买同款|分享|开发票)$/,
  /^(先用后付|0元下单|退货包运费|极速退款|官方补贴|百亿补贴|假一赔十|坏果包赔|满减|官方立减|顺丰包邮|包邮|已省[\d.]+元?)$/,
  /^(共\d+件商品|合计|实付|实付款|应付|总计|支付成功)$/,
  /^[\d\s\-:/.,¥￥x×*]+$/,
];

function isNoiseLine(line: string): boolean {
  const s = line.trim();
  if (s.length < 2) return true;
  if (NOISE_LINE_PATTERNS.some((re) => re.test(s))) return true;
  // 纯规格行如 "肤色 均码 x1"、"750g/箱 x1"
  if (/[x×]\s*\d+\s*$/i.test(s) && s.length <= 24) return true;
  return false;
}

function isShopHeaderLine(line: string): boolean {
  const s = line.trim();
  return /[>›»]/.test(s) || /(旗舰店|官方店|专营店|专卖店|自营店|小店|严选店)\s*(交易成功|已签收|待收货|待评价)?$/.test(s);
}

function extractDateFromText(text: string): string | undefined {
  const full = text.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (full) {
    return `${full[1]}-${full[2].padStart(2, '0')}-${full[3].padStart(2, '0')}`;
  }
  return undefined;
}

function extractAmountFromLine(line: string): number | null {
  // 优先匹配带「实付/合计/付款/应付」的金额，避免误抓原价或优惠金额
  const prioritized = line.match(
    /(?:实付款?|合计|应付款?|总计|支付|先用后付)[^\d¥￥]{0,8}[¥￥Y]?\s*(\d{1,6}(?:\.\d{1,2})?)/i
  );
  if (prioritized) {
    const val = Number.parseFloat(prioritized[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
  }

  // 其次匹配明确带 ¥ / ￥ 符号的价格（取该行最后一个，通常右侧为实付价）
  const currencyMatches = Array.from(line.matchAll(/[¥￥]\s*(\d{1,6}(?:\.\d{1,2})?)/g));
  if (currencyMatches.length > 0) {
    const last = currencyMatches[currencyMatches.length - 1];
    const val = Number.parseFloat(last[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
  }

  // 兜底匹配行尾 "商品名 68.90" 简写格式
  const trailing = line.match(/\s(\d{1,5}\.\d{1,2})\s*元?$/);
  if (trailing) {
    const val = Number.parseFloat(trailing[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
  }

  return null;
}

/**
 * 从拼多多/淘宝订单复制文字或 OCR 文本中提取结构化订单（商品名 + 店铺 + 实付金额 + 下单日期）
 */
export function extractOrdersFromText(rawText: string, sourceImage?: string): ExtractedOrder[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const orders: ExtractedOrder[] = [];
  let lastConsumedLine = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const amount = extractAmountFromLine(line);
    if (amount === null) continue;

    // 检查是否同一行里已经包含商品名（如 "冬季羊绒围巾 68.90" 或 "坚果零食 实付¥29.90"）
    const strippedSameLine = line
      .replace(/(?:实付款?|合计|应付款?|总计|支付|先用后付|0元下单)[^\n]*/gi, '')
      .replace(/[¥￥]\s*\d+(?:\.\d{1,2})?/g, '')
      .replace(/\s\d{1,5}\.\d{1,2}\s*元?$/, '')
      .trim();

    let productName = '';
    let shopName: string | undefined;
    let orderDate = extractDateFromText(line);

    if (strippedSameLine.length >= 3 && !isNoiseLine(strippedSameLine)) {
      productName = strippedSameLine;
    } else {
      // 向上回溯最多 6 行寻找最像商品标题的行与店铺名
      const lookbackStart = Math.max(lastConsumedLine + 1, i - 6);
      const candidates: string[] = [];

      for (let j = i - 1; j >= lookbackStart; j--) {
        const prev = lines[j];
        if (!orderDate) {
          const d = extractDateFromText(prev);
          if (d) {
            orderDate = d;
            continue;
          }
        }
        if (isShopHeaderLine(prev)) {
          shopName = prev
            .replace(/[>›»].*$/, '')
            .replace(/(交易成功|已签收|待收货|待评价).*$/, '')
            .trim();
          continue;
        }
        if (!isNoiseLine(prev)) {
          candidates.push(prev);
        }
      }

      if (candidates.length > 0) {
        // 选含中文字最多、长度最像商品标题的一行
        candidates.sort((a, b) => {
          const zhA = (a.match(/[\u4e00-\u9fa5]/g) || []).length;
          const zhB = (b.match(/[\u4e00-\u9fa5]/g) || []).length;
          return zhB - zhA || b.length - a.length;
        });
        productName = candidates[0];
      }
    }

    // 向下看 1-2 行是否有下单日期
    if (!orderDate) {
      for (let k = i + 1; k <= Math.min(lines.length - 1, i + 2); k++) {
        const d = extractDateFromText(lines[k]);
        if (d) {
          orderDate = d;
          break;
        }
      }
    }

    if (productName) {
      orders.push({
        id: `ord_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        productName: productName.slice(0, 60),
        shopName,
        amount,
        orderDate,
        sourceImage,
      });
      lastConsumedLine = i;
    }
  }

  return orders;
}

/**
 * 判断账单是否属于需要用户补全商品明细的记录（如拼多多先用后付、缺明细电商账单）
 */
export function isUnclearBill(tx: Transaction): boolean {
  if (tx.type !== 'expense' || tx.isRefunded) return false;
  if (tx.needsDetail || tx.matchReason === 'missing_detail') return true;
  if (
    (tx.categoryId === 'other_expense' || tx.matchReason === 'fallback') &&
    isMissingProductDetail({ merchant: tx.merchant, product: tx.product })
  ) {
    return true;
  }
  return false;
}

/**
 * 判断账单是否属于「待确认」（包含缺商品明细的拼多多先用后付，以及未能自动识别归入其他的支出）
 */
export function isPendingReviewBill(tx: Transaction): boolean {
  if (tx.type !== 'expense' || tx.isRefunded) return false;
  if (isUnclearBill(tx)) return true;
  return tx.matchReason === 'fallback' || tx.categoryId === 'other_expense';
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00`).getTime();
  const b = new Date(`${dateB}T00:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

/**
 * 按「精确金额 + 先用后付扣款时间窗口 + 缺明细优先」将提取出的订单与现有账单做最优 1-to-1 匹配，
 * 并基于补全后的真实商品名重新执行自动分类！
 */
export function matchOrdersToTransactions(
  orders: ExtractedOrder[],
  transactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[]
): OrderMatchCandidate[] {
  const expenseTxs = transactions.filter((t) => t.type === 'expense');
  const usedTxIds = new Set<string>();

  return orders.map((order) => {
    // 找所有金额一致（精确到分）的支出账单
    const sameAmountTxs = expenseTxs.filter(
      (tx) => Math.abs(tx.amount - order.amount) < 0.005
    );

    // 给每个同金额候选账单打分
    const scored = sameAmountTxs
      .map((tx) => {
        let score = 0;
        const unclear = isUnclearBill(tx);
        const pendingReview = isPendingReviewBill(tx);
        const isPdd = /拼多多|上海寻梦|先用后付/.test(
          `${tx.merchant || ''} ${tx.product || ''} ${tx.title}`
        );

        if (unclear) score += 100;
        else if (pendingReview) score += 60;
        if (isPdd) score += 60;
        if (tx.source === 'wechat') score += 15;
        if (usedTxIds.has(tx.id)) score -= 500;

        if (order.orderDate) {
          // 拼多多先用后付：扣款日(tx.date)通常等于或晚于下单日(order.orderDate) 0~20 天
          const diff = daysBetween(order.orderDate, tx.date);
          if (diff >= 0 && diff <= 15) {
            score += 50 - diff; // 越接近分数越高
          } else if (diff >= -2 && diff <= 30) {
            score += 20;
          } else {
            score -= 30;
          }
        }

        return { tx, score, unclear };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored.find((s) => !usedTxIds.has(s.tx.id) && s.score > 0) || null;
    if (best) {
      usedTxIds.add(best.tx.id);
    }

    // 用补全后的真实商品名 + 店铺名重新跑自动分类引擎
    const recat = categorizeTransaction(
      {
        type: 'expense',
        merchant: order.shopName || best?.tx.merchant,
        product: order.productName,
        note: best?.tx.note,
      },
      customRules,
      categories
    );

    return {
      order,
      matchedTransactionId: best ? best.tx.id : null,
      candidateTransactionIds: sameAmountTxs.map((t) => t.id),
      suggestedCategoryId: recat.categoryId,
      suggestedKeyword: recat.matchedKeyword,
      confidence: best ? recat.confidence : 'low',
      selected: Boolean(best),
    };
  });
}
