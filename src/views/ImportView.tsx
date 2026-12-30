import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { SAMPLE_ALIPAY_CSV, SAMPLE_BANK_CSV, SAMPLE_WECHAT_CSV } from '../data/sampleBills';
import {
  BankLatestBalance,
  Category,
  CategoryRule,
  ExistingRefundOffset,
  ImportHistoryEntry,
  ParsedBillItem,
  ParsedBillResult,
  Transaction,
  TransactionType,
  WalletAccount,
} from '../types/ledger';
import { parseBillFile, parseBillText } from '../utils/billParser';
import { PdfPasswordRequiredError } from '../utils/pdfErrors';
import {
  extractSuggestedKeyword,
  getMatchReasonLabel,
  matchTransactionByRuleKeyword,
} from '../utils/categorizer';
import { formatCompactNumber } from '../utils/format';
import { isUnclearBill } from '../utils/orderMatcher';
import { VisionAIConfig, classifyBillsWithAI } from '../utils/visionOrderExtractor';
import { getAccountDefaultSource, getWalletTheme } from '../utils/walletEngine';

interface ImportViewProps {
  transactions: Transaction[];
  categories: Category[];
  customRules: CategoryRule[];
  importHistory: ImportHistoryEntry[];
  walletAccounts?: WalletAccount[];
  visionConfig: VisionAIConfig;
  onConfirmImport: (
    items: Transaction[],
    meta: {
      platform: 'wechat' | 'alipay' | 'bank';
      bankName?: string;
      fileName: string;
      skippedCount: number;
      existingRefundOffsets?: ExistingRefundOffset[];
      latestBankBalance?: BankLatestBalance;
      syncWalletBalance?: boolean;
      targetAccountId?: string;
    },
    openEnrichAfter?: boolean
  ) => void;
  onSaveRule: (keyword: string, categoryId: string, type: TransactionType) => void;
  onUpdateVisionConfig: (patch: Partial<VisionAIConfig>) => void;
  onOpenOrderEnrich: () => void;
  onOpenSettings: () => void;
  onRefreshVisionUsage: () => void;
  onAiStateChange?: (state: { running: boolean; progressText: string }) => void;
  incomingFile?: File | null;
  onConsumedIncomingFile?: () => void;
  onNotify: (msg: string) => void;
}

export const ImportView: React.FC<ImportViewProps> = ({
  transactions,
  categories,
  customRules,
  importHistory,
  walletAccounts = [],
  visionConfig,
  onConfirmImport,
  onSaveRule,
  onUpdateVisionConfig,
  onOpenOrderEnrich,
  onOpenSettings,
  onRefreshVisionUsage,
  onAiStateChange,
  incomingFile,
  onConsumedIncomingFile,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  const [pdfPasswordError, setPdfPasswordError] = useState<string | null>(null);
  const [aiClassifyingPreview, setAiClassifyingPreview] = useState(false);
  const [aiProgressText, setAiProgressText] = useState<string>('');
  const [showAiAuthModal, setShowAiAuthModal] = useState(false);
  const [preview, setPreview] = useState<ParsedBillResult | null>(null);

  useEffect(() => {
    onAiStateChange?.({
      running: aiClassifyingPreview,
      progressText: aiProgressText,
    });
  }, [aiClassifyingPreview, aiProgressText, onAiStateChange]);
  const [previewFilter, setPreviewFilter] = useState<
    'selected' | 'review' | 'excluded' | 'all'
  >('selected');
  const [previewLimit, setPreviewLimit] = useState<number>(60);
  const [syncWalletOnImport, setSyncWalletOnImport] = useState<boolean>(true);
  const [batchAccountId, setBatchAccountId] = useState<string>('');
  const sortedWalletAccounts = useMemo(
    () => [...walletAccounts].sort((a, b) => a.order - b.order),
    [walletAccounts]
  );
  const walletAccountMap = useMemo(
    () => new Map(sortedWalletAccounts.map((a) => [a.id, a])),
    [sortedWalletAccounts]
  );

  // 每次解析出新账单预览时重置批量支付方式为「自动按账单渠道」
  useEffect(() => {
    setBatchAccountId('');
  }, [preview?.fileName]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [rememberRuleOnEdit, setRememberRuleOnEdit] = useState<boolean>(true);
  const [ruleKeywordDraft, setRuleKeywordDraft] = useState<string>('');
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [guideTab, setGuideTab] = useState<'wechat' | 'alipay' | 'bank'>('wechat');
  const [bankGuideId, setBankGuideId] = useState<
    'cmb' | 'icbc' | 'ccb' | 'abc' | 'boc' | 'other'
  >('cmb');

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const unclearExistingCount = useMemo(
    () => transactions.filter((t) => isUnclearBill(t)).length,
    [transactions]
  );

  const isPreviewItemNeedsReview = (it: ParsedBillItem) => {
    if (it.isRefunded) return false;
    if (
      it.matchReason === 'manual' ||
      it.matchReason === 'custom_rule' ||
      it.matchReason === 'ai_classified' ||
      it.matchReason === 'order_backfill'
    ) {
      return false;
    }
    return (
      it.confidence === 'low' ||
      it.matchReason === 'fallback' ||
      it.matchReason === 'missing_detail' ||
      it.categoryId === 'other_expense' ||
      it.categoryId === 'other_income'
    );
  };

  const getAiClassifiableUnknowns = (items: ParsedBillItem[]) =>
    items.filter(
      (it) =>
        it.selected &&
        !it.isRefunded &&
        it.matchReason !== 'missing_detail' &&
        isPreviewItemNeedsReview(it)
    );

  const runAIClassifyItems = async (candidates: ParsedBillItem[]) => {
    if (candidates.length === 0) return;
    if (!visionConfig.apiKey.trim()) {
      onNotify('请先在「设置」中填写 AI API Key（智谱 glm-4v-flash 免费）');
      onOpenSettings();
      return;
    }

    setAiClassifyingPreview(true);
    setAiProgressText(`AI 正在深度识别 ${candidates.length} 笔本地未命中账单...`);
    try {
      const results = await classifyBillsWithAI(
        candidates,
        categories,
        visionConfig,
        (msg) => setAiProgressText(msg)
      );
      onRefreshVisionUsage();

      if (results.length === 0) {
        onNotify('AI 暂未识别出更明确的分类，可手动点选或上传截图补全');
        return;
      }

      const resultMap = new Map(results.map((r) => [r.id, r]));
      setPreview((prev) => {
        if (!prev) return prev;
        const updatedItems = prev.items.map((it) => {
          const hit = resultMap.get(it.id);
          if (!hit) return it;
          return {
            ...it,
            categoryId: hit.categoryId,
            matchReason: 'ai_classified' as const,
            matchedKeyword: hit.keyword || 'AI深度识别',
            needsDetail: false,
            confidence: 'high' as const,
          };
        });
        const validItems = updatedItems.filter(
          (i) => !i.isNeutral && !i.isRefundOrClosed && !i.isPairedRefund
        );
        return {
          ...prev,
          items: updatedItems,
          stats: {
            ...prev.stats,
            autoCategorizedCount: validItems.filter((i) => !isPreviewItemNeedsReview(i)).length,
            needsReviewCount: validItems.filter((i) => isPreviewItemNeedsReview(i)).length,
          },
        };
      });
      onNotify(`AI 深度识别完成：成功自动归类 ${results.length} 笔本地未识别账单！`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI 深度分类失败');
    } finally {
      setAiClassifyingPreview(false);
      setAiProgressText('');
    }
  };

  const handleAfterLocalParse = (result: ParsedBillResult, defaultFilter: 'selected' | 'all') => {
    setPreview(result);
    setPreviewFilter(defaultFilter);
    setPreviewLimit(60);
    setEditingItemId(null);

    const unknowns = getAiClassifiableUnknowns(result.items);
    if (unknowns.length === 0) {
      setShowAiAuthModal(false);
      return;
    }

    // 如果用户已开启「本地无法识别时自动授权调用 AI」且已配置 API Key，直接静默调用 AI 补全
    if (visionConfig.autoClassifyUnknown && visionConfig.apiKey.trim()) {
      setShowAiAuthModal(false);
      void runAIClassifyItems(unknowns);
    } else {
      // 未授权时弹窗征求用户同意（隐私优先，不擅自发外部请求）
      setShowAiAuthModal(true);
    }
  };

  const parseSelectedFile = async (file: File, password?: string) => {
    setParsing(true);
    setPdfPasswordError(null);
    try {
      const result = await parseBillFile(file, transactions, customRules, categories, {
        pdfPassword: password,
      });
      setPendingPdfFile(null);
      setPdfPassword('');
      handleAfterLocalParse(result, result.stats.needsReviewCount > 0 ? 'all' : 'selected');
      if (result.warnings.length > 0 && result.items.length === 0) {
        onNotify(result.warnings[0]);
      }
    } catch (err) {
      if (err instanceof PdfPasswordRequiredError) {
        setPendingPdfFile(file);
        setPdfPasswordError(err.incorrect ? err.message : null);
        if (err.incorrect) {
          onNotify('PDF 密码不正确，请重试');
        }
        return;
      }
      const msg = err instanceof Error ? err.message : '';
      onNotify(
        /\.pdf$/i.test(file.name)
          ? `PDF 解析失败${msg ? `：${msg}` : '，请确认文件未损坏且为电子版流水'}`
          : '文件解析失败，请确认文件格式为 CSV、XLSX 或 PDF'
      );
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await parseSelectedFile(files[0]);
  };

  // 接收来自系统「分享到轻账」直导的 CSV / Excel / PDF 账单文件
  useEffect(() => {
    if (!incomingFile) return;
    const f = incomingFile;
    onConsumedIncomingFile?.();
    onNotify(`收到分享文件「${f.name}」，正在本地解析...`);
    void parseSelectedFile(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFile]);

  const handleSubmitPdfPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPdfFile) return;
    if (!pdfPassword.trim()) {
      setPdfPasswordError('请输入 PDF 解密密码');
      return;
    }
    void parseSelectedFile(pendingPdfFile, pdfPassword.trim());
  };

  const handleLoadSample = (platform: 'wechat' | 'alipay' | 'bank') => {
    const csv =
      platform === 'wechat'
        ? SAMPLE_WECHAT_CSV
        : platform === 'alipay'
        ? SAMPLE_ALIPAY_CSV
        : SAMPLE_BANK_CSV;
    const fileName =
      platform === 'wechat'
        ? '微信支付账单(20261201-20261225)_示例.csv'
        : platform === 'alipay'
        ? 'alipay_record_20261225_示例.csv'
        : '招商银行交易流水_20261225_示例.csv';
    const encoding =
      platform === 'wechat' ? 'UTF-8' : platform === 'alipay' ? 'GB18030 / GBK (示例)' : 'UTF-8 (银行示例)';
    const result = parseBillText(csv, fileName, transactions, customRules, categories, encoding);
    handleAfterLocalParse(result, 'selected');
  };

  const toggleItemSelected = (id: string) => {
    setPreview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((item) =>
          item.id === id ? { ...item, selected: !item.selected } : item
        ),
      };
    });
  };

  const openCategoryEditor = (item: ParsedBillItem) => {
    if (editingItemId === item.id) {
      setEditingItemId(null);
      return;
    }
    setEditingItemId(item.id);
    setRememberRuleOnEdit(true);
    setRuleKeywordDraft(extractSuggestedKeyword(item));
  };

  const applyCategoryChange = (item: ParsedBillItem, nextCategoryId: string) => {
    if (!preview) return;
    const kw = rememberRuleOnEdit ? ruleKeywordDraft.trim() : '';

    if (kw) {
      onSaveRule(kw, nextCategoryId, item.type);
    }

    let autoUpdatedOthers = 0;
    const updatedItems = preview.items.map((it) => {
      if (it.id === item.id) {
        return {
          ...it,
          categoryId: nextCategoryId,
          matchReason: kw ? ('custom_rule' as const) : ('manual' as const),
          matchedKeyword: kw || undefined,
          needsDetail: false,
          confidence: 'high' as const,
        };
      }

      // 如果勾选了记住规则，立即对本次预览中所有含同关键词的账单同步归类（不再需要逐条再点）
      if (kw && it.type === item.type && !it.isRefunded && it.matchReason !== 'manual') {
        const hit = matchTransactionByRuleKeyword(it, kw);
        if (
          hit &&
          (it.categoryId !== nextCategoryId ||
            it.confidence === 'low' ||
            it.matchReason === 'fallback' ||
            it.matchReason === 'missing_detail' ||
            it.needsDetail)
        ) {
          autoUpdatedOthers++;
          return {
            ...it,
            categoryId: nextCategoryId,
            matchReason: 'custom_rule' as const,
            matchedKeyword: hit,
            needsDetail: false,
            confidence: 'high' as const,
          };
        }
      }
      return it;
    });

    const validItems = updatedItems.filter(
      (i) => !i.isNeutral && !i.isRefundOrClosed && !i.isPairedRefund
    );

    setPreview({
      ...preview,
      items: updatedItems,
      stats: {
        ...preview.stats,
        autoCategorizedCount: validItems.filter((i) => !isPreviewItemNeedsReview(i)).length,
        needsReviewCount: validItems.filter((i) => isPreviewItemNeedsReview(i)).length,
      },
    });

    if (kw) {
      onNotify(
        autoUpdatedOthers > 0
          ? `已记住规则「${kw}」，并自动同步归类其余 ${autoUpdatedOthers} 笔同类账单`
          : `已记住规则「${kw}」，后续同类账单将自动归类`
      );
    }

    setEditingItemId(null);
  };

  const previewSummary = useMemo(() => {
    if (!preview) return null;
    const selectedItems = preview.items.filter((i) => i.selected);
    const totalExpense = selectedItems
      .filter((i) => i.type === 'expense')
      .reduce((s, i) => s + i.amount, 0);
    const totalIncome = selectedItems
      .filter((i) => i.type === 'income')
      .reduce((s, i) => s + i.amount, 0);

    const catMap = new Map<string, { name: string; color: string; amount: number; count: number }>();
    for (const item of selectedItems) {
      if (item.type !== 'expense' || item.amount <= 0) continue;
      const cat = categoryMap.get(item.categoryId);
      const prev = catMap.get(item.categoryId) || {
        name: cat?.name || '其他',
        color: cat?.color || '#64748B',
        amount: 0,
        count: 0,
      };
      prev.amount += item.amount;
      prev.count += 1;
      catMap.set(item.categoryId, prev);
    }

    const recognitionRate =
      preview.stats.validCount > 0
        ? Math.round((preview.stats.autoCategorizedCount / preview.stats.validCount) * 100)
        : 0;

    return {
      selectedItems,
      totalExpense: Math.round(totalExpense * 100) / 100,
      totalIncome: Math.round(totalIncome * 100) / 100,
      categoryChips: Array.from(catMap.values()).sort((a, b) => b.amount - a.amount),
      recognitionRate,
    };
  }, [preview, categoryMap]);

  const filteredPreviewItems = useMemo(() => {
    if (!preview) return [];
    return preview.items.filter((item) => {
      if (previewFilter === 'selected') return item.selected;
      if (previewFilter === 'review')
        return item.selected && isPreviewItemNeedsReview(item);
      if (previewFilter === 'excluded') return !item.selected;
      return true;
    });
  }, [preview, previewFilter]);

  const handleAIClassifyPreview = async () => {
    if (!preview) return;
    const candidates = getAiClassifiableUnknowns(preview.items);
    if (candidates.length === 0) {
      onNotify('当前待确认账单均为缺商品名（如拼多多先用后付），请导入后上传截图识别');
      return;
    }
    await runAIClassifyItems(candidates);
  };

  const handleItemAccountChange = (itemId: string, accountId: string) => {
    setPreview((prev) => {
      if (!prev) return prev;
      const acc = walletAccountMap.get(accountId);
      return {
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== itemId) return it;
          if (!acc) return { ...it, accountId: undefined };
          return {
            ...it,
            accountId: acc.id,
            source: getAccountDefaultSource(acc.kind),
            bankName:
              acc.kind === 'bank' || acc.kind === 'credit'
                ? acc.bankName || acc.name
                : undefined,
          };
        }),
      };
    });
  };

  const handleConfirm = (openEnrichAfter = false) => {
    if (!preview || !previewSummary) return;
    const batchAcc = batchAccountId ? walletAccountMap.get(batchAccountId) : undefined;
    const syncStamp =
      syncWalletOnImport && !preview.latestBankBalance ? Date.now() : undefined;
    const toImport: Transaction[] = previewSummary.selectedItems.map(
      ({
        selected: _s,
        isDuplicate: _d,
        duplicateReason: _dr,
        isRefundOrClosed: _r,
        isNeutral: _n,
        isPairedRefund: _pr,
        pairedExpenseId: _pe,
        pairedExistingTransactionId: _pet,
        rawStatus: _rs,
        rawFlow: _rf,
        confidence: _c,
        ...tx
      }) => {
        let nextTx: Transaction = tx;
        // 若用户在底部选择了统一「支付方式」且该条未单独指定过卡片，则应用所选钱包账户
        if (batchAcc && !nextTx.accountId) {
          nextTx = {
            ...nextTx,
            accountId: batchAcc.id,
            source: getAccountDefaultSource(batchAcc.kind),
            bankName:
              batchAcc.kind === 'bank' || batchAcc.kind === 'credit'
                ? batchAcc.bankName || batchAcc.name
                : undefined,
          };
        }
        return syncStamp ? { ...nextTx, walletSyncAt: syncStamp } : nextTx;
      }
    );

    const hasExistingOffsets = Boolean(preview.matchedExistingRefunds?.length);
    if (toImport.length === 0 && !hasExistingOffsets) {
      onNotify('请至少勾选 1 笔有效账单后再导入');
      return;
    }

    onConfirmImport(
      toImport,
      {
        platform:
          preview.platform === 'wechat'
            ? 'wechat'
            : preview.platform === 'alipay'
            ? 'alipay'
            : 'bank',
        bankName:
          batchAcc && (batchAcc.kind === 'bank' || batchAcc.kind === 'credit')
            ? batchAcc.bankName || batchAcc.name
            : preview.bankName,
        fileName: preview.fileName,
        skippedCount: preview.items.length - toImport.length,
        existingRefundOffsets: preview.matchedExistingRefunds,
        latestBankBalance: syncWalletOnImport ? preview.latestBankBalance : undefined,
        syncWalletBalance: syncWalletOnImport,
        targetAccountId: batchAcc?.id,
      },
      openEnrichAfter
    );
    setPreview(null);
  };

  // ==================== 预览与智能核对界面 ====================
  if (preview && previewSummary) {
    const excludedCount = preview.items.length - previewSummary.selectedItems.length;
    const reviewCount = previewSummary.selectedItems.filter((i) =>
      isPreviewItemNeedsReview(i)
    ).length;

    return (
      <div className="flex flex-col gap-3 pb-24">
        {/* 预览顶栏 */}
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                    preview.platform === 'wechat'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : preview.platform === 'alipay'
                      ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                      : preview.platform === 'bank'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {preview.platform === 'wechat'
                    ? '微信支付账单'
                    : preview.platform === 'alipay'
                    ? '支付宝账单'
                    : preview.platform === 'bank'
                    ? `${preview.bankName || '银行卡'}账单`
                    : '未识别格式'}
                </span>
                <span className="text-[11px] text-slate-400">{preview.encoding}</span>
              </div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate mt-1.5">
                {preview.fileName}
              </div>
              {preview.dateRange && (
                <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                  账单区间：{preview.dateRange.start} 至 {preview.dateRange.end}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPreview(null)}
              className="w-8 h-8 rounded-full bg-slate-100 dark:bg-white/[0.07] text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
              aria-label="取消导入"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {preview.warnings.length > 0 && (
            <div className="mt-3 rounded-xl bg-amber-500/12 text-amber-800 dark:text-amber-300 px-3 py-2 text-xs">
              {preview.warnings[0]}
            </div>
          )}

          {preview.stats.refundedOffsetCount > 0 && (
            <div className="mt-3 rounded-xl bg-teal-500/10 border border-teal-500/20 text-teal-800 dark:text-teal-200 px-3 py-2 text-[11px] leading-relaxed">
              已自动识别 <span className="font-bold">{preview.stats.refundedOffsetCount}</span> 笔退款并冲抵为
              <span className="font-bold"> 支出 ¥0（标注「退款」）</span>，对应的独立退款入账流水已自动取消勾选避免虚增收入。
            </div>
          )}

          {previewSummary.selectedItems.some((i) => i.matchReason === 'missing_detail') && (
            <div className="mt-3 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-800 dark:text-violet-200 px-3 py-2 text-[11px] leading-relaxed">
              检测到{' '}
              <span className="font-bold">
                {previewSummary.selectedItems.filter((i) => i.matchReason === 'missing_detail').length}
              </span>{' '}
              笔拼多多先用后付/缺明细账单；确认导入后可直接上传拼多多订单截图，由视觉 AI 自动补全商品名并重分类。
            </div>
          )}

          {/* 核心识别指标 */}
          <div className="grid grid-cols-3 gap-2 mt-3">
            <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] p-2.5">
              <div className="text-[10px] text-slate-400">待导入</div>
              <div className="text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {previewSummary.selectedItems.length} 笔
              </div>
            </div>
            <div className="rounded-xl bg-emerald-500/8 dark:bg-emerald-500/12 p-2.5">
              <div className="text-[10px] text-emerald-700/80 dark:text-emerald-300">自动识别率</div>
              <div className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {previewSummary.recognitionRate}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] p-2.5">
              <div className="text-[10px] text-slate-400">自动过滤</div>
              <div className="text-base font-bold tabular-nums text-slate-700 dark:text-slate-200">
                {excludedCount} 笔
              </div>
            </div>
          </div>

          {/* 自动归类结果速览 */}
          {previewSummary.categoryChips.length > 0 && (
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                本次消费自动归类概览
              </div>
              <div className="flex flex-wrap gap-1.5">
                {previewSummary.categoryChips.map((chip) => (
                  <span
                    key={chip.name}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium tabular-nums"
                    style={{
                      backgroundColor: `${chip.color}18`,
                      color: chip.color,
                    }}
                  >
                    <span>{chip.name}</span>
                    <span className="font-bold">¥{formatCompactNumber(chip.amount)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* AI 自动识别实时进度横幅 */}
        {aiClassifyingPreview && (
          <div className="rounded-2xl bg-indigo-500/12 dark:bg-indigo-500/18 border border-indigo-500/25 px-3.5 py-2.5 flex items-center gap-2.5 animate-fade-in">
            <Loader2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-indigo-950 dark:text-indigo-100">
                {aiProgressText || '正在调用 AI 深度识别本地未命中账单...'}
              </div>
              <div className="text-[10px] text-indigo-700/80 dark:text-indigo-300/80">
                模型：{visionConfig.model} · 仅发送商户与商品描述
              </div>
            </div>
          </div>
        )}

        {/* 过滤标签栏 */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              ['selected', `待导入 (${previewSummary.selectedItems.length})`],
              ['review', `待确认 (${reviewCount})`],
              ['excluded', `已过滤 (${excludedCount})`],
              ['all', `全部 (${preview.items.length})`],
            ] as ['selected' | 'review' | 'excluded' | 'all', string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setPreviewFilter(key);
                setPreviewLimit(60);
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer ${
                previewFilter === key
                  ? key === 'review'
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                  : 'bg-white dark:bg-[#131620] text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-white/[0.07]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 待确认分组内提供：AI 深度语义分类 + 视觉 AI 截图/视频识别 */}
        {previewFilter === 'review' && reviewCount > 0 && (
          <div className="rounded-2xl bg-violet-500/10 dark:bg-violet-500/15 border border-violet-500/25 p-3 space-y-2">
            <div className="flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-violet-950 dark:text-violet-100">
                  这 {reviewCount} 笔待确认可一键交给 AI 深度识别
                </div>
                <div className="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                  有商品名/商户名的直接「AI 深度分类」；缺少商品名的先用后付点「导入并识图」
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={aiClassifyingPreview}
                onClick={handleAIClassifyPreview}
                className="h-8 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                {aiClassifyingPreview ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{aiClassifyingPreview ? 'AI 深度识别中...' : 'AI 深度分类'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirm(true)}
                className="h-8 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>导入并识图</span>
              </button>
            </div>
          </div>
        )}

        {/* 逐笔核对卡片 */}
        <div className="space-y-2">
          {filteredPreviewItems.length === 0 ? (
            <div className="bg-white dark:bg-[#131620] rounded-2xl p-6 text-center text-xs text-slate-400 border border-slate-200/70 dark:border-white/[0.07]">
              {previewFilter === 'review'
                ? '太棒了！全部账单都已精准识别消费类别'
                : '当前分组没有记录'}
            </div>
          ) : (
            <>
            {filteredPreviewItems.slice(0, previewLimit).map((item) => {
              const cat = categoryMap.get(item.categoryId);
              const isEditing = editingItemId === item.id;
              const typedCats = categories.filter((c) => c.type === item.type);

              return (
                <div
                  key={item.id}
                  className={`bg-white dark:bg-[#131620] rounded-2xl p-3 border transition-colors ${
                    !item.selected
                      ? 'opacity-65 border-slate-200/60 dark:border-white/[0.05]'
                      : item.confidence === 'low'
                      ? 'border-amber-300 dark:border-amber-500/40'
                      : 'border-slate-200/70 dark:border-white/[0.07]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => toggleItemSelected(item.id)}
                      className={`mt-1 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer ${
                        item.selected
                          ? 'bg-slate-900 dark:bg-white border-slate-900 dark:border-white text-white dark:text-slate-950'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {item.selected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </div>
                          {item.product && item.product !== item.title && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {item.product}
                            </div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`text-sm font-bold tabular-nums ${
                              item.isRefunded
                                ? 'text-slate-400 dark:text-slate-500'
                                : item.type === 'income'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {item.isRefunded
                              ? '¥0.00'
                              : `${item.type === 'income' ? '+' : '-'}¥${formatCompactNumber(item.amount)}`}
                          </div>
                          {item.originalAmount && item.originalAmount > item.amount && (
                            <div className="text-[10px] text-slate-400 line-through tabular-nums">
                              原¥{formatCompactNumber(item.originalAmount)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {/* 可点击切换分类的胶囊 */}
                          <button
                            type="button"
                            onClick={() => openCategoryEditor(item)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold cursor-pointer active:scale-95 transition-transform"
                            style={{
                              backgroundColor: `${cat?.color || '#64748B'}1C`,
                              color: cat?.color || '#64748B',
                            }}
                          >
                            <span>{cat?.name || '其他'}</span>
                            <ChevronDown className="w-3 h-3" />
                          </button>

                          {item.isRefunded && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 font-semibold">
                              退款·计支出¥0
                            </span>
                          )}

                          {item.isPairedRefund && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-teal-500/12 text-teal-700 dark:text-teal-300 font-semibold">
                              已冲抵退款流水
                            </span>
                          )}

                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                              item.confidence === 'low'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {getMatchReasonLabel(item.matchReason)}
                            {item.matchedKeyword ? `·${item.matchedKeyword}` : ''}
                          </span>

                          {item.accountId && walletAccountMap.get(item.accountId) && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold">
                              {walletAccountMap.get(item.accountId)!.name}
                            </span>
                          )}

                          {item.isDuplicate && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-rose-500/12 text-rose-600 dark:text-rose-400 font-semibold">
                              已重复{item.duplicateReason ? `·${item.duplicateReason}` : ''}
                            </span>
                          )}
                          {item.isNeutral && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-white/[0.1] text-slate-600 dark:text-slate-300 font-semibold">
                              不计收支
                            </span>
                          )}
                          {item.isRefundOrClosed && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-white/[0.1] text-slate-600 dark:text-slate-300 font-semibold">
                              {item.rawStatus || '交易关闭'}
                            </span>
                          )}
                        </div>

                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {item.date} {item.time}
                        </span>
                      </div>
                      {item.refundNote && (item.isRefunded || item.isPairedRefund) && (
                        <div className="text-[10px] text-teal-700/80 dark:text-teal-300/80 mt-1">
                          {item.refundNote}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 内联分类快选与记忆规则面板 */}
                  {isEditing && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-2.5 animate-fade-in">
                      {sortedWalletAccounts.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                          <span className="text-[10px] text-slate-400 shrink-0">支付方式</span>
                          <button
                            type="button"
                            onClick={() => handleItemAccountChange(item.id, '')}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-medium shrink-0 cursor-pointer ${
                              !item.accountId
                                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-300'
                            }`}
                          >
                            跟随批量/自动
                          </button>
                          {sortedWalletAccounts.map((acc) => {
                            const active = item.accountId === acc.id;
                            const theme = getWalletTheme(acc.themeId);
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                onClick={() => handleItemAccountChange(item.id, acc.id)}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium shrink-0 cursor-pointer ${
                                  active
                                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                    : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: theme.edgeColor }}
                                />
                                <span>{acc.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 bg-indigo-50/80 dark:bg-indigo-500/10 rounded-xl px-2.5 py-2">
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900 dark:text-indigo-200 shrink-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rememberRuleOnEdit}
                            onChange={(e) => setRememberRuleOnEdit(e.target.checked)}
                            className="accent-indigo-600"
                          />
                          <span>记住规则</span>
                        </label>
                        {rememberRuleOnEdit && (
                          <input
                            type="text"
                            value={ruleKeywordDraft}
                            onChange={(e) => setRuleKeywordDraft(e.target.value)}
                            placeholder="商户或商品关键词"
                            className="flex-1 min-w-0 bg-white dark:bg-[#131620] border border-indigo-200 dark:border-indigo-400/30 rounded-lg px-2 py-0.5 text-[11px] text-slate-800 dark:text-white focus:outline-none"
                          />
                        )}
                      </div>

                      <div className="grid grid-cols-5 gap-1.5">
                        {typedCats.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => applyCategoryChange(item, c.id)}
                            className="flex flex-col items-center gap-1 py-1 rounded-xl hover:bg-slate-50 dark:hover:bg-white/[0.05] cursor-pointer"
                          >
                            <CategoryIcon
                              icon={c.icon}
                              color={c.color}
                              size="sm"
                              active={c.id === item.categoryId}
                            />
                            <span className="text-[10px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                              {c.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {filteredPreviewItems.length > previewLimit && (
              <button
                type="button"
                onClick={() => setPreviewLimit((n) => n + 60)}
                className="w-full py-2.5 rounded-2xl bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                展开更多账单（已显示 {Math.min(previewLimit, filteredPreviewItems.length)} / 共{' '}
                {filteredPreviewItems.length} 笔）
              </button>
            )}
            </>
          )}
        </div>

        {/* 底部吸底确认导入条 */}
        <div className="sticky bottom-2 z-10 bg-slate-900 dark:bg-[#1E2433] dark:border dark:border-white/[0.12] text-white rounded-2xl p-3 shadow-xl space-y-2">
          {sortedWalletAccounts.length > 0 && (
            <div className="flex items-center justify-between gap-2 text-[11px] border-b border-white/10 pb-2">
              <span className="opacity-80 shrink-0">支付方式</span>
              <select
                value={batchAccountId}
                onChange={(e) => setBatchAccountId(e.target.value)}
                className="flex-1 max-w-[220px] bg-white/10 border border-white/15 rounded-lg px-2 py-1 text-[11px] font-medium text-white focus:outline-none cursor-pointer"
              >
                <option value="" className="bg-slate-900 text-white">
                  自动按账单渠道识别（默认）
                </option>
                {sortedWalletAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id} className="bg-slate-900 text-white">
                    全部记入：{acc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer select-none border-b border-white/10 pb-2">
            <span className="flex items-center gap-2 min-w-0">
              <input
                type="checkbox"
                checked={syncWalletOnImport}
                onChange={(e) => setSyncWalletOnImport(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-emerald-400 shrink-0"
              />
              <span className="truncate opacity-90">
                {preview.latestBankBalance
                  ? `同步更新「${
                      (batchAccountId && walletAccountMap.get(batchAccountId)?.name) ||
                      preview.latestBankBalance.bankName
                    }」余额至 ¥${formatCompactNumber(preview.latestBankBalance.balance)}`
                  : batchAccountId && walletAccountMap.get(batchAccountId)
                  ? `同步增减「${walletAccountMap.get(batchAccountId)!.name}」余额`
                  : '同步增减对应钱包卡片余额'}
              </span>
            </span>
            {!preview.latestBankBalance && syncWalletOnImport && (
              <span className="text-[10px] font-semibold tabular-nums text-emerald-300 shrink-0">
                {previewSummary.totalIncome - previewSummary.totalExpense >= 0 ? '+' : '-'}¥
                {formatCompactNumber(
                  Math.abs(previewSummary.totalIncome - previewSummary.totalExpense)
                )}
              </span>
            )}
          </label>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold tabular-nums">
                已选 {previewSummary.selectedItems.length} 笔账单
              </div>
              <div className="text-[11px] opacity-75 tabular-nums truncate">
                支出 ¥{formatCompactNumber(previewSummary.totalExpense)}
                {previewSummary.totalIncome > 0
                  ? ` · 收入 ¥${formatCompactNumber(previewSummary.totalIncome)}`
                  : ''}
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleConfirm(false)}
              className="px-4 h-10 rounded-xl bg-emerald-500 text-white font-semibold text-xs flex items-center gap-1.5 shrink-0 active:scale-95 transition-transform cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>确认导入</span>
            </button>
          </div>
        </div>

        {/* 本地无法识别时：授权调用 AI 确认弹窗 */}
        {showAiAuthModal &&
          (() => {
            const unknownItems = getAiClassifiableUnknowns(preview.items);
            if (unknownItems.length === 0) return null;
            const hasKey = Boolean(visionConfig.apiKey.trim());
            return (
              <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-3 animate-fade-in">
                <div className="w-full max-w-[400px] bg-white dark:bg-[#161925] rounded-[26px] p-5 border border-slate-200/80 dark:border-white/[0.1] shadow-2xl space-y-3.5 animate-slide-up">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-9 h-9 rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <Sparkles className="w-4.5 h-4.5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          本地有 {unknownItems.length} 笔账单无法识别
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          是否授权调用 AI 深度语义识别？
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAiAuthModal(false)}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* 待发送条目透明预览 */}
                  <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      未命中本地词库与机器学习的示例账单：
                    </div>
                    <div className="space-y-1">
                      {unknownItems.slice(0, 3).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          <span className="truncate">
                            · {item.merchant || item.title}
                            {item.product && item.product !== item.merchant
                              ? `（${item.product}）`
                              : ''}
                          </span>
                          <span className="text-slate-400 tabular-nums shrink-0">
                            ¥{formatCompactNumber(item.amount)}
                          </span>
                        </div>
                      ))}
                      {unknownItems.length > 3 && (
                        <div className="text-[10px] text-slate-400">
                          ...等共 {unknownItems.length} 笔
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                    <span>
                      隐私保护：仅将上述商户名与商品描述发送至当前配置的 AI（
                      <strong className="text-slate-700 dark:text-slate-200">
                        {visionConfig.model || '未选择'}
                      </strong>
                      ），绝不上传交易单号、余额或个人身份信息。
                    </span>
                  </div>

                  {hasKey ? (
                    <div className="space-y-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAiAuthModal(false);
                          void runAIClassifyItems(unknownItems);
                        }}
                        className="w-full h-10 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>仅本次授权调用 AI 识别</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateVisionConfig({ autoClassifyUnknown: true });
                          setShowAiAuthModal(false);
                          onNotify('已开启自动授权（可在设置中随时关闭）');
                          void runAIClassifyItems(unknownItems);
                        }}
                        className="w-full h-9 rounded-xl bg-violet-500/12 hover:bg-violet-500/20 text-violet-700 dark:text-violet-300 text-xs font-semibold cursor-pointer"
                      >
                        始终授权（以后本地识别不出自动调用 AI）
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAiAuthModal(false)}
                        className="w-full h-8 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] text-xs font-medium cursor-pointer"
                      >
                        暂不调用，我手动确认
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-0.5">
                      <div className="rounded-xl bg-amber-500/12 text-amber-800 dark:text-amber-300 px-3 py-2 text-[11px]">
                        尚未配置 AI API Key（推荐使用智谱 <code className="font-mono">glm-4v-flash</code>，免费额度直接可用）
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setShowAiAuthModal(false)}
                          className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                        >
                          先手动分类
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAiAuthModal(false);
                            onOpenSettings();
                          }}
                          className="h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          去设置配置 Key
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
      </div>
    );
  }

  // ==================== 默认导账入口页 ====================
  return (
    <div className="flex flex-col gap-3 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">导入账单</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            支持微信、支付宝及各大银行流水自动归类
          </p>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold shrink-0">
          <ShieldCheck className="w-3 h-3" />
          <span>本地解析</span>
        </span>
      </div>

      {/* 主上传卡片（内置示例体验底栏，减少卡片堆叠） */}
      <div className="bg-white dark:bg-[#131620] rounded-[24px] border border-slate-200/70 dark:border-white/[0.07] overflow-hidden shadow-xs">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`p-5 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'bg-slate-50 dark:bg-white/[0.05]'
              : 'hover:bg-slate-50/50 dark:hover:bg-white/[0.02]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.txt,.pdf,application/pdf"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <div className="w-11 h-11 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 mx-auto flex items-center justify-center shadow-sm">
            <Upload className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-3">
            {parsing ? '正在解析并智能识别分类...' : '选择账单文件（CSV / Excel / PDF）'}
          </h3>
          <p className="text-[11px] text-slate-400 mt-1">
            支持加密银行 PDF 本地解锁 · 充值与转出自动过滤
          </p>
          <div className="flex flex-wrap items-center justify-center gap-1.5 mt-3">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
              <FileSpreadsheet className="w-3 h-3" />
              微信支付
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-blue-500/10 text-blue-700 dark:text-blue-400">
              <FileSpreadsheet className="w-3 h-3" />
              支付宝
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/12 text-amber-700 dark:text-amber-300">
              <FileSpreadsheet className="w-3 h-3" />
              银行卡 Excel/PDF
            </span>
          </div>
        </div>

        {/* 一键体验模拟账单紧凑底栏 */}
        <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-white/[0.025] border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 text-[11px] text-slate-400 shrink-0">
            <Sparkles className="w-3 h-3 text-amber-500" />
            <span>先体验示例</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleLoadSample('wechat')}
              className="px-2.5 h-7 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold text-[11px] transition-colors cursor-pointer"
            >
              微信
            </button>
            <button
              type="button"
              onClick={() => handleLoadSample('alipay')}
              className="px-2.5 h-7 rounded-lg bg-blue-500/12 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 font-semibold text-[11px] transition-colors cursor-pointer"
            >
              支付宝
            </button>
            <button
              type="button"
              onClick={() => handleLoadSample('bank')}
              className="px-2.5 h-7 rounded-lg bg-amber-500/15 hover:bg-amber-500/22 text-amber-800 dark:text-amber-300 font-semibold text-[11px] transition-colors cursor-pointer"
            >
              招行
            </button>
          </div>
        </div>
      </div>

      {/* 视觉 AI 订单补全统一入口（有缺明细时高亮计数，平时保持清爽待命） */}
      <div
        className={`rounded-[22px] p-3.5 border flex items-center justify-between gap-3 ${
          unclearExistingCount > 0
            ? 'bg-violet-500/10 dark:bg-violet-500/15 border-violet-500/25'
            : 'bg-white dark:bg-[#131620] border-slate-200/70 dark:border-white/[0.07]'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
            <Camera className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                截图 / 视频 AI 补全订单
              </span>
              {unclearExistingCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-violet-600 text-white shrink-0">
                  {unclearExistingCount} 笔待补
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
              专治拼多多先用后付等缺商品名的账单
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenOrderEnrich}
          className="px-3 h-8 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold shrink-0 cursor-pointer active:scale-95 transition-transform"
        >
          {unclearExistingCount > 0 ? '去补全' : '上传识别'}
        </button>
      </div>

      {/* 如何导出教程折叠卡片 */}
      <div className="bg-white dark:bg-[#131620] rounded-[22px] border border-slate-200/70 dark:border-white/[0.07] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full px-4 py-3.5 flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-slate-400" />
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              如何导出微信 / 支付宝 / 银行卡账单？
            </span>
          </div>
          {showGuide ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </button>

        {showGuide && (
          <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-white/[0.06] space-y-3">
            <div className="inline-flex bg-slate-100 dark:bg-white/[0.07] p-0.5 rounded-xl">
              <button
                type="button"
                onClick={() => setGuideTab('wechat')}
                className={`px-3 py-1 rounded-[10px] text-xs font-semibold cursor-pointer ${
                  guideTab === 'wechat'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                微信支付步骤
              </button>
              <button
                type="button"
                onClick={() => setGuideTab('alipay')}
                className={`px-3 py-1 rounded-[10px] text-xs font-semibold cursor-pointer ${
                  guideTab === 'alipay'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                支付宝步骤
              </button>
              <button
                type="button"
                onClick={() => setGuideTab('bank')}
                className={`px-3 py-1 rounded-[10px] text-xs font-semibold cursor-pointer ${
                  guideTab === 'bank'
                    ? 'bg-white dark:bg-slate-800 text-amber-600 dark:text-amber-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                银行卡步骤
              </button>
            </div>

            {guideTab === 'wechat' ? (
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal pl-4 leading-relaxed">
                <li>打开微信 → 我 → 服务 → 钱包 → 右上角「账单」</li>
                <li>点击右上角「常见问题」→「下载账单」→ 选择「用于个人对账」</li>
                <li>选择账单时间范围并填写邮箱，收到邮件后用微信提供的密码解压 ZIP</li>
                <li>将解压得到的 <code className="font-semibold">.csv</code> 或 <code className="font-semibold">.xlsx</code> 文件在此处导入即可</li>
              </ol>
            ) : guideTab === 'alipay' ? (
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal pl-4 leading-relaxed">
                <li>打开支付宝 → 我的 → 账单 → 右上角「···」</li>
                <li>点击「开具交易流水证明」→ 选择「用于个人对账」</li>
                <li>选择时间范围并填写邮箱，用支付宝通知里的解压密码解压压缩包</li>
                <li>将里面的 <code className="font-semibold">.csv</code> 文件直接导入，App 会自动转码中文防乱码</li>
              </ol>
            ) : (
              <div className="space-y-2.5">
                {/* 银行选择小标签 */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['cmb', '招商银行'],
                      ['icbc', '工商银行'],
                      ['ccb', '建设银行'],
                      ['abc', '农业银行'],
                      ['boc', '中国银行'],
                      ['other', '其他银行'],
                    ] as [typeof bankGuideId, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setBankGuideId(id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                        bankGuideId === id
                          ? 'bg-amber-600 text-white'
                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* 对应银行 App 导出步骤 */}
                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 list-decimal pl-4 leading-relaxed">
                  {bankGuideId === 'cmb' && (
                    <>
                      <li>打开 <strong>招商银行 App</strong> → 点顶部搜索框搜 <strong>「流水打印」</strong>（或：我的 → 银行卡 → 选对应卡 → 交易明细 → 右上角导出/打印）</li>
                      <li>选择时间范围与导出格式：<strong>PDF / Excel / CSV 均可直接导入</strong>（建议勾选「带交易对手信息」）</li>
                      <li>勾选 <strong>「导出到邮箱」</strong>，收到文件保存到手机（如为 ZIP 请先解压）</li>
                      <li>回到「轻账」直接选择 <code className="font-semibold">.pdf / .xlsx / .csv</code>（加密 PDF 会弹窗输入密码本地解锁）</li>
                    </>
                  )}
                  {bankGuideId === 'icbc' && (
                    <>
                      <li>打开 <strong>中国工商银行 App</strong> → 顶部搜索 <strong>「历史明细打印」</strong>（或：我的 → 我的账户 → 选卡 → 查询明细 → 打印/导出）</li>
                      <li>选择起止日期、币种，<strong>Excel (.xls / .xlsx)、CSV 或电子版 PDF 均已支持</strong></li>
                      <li>填写邮箱接收并保存（若有密码请按工行页面提示输入密码）</li>
                      <li>在「轻账」导入该文件，会自动识别 <strong>工商银行</strong> 及收入/支出/紧凑日期</li>
                    </>
                  )}
                  {bankGuideId === 'ccb' && (
                    <>
                      <li>打开 <strong>中国建设银行 App</strong> → 顶部搜索 <strong>「活期账户交易明细申请」</strong>（或：我的 → 账户 → 活期明细 → 导出/打印）</li>
                      <li>选择查询时间段与邮箱地址，<strong>Excel / CSV / PDF 均已支持</strong>（如为压缩包请先解压）</li>
                      <li>查收邮件下载明细并保存至手机文件管理</li>
                      <li>回到「轻账」选择该文件即可自动解析分类</li>
                    </>
                  )}
                  {bankGuideId === 'abc' && (
                    <>
                      <li>打开 <strong>中国农业银行 App</strong> → 顶部搜索 <strong>「明细导出 / 电子回单 / 流水打印」</strong>（或：我的账户 → 查询明细 → 右上角更多 → 导出）</li>
                      <li>设定时间范围，<strong>电子版 PDF / Excel / CSV 均支持</strong>，发送至邮箱</li>
                      <li>下载并解压文件（加密 PDF 可在轻账内直接输入密码本地解锁）</li>
                      <li>回到「轻账」点击上传，自动识别 <strong>农业银行</strong> 流水</li>
                    </>
                  )}
                  {bankGuideId === 'boc' && (
                    <>
                      <li>打开 <strong>中国银行 App</strong> → 顶部搜索 <strong>「交易流水打印 / 明细导出」</strong>（或：账户管理 → 选卡 → 交易明细 → 导出/打印）</li>
                      <li>选择起止时间，<strong>PDF / Excel / CSV 均已支持</strong>，提交发送到邮箱</li>
                      <li>收到邮件下载保存到手机（如为加密 ZIP 先解压）</li>
                      <li>回到「轻账」上传文件，自动识别 <strong>中国银行</strong> 及收支方向</li>
                    </>
                  )}
                  {bankGuideId === 'other' && (
                    <>
                      <li>打开对应手机银行 App（支持 <strong>交行 / 邮储 / 浦发 / 中信 / 兴业 / 平安 / 广发 / 民生 / 光大 / 华夏 / 北京银行 / 上海银行 / 微众 / 网商银行</strong> 等）</li>
                      <li>在首页搜索框输入 <strong>「流水导出」「明细导出」「历史明细」或「账单下载」</strong></li>
                      <li>导出 <strong>电子版 PDF / Excel (.xlsx / .xls) / CSV 均已支持</strong></li>
                      <li>保存到手机或解压后在此上传即可通用识别（加密 PDF 支持本地输入密码）</li>
                    </>
                  )}
                </ol>

                {/* 通用提示 */}
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed space-y-1">
                  <div>
                    <strong>小贴士 1（已支持 PDF）：</strong>现已直接支持 <strong>CSV / XLSX / XLS / PDF</strong>（含加密银行 PDF 本地解锁）；若为纯图片扫描件 PDF，建议导出电子版 PDF 或改用「截图视觉 AI」。
                  </div>
                  <div>
                    <strong>小贴士 2（防重复记账）：</strong>若银行流水里包含「财付通 / 微信支付 / 支付宝」代扣记录且你已导过微信/支付宝账单，导入预览页会自动提醒，取消勾选即可。
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 最近导入记录 */}
      {importHistory.length > 0 && (
        <div className="bg-white dark:bg-[#131620] rounded-[22px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
            <History className="w-4 h-4 text-slate-400" />
            <span>最近导入记录</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
            {importHistory.slice(0, 5).map((entry) => (
              <div key={entry.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                        entry.platform === 'wechat'
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                          : entry.platform === 'alipay'
                          ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {entry.platform === 'wechat'
                        ? '微信'
                        : entry.platform === 'alipay'
                        ? '支付宝'
                        : entry.bankName || '银行卡'}
                    </span>
                    <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      {entry.fileName}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                    导入 {entry.importedCount} 笔 · 跳过 {entry.skippedCount} 笔
                  </div>
                </div>
                <div className="text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100 shrink-0">
                  支 ¥{formatCompactNumber(entry.totalExpense)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 加密 PDF 本地密码解锁弹窗 */}
      {pendingPdfFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4 animate-fade-in">
          <form
            onSubmit={handleSubmitPdfPassword}
            className="w-full max-w-[360px] bg-white dark:bg-[#131620] rounded-[24px] p-5 border border-slate-200/70 dark:border-white/[0.08] shadow-2xl space-y-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Lock className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    输入 PDF 解密密码
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate max-w-[210px]">
                    {pendingPdfFile.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingPdfFile(null);
                  setPdfPassword('');
                  setPdfPasswordError(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              该银行 PDF 已加密，常见密码为银行短信/邮件中的 <strong>6 位提取码</strong> 或 <strong>身份证后 6 位</strong>。密码仅在本地内存解密，绝不上传。
            </p>

            <div className="space-y-1.5">
              <input
                type="password"
                value={pdfPassword}
                onChange={(e) => {
                  setPdfPassword(e.target.value);
                  setPdfPasswordError(null);
                }}
                placeholder="请输入 PDF 打开密码"
                autoFocus
                className="w-full h-10 bg-slate-50 dark:bg-white/[0.05] border border-slate-200 dark:border-white/[0.1] rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
              />
              {pdfPasswordError && (
                <div className="text-[11px] text-red-500 font-medium">{pdfPasswordError}</div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setPendingPdfFile(null);
                  setPdfPassword('');
                  setPdfPasswordError(null);
                }}
                className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={parsing}
                className="h-9 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                {parsing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>解锁并解析</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
