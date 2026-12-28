import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Check, ChevronDown, ChevronUp, Loader2, Search, Sparkles, Trash2, X } from 'lucide-react';
import { Category, Transaction, TransactionType, WalletAccount } from '../types/ledger';
import {
  extractSuggestedKeyword,
  getMatchReasonLabel,
  matchTransactionByRuleKeyword,
} from '../utils/categorizer';
import { getSourceLabel } from '../utils/format';
import { isPendingReviewBill, isUnclearBill } from '../utils/orderMatcher';
import {
  getAccountDefaultSource,
  getWalletTheme,
  matchTransactionToAccount,
} from '../utils/walletEngine';
import { CategoryIcon } from './CategoryIcon';

interface TransactionDetailSheetProps {
  transaction: Transaction | null;
  allTransactions: Transaction[];
  categories: Category[];
  walletAccounts?: WalletAccount[];
  onClose: () => void;
  onUpdate: (
    id: string,
    patch: Partial<Transaction>,
    rememberRule?: { keyword: string; categoryId: string; type: TransactionType }
  ) => void;
  onDelete: (id: string) => void;
  onOpenOrderEnrich?: (focusTxId: string) => void;
  onAIClassifySingle?: (tx: Transaction) => Promise<void>;
  aiClassifying?: boolean;
}

export const TransactionDetailSheet: React.FC<TransactionDetailSheetProps> = ({
  transaction,
  allTransactions,
  categories,
  walletAccounts = [],
  onClose,
  onUpdate,
  onDelete,
  onOpenOrderEnrich,
  onAIClassifySingle,
  aiClassifying = false,
}) => {
  const sortedAccounts = useMemo(
    () => [...walletAccounts].sort((a, b) => a.order - b.order),
    [walletAccounts]
  );
  const [type, setType] = useState<TransactionType>('expense');
  const [categoryId, setCategoryId] = useState<string>('food');
  const [amount, setAmount] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [date, setDate] = useState<string>('');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [rememberRule, setRememberRule] = useState<boolean>(false);
  const [ruleKeyword, setRuleKeyword] = useState<string>('');
  const [isRefunded, setIsRefunded] = useState<boolean>(false);
  const [originalAmount, setOriginalAmount] = useState<number | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [showAllCats, setShowAllCats] = useState<boolean>(false);
  const [catQuery, setCatQuery] = useState<string>('');

  useEffect(() => {
    if (!transaction) return;
    setType(transaction.type);
    setCategoryId(transaction.categoryId);
    setAmount(String(transaction.amount));
    setTitle(transaction.title);
    setNote(transaction.note || '');
    setDate(transaction.date);
    const matchedAcc = matchTransactionToAccount(transaction, sortedAccounts);
    setSelectedAccountId(transaction.accountId || matchedAcc?.id || '');
    setRememberRule(false);
    setRuleKeyword(extractSuggestedKeyword(transaction));
    setIsRefunded(Boolean(transaction.isRefunded));
    setOriginalAmount(transaction.originalAmount);
    setConfirmDelete(false);
    setShowAllCats(false);
    setCatQuery('');
  }, [transaction]);

  // 按历史使用频次排序，常用分类置顶，并确保当前分类始终可见
  const typedCategories = useMemo(() => {
    const freq = new Map<string, number>();
    for (let i = 0; i < allTransactions.length; i++) {
      const tx = allTransactions[i];
      if (tx.type === type) {
        freq.set(tx.categoryId, (freq.get(tx.categoryId) || 0) + 1);
      }
    }
    return categories
      .filter((c) => c.type === type)
      .map((cat, idx) => ({ cat, idx, count: freq.get(cat.id) || 0 }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .map((item) => item.cat);
  }, [categories, allTransactions, type]);

  const visibleCategories = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    if (q) {
      return typedCategories.filter((c) => c.name.toLowerCase().includes(q));
    }
    if (showAllCats || typedCategories.length <= 10) return typedCategories;
    const top10 = typedCategories.slice(0, 10);
    const current = typedCategories.find((c) => c.id === categoryId);
    if (current && !top10.some((c) => c.id === current.id)) {
      return [current, ...top10.slice(0, 9)];
    }
    return top10;
  }, [typedCategories, catQuery, showAllCats, categoryId]);

  // 实时计算同一关键词还会同步归类多少笔现有账单
  const matchingSiblingCount = useMemo(() => {
    if (!transaction || !ruleKeyword.trim()) return 0;
    let count = 0;
    for (const tx of allTransactions) {
      if (tx.id === transaction.id || tx.type !== type || tx.isRefunded) continue;
      const isManualSpecific =
        tx.matchReason === 'manual' &&
        tx.categoryId !== 'other_expense' &&
        tx.categoryId !== 'other_income';
      if (isManualSpecific) continue;
      if (
        matchTransactionByRuleKeyword(tx, ruleKeyword) &&
        (tx.categoryId !== categoryId ||
          tx.matchReason === 'fallback' ||
          tx.matchReason === 'missing_detail' ||
          tx.needsDetail)
      ) {
        count++;
      }
    }
    return count;
  }, [allTransactions, transaction, ruleKeyword, type, categoryId]);

  if (!transaction) return null;

  const categoryChanged = categoryId !== transaction.categoryId || type !== transaction.type;
  const wasPending = isPendingReviewBill(transaction);
  const activeCat = typedCategories.find((c) => c.id === categoryId) || typedCategories[0];

  const handleToggleRefunded = (checked: boolean) => {
    setIsRefunded(checked);
    if (checked) {
      const currentVal = Math.round(Math.abs(Number.parseFloat(amount) || 0) * 100) / 100;
      if (currentVal > 0) {
        setOriginalAmount(currentVal);
      }
      setAmount('0');
    } else if (originalAmount && originalAmount > 0) {
      setAmount(String(originalAmount));
    }
  };

  const handleSave = () => {
    const rawParsed = Math.round(Math.abs(Number.parseFloat(amount) || 0) * 100) / 100;
    const parsedAmount = rawParsed > 0 ? rawParsed : transaction.amount;
    if (!isRefunded && parsedAmount < 0) return;

    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : transaction.date;
    const [y, m, d] = validDate.split('-').map(Number);
    const [hh, mm] = (transaction.time || '12:00').split(':').map(Number);
    const computedTs = new Date(y, m - 1, d, hh || 0, mm || 0).getTime();
    const timestamp = Number.isFinite(computedTs) ? computedTs : transaction.timestamp;

    const chosenAcc = sortedAccounts.find((a) => a.id === selectedAccountId);
    const prevMatchedAcc = matchTransactionToAccount(transaction, sortedAccounts);
    const accountChanged = Boolean(chosenAcc && chosenAcc.id !== prevMatchedAcc?.id);

    const patch: Partial<Transaction> = {
      type,
      amount: isRefunded ? 0 : parsedAmount,
      categoryId: activeCat?.id || categoryId,
      title: title.trim() || activeCat?.name || '账单消费',
      note: note.trim() || undefined,
      date: validDate,
      timestamp,
      ...(chosenAcc
        ? {
            accountId: chosenAcc.id,
            source: getAccountDefaultSource(chosenAcc.kind),
            bankName:
              chosenAcc.kind === 'bank' || chosenAcc.kind === 'credit'
                ? chosenAcc.bankName || chosenAcc.name
                : undefined,
            ...(accountChanged ? { walletSyncAt: Date.now() } : {}),
          }
        : {}),
      // 待确认账单一旦点击保存（即便用户确认它就是「其他」），一律标记为已手动确认并清除缺明细态
      matchReason: categoryChanged || wasPending ? 'manual' : transaction.matchReason,
      needsDetail: isRefunded || categoryChanged || wasPending ? false : transaction.needsDetail,
      isRefunded,
      originalAmount: isRefunded ? originalAmount ?? transaction.originalAmount : undefined,
      refundedAmount: isRefunded ? originalAmount ?? transaction.refundedAmount : undefined,
      refundNote: isRefunded ? transaction.refundNote || '手动标记已退款' : undefined,
    };

    const rulePayload =
      rememberRule && ruleKeyword.trim()
        ? {
            keyword: ruleKeyword.trim(),
            categoryId: activeCat?.id || categoryId,
            type,
          }
        : undefined;

    onUpdate(transaction.id, patch, rulePayload);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] animate-fade-in">
      <div className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl overflow-hidden animate-sheet-up flex flex-col max-h-[90dvh]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">账单详情与分类</h3>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                transaction.source === 'wechat'
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  : transaction.source === 'alipay'
                  ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                  : transaction.source === 'bank'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-100 dark:bg-white/[0.08] text-slate-500 dark:text-slate-300'
              }`}
            >
              {getSourceLabel(transaction.source, transaction.bankName)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto no-scrollbar">
          {/* 原始导入元数据卡片 */}
          {(transaction.merchant || transaction.product || transaction.rawCategory) && (
            <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3 text-xs space-y-1">
              <div className="flex items-center justify-between text-slate-400">
                <span>账单原始信息</span>
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-300">
                  识别方式：{getMatchReasonLabel(transaction.matchReason)}
                  {transaction.matchedKeyword ? `（${transaction.matchedKeyword}）` : ''}
                </span>
              </div>
              {transaction.merchant && (
                <div className="text-slate-700 dark:text-slate-200">
                  <span className="text-slate-400 mr-1.5">交易对方：</span>
                  {transaction.merchant}
                </div>
              )}
              {transaction.product && (
                <div className="text-slate-700 dark:text-slate-200">
                  <span className="text-slate-400 mr-1.5">商品说明：</span>
                  {transaction.product}
                </div>
              )}
              {transaction.paymentMethod && (
                <div className="text-slate-500 dark:text-slate-400">
                  <span className="text-slate-400 mr-1.5">支付方式：</span>
                  {transaction.paymentMethod}
                </div>
              )}
            </div>
          )}

          {/* 待确认账单：高亮双按钮卡片；普通账单：常驻极简「上传截图/录屏」入口 */}
          {isPendingReviewBill(transaction) && (onOpenOrderEnrich || onAIClassifySingle) ? (
            <div className="rounded-2xl bg-violet-500/10 dark:bg-violet-500/15 border border-violet-500/25 p-3 space-y-2">
              <div className="flex items-start gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-violet-950 dark:text-violet-100">
                    这笔待确认可交给 AI 自动识别
                  </div>
                  <div className="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                    {isUnclearBill(transaction)
                      ? '该账单缺少商品名称，建议上传订单截图或录屏由视觉 AI 补全'
                      : '可直接 AI 文本语义归类，或上传订单截图识别详情'}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {onAIClassifySingle && !isUnclearBill(transaction) && (
                  <button
                    type="button"
                    disabled={aiClassifying}
                    onClick={() => {
                      const tx = transaction;
                      void onAIClassifySingle(tx).then(() => onClose());
                    }}
                    className="h-8 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    {aiClassifying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{aiClassifying ? 'AI 识别中...' : 'AI 智能归类'}</span>
                  </button>
                )}
                {onOpenOrderEnrich && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = transaction.id;
                      onClose();
                      onOpenOrderEnrich(id);
                    }}
                    className={`h-8 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                      !onAIClassifySingle || isUnclearBill(transaction) ? 'col-span-2' : ''
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>上传截图/录屏识别</span>
                  </button>
                )}
              </div>
            </div>
          ) : onOpenOrderEnrich ? (
            <div className="rounded-2xl bg-violet-500/[0.07] dark:bg-violet-500/[0.12] border border-violet-500/20 px-3 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Camera className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                  上传订单截图 / 录屏，视觉 AI 补全商品与分类
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const id = transaction.id;
                  onClose();
                  onOpenOrderEnrich(id);
                }}
                className="px-2.5 h-7 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold shrink-0 active:scale-95 transition-transform cursor-pointer"
              >
                上传截图
              </button>
            </div>
          ) : null}

          {/* 消费分类选择器（常用置顶 + 快捷搜索 + 折叠展开） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                消费类别
              </label>
              <div className="inline-flex bg-slate-100 dark:bg-white/[0.07] p-0.5 rounded-lg">
                {(['expense', 'income'] as TransactionType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setType(t);
                      setShowAllCats(false);
                      setCatQuery('');
                      const first = categories.find((c) => c.type === t);
                      if (first) setCategoryId(first.id);
                    }}
                    className={`px-2.5 py-0.5 text-[11px] font-medium rounded-md cursor-pointer ${
                      type === t
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-500'
                    }`}
                  >
                    {t === 'expense' ? '支出' : '收入'}
                  </button>
                ))}
              </div>
            </div>

            {typedCategories.length > 10 && (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-1 bg-slate-100/90 dark:bg-white/[0.06] rounded-xl px-2.5 py-1.5">
                  <Search className="w-3 h-3 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={catQuery}
                    onChange={(e) => setCatQuery(e.target.value)}
                    placeholder="搜索分类（如：游戏、话费、快递）"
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
                    <span>{showAllCats ? '收起常用' : `全部 (${typedCategories.length})`}</span>
                    {showAllCats ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-5 gap-1.5">
              {visibleCategories.map((cat) => {
                const selected = cat.id === categoryId;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setCategoryId(cat.id);
                      if (cat.id !== transaction.categoryId && ruleKeyword) {
                        setRememberRule(true);
                      }
                    }}
                    className={`flex flex-col items-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer ${
                      selected ? 'bg-slate-100/90 dark:bg-white/[0.06]' : ''
                    }`}
                  >
                    <CategoryIcon icon={cat.icon} color={cat.color} size="sm" active={selected} />
                    <span
                      className={`text-[11px] truncate max-w-full px-0.5 ${
                        selected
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
              <div className="py-3 text-center text-[11px] text-slate-400">
                未找到匹配「{catQuery}」的分类
              </div>
            )}
          </div>

          {/* 记住自动分类规则（同时立即同步归类后面所有包含同关键词的账单） */}
          <div className="rounded-2xl bg-indigo-50/80 dark:bg-indigo-500/10 border border-indigo-200/70 dark:border-indigo-400/20 p-3 space-y-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberRule}
                onChange={(e) => setRememberRule(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                记住规则：同步归类现有及后续同类账单为「{activeCat?.name}」
              </span>
            </label>

            {rememberRule && (
              <div className="space-y-1.5 pl-6">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-indigo-700/80 dark:text-indigo-300 shrink-0">
                    匹配关键词
                  </span>
                  <input
                    type="text"
                    value={ruleKeyword}
                    onChange={(e) => setRuleKeyword(e.target.value)}
                    className="flex-1 bg-white dark:bg-[#131620] border border-indigo-200 dark:border-indigo-400/30 rounded-lg px-2.5 py-1 text-xs text-slate-800 dark:text-white focus:outline-none"
                    placeholder="输入商户或商品关键词"
                  />
                </div>
                {matchingSiblingCount > 0 && (
                  <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-300">
                    保存后将同时自动归类其余 {matchingSiblingCount} 笔含该关键词的账单
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 退款标记开关（支出记为 ¥0 并标注退款） */}
          {type === 'expense' && (
            <label className="flex items-center justify-between gap-2 rounded-2xl bg-teal-50/80 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/20 px-3 py-2.5 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-teal-950 dark:text-teal-200">
                  标注为已退款（支出计为 ¥0）
                </div>
                <div className="text-[11px] text-teal-700/80 dark:text-teal-300/80">
                  {transaction.refundNote ||
                    (originalAmount
                      ? `原消费 ¥${originalAmount.toFixed(2)}，已冲抵不计入支出统计`
                      : '退货/全额退款订单不计入实际消费')}
                </div>
              </div>
              <input
                type="checkbox"
                checked={isRefunded}
                onChange={(e) => handleToggleRefunded(e.target.checked)}
                className="w-4 h-4 rounded accent-teal-600 shrink-0"
              />
            </label>
          )}

          {/* 支付方式 / 钱包账户选择 */}
          {sortedAccounts.length > 0 && (
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                支付方式 / 钱包账户
              </label>
              <div className="flex flex-wrap gap-1.5">
                {sortedAccounts.map((acc) => {
                  const active = selectedAccountId === acc.id;
                  const theme = getWalletTheme(acc.themeId);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => setSelectedAccountId(acc.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: theme.edgeColor }}
                      />
                      <span>{acc.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 基础字段编辑 */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">金额 (元)</label>
              <input
                type="number"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 text-sm font-semibold tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">日期</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 text-sm tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">标题 / 商户</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-slate-400"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">备注</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="补充说明..."
              className="w-full bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
            />
          </div>
        </div>

        {/* 底部操作按钮 */}
        <div className="px-4 pt-3 safe-pb border-t border-slate-100 dark:border-white/[0.06] flex items-center gap-2.5 bg-white dark:bg-[#131620]">
          {confirmDelete ? (
            <button
              type="button"
              onClick={() => {
                onDelete(transaction.id);
                onClose();
              }}
              className="px-4 h-11 rounded-xl bg-red-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              确认删除
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-500 hover:text-red-500 flex items-center justify-center cursor-pointer"
              aria-label="删除"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={handleSave}
            className={`flex-1 h-11 rounded-xl font-semibold text-sm flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer ${
              wasPending
                ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                : 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
            }`}
          >
            <Check className="w-4 h-4" strokeWidth={2.5} />
            <span>
              {wasPending ? `确认归类为「${activeCat?.name || '其他'}」` : '保存修改'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
