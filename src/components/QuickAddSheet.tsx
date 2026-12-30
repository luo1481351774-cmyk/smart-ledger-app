import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Delete,
  FileText,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  BillSource,
  Category,
  CategoryRule,
  Transaction,
  TransactionType,
  WalletAccount,
} from '../types/ledger';
import { getCurrentTimeString, getTodayDateString } from '../utils/format';
import {
  addTransactionToDedupIndex,
  buildDedupIndex,
  findDuplicateTransaction,
} from '../utils/dedupEngine';
import { triggerHaptic } from '../utils/nativeBridge';
import {
  getAccountDefaultSource,
  getWalletTheme,
} from '../utils/walletEngine';
import {
  QuickAddVisionBill,
  VisionAIConfig,
  extractQuickAddBillsFromImage,
} from '../utils/visionOrderExtractor';
import { CategoryIcon } from './CategoryIcon';

interface QuickAddSheetProps {
  open: boolean;
  categories: Category[];
  walletAccounts?: WalletAccount[];
  transactions?: Transaction[];
  customRules?: CategoryRule[];
  visionConfig?: VisionAIConfig;
  defaultSource?: BillSource;
  defaultAccountId?: string;
  defaultBankName?: string;
  incomingScreenshot?: File | null;
  onConsumedIncomingScreenshot?: () => void;
  onClose: () => void;
  onSave: (tx: Omit<Transaction, 'id'>) => void;
  onSaveBatch?: (txs: Array<Omit<Transaction, 'id'>>) => void;
  onOpenSettings?: () => void;
  onRefreshVisionUsage?: () => void;
  onNotify?: (msg: string) => void;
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
  walletAccounts = [],
  transactions = [],
  customRules = [],
  visionConfig,
  defaultSource,
  defaultAccountId,
  defaultBankName,
  incomingScreenshot,
  onConsumedIncomingScreenshot,
  onClose,
  onSave,
  onSaveBatch,
  onOpenSettings,
  onRefreshVisionUsage,
  onNotify,
}) => {
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const sortedAccounts = useMemo(
    () => [...walletAccounts].sort((a, b) => a.order - b.order),
    [walletAccounts]
  );

  const resolveAccountId = (
    prefAccId?: string,
    prefSource?: BillSource,
    prefBank?: string
  ): string => {
    if (prefAccId && sortedAccounts.some((a) => a.id === prefAccId)) return prefAccId;
    if (prefSource === 'wechat') {
      return sortedAccounts.find((a) => a.kind === 'wechat')?.id || '';
    }
    if (prefSource === 'alipay') {
      return sortedAccounts.find((a) => a.kind === 'alipay')?.id || '';
    }
    if (prefSource === 'bank') {
      if (prefBank) {
        const matched = sortedAccounts.find(
          (a) =>
            (a.kind === 'bank' || a.kind === 'credit') &&
            ((a.bankName && (a.bankName.includes(prefBank) || prefBank.includes(a.bankName))) ||
              a.name.includes(prefBank))
        );
        if (matched) return matched.id;
      }
      return sortedAccounts.find((a) => a.kind === 'bank' || a.kind === 'credit')?.id || '';
    }
    if (prefSource === 'manual') {
      return sortedAccounts.find((a) => a.kind === 'cash')?.id || '';
    }
    return sortedAccounts.find((a) => a.kind === 'wechat')?.id || sortedAccounts[0]?.id || '';
  };

  const [type, setType] = useState<TransactionType>('expense');
  const [selectedCatId, setSelectedCatId] = useState<string>('food');
  const [expression, setExpression] = useState<string>('0');
  const [note, setNote] = useState<string>('');
  const [date, setDate] = useState<string>(() => getTodayDateString());
  const [source, setSource] = useState<BillSource>(defaultSource || 'wechat');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() =>
    resolveAccountId(defaultAccountId, defaultSource, defaultBankName)
  );
  const [userPickedAccount, setUserPickedAccount] = useState<boolean>(false);
  const [recognizedBankName, setRecognizedBankName] = useState<string | undefined>(undefined);
  const [recognizedTime, setRecognizedTime] = useState<string | undefined>(undefined);
  const [showAllCats, setShowAllCats] = useState(false);
  const [catQuery, setCatQuery] = useState('');

  // 截图识图填单状态
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannedBills, setScannedBills] = useState<QuickAddVisionBill[]>([]);
  const [dupConfirmedKey, setDupConfirmedKey] = useState<string | null>(null);

  const dedupIndex = useMemo(() => buildDedupIndex(transactions), [transactions]);

  const scannedDupFlags = useMemo(() => {
    const fallbackDate = getTodayDateString();
    return scannedBills.map((b) =>
      findDuplicateTransaction(
        {
          type: b.type,
          amount: b.amount,
          date: b.date || fallbackDate,
          time: b.time,
          source: b.source,
          merchant: b.merchant,
          product: b.product,
          title: b.title,
        },
        dedupIndex
      )
    );
  }, [scannedBills, dedupIndex]);

  const currentFormAmount = useMemo(() => evaluateExpression(expression), [expression]);
  const currentFormDup = useMemo(() => {
    if (currentFormAmount <= 0) return null;
    return findDuplicateTransaction(
      {
        type,
        amount: currentFormAmount,
        date,
        time: recognizedTime || (date === getTodayDateString() ? getCurrentTimeString() : '00:00'),
        source,
        title: note.trim(),
        product: note.trim(),
      },
      dedupIndex
    );
  }, [currentFormAmount, type, date, recognizedTime, source, note, dedupIndex]);

  const currentDupKey = currentFormDup
    ? `${type}|${currentFormAmount}|${date}|${note.trim()}`
    : null;

  useEffect(() => {
    setDupConfirmedKey(null);
  }, [currentDupKey]);

  const handleSelectWalletAccount = (acc: WalletAccount) => {
    setSelectedAccountId(acc.id);
    setUserPickedAccount(true);
    setSource(getAccountDefaultSource(acc.kind));
    setRecognizedBankName(
      acc.kind === 'bank' || acc.kind === 'credit' ? acc.bankName || acc.name : undefined
    );
  };

  useEffect(() => {
    if (open) {
      const initialAccId = resolveAccountId(defaultAccountId, defaultSource, defaultBankName);
      const initialAcc = sortedAccounts.find((a) => a.id === initialAccId);
      setSelectedAccountId(initialAccId);
      setUserPickedAccount(Boolean(defaultAccountId));
      setSource(
        defaultSource || (initialAcc ? getAccountDefaultSource(initialAcc.kind) : 'manual')
      );
      setRecognizedBankName(
        defaultBankName ||
          (initialAcc && (initialAcc.kind === 'bank' || initialAcc.kind === 'credit')
            ? initialAcc.bankName || initialAcc.name
            : undefined)
      );
      setRecognizedTime(undefined);
      setScanStatus(null);
      setScanError(null);
      setScannedBills([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultSource, defaultAccountId, defaultBankName]);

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

  const applyVisionBillToForm = (bill: QuickAddVisionBill) => {
    setType(bill.type);
    setSelectedCatId(bill.categoryId);
    setExpression(String(bill.amount));
    setNote(bill.title);
    if (bill.date) setDate(bill.date);
    setRecognizedTime(bill.time);
    // 如果用户尚未手动点选支付账户，且截图识别出了明确渠道（微信/支付宝/银行），自动切换对应钱包卡片
    if (!userPickedAccount && bill.source !== 'manual') {
      const matchedAccId = resolveAccountId(undefined, bill.source, bill.bankName);
      if (matchedAccId) setSelectedAccountId(matchedAccId);
      setSource(bill.source);
      setRecognizedBankName(bill.bankName);
    }
  };

  const handleScreenshotFile = async (file: File) => {
    if (!visionConfig?.apiKey?.trim()) {
      setScanError('请先在「设置 → AI 识别」填写免费视觉 AI Key（如智谱 glm-4v-flash）');
      if (screenshotInputRef.current) screenshotInputRef.current.value = '';
      return;
    }

    setScanning(true);
    setScanError(null);
    setScanStatus('正在准备截图...');
    setScannedBills([]);
    try {
      const bills = await extractQuickAddBillsFromImage(
        file,
        categories,
        customRules,
        transactions,
        visionConfig,
        (msg) => setScanStatus(msg)
      );
      onRefreshVisionUsage?.();
      if (bills.length === 0) {
        setScanStatus(null);
        setScanError('未在截图中识别到有效支付金额，请确认上传的是清晰的支付凭证或订单截图');
        return;
      }

      setScannedBills(bills);
      const firstFreshIdx = bills.findIndex(
        (b) =>
          !findDuplicateTransaction(
            {
              type: b.type,
              amount: b.amount,
              date: b.date || getTodayDateString(),
              time: b.time,
              source: b.source,
              merchant: b.merchant,
              product: b.product,
              title: b.title,
            },
            dedupIndex
          )
      );
      const dupCount = bills.filter((b) =>
        Boolean(
          findDuplicateTransaction(
            {
              type: b.type,
              amount: b.amount,
              date: b.date || getTodayDateString(),
              time: b.time,
              source: b.source,
              merchant: b.merchant,
              product: b.product,
              title: b.title,
            },
            dedupIndex
          )
        )
      ).length;
      applyVisionBillToForm(bills[firstFreshIdx >= 0 ? firstFreshIdx : 0]);
      triggerHaptic('success');
      setScanStatus(
        bills.length === 1
          ? dupCount > 0
            ? `已识别 ¥${bills[0].amount} · ${bills[0].title}（⚠️ 账单中已有疑似重复记录）`
            : `已从截图自动填入：¥${bills[0].amount} · ${bills[0].title}`
          : dupCount > 0
          ? `共识别 ${bills.length} 笔，其中 ${dupCount} 笔与现有账单重复（批量记入将自动跳过重复）`
          : `共识别出 ${bills.length} 笔，已填入第 1 笔（可点选切换或一键全部记入）`
      );
    } catch (err) {
      setScanStatus(null);
      setScanError(err instanceof Error ? err.message : '截图识别失败，请稍后重试');
    } finally {
      setScanning(false);
      if (screenshotInputRef.current) screenshotInputRef.current.value = '';
    }
  };

  const handleScreenshotUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await handleScreenshotFile(files[0]);
  };

  // 接收来自系统「分享到轻账」的付款截图，自动触发视觉 AI 识图填单
  useEffect(() => {
    if (!open || !incomingScreenshot) return;
    const f = incomingScreenshot;
    onConsumedIncomingScreenshot?.();
    void handleScreenshotFile(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, incomingScreenshot]);

  const handleSaveAllScanned = () => {
    if (scannedBills.length === 0) return;
    const fallbackDate = getTodayDateString();
    const fallbackTime = getCurrentTimeString();

    const nowMs = Date.now();
    const chosenAcc = sortedAccounts.find((a) => a.id === selectedAccountId);
    const localIndex = buildDedupIndex(transactions);
    const batch: Array<Omit<Transaction, 'id'>> = [];
    let skippedDupCount = 0;

    scannedBills.forEach((b, idx) => {
      const dStr = b.date || fallbackDate;
      const tStr = b.time || fallbackTime;
      const [y, m, d] = dStr.split('-').map(Number);
      const [hh, mm] = tStr.split(':').map(Number);
      const ts = new Date(y, m - 1, d, hh || 0, mm || 0).getTime();
      const useChosenAcc = Boolean(chosenAcc && (userPickedAccount || b.source === 'manual'));
      const finalSource = useChosenAcc && chosenAcc ? getAccountDefaultSource(chosenAcc.kind) : b.source;
      const finalBankName =
        useChosenAcc && chosenAcc && (chosenAcc.kind === 'bank' || chosenAcc.kind === 'credit')
          ? chosenAcc.bankName || chosenAcc.name
          : finalSource === 'bank'
          ? b.bankName
          : undefined;

      if (
        findDuplicateTransaction(
          {
            type: b.type,
            amount: b.amount,
            date: dStr,
            time: b.time,
            timestamp: Number.isFinite(ts) ? ts : nowMs,
            source: finalSource,
            merchant: b.merchant,
            product: b.product,
            title: b.title,
          },
          localIndex
        )
      ) {
        skippedDupCount++;
        return;
      }

      const item: Omit<Transaction, 'id'> = {
        type: b.type,
        amount: b.amount,
        categoryId: b.categoryId,
        title: b.title,
        merchant: b.merchant,
        product: b.product,
        note: b.title,
        date: dStr,
        time: tStr,
        timestamp: Number.isFinite(ts) ? ts : nowMs,
        walletSyncAt: nowMs + idx,
        source: finalSource,
        accountId: useChosenAcc && chosenAcc ? chosenAcc.id : undefined,
        bankName: finalBankName,
        matchReason: 'ai_classified',
      };
      batch.push(item);
      addTransactionToDedupIndex(localIndex, { ...item, id: `tmp_scan_${idx}` });
    });

    if (batch.length === 0) {
      onNotify?.(`识别到的 ${skippedDupCount} 笔均已存在于账单中，已自动跳过防重`);
      return;
    }

    if (onSaveBatch) {
      onSaveBatch(batch);
    } else {
      for (const tx of batch) onSave(tx);
    }
    triggerHaptic('success');
    setExpression('0');
    setNote('');
    setDate(getTodayDateString());
    setScannedBills([]);
    setScanStatus(null);
    onNotify?.(
      skippedDupCount > 0
        ? `已记入 ${batch.length} 笔新账单（自动跳过 ${skippedDupCount} 笔重复）`
        : `已通过截图一键记入 ${batch.length} 笔账单`
    );
    onClose();
  };

  const handleSubmit = () => {
    const computed = evaluateExpression(expression);
    if (hasOperator) {
      setExpression(computed > 0 ? String(computed) : '0');
      return;
    }
    if (computed <= 0 || !activeCategory) return;

    // 检测到与现有账单疑似重复时，先提示确认，防止误点双份记入
    if (currentFormDup && currentDupKey && dupConfirmedKey !== currentDupKey) {
      setDupConfirmedKey(currentDupKey);
      triggerHaptic('light');
      onNotify?.(
        `疑似与已有账单「${currentFormDup.matched.title}」重复（${currentFormDup.reason}），再点一次保存可强制记入`
      );
      return;
    }

    const nowMs = Date.now();
    const isCurrentMoment = !recognizedTime && date === getTodayDateString();
    const time = recognizedTime || getCurrentTimeString();
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = time.split(':').map(Number);
    const timestamp = isCurrentMoment ? nowMs : new Date(y, m - 1, d, hh, mm).getTime();

    const activeAcc = sortedAccounts.find((a) => a.id === selectedAccountId);
    const finalSource = activeAcc ? getAccountDefaultSource(activeAcc.kind) : source;
    const finalBankName =
      activeAcc && (activeAcc.kind === 'bank' || activeAcc.kind === 'credit')
        ? activeAcc.bankName || activeAcc.name
        : finalSource === 'bank'
        ? recognizedBankName || defaultBankName
        : undefined;

    onSave({
      type,
      amount: computed,
      categoryId: activeCategory.id,
      title: note.trim() || activeCategory.name,
      note: note.trim() || undefined,
      date,
      time,
      timestamp,
      walletSyncAt: nowMs,
      source: finalSource,
      accountId: activeAcc ? activeAcc.id : undefined,
      bankName: finalBankName,
      matchReason: scannedBills.length > 0 ? 'ai_classified' : 'manual',
    });

    // 重置状态并关闭
    triggerHaptic('success');
    setExpression('0');
    setNote('');
    setDate(getTodayDateString());
    setScannedBills([]);
    setScanStatus(null);
    setScanError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] animate-fade-in">
      <div className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl overflow-hidden animate-sheet-up flex flex-col max-h-[92dvh]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2.5 border-b border-slate-100 dark:border-white/[0.06] gap-2">
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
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

          <input
            ref={screenshotInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleScreenshotUpload(e.target.files)}
          />
          <button
            type="button"
            disabled={scanning}
            onClick={() => screenshotInputRef.current?.click()}
            className="h-8 px-2.5 rounded-full bg-violet-600/12 hover:bg-violet-600/20 dark:bg-violet-500/20 dark:hover:bg-violet-500/30 text-violet-700 dark:text-violet-300 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 active:scale-95 transition-transform disabled:opacity-60 cursor-pointer"
            title="上传支付截图或小票，自动提取金额、日期与分类"
          >
            {scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            <span>{scanning ? '识图中' : '识图填单'}</span>
          </button>
        </div>

        {/* 截图识图进度 / 结果 / 多笔快选提示条 */}
        {(scanning || scanStatus || scanError) && (
          <div className="px-4 pt-2">
            {scanError ? (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-rose-600 dark:text-rose-300">
                <span className="leading-snug">{scanError}</span>
                {onOpenSettings && scanError.includes('设置') && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-semibold shrink-0 cursor-pointer"
                  >
                    去配置
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-violet-500/10 dark:bg-violet-500/15 border border-violet-500/20 px-3 py-2 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-violet-800 dark:text-violet-200">
                  {scanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 shrink-0 text-violet-500" />
                  )}
                  <span className="truncate">{scanStatus}</span>
                </div>

                {scannedBills.length > 1 && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                      {scannedBills.map((b, idx) => {
                        const isDup = Boolean(scannedDupFlags[idx]);
                        return (
                          <button
                            key={`${b.title}_${b.amount}_${idx}`}
                            type="button"
                            onClick={() => applyVisionBillToForm(b)}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold shrink-0 cursor-pointer ${
                              note === b.title && expression === String(b.amount)
                                ? 'bg-violet-600 text-white'
                                : isDup
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 line-through'
                                : 'bg-white/80 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {isDup ? '重·' : ''}
                            {b.title.slice(0, 8)} ¥{b.amount}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveAllScanned}
                      className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[10px] font-semibold shrink-0 cursor-pointer"
                    >
                      {scannedDupFlags.some(Boolean)
                        ? `记入新增 (${scannedDupFlags.filter((d) => !d).length})`
                        : `一键全部记入(${scannedBills.length})`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 防重提醒条：当前待保存账单与已有记录疑似重复时即时警示 */}
        {currentFormDup && (
          <div className="px-4 pt-2">
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
              <span className="truncate">
                ⚠️ 已有相似账单：{currentFormDup.matched.date} 「{currentFormDup.matched.title}」¥
                {currentFormDup.matched.amount}（{currentFormDup.reason}）
              </span>
            </div>
          </div>
        )}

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

          {/* 支付方式 / 钱包账户选择栏（支持全部自定义银行卡、微信、支付宝、现金） */}
          <div className="flex items-center gap-1.5 pt-1 overflow-x-auto no-scrollbar">
            <span className="text-[11px] text-slate-400 mr-0.5 shrink-0">支付方式</span>
            {sortedAccounts.length > 0
              ? sortedAccounts.map((acc) => {
                  const active = selectedAccountId === acc.id;
                  const theme = getWalletTheme(acc.themeId);
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => handleSelectWalletAccount(acc)}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                        active
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-white dark:bg-[#171B26] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-white/[0.06]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: theme.edgeColor }}
                      />
                      <span>{acc.name}</span>
                    </button>
                  );
                })
              : (
                  [
                    ['manual', '现金/手动'],
                    ['wechat', '微信'],
                    ['alipay', '支付宝'],
                    ['bank', '银行卡'],
                  ] as [BillSource, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSource(key)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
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
