import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronUp, Delete, FileText, Search, X } from 'lucide-react';
import { BillSource, Category, Transaction, TransactionType } from '../types/ledger';
import { getCurrentTimeString, getTodayDateString } from '../utils/format';
import { triggerHaptic } from '../utils/nativeBridge';
import { CategoryIcon } from './CategoryIcon';

interface QuickAddSheetProps {
  open: boolean;
  categories: Category[];
  transactions?: Transaction[];
  defaultSource?: BillSource;
  defaultAccountId?: string;
  defaultBankName?: string;
  onClose: () => void;
  onSave: (tx: Omit<Transaction, 'id'>) => void;
}

function evaluateExpression(expr: string): number {
  const sanitized = expr.replace(/[^0-9.+-]/g, '');
  if (!sanitized) return 0;

  // 按加减号拆项计算
  const tokens = sanitized.match(/[+-]?[^+-]+/g);
  if (!tokens) return 0;

  let total = 0;
  for (const token of tokens) {
    const val = Number.parseFloat(token);
    if (Number.isFinite(val)) {
      total += val;
    }
  }
  return Math.round(Math.max(0, total) * 100) / 100;
}

export const QuickAddSheet: React.FC<QuickAddSheetProps> = ({
  open,
  categories,
  transactions = [],
  defaultSource,
  defaultAccountId,
  defaultBankName,
  onClose,
  onSave,
}) => {
  const [type, setType] = useState<TransactionType>('expense');
  const [selectedCatId, setSelectedCatId] = useState<string>('food');
  const [expression, setExpression] = useState<string>('0');
  const [note, setNote] = useState<string>('');
  const [date, setDate] = useState<string>(() => getTodayDateString());
  const [source, setSource] = useState<BillSource>(defaultSource || 'manual');
  const [showAllCats, setShowAllCats] = useState(false);
  const [catQuery, setCatQuery] = useState('');

  useEffect(() => {
    if (open) {
      setSource(defaultSource || 'manual');
    }
  }, [open, defaultSource]);

  // 按历史使用频次置顶常用分类，减少 30+ 分类翻找成本
  const typedCategories = useMemo(() => {
    const freq = new Map<string, number>();
    for (let i = 0; i < transactions.length; i++) {
      const tx = transactions[i];
      if (tx.type === type) {
        freq.set(tx.categoryId, (freq.get(tx.categoryId) || 0) + 1);
      }
    }
    const list = categories.filter((c) => c.type === type);
    return list
      .map((cat, idx) => ({ cat, idx, count: freq.get(cat.id) || 0 }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .map((item) => item.cat);
  }, [categories, transactions, type]);

  const activeCategory =
    typedCategories.find((c) => c.id === selectedCatId) || typedCategories[0];

  const visibleCategories = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    if (q) {
      return typedCategories.filter((c) => c.name.toLowerCase().includes(q));
    }
    if (showAllCats || typedCategories.length <= 10) return typedCategories;
    const top10 = typedCategories.slice(0, 10);
    if (activeCategory && !top10.some((c) => c.id === activeCategory.id)) {
      return [activeCategory, ...top10.slice(0, 9)];
    }
    return top10;
  }, [typedCategories, catQuery, showAllCats, activeCategory]);

  const hasOperator = /[+-]/.test(expression.slice(1));

  if (!open) return null;

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    setShowAllCats(false);
    setCatQuery('');
    const firstCat = categories.find((c) => c.type === nextType);
    if (firstCat) setSelectedCatId(firstCat.id);
  };

  const handleKeyPress = (key: string) => {
    triggerHaptic('light');
    if (key === 'BACK') {
      setExpression((prev) => (prev.length <= 1 ? '0' : prev.slice(0, -1)));
      return;
    }

    if (key === '+' || key === '-') {
      setExpression((prev) => {
        if (prev === '0') return '0';
        if (/[+-]$/.test(prev)) return prev.slice(0, -1) + key;
        return prev + key;
      });
      return;
    }

    if (key === '.') {
      setExpression((prev) => {
        const lastPart = prev.split(/[+-]/).pop() || '';
        if (lastPart.includes('.')) return prev;
        if (/[+-]$/.test(prev)) return prev + '0.';
        return prev + '.';
      });
      return;
    }

    // 数字键
    setExpression((prev) => {
      if (prev === '0') return key;
      const lastPart = prev.split(/[+-]/).pop() || '';
      const decimalIdx = lastPart.indexOf('.');
      if (decimalIdx !== -1 && lastPart.length - decimalIdx > 2) return prev;
      if (prev.length >= 16) return prev;
      return prev + key;
    });
  };

  const handleSubmit = () => {
    const computed = evaluateExpression(expression);
    if (hasOperator) {
      setExpression(computed > 0 ? String(computed) : '0');
      return;
    }
    if (computed <= 0 || !activeCategory) return;

    const time = getCurrentTimeString();
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    const timestamp = new Date(y, m - 1, d, hh, mm).getTime();

    onSave({
      type,
      amount: computed,
      categoryId: activeCategory.id,
      title: note.trim() || activeCategory.name,
      note: note.trim() || undefined,
      date,
      time,
      timestamp,
      source,
      accountId:
        defaultAccountId && (!defaultSource || source === defaultSource)
          ? defaultAccountId
          : undefined,
      bankName: source === 'bank' ? defaultBankName : undefined,
      matchReason: 'manual',
    });

    // 重置状态并关闭
    triggerHaptic('success');
    setExpression('0');
    setNote('');
    setDate(getTodayDateString());
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] animate-fade-in">
      <div className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl overflow-hidden animate-sheet-up flex flex-col max-h-[92dvh]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2.5 border-b border-slate-100 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="inline-flex bg-slate-100 dark:bg-white/[0.07] p-0.5 rounded-xl">
            {(['expense', 'income'] as TransactionType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => handleTypeChange(t)}
                className={`px-4 py-1 text-xs font-semibold rounded-[10px] transition-all cursor-pointer ${
                  type === t
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {t === 'expense' ? '支出' : '收入'}
              </button>
            ))}
          </div>

          <div className="w-8" />
        </div>

        {/* 分类选择网格（常用置顶 + 折叠展开 + 快捷搜索） */}
        <div className="px-4 pt-2.5 pb-2 overflow-y-auto no-scrollbar max-h-[235px]">
          {typedCategories.length > 10 && (
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 flex-1 bg-slate-100/90 dark:bg-white/[0.06] rounded-xl px-2.5 py-1">
                <Search className="w-3 h-3 text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={catQuery}
                  onChange={(e) => setCatQuery(e.target.value)}
                  placeholder="快速找分类（如：游戏、话费）"
                  className="w-full bg-transparent text-[11px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                />
                {catQuery && (
                  <button
                    type="button"
                    onClick={() => setCatQuery('')}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              {!catQuery && (
                <button
                  type="button"
                  onClick={() => setShowAllCats((v) => !v)}
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 shrink-0 cursor-pointer"
                >
                  <span>{showAllCats ? '收起' : `全部(${typedCategories.length})`}</span>
                  {showAllCats ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-5 gap-y-2.5 gap-x-2">
            {visibleCategories.map((cat) => {
              const isSelected = activeCategory?.id === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCatId(cat.id)}
                  className="flex flex-col items-center gap-1 group cursor-pointer"
                >
                  <CategoryIcon
                    icon={cat.icon}
                    color={cat.color}
                    size="sm"
                    active={isSelected}
                    className={isSelected ? 'scale-105 shadow-sm' : 'group-active:scale-95'}
                  />
                  <span
                    className={`text-[11px] truncate max-w-full ${
                      isSelected
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {cat.name}
                  </span>
                </button>
              );
            })}
          </div>
          {visibleCategories.length === 0 && (
            <div className="py-4 text-center text-[11px] text-slate-400">
              未找到匹配「{catQuery}」的分类
            </div>
          )}
        </div>

        {/* 金额与备注输入区 */}
        <div className="px-4 pt-2.5 pb-2 bg-slate-50 dark:bg-[#0D1017] border-t border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              {activeCategory && (
                <CategoryIcon
                  icon={activeCategory.icon}
                  color={activeCategory.color}
                  size="sm"
                />
              )}
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                {activeCategory?.name}
              </span>
            </div>
            <div className="text-right font-bold text-2xl tracking-tight tabular-nums text-slate-900 dark:text-white">
              <span className="text-base font-semibold mr-0.5 text-slate-400">¥</span>
              {expression}
            </div>
          </div>

          <div className="flex items-center gap-2 mb-1">
            <div className="flex items-center gap-1.5 flex-1 bg-white dark:bg-[#171B26] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="添加备注（如：瑞幸拿铁、优衣库外套）"
                className="w-full bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-1 bg-white dark:bg-[#171B26] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="bg-transparent text-[11px] focus:outline-none w-[86px] tabular-nums"
              />
            </label>
          </div>

          {/* 支付渠道快捷标签 */}
          <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-slate-400 mr-0.5 shrink-0">渠道</span>
            {(
              [
                ['manual', '手动'],
                ['wechat', '微信'],
                ['alipay', '支付宝'],
                ['bank', '银行卡'],
              ] as [BillSource, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSource(key)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                  source === key
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-white dark:bg-[#171B26] text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.06]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 内置计算器数字键盘 */}
        <div className="grid grid-cols-4 gap-1.5 p-2.5 bg-slate-100/90 dark:bg-[#0B0E14] safe-pb">
          {['7', '8', '9'].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleKeyPress(k)}
              className="h-11 rounded-xl bg-white dark:bg-[#171B26] text-slate-900 dark:text-white text-lg font-semibold tabular-nums shadow-2xs active:scale-95 transition-transform cursor-pointer"
            >
              {k}
            </button>
          ))}
          <button
            type="button"
            onClick={() => handleKeyPress('BACK')}
            className="h-11 rounded-xl bg-white dark:bg-[#171B26] text-slate-600 dark:text-slate-300 flex items-center justify-center shadow-2xs active:scale-95 transition-transform cursor-pointer"
          >
            <Delete className="w-5 h-5" />
          </button>

          {['4', '5', '6', '+'].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleKeyPress(k)}
              className={`h-11 rounded-xl text-lg font-semibold tabular-nums shadow-2xs active:scale-95 transition-transform cursor-pointer ${
                k === '+'
                  ? 'bg-slate-200/80 dark:bg-white/[0.08] text-slate-800 dark:text-slate-100'
                  : 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-white'
              }`}
            >
              {k}
            </button>
          ))}

          {['1', '2', '3', '-'].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleKeyPress(k)}
              className={`h-11 rounded-xl text-lg font-semibold tabular-nums shadow-2xs active:scale-95 transition-transform cursor-pointer ${
                k === '-'
                  ? 'bg-slate-200/80 dark:bg-white/[0.08] text-slate-800 dark:text-slate-100'
                  : 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-white'
              }`}
            >
              {k}
            </button>
          ))}

          <button
            type="button"
            onClick={() => handleKeyPress('.')}
            className="h-11 rounded-xl bg-white dark:bg-[#171B26] text-slate-900 dark:text-white text-xl font-bold shadow-2xs active:scale-95 transition-transform cursor-pointer"
          >
            .
          </button>
          <button
            type="button"
            onClick={() => handleKeyPress('0')}
            className="h-11 rounded-xl bg-white dark:bg-[#171B26] text-slate-900 dark:text-white text-lg font-semibold tabular-nums shadow-2xs active:scale-95 transition-transform cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="col-span-2 h-11 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-transform cursor-pointer"
          >
            {hasOperator ? (
              <span>= 计算</span>
            ) : (
              <>
                <Check className="w-4 h-4" strokeWidth={2.5} />
                <span>保存记账</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
