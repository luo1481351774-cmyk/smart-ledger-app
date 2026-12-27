import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileUp,
  Loader2,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { BillSource, Category, Transaction, TransactionType } from '../types/ledger';
import {
  formatCompactNumber,
  formatDayHeader,
  formatMonthLabel,
  getCurrentMonthString,
  getSourceLabel,
  shiftMonth,
} from '../utils/format';
import { isPendingReviewBill, isUnclearBill } from '../utils/orderMatcher';

const LIST_PAGE_SIZE = 60;

interface TransactionRowProps {
  tx: Transaction;
  cat?: Category;
  privacyHidden: boolean;
  onSelect: (tx: Transaction) => void;
}

const TransactionRow = React.memo<TransactionRowProps>(
  ({ tx, cat, privacyHidden, onSelect }) => {
    const missingDetail = isUnclearBill(tx);
    const isUncertain = !missingDetail && isPendingReviewBill(tx);

    return (
      <button
        type="button"
        onClick={() => onSelect(tx)}
        className={`w-full px-4 py-3 flex items-center gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/[0.02] active:bg-slate-100/70 dark:active:bg-white/[0.04] transition-colors cursor-pointer ${
          tx.isRefunded ? 'opacity-75' : ''
        }`}
      >
        <CategoryIcon
          icon={cat?.icon || 'Tag'}
          color={cat?.color || '#64748B'}
          size="md"
        />

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold text-slate-900 dark:text-white truncate">
              {tx.title}
            </span>
            {tx.isRefunded && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-teal-500/15 text-teal-700 dark:text-teal-300 shrink-0">
                退款
              </span>
            )}
            {!tx.isRefunded && tx.refundedAmount && tx.refundedAmount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-teal-500/12 text-teal-700 dark:text-teal-300 shrink-0">
                部分退款
              </span>
            )}
            {missingDetail && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-violet-500/15 text-violet-700 dark:text-violet-300 shrink-0">
                缺明细·AI补全
              </span>
            )}
            {isUncertain && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                待确认
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400">
            <span
              className="font-medium shrink-0"
              style={{ color: cat?.color || '#64748B' }}
            >
              {cat?.name || '其他'}
            </span>
            <span>·</span>
            <span
              className={`shrink-0 ${
                tx.source === 'wechat'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : tx.source === 'alipay'
                  ? 'text-blue-600 dark:text-blue-400'
                  : tx.source === 'bank'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-400'
              }`}
            >
              {getSourceLabel(tx.source, tx.bankName)}
            </span>
            <span>·</span>
            <span className="tabular-nums shrink-0">{tx.time}</span>
            {tx.note && tx.note !== tx.title && (
              <span className="truncate text-slate-400/90">· {tx.note}</span>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div
            className={`text-[15px] font-bold tabular-nums ${
              tx.isRefunded
                ? 'text-slate-400 dark:text-slate-500'
                : tx.type === 'income'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {privacyHidden
              ? '••••'
              : tx.isRefunded
              ? '¥0.00'
              : `${tx.type === 'income' ? '+' : '-'}¥${formatCompactNumber(tx.amount)}`}
          </div>
          {!privacyHidden && tx.originalAmount && tx.originalAmount > tx.amount && (
            <div className="text-[10px] text-slate-400 line-through tabular-nums">
              ¥{formatCompactNumber(tx.originalAmount)}
            </div>
          )}
        </div>
      </button>
    );
  }
);

interface LedgerViewProps {
  transactions: Transaction[];
  categories: Category[];
  selectedMonth: string;
  onChangeMonth: (month: string) => void;
  categoryFilter: string | null;
  onChangeCategoryFilter: (catId: string | null) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  privacyHidden?: boolean;
  onTogglePrivacy?: () => void;
  onSelectTransaction: (tx: Transaction) => void;
  onGoImport: () => void;
  onOpenQuickAdd: () => void;
  onOpenOrderEnrich: (focusTxId?: string) => void;
  onAIClassifyPending: (targets: Transaction[]) => Promise<void>;
  aiClassifying?: boolean;
}

export const LedgerView: React.FC<LedgerViewProps> = React.memo(({
  transactions,
  categories,
  selectedMonth,
  onChangeMonth,
  categoryFilter,
  onChangeCategoryFilter,
  isDark,
  onToggleTheme,
  privacyHidden = false,
  onTogglePrivacy,
  onSelectTransaction,
  onGoImport,
  onOpenQuickAdd,
  onOpenOrderEnrich,
  onAIClassifyPending,
  aiClassifying = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [flowFilter, setFlowFilter] = useState<'all' | TransactionType>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | BillSource>('all');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [onlyRefunded, setOnlyRefunded] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(LIST_PAGE_SIZE);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const monthTransactions = useMemo(
    () => transactions.filter((tx) => tx.date.startsWith(selectedMonth)),
    [transactions, selectedMonth]
  );

  const monthSummary = useMemo(() => {
    let expense = 0;
    let income = 0;
    let needsReview = 0;
    let refundedCount = 0;
    for (const tx of monthTransactions) {
      if (tx.type === 'expense') expense += tx.amount;
      else income += tx.amount;
      if (tx.isRefunded) refundedCount++;
      if (isPendingReviewBill(tx)) {
        needsReview++;
      }
    }
    return {
      expense: Math.round(expense * 100) / 100,
      income: Math.round(income * 100) / 100,
      balance: Math.round((income - expense) * 100) / 100,
      needsReview,
      refundedCount,
    };
  }, [monthTransactions]);

  // 修复边界：当该月所有待确认账单都被处理完后，自动退出「待确认」筛选，避免停留在空列表
  useEffect(() => {
    if (onlyNeedsReview && monthSummary.needsReview === 0) {
      setOnlyNeedsReview(false);
    }
  }, [onlyNeedsReview, monthSummary.needsReview]);

  useEffect(() => {
    if (onlyRefunded && monthSummary.refundedCount === 0) {
      setOnlyRefunded(false);
    }
  }, [onlyRefunded, monthSummary.refundedCount]);

  // 切换月份或筛选条件时重置分页上限
  useEffect(() => {
    setVisibleLimit(LIST_PAGE_SIZE);
  }, [selectedMonth, flowFilter, sourceFilter, categoryFilter, onlyNeedsReview, onlyRefunded, deferredSearch]);

  const unclearBillsCount = useMemo(
    () => transactions.filter((tx) => isUnclearBill(tx)).length,
    [transactions]
  );

  const filteredTransactions = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return monthTransactions.filter((tx) => {
      if (flowFilter !== 'all' && tx.type !== flowFilter) return false;
      if (sourceFilter !== 'all' && tx.source !== sourceFilter) return false;
      if (categoryFilter && tx.categoryId !== categoryFilter) return false;
      if (onlyNeedsReview && !isPendingReviewBill(tx)) {
        return false;
      }
      if (onlyRefunded && !tx.isRefunded) {
        return false;
      }
      if (q) {
        const catName = categoryMap.get(tx.categoryId)?.name || '';
        const haystack = `${tx.title} ${tx.merchant || ''} ${tx.product || ''} ${tx.note || ''} ${catName}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    monthTransactions,
    flowFilter,
    sourceFilter,
    categoryFilter,
    onlyNeedsReview,
    onlyRefunded,
    deferredSearch,
    categoryMap,
  ]);

  const visibleTransactions = useMemo(
    () => filteredTransactions.slice(0, visibleLimit),
    [filteredTransactions, visibleLimit]
  );

  const groupedByDay = useMemo(() => {
    const map = new Map<
      string,
      { date: string; expense: number; income: number; items: Transaction[] }
    >();
    for (const tx of visibleTransactions) {
      let group = map.get(tx.date);
      if (!group) {
        group = { date: tx.date, expense: 0, income: 0, items: [] };
        map.set(tx.date, group);
      }
      group.items.push(tx);
      if (tx.type === 'expense') group.expense += tx.amount;
      else group.income += tx.amount;
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [visibleTransactions]);

  const remainingCount = filteredTransactions.length - visibleTransactions.length;

  const activeCategoryObj = categoryFilter ? categoryMap.get(categoryFilter) : null;
  const isCurrentMonth = selectedMonth === getCurrentMonthString();

  return (
    <div className="flex flex-col gap-3 pb-6">
      {/* 顶部月度概览卡片（极简双栏排版，减少顶部高度） */}
      <div className="bg-white dark:bg-[#131620] rounded-[24px] px-4 py-3.5 border border-slate-200/70 dark:border-white/[0.07] shadow-xs">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonth(selectedMonth, -1))}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
              aria-label="上个月"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm font-bold text-slate-900 dark:text-white px-1 tabular-nums">
              {formatMonthLabel(selectedMonth)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonth(selectedMonth, 1))}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
              aria-label="下个月"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {!isCurrentMonth && (
              <button
                type="button"
                onClick={() => onChangeMonth(getCurrentMonthString())}
                className="ml-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                回本月
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onGoImport}
              className="h-7 px-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
              aria-label="导入账单"
            >
              <FileUp className="w-3 h-3" />
              <span>导入</span>
            </button>
            {onTogglePrivacy && (
              <button
                type="button"
                onClick={onTogglePrivacy}
                className="w-7 h-7 rounded-xl bg-slate-100/90 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
                aria-label={privacyHidden ? '显示金额' : '隐藏金额'}
                title={privacyHidden ? '显示金额' : '隐藏金额'}
              >
                {privacyHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className="w-7 h-7 rounded-xl bg-slate-100/90 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              aria-label="切换深浅色主题"
              title="切换深浅色主题"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400 font-medium">本月支出</div>
            <div className="text-[28px] leading-tight font-bold tracking-tight tabular-nums text-slate-900 dark:text-white mt-0.5 truncate">
              {privacyHidden ? (
                <span className="tracking-widest">¥••••</span>
              ) : (
                <>
                  <span className="text-base font-semibold mr-0.5 text-slate-400">¥</span>
                  {formatCompactNumber(monthSummary.expense)}
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3.5 shrink-0 pb-0.5">
            <div className="text-right">
              <div className="text-[10px] text-slate-400">收入</div>
              <div className="text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                {privacyHidden ? '¥••••' : `¥${formatCompactNumber(monthSummary.income)}`}
              </div>
            </div>
            <div className="w-px h-6 bg-slate-100 dark:bg-white/[0.08]" />
            <div className="text-right">
              <div className="text-[10px] text-slate-400">结余</div>
              <div className="text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200 mt-0.5">
                {privacyHidden
                  ? '¥••••'
                  : `${monthSummary.balance >= 0 ? '+' : '-'}¥${formatCompactNumber(Math.abs(monthSummary.balance))}`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 合并后的极简 AI 提醒胶囊（待确认与缺明细合一，不再堆叠占屏） */}
      {((monthSummary.needsReview > 0 && !onlyNeedsReview) || unclearBillsCount > 0) && (
        <div className="rounded-2xl bg-indigo-500/[0.08] dark:bg-indigo-500/[0.14] border border-indigo-500/20 px-3 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              if (monthSummary.needsReview > 0) {
                setOnlyRefunded(false);
                setOnlyNeedsReview(true);
              } else {
                onOpenOrderEnrich();
              }
            }}
            className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
          >
            <span className="w-6 h-6 rounded-lg bg-indigo-600/12 dark:bg-indigo-400/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {monthSummary.needsReview > 0 && !onlyNeedsReview
                  ? `${monthSummary.needsReview} 笔待确认`
                  : ''}
                {monthSummary.needsReview > 0 && !onlyNeedsReview && unclearBillsCount > 0
                  ? ' · '
                  : ''}
                {unclearBillsCount > 0 ? `${unclearBillsCount} 笔缺明细` : ''}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {monthSummary.needsReview > 0 && !onlyNeedsReview && (
              <button
                type="button"
                disabled={aiClassifying}
                onClick={() => {
                  const monthPending = monthTransactions.filter((t) => isPendingReviewBill(t));
                  const textTargets = monthPending.filter((t) => !isUnclearBill(t));
                  if (textTargets.length > 0) {
                    void onAIClassifyPending(textTargets);
                  } else {
                    onOpenOrderEnrich();
                  }
                }}
                className="px-2.5 h-7 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
              >
                {aiClassifying ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>{aiClassifying ? '识别中' : 'AI 归类'}</span>
              </button>
            )}
            {unclearBillsCount > 0 && (
              <button
                type="button"
                onClick={() => onOpenOrderEnrich()}
                className="px-2.5 h-7 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
              >
                <Camera className="w-3 h-3" />
                <span>截图补全</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 搜索与筛选区 */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 bg-white dark:bg-[#131620] rounded-2xl px-3 py-2 border border-slate-200/70 dark:border-white/[0.07]">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索商户、商品、分类或备注"
            className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {activeCategoryObj && (
            <button
              type="button"
              onClick={() => onChangeCategoryFilter(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold text-white shrink-0 cursor-pointer"
              style={{ backgroundColor: activeCategoryObj.color }}
            >
              <span>分类：{activeCategoryObj.name}</span>
              <X className="w-3 h-3" />
            </button>
          )}

          {monthSummary.needsReview > 0 && (
            <button
              type="button"
              onClick={() =>
                setOnlyNeedsReview((v) => {
                  const next = !v;
                  if (next) setOnlyRefunded(false);
                  return next;
                })
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 transition-colors cursor-pointer ${
                onlyNeedsReview
                  ? 'bg-amber-500 text-white'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
              }`}
            >
              <AlertCircle className="w-3 h-3" />
              <span>待确认 ({monthSummary.needsReview})</span>
            </button>
          )}

          {monthSummary.refundedCount > 0 && (
            <button
              type="button"
              onClick={() =>
                setOnlyRefunded((v) => {
                  const next = !v;
                  if (next) setOnlyNeedsReview(false);
                  return next;
                })
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 transition-colors cursor-pointer ${
                onlyRefunded
                  ? 'bg-teal-600 text-white'
                  : 'bg-teal-500/12 text-teal-700 dark:text-teal-300'
              }`}
            >
              <span>退款 ({monthSummary.refundedCount})</span>
            </button>
          )}

          {(
            [
              ['all', '全部'],
              ['expense', '支出'],
              ['income', '收入'],
            ] as ['all' | TransactionType, string][]
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setFlowFilter(val)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 transition-colors cursor-pointer ${
                flowFilter === val
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                  : 'bg-white dark:bg-[#131620] text-slate-600 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.07]'
              }`}
            >
              {label}
            </button>
          ))}

          <span className="w-px h-3.5 bg-slate-200 dark:bg-white/[0.1] shrink-0 mx-0.5" />

          {(
            [
              ['wechat', '微信'],
              ['alipay', '支付宝'],
              ['bank', '银行卡'],
              ['manual', '手动'],
            ] as [BillSource, string][]
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSourceFilter((prev) => (prev === val ? 'all' : val))}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium shrink-0 transition-colors cursor-pointer ${
                sourceFilter === val
                  ? val === 'wechat'
                    ? 'bg-emerald-600 text-white'
                    : val === 'alipay'
                    ? 'bg-blue-600 text-white'
                    : val === 'bank'
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-700 text-white'
                  : 'bg-white dark:bg-[#131620] text-slate-600 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.07]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 账单明细列表或空态引导 */}
      {onlyNeedsReview && filteredTransactions.length > 0 && (
        <div className="rounded-[20px] bg-violet-500/10 dark:bg-violet-500/15 border border-violet-500/25 p-3 space-y-2">
          <div className="flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-violet-950 dark:text-violet-100">
                有 {filteredTransactions.length} 笔待确认账单，可交给 AI 一键识别
              </div>
              <div className="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                有商品名/店名的点「AI 深度分类」；缺商品名的先用后付点「上传截图/视频」
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={aiClassifying}
              onClick={() => {
                const textTargets = filteredTransactions.filter((t) => !isUnclearBill(t));
                void onAIClassifyPending(
                  textTargets.length > 0 ? textTargets : filteredTransactions
                );
              }}
              className="h-8 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              {aiClassifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{aiClassifying ? 'AI 识别中...' : 'AI 深度分类'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenOrderEnrich()}
              className="h-8 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>上传截图/视频</span>
            </button>
          </div>
        </div>
      )}

      {transactions.length === 0 ? (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-6 border border-slate-200/70 dark:border-white/[0.07] text-center space-y-3 mt-1">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-white/[0.07] mx-auto flex items-center justify-center text-slate-600 dark:text-slate-300">
            <FileUp className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              开始你的智能分类记账
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              导入微信支付或支付宝账单，自动识别「饮食、穿搭、交通、数码」等消费类别，也可以先一键导入示例账单体验效果。
            </p>
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onGoImport}
              className="w-full h-11 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer"
            >
              <FileUp className="w-4 h-4" />
              <span>导入微信 / 支付宝账单</span>
            </button>
            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="w-full h-10 rounded-2xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 font-medium text-xs flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>手动记一笔</span>
            </button>
          </div>
        </div>
      ) : groupedByDay.length === 0 ? (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-8 border border-slate-200/70 dark:border-white/[0.07] text-center">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
            当前筛选条件下暂无账单
          </p>
          <p className="text-xs text-slate-400 mt-1">试试切换月份或清空筛选条件</p>
        </div>
      ) : (
        <div className="space-y-3">
          {groupedByDay.map((group) => (
            <div
              key={group.date}
              className="ledger-day-card bg-white dark:bg-[#131620] rounded-[22px] border border-slate-200/70 dark:border-white/[0.07] overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50/80 dark:bg-white/[0.02] border-b border-slate-100 dark:border-white/[0.05]">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {formatDayHeader(group.date)}
                </span>
                <div className="flex items-center gap-2.5 text-[11px] tabular-nums text-slate-400">
                  {group.expense > 0 && (
                    <span>支 {privacyHidden ? '¥••' : `¥${formatCompactNumber(group.expense)}`}</span>
                  )}
                  {group.income > 0 && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      收 {privacyHidden ? '¥••' : `¥${formatCompactNumber(group.income)}`}
                    </span>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {group.items.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    cat={categoryMap.get(tx.categoryId)}
                    privacyHidden={privacyHidden}
                    onSelect={onSelectTransaction}
                  />
                ))}
              </div>
            </div>
          ))}

          {remainingCount > 0 && (
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + LIST_PAGE_SIZE)}
              className="w-full h-10 rounded-2xl bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04] cursor-pointer"
            >
              加载更多（还有 {remainingCount} 笔）
            </button>
          )}
        </div>
      )}
    </div>
  );
});
