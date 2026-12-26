import { BillSource, Category, Transaction, TransactionType } from '../types/ledger';

export type StatsScope = 'month' | 'year' | 'all';

export interface CategoryRankItem {
  categoryId: string;
  name: string;
  icon: string;
  color: string;
  amount: number;
  count: number;
  percent: number;
  /** 仅保留金额最高的 Top 5 代表性账单，防止数万笔数据时在统计内存中重复持有全量对象 */
  topItems: Transaction[];
}

export interface PeriodBarPoint {
  key: string;
  label: string;
  fullLabel: string;
  amount: number;
  count: number;
}

export interface PeriodStatsResult {
  totalAmount: number;
  txCount: number;
  /** 同时间范围内的另一侧收支总额（用于年度/全局展示收支与净结余） */
  counterpartAmount: number;
  expenseTotal: number;
  incomeTotal: number;
  netBalance: number;
  /** 有效有消费的月份数（用于计算真实月均） */
  activeMonthsCount: number;
  monthlyAverage: number;
  peakPeriod: PeriodBarPoint | null;
  sourceBreakdown: Record<BillSource, number>;
  categoryRanking: CategoryRankItem[];
  periodPoints: PeriodBarPoint[];
  availableYears: string[];
}

const TOP_ITEMS_PER_CATEGORY = 5;

/**
 * 维持每个分类只保留金额最高的 Top K 条明细（O(1) 额外内存，避免 5 万笔账单时复制全量数组）
 */
function insertTopItem(topItems: Transaction[], tx: Transaction): void {
  if (topItems.length < TOP_ITEMS_PER_CATEGORY) {
    topItems.push(tx);
    topItems.sort((a, b) => b.amount - a.amount || b.timestamp - a.timestamp);
    return;
  }
  const last = topItems[topItems.length - 1];
  if (tx.amount > last.amount || (tx.amount === last.amount && tx.timestamp > last.timestamp)) {
    topItems[topItems.length - 1] = tx;
    topItems.sort((a, b) => b.amount - a.amount || b.timestamp - a.timestamp);
  }
}

/**
 * 单次 O(N) 线性扫描完成月度 / 年度 / 全部统计聚合：
 * - 不生成多余中间大数组，5 万笔数据可在十几毫秒内完成
 * - 分类明细采用 Top-5 有界保留，杜绝内存膨胀
 */
export function computePeriodStats(
  transactions: Transaction[],
  categories: Category[],
  options: {
    scope: StatsScope;
    type: TransactionType;
    selectedMonth: string; // YYYY-MM
    selectedYear: string; // YYYY
    selectedCategoryId?: string | null;
  }
): PeriodStatsResult {
  const { scope, type, selectedMonth, selectedYear, selectedCategoryId } = options;

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const yearSet = new Set<string>();
  const activeMonths = new Set<string>();

  let totalAmount = 0;
  let txCount = 0;
  let expenseTotal = 0;
  let incomeTotal = 0;

  const sourceBreakdown: Record<BillSource, number> = {
    wechat: 0,
    alipay: 0,
    bank: 0,
    manual: 0,
  };

  const catBuckets = new Map<
    string,
    { categoryId: string; amount: number; count: number; topItems: Transaction[] }
  >();

  // 趋势柱状图分桶：按月->每日(1..daysInMonth)，按年->12个月(1..12)，全部->各年份
  const daySums = new Map<number, { amount: number; count: number }>();
  const monthSums = new Map<number, { amount: number; count: number }>();
  const yearSums = new Map<string, { amount: number; count: number }>();

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    const txYear = tx.date.slice(0, 4);
    if (txYear.length === 4) {
      yearSet.add(txYear);
    }

    // 已全额退款且计为 ¥0 的记录不计入统计占比
    if (tx.isRefunded && tx.amount === 0) continue;

    // 范围过滤
    if (scope === 'month' && !tx.date.startsWith(selectedMonth)) continue;
    if (scope === 'year' && txYear !== selectedYear) continue;

    if (tx.type === 'expense') {
      expenseTotal += tx.amount;
    } else {
      incomeTotal += tx.amount;
    }

    if (tx.type !== type) continue;

    totalAmount += tx.amount;
    txCount++;
    sourceBreakdown[tx.source] += tx.amount;

    const ym = tx.date.slice(0, 7);
    if (ym.length === 7) activeMonths.add(ym);

    // 分类聚合
    let bucket = catBuckets.get(tx.categoryId);
    if (!bucket) {
      bucket = { categoryId: tx.categoryId, amount: 0, count: 0, topItems: [] };
      catBuckets.set(tx.categoryId, bucket);
    }
    bucket.amount += tx.amount;
    bucket.count++;
    insertTopItem(bucket.topItems, tx);

    // 趋势柱状图聚合（若选中了特定分类，趋势图自动聚焦该分类）
    if (!selectedCategoryId || tx.categoryId === selectedCategoryId) {
      if (scope === 'month') {
        const day = Number(tx.date.slice(8, 10));
        if (day >= 1 && day <= 31) {
          const prev = daySums.get(day);
          if (prev) {
            prev.amount += tx.amount;
            prev.count++;
          } else {
            daySums.set(day, { amount: tx.amount, count: 1 });
          }
        }
      } else if (scope === 'year') {
        const month = Number(tx.date.slice(5, 7));
        if (month >= 1 && month <= 12) {
          const prev = monthSums.get(month);
          if (prev) {
            prev.amount += tx.amount;
            prev.count++;
          } else {
            monthSums.set(month, { amount: tx.amount, count: 1 });
          }
        }
      } else {
        const prev = yearSums.get(txYear);
        if (prev) {
          prev.amount += tx.amount;
          prev.count++;
        } else {
          yearSums.set(txYear, { amount: tx.amount, count: 1 });
        }
      }
    }
  }

  const round2 = (v: number) => Math.round(v * 100) / 100;
  totalAmount = round2(totalAmount);
  expenseTotal = round2(expenseTotal);
  incomeTotal = round2(incomeTotal);
  sourceBreakdown.wechat = round2(sourceBreakdown.wechat);
  sourceBreakdown.alipay = round2(sourceBreakdown.alipay);
  sourceBreakdown.manual = round2(sourceBreakdown.manual);

  const categoryRanking: CategoryRankItem[] = Array.from(catBuckets.values())
    .map((entry) => {
      const cat = categoryMap.get(entry.categoryId);
      const amt = round2(entry.amount);
      return {
        categoryId: entry.categoryId,
        name: cat?.name || '其他',
        icon: cat?.icon || 'Tag',
        color: cat?.color || '#64748B',
        amount: amt,
        count: entry.count,
        percent: totalAmount > 0 ? (amt / totalAmount) * 100 : 0,
        topItems: entry.topItems,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  let periodPoints: PeriodBarPoint[] = [];
  if (scope === 'month') {
    const [y, m] = selectedMonth.split('-').map(Number);
    const daysInMonth = Number.isFinite(y) && Number.isFinite(m) ? new Date(y, m, 0).getDate() : 30;
    periodPoints = Array.from({ length: daysInMonth }, (_, idx) => {
      const day = idx + 1;
      const cell = daySums.get(day);
      return {
        key: `${selectedMonth}-${String(day).padStart(2, '0')}`,
        label: `${day}日`,
        fullLabel: `${m}月${day}日`,
        amount: round2(cell?.amount || 0),
        count: cell?.count || 0,
      };
    });
  } else if (scope === 'year') {
    periodPoints = Array.from({ length: 12 }, (_, idx) => {
      const month = idx + 1;
      const monthKey = `${selectedYear}-${String(month).padStart(2, '0')}`;
      const cell = monthSums.get(month);
      return {
        key: monthKey,
        label: `${month}月`,
        fullLabel: `${selectedYear}年${month}月`,
        amount: round2(cell?.amount || 0),
        count: cell?.count || 0,
      };
    });
  } else {
    const sortedYears = Array.from(yearSums.keys()).sort();
    periodPoints = sortedYears.map((yr) => {
      const cell = yearSums.get(yr);
      return {
        key: yr,
        label: `${yr}年`,
        fullLabel: `${yr}年全年`,
        amount: round2(cell?.amount || 0),
        count: cell?.count || 0,
      };
    });
  }

  let peakPeriod: PeriodBarPoint | null = null;
  for (const p of periodPoints) {
    if (p.amount > 0 && (!peakPeriod || p.amount > peakPeriod.amount)) {
      peakPeriod = p;
    }
  }

  const availableYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  if (!availableYears.includes(selectedYear)) {
    availableYears.unshift(selectedYear);
    availableYears.sort((a, b) => b.localeCompare(a));
  }

  const activeMonthsCount = activeMonths.size;
  const monthlyAverage =
    activeMonthsCount > 0 ? round2(totalAmount / activeMonthsCount) : 0;

  return {
    totalAmount,
    txCount,
    counterpartAmount: type === 'expense' ? incomeTotal : expenseTotal,
    expenseTotal,
    incomeTotal,
    netBalance: round2(incomeTotal - expenseTotal),
    activeMonthsCount,
    monthlyAverage,
    peakPeriod,
    sourceBreakdown,
    categoryRanking,
    periodPoints,
    availableYears,
  };
}
