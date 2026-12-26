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
  /** 匹配依据：店名/商品名+金额双重匹配、缺明细电商先用后付(金额+日期)、或未匹配 */
  matchBasis?: 'name_and_amount' | 'ecommerce_bnpl_date' | 'none';
}

const NOISE_LINE_PATTERNS = [
  /^(交易成功|已签收|待收货|待发货|待评价|已完成|退款成功|交易关闭|拼单成功)$/,
  /^(申请售后|查看物流|再来一单|立即评价|去评价|评价|删除订单|确认收货|延长收货|更多|联系客服|找相似|买同款|分享|开发票)$/,
  /^(?:(?:先用后付|0元下单|退货包运费|极速退款|官方补贴|百亿补贴|假一赔十|坏果包赔|满减|官方立减|顺丰包邮|包邮|已省[\d.]+元?)\s*)+$/,
  /^(共\d+件商品|合计|实付|实付款|应付|总计|支付成功)$/,
  /^[\d\s\-:/.,¥￥x×*]+$/,
];

/** 明确表示订单已退款/关闭的状态词（刻意排除「极速退款」「退货包运费」等商家服务承诺标签） */
export const REFUNDED_ORDER_STATUS_RE =
  /(退款成功|已退款|已全额退款|全额退款|退货退款|仅退款成功|退款完成|退款中|售后成功|售后完成|售后退款|交易关闭|已关闭|已取消|订单已取消|拼单失败|已撤单|已退货)/;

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
  let sawRefundedBlock = false;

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

    // 检查当前订单块（前后若干行）是否标注了「退款成功 / 已退款 / 交易关闭」等状态，命中则自动忽略不计入
    const blockStart = Math.max(lastConsumedLine + 1, i - 5);
    const blockEnd = Math.min(lines.length - 1, i + 2);
    let blockIsRefunded = false;
    for (let b = blockStart; b <= blockEnd; b++) {
      if (REFUNDED_ORDER_STATUS_RE.test(lines[b])) {
        blockIsRefunded = true;
        break;
      }
    }
    if (blockIsRefunded) {
      sawRefundedBlock = true;
      lastConsumedLine = i;
      continue;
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

  // 纯商品名称模式：当用户只粘贴了商品/订单名字（没带价格）时，每行直接识别为一笔待补全商品（amount = 0）
  if (orders.length === 0 && !sawRefundedBlock) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (REFUNDED_ORDER_STATUS_RE.test(line)) continue;
      if (isNoiseLine(line) || isShopHeaderLine(line)) continue;
      const strippedDate = line.replace(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}[日]?(\s+\d{1,2}:\d{2}(:\d{2})?)?/g, '').trim();
      if (strippedDate.length < 2) continue;
      orders.push({
        id: `ord_name_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        productName: strippedDate.slice(0, 60),
        amount: 0,
        sourceImage,
      });
    }
  }

  return orders;
}

function isConfirmedMatchReason(reason?: Transaction['matchReason']): boolean {
  return (
    reason === 'manual' ||
    reason === 'custom_rule' ||
    reason === 'order_backfill' ||
    reason === 'ai_classified'
  );
}

/**
 * 判断账单是否属于需要用户补全商品明细的记录（如拼多多先用后付、缺明细电商账单）
 */
export function isUnclearBill(tx: Transaction): boolean {
  if (tx.type !== 'expense' || tx.isRefunded) return false;
  if (isConfirmedMatchReason(tx.matchReason)) return false;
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
 * 判断账单是否属于「待确认」（包含缺商品明细的拼多多先用后付，以及未能自动识别归入其他的收支）
 * 一旦用户手动确认分类（含明确归入「其他」）、命中自定义规则、订单补全或 AI 归类，立刻退出待确认！
 */
export function isPendingReviewBill(tx: Transaction): boolean {
  if (tx.isRefunded) return false;
  if (isConfirmedMatchReason(tx.matchReason)) return false;
  if (isUnclearBill(tx)) return true;
  return (
    tx.matchReason === 'fallback' ||
    tx.categoryId === 'other_expense' ||
    tx.categoryId === 'other_income'
  );
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(`${dateA}T00:00:00`).getTime();
  const b = new Date(`${dateB}T00:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

const GENERIC_BILL_TEXT_RE =
  /(官方旗舰店|旗舰店|官方店|专营店|专卖店|自营店|平台商户|商户消费|商户|有限公司|有限责任公司|公司|小店|严选店|扫二维码付款|扫码付款|二维码收款|先用后付自动扣款|先用后付订单|先用后付|自动扣款|微信转账|支付宝|淘宝|天猫|拼多多|京东|抖音电商|上海寻梦信息技术|上海寻梦)/g;

function normalizeEntityName(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[(（][^()（）]{0,20}[)）]/g, '')
    .replace(GENERIC_BILL_TEXT_RE, '')
    .replace(/[\s\-_/·.,，。!！?？:：()（）[\]【】\d]+/g, '')
    .trim();
}

/**
 * 判断视觉 AI 识别出的订单（店铺名/商品名）与账单（交易对方/商品/标题）是否存在真实的名称重合
 */
function hasMeaningfulNameMatch(order: ExtractedOrder, tx: Transaction): boolean {
  const orderShop = normalizeEntityName(order.shopName);
  const orderProd = normalizeEntityName(order.productName);
  const txMerchant = normalizeEntityName(tx.merchant);
  const txProd = normalizeEntityName(tx.product);
  const txTitle = normalizeEntityName(tx.title);

  const orderNames = [orderShop, orderProd].filter((s) => s.length >= 2);
  const billNames = [txMerchant, txProd, txTitle].filter((s) => s.length >= 2);
  if (orderNames.length === 0 || billNames.length === 0) return false;

  for (const o of orderNames) {
    for (const b of billNames) {
      if (o === b) return true;
      if (o.length >= 2 && b.includes(o)) return true;
      if (b.length >= 2 && o.includes(b)) return true;
    }
  }

  // 检查连续 2 字中文词元重合（覆盖简称/全称差异，如「暖冬织语服饰」与「暖冬织语」）
  const toBigrams = (s: string) => {
    const set = new Set<string>();
    const zh = s.replace(/[^\u4e00-\u9fa5]/g, '');
    for (let i = 0; i < zh.length - 1; i++) {
      set.add(zh.slice(i, i + 2));
    }
    return set;
  };

  const orderBigrams = new Set<string>();
  for (const o of orderNames) {
    for (const bg of toBigrams(o)) orderBigrams.add(bg);
  }
  if (orderBigrams.size === 0) return false;

  let shared = 0;
  for (const b of billNames) {
    for (const bg of toBigrams(b)) {
      if (orderBigrams.has(bg)) shared++;
    }
  }
  return shared >= 1;
}

/**
 * 按「名称 + 精确金额 + 日期窗口」综合匹配（绝不因为数字碰巧相同就盲目绑定无关账单！）：
 * 1. 店名/商品名 + 金额双重命中 -> 最高置信度自动绑定（name_and_amount）
 * 2. 拼多多先用后付等「缺商品名」泛电商账单 -> 校验电商来源 + 精确金额 + 扣款日期窗口（-3~35天）后自动绑定
 * 3. 仅有金额数字相同、但店名完全不匹配（例如 29.9 的瑞幸咖啡 vs 29.9 的拼多多零食）-> 拒绝误绑，交由用户核对！
 */
export function matchOrdersToTransactions(
  orders: ExtractedOrder[],
  transactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  options?: { focusTransactionId?: string | null }
): OrderMatchCandidate[] {
  const expenseTxs = transactions.filter((t) => t.type === 'expense' && !t.isRefunded);
  const usedTxIds = new Set<string>();

  return orders.map((order) => {
    // 纯商品名称模式（未填价格 amount === 0）：优先自动绑定当前点进来的账单或唯一待确认账单
    if (order.amount <= 0) {
      const unusedPending = expenseTxs.filter(
        (tx) => !usedTxIds.has(tx.id) && isPendingReviewBill(tx)
      );
      let targetTx: Transaction | null = null;
      if (options?.focusTransactionId) {
        const focused = expenseTxs.find(
          (tx) => tx.id === options.focusTransactionId && !usedTxIds.has(tx.id)
        );
        if (focused) targetTx = focused;
      }
      if (!targetTx && unusedPending.length === 1) {
        targetTx = unusedPending[0];
      }
      if (!targetTx) {
        targetTx = unusedPending.find((tx) => hasMeaningfulNameMatch(order, tx)) || null;
      }
      if (targetTx) {
        usedTxIds.add(targetTx.id);
      }

      const recat = categorizeTransaction(
        {
          type: 'expense',
          merchant: order.shopName || targetTx?.merchant,
          product: order.productName,
          note: targetTx?.note,
        },
        customRules,
        categories
      );

      return {
        order,
        matchedTransactionId: targetTx ? targetTx.id : null,
        candidateTransactionIds: unusedPending.map((t) => t.id),
        suggestedCategoryId: recat.categoryId,
        suggestedKeyword: recat.matchedKeyword,
        confidence: targetTx ? recat.confidence : 'medium',
        selected: Boolean(targetTx),
        matchBasis: targetTx ? 'name_and_amount' : 'none',
      };
    }

    // 找所有金额一致（精确到分）的有效支出账单
    const sameAmountTxs = expenseTxs.filter(
      (tx) => Math.abs(tx.amount - order.amount) < 0.005
    );

    // 给每个同金额候选账单打分：必须满足「名称重合」或「缺明细电商先用后付且日期合理」
    const scored = sameAmountTxs
      .map((tx) => {
        const nameMatched = hasMeaningfulNameMatch(order, tx);
        const unclear = isUnclearBill(tx);
        const isEcommerceGeneric = /拼多多|上海寻梦|先用后付|淘宝|天猫|京东|抖音电商|快手小店/.test(
          `${tx.merchant || ''} ${tx.product || ''} ${tx.title}`
        );
        const isUnclearEcommerce = unclear && isEcommerceGeneric;

        // 既没有名字重合，也不是缺商品名的泛电商账单 -> 绝不能仅凭数字相同盲目自动匹配！
        if (!nameMatched && !isUnclearEcommerce) {
          return { tx, score: -999, basis: 'none' as const };
        }

        let score = 0;
        let basis: 'name_and_amount' | 'ecommerce_bnpl_date' = nameMatched
          ? 'name_and_amount'
          : 'ecommerce_bnpl_date';

        if (nameMatched) {
          score += 200;
          if (unclear || isPendingReviewBill(tx)) score += 60;
        } else if (isUnclearEcommerce) {
          score += 120;
        }

        if (tx.source === 'wechat') score += 10;
        if (usedTxIds.has(tx.id)) score -= 500;

        if (order.orderDate) {
          // 先用后付扣款日(tx.date)通常等于或晚于下单日(order.orderDate) 0~20 天
          const diff = daysBetween(order.orderDate, tx.date);
          if (diff >= 0 && diff <= 15) {
            score += 50 - diff;
          } else if (diff >= -3 && diff <= 35) {
            score += 20;
          } else {
            // 日期相差超过 35 天：若无名称重合直接拒绝，避免跨月仅凭金额错配
            score += nameMatched ? -40 : -500;
          }
        }

        return { tx, score, basis };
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
      candidateTransactionIds: scored.filter((s) => s.score > -500).map((s) => s.tx.id),
      suggestedCategoryId: recat.categoryId,
      suggestedKeyword: recat.matchedKeyword,
      confidence: best ? (best.basis === 'name_and_amount' ? 'high' : recat.confidence) : 'low',
      selected: Boolean(best),
      matchBasis: best ? best.basis : 'none',
    };
  });
}
