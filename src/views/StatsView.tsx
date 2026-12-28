import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { DailyBarChart, DailyPoint } from '../components/DailyBarChart';
import { DonutChart, DonutSlice } from '../components/DonutChart';
import { PeriodBarChart } from '../components/PeriodBarChart';
import { Category, CustomFoodRule, Transaction, TransactionType } from '../types/ledger';
import {
  formatCompactNumber,
  formatMonthLabel,
  shiftMonth,
} from '../utils/format';
import {
  BUILT_IN_FOOD_VARIETIES,
  FOOD_RULE_EMOJI_CHOICES,
  computeFoodSummary,
} from '../utils/foodSummary';
import { computePeriodStats, StatsScope } from '../utils/statsEngine';

interface StatsViewProps {
  transactions: Transaction[];
  categories: Category[];
  customFoodRules?: CustomFoodRule[];
  selectedMonth: string;
  onChangeMonth: (month: string) => void;
  monthlyBudget: number;
  onChangeBudget: (amount: number) => void;
  privacyHidden?: boolean;
  onTogglePrivacy?: () => void;
  onAddFoodRule?: (
    keyword: string,
    varietyId: string,
    varietyLabel: string,
    emoji: string
  ) => void;
  onToggleFoodRule?: (id: string) => void;
  onDeleteFoodRule?: (id: string) => void;
  onJumpToCategory: (catId: string) => void;
  onSelectTransaction: (tx: Transaction) => void;
}

export const StatsView: React.FC<StatsViewProps> = ({
  transactions,
  categories,
  customFoodRules = [],
  selectedMonth,
  onChangeMonth,
  monthlyBudget,
  onChangeBudget,
  privacyHidden = false,
  onTogglePrivacy,
  onAddFoodRule,
  onToggleFoodRule,
  onDeleteFoodRule,
  onJumpToCategory,
  onSelectTransaction,
}) => {
  const [scope, setScope] = useState<StatsScope>('month');
  const [selectedYear, setSelectedYear] = useState<string>(() =>
    selectedMonth.slice(0, 4)
  );
  const [type, setType] = useState<TransactionType>('expense');
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
  const [showAllFoods, setShowAllFoods] = useState(false);
  const [showFoodRulesPanel, setShowFoodRulesPanel] = useState(false);
  const [showAllFoodRules, setShowAllFoodRules] = useState(false);
  const [foodRuleKeyword, setFoodRuleKeyword] = useState('');
  const [foodRuleVarietyId, setFoodRuleVarietyId] = useState<string>('burger');
  const [customFoodLabel, setCustomFoodLabel] = useState('');
  const [customFoodEmoji, setCustomFoodEmoji] = useState('🍽️');
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState(String(monthlyBudget));

  // 使用 useDeferredValue 保障在 5 万+ 笔大数据量下切换按月/按年/全部时，点击动画零卡顿
  const deferredScope = useDeferredValue(scope);
  const deferredType = useDeferredValue(type);
  const deferredMonth = useDeferredValue(selectedMonth);
  const deferredYear = useDeferredValue(selectedYear);
  const deferredCatId = useDeferredValue(selectedCatId);

  // 月份外部变化时同步默认年份，并清除旧分类选中态
  useEffect(() => {
    setSelectedYear(selectedMonth.slice(0, 4));
    setSelectedCatId(null);
  }, [selectedMonth]);

  useEffect(() => {
    setSelectedCatId(null);
  }, [scope, selectedYear, type]);

  // 单次 O(N) 聚合引擎：同时计算分类占比、渠道、收支结余、月均及趋势柱图
  const stats = useMemo(
    () =>
      computePeriodStats(transactions, categories, {
        scope: deferredScope,
        type: deferredType,
        selectedMonth: deferredMonth,
        selectedYear: deferredYear,
        selectedCategoryId: deferredCatId,
      }),
    [
      transactions,
      categories,
      deferredScope,
      deferredType,
      deferredMonth,
      deferredYear,
      deferredCatId,
    ]
  );

  const donutSlices: DonutSlice[] = useMemo(
    () =>
      stats.categoryRanking.map((item) => ({
        id: item.categoryId,
        label: item.name,
        value: item.amount,
        color: item.color,
        percent: item.percent,
      })),
    [stats.categoryRanking]
  );

  const dailyPoints: DailyPoint[] = useMemo(() => {
    if (deferredScope !== 'month') return [];
    return stats.periodPoints.map((p, idx) => ({
      day: idx + 1,
      date: p.fullLabel,
      amount: p.amount,
    }));
  }, [deferredScope, stats.periodPoints]);

  const foodSummary = useMemo(
    () =>
      deferredType === 'expense'
        ? computeFoodSummary(transactions, {
            scope: deferredScope,
            selectedMonth,
            selectedYear,
            customFoodRules,
          })
        : null,
    [transactions, deferredType, deferredScope, selectedMonth, selectedYear, customFoodRules]
  );

  // 合并内置食物品类 + 用户创建过的自定义食物品类，方便复用
  const foodVarietyOptions = useMemo(() => {
    const map = new Map(BUILT_IN_FOOD_VARIETIES.map((v) => [v.id, v]));
    for (const rule of customFoodRules) {
      if (!map.has(rule.varietyId)) {
        map.set(rule.varietyId, {
          id: rule.varietyId,
          label: rule.varietyLabel,
          emoji: rule.emoji || '🍽️',
        });
      }
    }
    return Array.from(map.values());
  }, [customFoodRules]);

  const handleSubmitFoodRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddFoodRule) return;
    const kw = foodRuleKeyword.trim();
    if (!kw) return;
    if (foodRuleVarietyId === '__custom__') {
      const label = customFoodLabel.trim();
      if (!label) return;
      onAddFoodRule(kw, `custom_food_${Date.now()}`, label, customFoodEmoji || '🍽️');
      setCustomFoodLabel('');
    } else {
      const target = foodVarietyOptions.find((v) => v.id === foodRuleVarietyId);
      if (!target) return;
      onAddFoodRule(kw, target.id, target.label, target.emoji);
    }
    setFoodRuleKeyword('');
  };

  const quickPrefillFoodRule = (tx: Transaction) => {
    const raw = (tx.product || tx.merchant || tx.title || '').trim();
    const firstPart = raw.split(/[·+/\s]/).find((s) => s.trim().length >= 2) || raw;
    setFoodRuleKeyword(firstPart.slice(0, 18));
    setShowFoodRulesPanel(true);
  };

  const activeFoodBucket = useMemo(
    () => foodSummary?.varieties.find((v) => v.id === selectedFoodId) || null,
    [foodSummary, selectedFoodId]
  );

  const selectedRankingItem = stats.categoryRanking.find(
    (c) => c.categoryId === selectedCatId
  );

  const budgetPercent =
    monthlyBudget > 0 ? Math.min(100, (stats.totalAmount / monthlyBudget) * 100) : 0;
  const isOverBudget = monthlyBudget > 0 && stats.totalAmount > monthlyBudget;

  const shiftYear = (delta: number) => {
    const n = Number(selectedYear);
    if (!Number.isFinite(n)) return;
    setSelectedYear(String(n + delta));
  };

  return (
    <div className="flex flex-col gap-3 pb-6">
      {/* 顶栏切换：支出/收入 + 按月/按年/全部 */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex bg-white dark:bg-[#131620] p-1 rounded-2xl border border-slate-200/70 dark:border-white/[0.07]">
          {(['expense', 'income'] as TransactionType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setType(t);
                setSelectedCatId(null);
              }}
              className={`px-3 py-1 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                type === t
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {t === 'expense' ? '消费统计' : '收入统计'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex bg-white dark:bg-[#131620] p-1 rounded-2xl border border-slate-200/70 dark:border-white/[0.07]">
            {(
              [
                ['month', '按月'],
                ['year', '按年'],
                ['all', '全部'],
              ] as [StatsScope, string][]
            ).map(([s, label]) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`px-2.5 py-1 text-xs font-medium rounded-xl transition-all cursor-pointer ${
                  scope === s
                    ? 'bg-slate-100 dark:bg-white/[0.12] text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {onTogglePrivacy && (
            <button
              type="button"
              onClick={onTogglePrivacy}
              className="w-8 h-8 rounded-2xl bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label={privacyHidden ? '显示金额' : '隐藏金额'}
              title={privacyHidden ? '显示金额' : '隐藏金额'}
            >
              {privacyHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* 按月：月份切换条 */}
      {scope === 'month' && (
        <div className="flex items-center justify-between bg-white dark:bg-[#131620] rounded-2xl px-3 py-2 border border-slate-200/70 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => onChangeMonth(shiftMonth(selectedMonth, -1))}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
            {formatMonthLabel(selectedMonth)}
          </span>
          <button
            type="button"
            onClick={() => onChangeMonth(shiftMonth(selectedMonth, 1))}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 按年：年份切换条 + 已有年份快捷胶囊 */}
      {scope === 'year' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between bg-white dark:bg-[#131620] rounded-2xl px-3 py-2 border border-slate-200/70 dark:border-white/[0.07]">
            <button
              type="button"
              onClick={() => shiftYear(-1)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5">
              <CalendarRange className="w-4 h-4 text-indigo-500" />
              <span className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                {selectedYear}年 · 年度账单
              </span>
            </div>
            <button
              type="button"
              onClick={() => shiftYear(1)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.07] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {stats.availableYears.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {stats.availableYears.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setSelectedYear(yr)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold tabular-nums shrink-0 cursor-pointer transition-colors ${
                    yr === selectedYear
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                      : 'bg-white dark:bg-[#131620] text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.07]'
                  }`}
                >
                  {yr}年
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 按年 / 全部：年度收支总览卡 */}
      {(scope === 'year' || scope === 'all') && (
        <div className="bg-slate-900 dark:bg-[#171C2A] text-white rounded-[24px] p-4 shadow-sm border border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] text-slate-400">
                {scope === 'year' ? `${selectedYear}年` : '历史累计'}
                {type === 'expense' ? '总支出' : '总收入'}
              </div>
              <div className="text-2xl font-bold tabular-nums tracking-tight mt-0.5">
                {privacyHidden ? '¥••••' : `¥${formatCompactNumber(stats.totalAmount)}`}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-400">
                {scope === 'year' ? '年度净结余' : '累计净结余'}
              </div>
              <div
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  stats.netBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {privacyHidden
                  ? '¥••••'
                  : `${stats.netBalance >= 0 ? '+' : '-'}¥${formatCompactNumber(Math.abs(stats.netBalance))}`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-white/[0.08]">
            <div>
              <div className="text-[10px] text-slate-400">
                {type === 'expense' ? '同期收入' : '同期支出'}
              </div>
              <div className="text-xs font-semibold tabular-nums mt-0.5 text-slate-100">
                {privacyHidden ? '¥••••' : `¥${formatCompactNumber(stats.counterpartAmount)}`}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">
                月均{type === 'expense' ? '消费' : '收入'}
                {stats.activeMonthsCount > 0 ? `(${stats.activeMonthsCount}月)` : ''}
              </div>
              <div className="text-xs font-semibold tabular-nums mt-0.5 text-slate-100">
                {privacyHidden ? '¥••••' : `¥${formatCompactNumber(stats.monthlyAverage)}`}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">
                {scope === 'year' ? '峰值月份' : '峰值年份'}
              </div>
              <div className="text-xs font-semibold tabular-nums mt-0.5 text-amber-300 truncate">
                {stats.peakPeriod
                  ? `${stats.peakPeriod.label} ${privacyHidden ? '¥••' : `¥${formatCompactNumber(stats.peakPeriod.amount)}`}`
                  : '暂无'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 按月：月度预算卡片 */}
      {scope === 'month' && type === 'expense' && (
        <div className="bg-white dark:bg-[#131620] rounded-[22px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              月度预算监控
            </span>
            {editingBudget ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  className="w-24 bg-slate-100 dark:bg-white/[0.08] rounded-lg px-2 py-0.5 text-xs font-semibold tabular-nums text-right focus:outline-none"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => {
                    onChangeBudget(Number.parseFloat(budgetDraft) || 0);
                    setEditingBudget(false);
                  }}
                  className="w-6 h-6 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 flex items-center justify-center cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setBudgetDraft(String(monthlyBudget));
                  setEditingBudget(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <span>预算 {privacyHidden ? '¥••••' : `¥${monthlyBudget.toLocaleString('zh-CN')}`}</span>
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="h-2 rounded-full bg-slate-100 dark:bg-white/[0.07] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isOverBudget
                  ? 'bg-red-500'
                  : budgetPercent > 80
                  ? 'bg-amber-500'
                  : 'bg-slate-900 dark:bg-white'
              }`}
              style={{ width: `${budgetPercent}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px] mt-1.5 tabular-nums">
            <span
              className={
                isOverBudget
                  ? 'text-red-500 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              {privacyHidden
                ? isOverBudget
                  ? '已超支 ¥••••'
                  : '剩余 ¥••••'
                : isOverBudget
                ? `已超支 ¥${formatCompactNumber(stats.totalAmount - monthlyBudget)}`
                : `剩余 ¥${formatCompactNumber(Math.max(0, monthlyBudget - stats.totalAmount))}`}
            </span>
            <span className="text-slate-400">{budgetPercent.toFixed(0)}%</span>
          </div>
        </div>
      )}

      {/* 按年：全年 12 个月收支趋势柱状图（点击柱条可一键进入该月） */}
      {scope === 'year' && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-indigo-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {selectedRankingItem
                  ? `${selectedYear}年「${selectedRankingItem.name}」月度走势`
                  : `${selectedYear}年 12 个月${type === 'expense' ? '消费' : '收入'}趋势`}
              </h3>
            </div>
          </div>
          <PeriodBarChart
            points={stats.periodPoints}
            accentColor={selectedRankingItem?.color || (type === 'expense' ? '#6366F1' : '#10B981')}
            subtitle="1月 – 12月对比"
            drilldownLabel={() => '看该月'}
            onDrilldown={(pt) => {
              onChangeMonth(pt.key);
              setScope('month');
            }}
          />
        </div>
      )}

      {/* 全部：历年对比柱状图（跨多年数据时自动展示） */}
      {scope === 'all' && stats.periodPoints.length >= 2 && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-indigo-500" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {selectedRankingItem
                  ? `历年「${selectedRankingItem.name}」对比`
                  : `历年${type === 'expense' ? '消费' : '收入'}对比`}
              </h3>
            </div>
          </div>
          <PeriodBarChart
            points={stats.periodPoints}
            accentColor={selectedRankingItem?.color || (type === 'expense' ? '#6366F1' : '#10B981')}
            subtitle="按年度汇总"
            drilldownLabel={() => '看该年'}
            onDrilldown={(pt) => {
              setSelectedYear(pt.key);
              setScope('year');
            }}
          />
        </div>
      )}

      {/* 分类环形占比卡片 */}
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {scope === 'year'
              ? `${selectedYear}年消费类别构成`
              : scope === 'all'
              ? '历史消费类别构成'
              : '消费类别构成'}
          </h3>
          <span className="text-[11px] text-slate-400">
            共 {stats.txCount.toLocaleString('zh-CN')} 笔 · 点击分类查看
          </span>
        </div>

        {stats.categoryRanking.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            该时间段暂无{type === 'expense' ? '支出' : '收入'}记录
          </div>
        ) : (
          <>
            <div className="py-2">
              <DonutChart
                slices={donutSlices}
                total={stats.totalAmount}
                centerLabel={
                  scope === 'year'
                    ? `${selectedYear}年${type === 'expense' ? '支出' : '收入'}`
                    : type === 'expense'
                    ? '总支出'
                    : '总收入'
                }
                selectedId={selectedCatId}
                privacyHidden={privacyHidden}
                onSelect={setSelectedCatId}
              />
            </div>

            {/* 渠道对比条（极简紧致卡片 + 占比徽标） */}
            <div className="grid grid-cols-2 gap-2 my-3 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              {[
                { label: '微信支付', val: stats.sourceBreakdown.wechat, dot: 'bg-emerald-500' },
                { label: '支付宝', val: stats.sourceBreakdown.alipay, dot: 'bg-blue-500' },
                { label: '银行卡', val: stats.sourceBreakdown.bank, dot: 'bg-amber-500' },
                { label: '手动记账', val: stats.sourceBreakdown.manual, dot: 'bg-slate-400' },
              ].map((src) => {
                const pct =
                  stats.totalAmount > 0 ? Math.round((src.val / stats.totalAmount) * 100) : 0;
                return (
                  <div
                    key={src.label}
                    className="rounded-xl bg-slate-50/90 dark:bg-white/[0.03] border border-slate-200/40 dark:border-white/[0.04] px-2.5 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${src.dot}`} />
                        <span className="truncate">{src.label}</span>
                      </div>
                      <div className="text-xs font-bold tabular-nums text-slate-800 dark:text-slate-100 mt-0.5">
                        {privacyHidden ? '¥••••' : `¥${formatCompactNumber(src.val)}`}
                      </div>
                    </div>
                    {src.val > 0 && (
                      <span className="text-[10px] font-semibold tabular-nums text-slate-400 shrink-0">
                        {pct}%
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* 分类排行榜 */}
            <div className="space-y-2.5 mt-3">
              {stats.categoryRanking.map((item) => {
                const isSelected = selectedCatId === item.categoryId;
                return (
                  <div
                    key={item.categoryId}
                    className={`rounded-2xl transition-colors ${
                      isSelected ? 'bg-slate-50 dark:bg-white/[0.05] p-2.5 -mx-2.5' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCatId(isSelected ? null : item.categoryId)}
                      className="w-full flex items-center gap-3 text-left cursor-pointer"
                    >
                      <CategoryIcon
                        icon={item.icon}
                        color={item.color}
                        size="sm"
                        active={isSelected}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {item.name}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {item.percent.toFixed(1)}% · {item.count}笔
                            </span>
                          </div>
                          <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                            {privacyHidden ? '¥••••' : `¥${formatCompactNumber(item.amount)}`}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(3, item.percent)}%`,
                              backgroundColor: item.color,
                            }}
                          />
                        </div>
                      </div>
                    </button>

                    {/* 展开该分类下的 Top 5 最大额消费（有界保留，大数据量零内存膨胀） */}
                    {isSelected && (
                      <div className="mt-2.5 pt-2.5 border-t border-slate-200/60 dark:border-white/[0.06] space-y-1.5">
                        <div className="text-[10px] text-slate-400 px-1">
                          金额 Top {item.topItems.length} 代表性明细
                        </div>
                        {item.topItems.map((tx) => (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => onSelectTransaction(tx)}
                            className="w-full flex items-center justify-between text-xs py-1 px-1.5 rounded-lg hover:bg-white dark:hover:bg-white/[0.04] cursor-pointer"
                          >
                            <div className="min-w-0 text-left">
                              <div className="font-medium text-slate-700 dark:text-slate-200 truncate">
                                {tx.title}
                              </div>
                              <div className="text-[10px] text-slate-400 tabular-nums">
                                {tx.date} {tx.time}
                              </div>
                            </div>
                            <span className="font-semibold tabular-nums text-slate-900 dark:text-white ml-2">
                              {privacyHidden ? '¥••••' : `¥${formatCompactNumber(tx.amount)}`}
                            </span>
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => onJumpToCategory(item.categoryId)}
                          className="w-full pt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-300 flex items-center justify-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <span>在账单页查看「{item.name}」明细</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 饮食足迹：吃了哪些食物种类及次数总结 */}
      {type === 'expense' && foodSummary && foodSummary.totalMeals > 0 && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>饮食足迹 · 吃了什么</span>
                {foodSummary.learnedCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 text-[10px] font-semibold">
                    <Sparkles className="w-2.5 h-2.5" />
                    自学习 {foodSummary.learnedCount} 笔
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                共 {foodSummary.totalMeals} 顿/笔 · 合计{' '}
                {privacyHidden ? '¥••••' : `¥${formatCompactNumber(foodSummary.totalAmount)}`}
                {foodSummary.favorite && foodSummary.favorite.id !== 'other_food'
                  ? ` · 最常吃 ${foodSummary.favorite.emoji}${foodSummary.favorite.label} (${foodSummary.favorite.count}次)`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onAddFoodRule && (
                <button
                  type="button"
                  onClick={() => setShowFoodRulesPanel((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                    showFoodRulesPanel
                      ? 'bg-orange-500 text-white'
                      : 'bg-orange-500/12 text-orange-700 dark:text-orange-300 hover:bg-orange-500/20'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  <span>规则{customFoodRules.length > 0 ? `(${customFoodRules.length})` : ''}</span>
                </button>
              )}
              {foodSummary.varieties.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllFoods((v) => !v)}
                  className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 shrink-0 cursor-pointer"
                >
                  {showAllFoods ? '收起' : `全部 (${foodSummary.varieties.length})`}
                </button>
              )}
            </div>
          </div>

          {/* 自定义食物关键词规则面板（可折叠） */}
          {showFoodRulesPanel && onAddFoodRule && (
            <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-orange-500/20 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  教轻账认识你的食物（最高优先级）
                </span>
                <button
                  type="button"
                  onClick={() => setShowFoodRulesPanel(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  收起
                </button>
              </div>
              <form onSubmit={handleSubmitFoodRule} className="space-y-2">
                <input
                  type="text"
                  value={foodRuleKeyword}
                  onChange={(e) => setFoodRuleKeyword(e.target.value)}
                  placeholder="关键词，多个用 | 分隔（如：元气堡|鸡肉卷|肯德基）"
                  className="w-full bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-orange-400"
                />
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 shrink-0">归为食物</span>
                  <select
                    value={foodRuleVarietyId}
                    onChange={(e) => setFoodRuleVarietyId(e.target.value)}
                    className="flex-1 bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    {foodVarietyOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.emoji} {opt.label}
                      </option>
                    ))}
                    <option value="__custom__">✨ 自定义新食物种类...</option>
                  </select>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    保存
                  </button>
                </div>

                {foodRuleVarietyId === '__custom__' && (
                  <div className="space-y-1.5 pt-1">
                    <input
                      type="text"
                      value={customFoodLabel}
                      onChange={(e) => setCustomFoodLabel(e.target.value)}
                      placeholder="输入新食物品类名称（如：关东煮、轻食沙拉、夜宵）"
                      className="w-full bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-1">
                      {FOOD_RULE_EMOJI_CHOICES.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => setCustomFoodEmoji(em)}
                          className={`w-7 h-7 rounded-lg text-sm flex items-center justify-center cursor-pointer ${
                            customFoodEmoji === em
                              ? 'bg-orange-500/20 ring-1 ring-orange-500'
                              : 'bg-white dark:bg-[#131620]'
                          }`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </form>

              {customFoodRules.length > 0 && (
                <div className="pt-2 border-t border-slate-200/60 dark:border-white/[0.06] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>已添加 {customFoodRules.length} 条食物规则</span>
                    {customFoodRules.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setShowAllFoodRules((v) => !v)}
                        className="text-orange-600 dark:text-orange-400 font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <span>{showAllFoodRules ? '收起' : `展开全部 (${customFoodRules.length})`}</span>
                        {showAllFoodRules ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-slate-200/50 dark:divide-white/[0.05]">
                    {(showAllFoodRules ? customFoodRules : customFoodRules.slice(0, 4)).map(
                      (rule) => (
                        <div
                          key={rule.id}
                          className="py-1.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            {onToggleFoodRule && (
                              <button
                                type="button"
                                onClick={() => onToggleFoodRule(rule.id)}
                                className={`w-7 h-4 rounded-full transition-colors relative shrink-0 cursor-pointer ${
                                  rule.enabled
                                    ? 'bg-emerald-500'
                                    : 'bg-slate-300 dark:bg-slate-600'
                                }`}
                                aria-label={rule.enabled ? '停用食物规则' : '启用食物规则'}
                              >
                                <span
                                  className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                                    rule.enabled ? 'left-3.5' : 'left-0.5'
                                  }`}
                                />
                              </button>
                            )}
                            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                              {rule.keyword}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-orange-500/12 text-orange-700 dark:text-orange-300 shrink-0">
                              {rule.emoji} {rule.varietyLabel}
                            </span>
                          </div>
                          {onDeleteFoodRule && (
                            <button
                              type="button"
                              onClick={() => onDeleteFoodRule(rule.id)}
                              className="p-1 text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                              aria-label="删除食物规则"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {(showAllFoods ? foodSummary.varieties : foodSummary.varieties.slice(0, 6)).map(
              (item) => {
                const isSelected = selectedFoodId === item.id;
                const maxCount = foodSummary.varieties[0]?.count || 1;
                const widthPct = Math.max(12, Math.round((item.count / maxCount) * 100));
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedFoodId(isSelected ? null : item.id)}
                    className={`rounded-2xl p-2.5 text-left transition-all border cursor-pointer ${
                      isSelected
                        ? 'bg-orange-500/10 dark:bg-orange-500/15 border-orange-500/35'
                        : 'bg-slate-50/90 dark:bg-white/[0.03] border-slate-200/50 dark:border-white/[0.05] hover:border-slate-300 dark:hover:border-white/[0.12]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {item.emoji} {item.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-full bg-orange-500/15 text-orange-700 dark:text-orange-300 text-[10px] font-bold tabular-nums shrink-0">
                        {item.count} 次
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-400 tabular-nums">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200/70 dark:bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-orange-500 transition-all duration-300"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="shrink-0 font-medium">
                        {privacyHidden ? '¥••' : `¥${formatCompactNumber(item.totalAmount)}`}
                      </span>
                    </div>
                  </button>
                );
              }
            )}
          </div>

          {/* 展开某类食物的明细记录 */}
          {activeFoodBucket && (
            <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06] space-y-1">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1">
                {activeFoodBucket.emoji} {activeFoodBucket.label} · 共吃了 {activeFoodBucket.count} 次（最近 {activeFoodBucket.items.length} 笔）
              </div>
              {activeFoodBucket.items.map((tx) => (
                <div
                  key={tx.id}
                  className="w-full flex items-center justify-between gap-1.5 text-xs py-1.5 px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    onClick={() => onSelectTransaction(tx)}
                    className="min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <div className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      {tx.title}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      {tx.date} {tx.time}
                    </div>
                  </button>
                  {activeFoodBucket.id === 'other_food' && onAddFoodRule && (
                    <button
                      type="button"
                      onClick={() => quickPrefillFoodRule(tx)}
                      className="px-2 py-0.5 rounded-lg bg-orange-500/12 text-orange-700 dark:text-orange-300 text-[10px] font-semibold shrink-0 cursor-pointer"
                    >
                      设规则
                    </button>
                  )}
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white ml-1 shrink-0">
                    {privacyHidden ? '¥••••' : `¥${formatCompactNumber(tx.amount)}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 按月：每日消费趋势图 */}
      {scope === 'month' && dailyPoints.length > 0 && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {selectedRankingItem
                ? `「${selectedRankingItem.name}」每日分布`
                : '每日消费趋势'}
            </h3>
          </div>
          <DailyBarChart
            points={dailyPoints}
            accentColor={selectedRankingItem?.color || '#3B82F6'}
          />
        </div>
      )}
    </div>
  );
};
