import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Loader2,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { SAMPLE_PDD_ORDERS_TEXT } from '../data/sampleBills';
import { Category, CategoryRule, Transaction } from '../types/ledger';
import { formatCompactNumber } from '../utils/format';
import {
  ExtractedOrder,
  OrderMatchCandidate,
  extractOrdersFromText,
  isPendingReviewBill,
  isUnclearBill,
  matchOrdersToTransactions,
} from '../utils/orderMatcher';
import {
  VISION_AI_PRESETS,
  VisionAIConfig,
  extractOrdersWithLocalOCR,
  extractOrdersWithVisionAI,
} from '../utils/visionOrderExtractor';
import { CategoryIcon } from './CategoryIcon';

export interface BackfillUpdate {
  transactionId: string;
  productName: string;
  shopName?: string;
  categoryId: string;
  matchedKeyword?: string;
}

interface OrderEnrichSheetProps {
  open: boolean;
  transactions: Transaction[];
  categories: Category[];
  customRules: CategoryRule[];
  visionConfig: VisionAIConfig;
  focusTransactionId?: string | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onApplyBackfills: (updates: BackfillUpdate[]) => void;
  onBackgroundStateChange?: (state: {
    processing: boolean;
    progressText: string;
    readyCount: number;
  }) => void;
  onNotify: (msg: string) => void;
}

export const OrderEnrichSheet: React.FC<OrderEnrichSheetProps> = ({
  open,
  transactions,
  categories,
  customRules,
  visionConfig,
  focusTransactionId,
  onClose,
  onOpenSettings,
  onApplyBackfills,
  onBackgroundStateChange,
  onNotify,
}) => {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [mode, setMode] = useState<'vision' | 'paste'>('vision');

  const [processing, setProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [partialNotice, setPartialNotice] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [matches, setMatches] = useState<OrderMatchCandidate[]>([]);

  // 关闭弹窗时不再强行中断正在进行的 AI 识别，而是转为后台运行并同步进度给顶部浮条
  useEffect(() => {
    onBackgroundStateChange?.({
      processing,
      progressText,
      readyCount: matches.length,
    });
  }, [processing, progressText, matches.length, onBackgroundStateChange]);

  const handleCloseSheet = () => {
    if (processing) {
      onNotify('AI 已转入后台继续识别，可自由浏览其他页面，完成后点顶部提示查看');
    }
    onClose();
  };

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories]
  );

  const txMap = useMemo(
    () => new Map(transactions.map((t) => [t.id, t])),
    [transactions]
  );

  const unclearBills = useMemo(() => {
    const list = transactions.filter(
      (t) => isPendingReviewBill(t) || (focusTransactionId && t.id === focusTransactionId)
    );
    list.sort((a, b) => {
      if (focusTransactionId) {
        if (a.id === focusTransactionId) return -1;
        if (b.id === focusTransactionId) return 1;
      }
      const ua = isUnclearBill(a) ? 1 : 0;
      const ub = isUnclearBill(b) ? 1 : 0;
      return ub - ua;
    });
    return list;
  }, [transactions, focusTransactionId]);

  if (!open) return null;

  const runMatching = (orders: ExtractedOrder[]) => {
    if (orders.length === 0) {
      setErrorMsg('未识别到有效商品名称，请粘贴商品名称（如：纯棉男袜、每日坚果）或上传清晰订单截图。');
      return;
    }
    const matched = matchOrdersToTransactions(orders, transactions, customRules, categories, {
      focusTransactionId,
    });
    setMatches(matched);
    const hitCount = matched.filter((m) => m.matchedTransactionId !== null).length;
    onNotify(
      hitCount > 0
        ? `识别出 ${orders.length} 笔商品，已自动对齐 ${hitCount} 笔账单`
        : `已识别 ${orders.length} 笔商品并自动推荐分类，请在下方选择对应账单即可写入`
    );
  };

  const handleStopRecognition = () => {
    abortRef.current?.abort();
    setProgressText('正在停止并保留已识别到的订单...');
  };

  const handleImageUpload = async (files: FileList | null, engine: 'ai' | 'ocr') => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    setErrorMsg(null);
    setPartialNotice(null);

    if (engine === 'ai' && !visionConfig.apiKey.trim()) {
      setErrorMsg('尚未配置视觉 AI 的 API Key，请点击上方「去设置配置」填写 Key，或先使用「无 Key 先看示例效果」/ 本地免费 OCR。');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setProcessing(true);

    try {
      if (engine === 'ai') {
        // 把当前待补全账单的金额与日期线索喂给视觉 AI，大幅提升拼多多/淘宝订单对齐命中率
        const targetHints = unclearBills.slice(0, 18).map((b) => ({
          amount: b.amount,
          date: b.date,
          merchant: b.merchant,
        }));
        const result = await extractOrdersWithVisionAI(
          fileArr,
          visionConfig,
          setProgressText,
          controller.signal,
          {
            targetHints,
            onPartialOrders: (partialOrders) => {
              // 边识别边实时刷新对齐结果，长图或长录屏无需等全部结束才能看到进展
              if (partialOrders.length > 0) {
                const liveMatched = matchOrdersToTransactions(
                  partialOrders,
                  transactions,
                  customRules,
                  categories
                );
                setMatches(liveMatched);
              }
            },
          }
        );
        const noticeParts: string[] = [];
        if (result.aborted) {
          noticeParts.push(
            result.orders.length > 0
              ? `已手动停止，保留了前面识别出的 ${result.orders.length} 笔订单`
              : '已停止识别'
          );
        } else if (result.warnings.length > 0) {
          noticeParts.push(`部分画面跳过（${result.warnings.length} 条）：${result.warnings[0]}`);
        }
        if (result.ignoredRefundCount && result.ignoredRefundCount > 0) {
          noticeParts.push(
            `已自动忽略 ${result.ignoredRefundCount} 笔已退款/交易关闭订单（不计入消费）`
          );
        }
        if (result.skippedDuplicateFrames && result.skippedDuplicateFrames > 0) {
          noticeParts.push(`跳过 ${result.skippedDuplicateFrames} 帧静止重复画面`);
        }
        if (noticeParts.length > 0) {
          setPartialNotice(noticeParts.join('；'));
        }

        if (result.orders.length > 0) {
          runMatching(result.orders);
        } else if (!result.aborted) {
          if (result.ignoredRefundCount && result.ignoredRefundCount > 0) {
            setMatches([]);
            onNotify(`已自动忽略 ${result.ignoredRefundCount} 笔退款/关闭订单，无有效新增消费`);
          } else {
            runMatching(result.orders);
          }
        }
      } else {
        const { orders, rawText, aborted } = await extractOrdersWithLocalOCR(
          fileArr,
          setProgressText,
          controller.signal
        );
        if (rawText) setPasteText(rawText);
        if (aborted) {
          setPartialNotice(
            orders.length > 0 ? `已手动停止，保留了已识别出的 ${orders.length} 笔订单` : '已停止识别'
          );
        }
        if (orders.length > 0 || !aborted) {
          runMatching(orders);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPartialNotice('已停止识别');
      } else {
        setErrorMsg(err instanceof Error ? err.message : '识别失败，请检查网络或接口配置');
      }
    } finally {
      abortRef.current = null;
      setProcessing(false);
      setProgressText('');
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleParsePastedText = (textOverride?: string) => {
    const src = (textOverride ?? pasteText).trim();
    if (!src) {
      setErrorMsg('请先粘贴拼多多/淘宝订单文字，或点击「加载示例订单」体验');
      return;
    }
    setErrorMsg(null);
    const orders = extractOrdersFromText(src);
    runMatching(orders);
  };

  const handleLoadSampleOrders = () => {
    setPasteText(SAMPLE_PDD_ORDERS_TEXT);
    setMode('paste');
    handleParsePastedText(SAMPLE_PDD_ORDERS_TEXT);
  };

  const selectedMatches = matches.filter((m) => m.selected && m.matchedTransactionId);

  const handleConfirmBackfill = () => {
    if (selectedMatches.length === 0) {
      onNotify('请至少勾选 1 笔成功对齐的订单');
      return;
    }

    const updates: BackfillUpdate[] = selectedMatches.map((m) => ({
      transactionId: m.matchedTransactionId!,
      productName: m.order.productName,
      shopName: m.order.shopName,
      categoryId: m.suggestedCategoryId,
      matchedKeyword: m.suggestedKeyword,
    }));

    onApplyBackfills(updates);
    setMatches([]);
    setPasteText('');
    onClose();
  };

  const activePreset = VISION_AI_PRESETS.find((p) => p.id === visionConfig.presetId);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] animate-fade-in">
      <div className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl overflow-hidden animate-sheet-up flex flex-col max-h-[92dvh]">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                视觉 AI 补全商品明细
              </h3>
              <p className="text-[11px] text-slate-400">
                专治微信「拼多多先用后付」不显示商品名
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCloseSheet}
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 主体内容 */}
        <div className="p-4 space-y-3.5 overflow-y-auto no-scrollbar">
          {/* 当前待补全的缺明细账单提示 */}
          <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25 p-3">
            <div className="flex items-center justify-between text-xs font-semibold text-amber-900 dark:text-amber-200 mb-1.5">
              <span>当前待确认 / 缺明细账单（{unclearBills.length} 笔）</span>
              <span className="text-[10px] font-normal text-amber-700/80 dark:text-amber-300/80">
                自动按实付金额对齐
              </span>
            </div>
            {unclearBills.length === 0 ? (
              <div className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                当前所有账单均已明确商品名！若需补充其他账单，也可直接上传截图按金额匹配。
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {unclearBills.slice(0, 6).map((tx) => (
                  <span
                    key={tx.id}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium tabular-nums ${
                      tx.id === focusTransactionId
                        ? 'bg-amber-500 text-white'
                        : 'bg-white/90 dark:bg-[#131620] text-amber-900 dark:text-amber-200 border border-amber-200/70 dark:border-amber-500/20'
                    }`}
                  >
                    <span>{tx.date.slice(5)}</span>
                    <span className="truncate max-w-[84px]">{tx.merchant || tx.title}</span>
                    <span className="font-bold">¥{formatCompactNumber(tx.amount)}</span>
                  </span>
                ))}
                {unclearBills.length > 6 && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-300 px-1">
                    +{unclearBills.length - 6} 笔
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 方式切换：视觉 AI 截图识别 vs 粘贴订单文字 */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 dark:bg-white/[0.06] p-1 rounded-2xl">
            <button
              type="button"
              onClick={() => setMode('vision')}
              className={`h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === 'vision'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>上传截图 · 视觉 AI</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === 'paste'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>粘贴文字 / 体验示例</span>
            </button>
          </div>

          {/* 模式一：视觉 AI 截图上传 */}
          {mode === 'vision' && (
            <div className="space-y-3">
              {/* 当前视觉 AI 状态精简条（预设与 Key 统一在「设置」页管理） */}
              <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {activePreset?.name || '自定义模型'} · {visionConfig.model || '未选择'}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                        visionConfig.apiKey.trim()
                          ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {visionConfig.apiKey.trim() ? '已就绪' : '未填 Key'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.1] text-[11px] font-semibold text-violet-600 dark:text-violet-300 shrink-0 cursor-pointer"
                >
                  <Settings className="w-3 h-3" />
                  <span>{visionConfig.apiKey.trim() ? '更改设置' : '去设置配置'}</span>
                </button>
              </div>

              {/* 上传拼多多订单截图或录屏视频区 */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={(e) => handleImageUpload(e.target.files, 'ai')}
              />

              <div className="rounded-2xl border-2 border-dashed border-violet-300/80 dark:border-violet-500/35 bg-violet-50/40 dark:bg-violet-500/[0.06] p-5 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-violet-600 text-white mx-auto flex items-center justify-center shadow-sm">
                  {processing ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Camera className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {processing
                      ? progressText || '正在识别订单画面...'
                      : '上传拼多多「我的订单」截图或录屏视频'}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    支持多选截图，或上传滑屏录制的 <span className="font-semibold">MP4 / MOV / WebM 视频</span>（自动抽帧并跨帧去重）
                  </p>
                </div>

                <div className="flex items-center justify-center gap-2 pt-1">
                  {processing ? (
                    <button
                      type="button"
                      onClick={handleStopRecognition}
                      className="px-4 h-9 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>停止识别（保留已完成）</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => imageInputRef.current?.click()}
                        className="px-4 h-9 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        选择截图 / 视频
                      </button>
                      <button
                        type="button"
                        onClick={handleLoadSampleOrders}
                        className="px-3 h-9 rounded-xl bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.1] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        无 Key 先看示例效果
                      </button>
                    </>
                  )}
                </div>

                <div className="pt-1">
                  <label className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 underline cursor-pointer">
                    不想填 API Key？改用本地免费 OCR 识别截图 / 视频
                    <input
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      disabled={processing}
                      className="hidden"
                      onChange={(e) => handleImageUpload(e.target.files, 'ocr')}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* 模式二：粘贴订单文字（只需商品名字，不用写价格！） */}
          {mode === 'paste' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  直接粘贴商品/订单名字即可（不用写价格）
                </span>
                <button
                  type="button"
                  onClick={handleLoadSampleOrders}
                  className="text-[11px] font-semibold text-violet-600 dark:text-violet-400 cursor-pointer"
                >
                  载入示例订单
                </button>
              </div>
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'直接输入或粘贴商品名字（每行一个，不用写价格）：\n冬季加绒打底袜女秋冬穿搭显瘦\n每日坚果零食大礼包\n\n（如果带上价格如 68.90，还会按金额自动匹配账单）'}
                className="w-full rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] p-3 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-violet-400"
              />
              <button
                type="button"
                onClick={() => handleParsePastedText()}
                className="w-full h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer"
              >
                智能识别分类并匹配账单
              </button>
            </div>
          )}

          {/* 局部跳过或取消提示 */}
          {partialNotice && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              {partialNotice}
            </div>
          )}

          {/* 错误提示 */}
          {errorMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* 识别对齐预览列表 */}
          {matches.length > 0 && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                  匹配与重分类预览（{selectedMatches.length}/{matches.length} 笔已对齐）
                </h4>
              </div>

              {matches.map((item, idx) => {
                const matchedTx = item.matchedTransactionId
                  ? txMap.get(item.matchedTransactionId)
                  : null;
                const nextCat = categoryMap.get(item.suggestedCategoryId);

                return (
                  <div
                    key={item.order.id}
                    className={`rounded-2xl p-3 border space-y-2 ${
                      matchedTx
                        ? 'bg-white dark:bg-white/[0.03] border-emerald-300/80 dark:border-emerald-500/35'
                        : 'bg-slate-50 dark:bg-white/[0.02] border-slate-200/70 dark:border-white/[0.06] opacity-75'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        disabled={!matchedTx}
                        onClick={() =>
                          setMatches((prev) =>
                            prev.map((m, i) =>
                              i === idx ? { ...m, selected: !m.selected } : m
                            )
                          )
                        }
                        className={`mt-0.5 w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 ${
                          item.selected && matchedTx
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {item.selected && matchedTx && (
                          <Check className="w-3 h-3" strokeWidth={3} />
                        )}
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                            {item.order.productName}
                          </div>
                          <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                            {item.order.amount > 0
                              ? `¥${formatCompactNumber(item.order.amount)}`
                              : '未填价格'}
                          </span>
                        </div>
                        {item.order.shopName && (
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            店铺：{item.order.shopName}
                            {item.order.orderDate ? ` · 下单 ${item.order.orderDate}` : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 对齐到的原微信/支付宝账单 + 新分类（始终保持下拉可重新切换或取消绑定，选错日期随时可改） */}
                    {matchedTx ? (
                      <div className="pl-6 space-y-2">
                        {(() => {
                          const optionIds = Array.from(
                            new Set([
                              matchedTx.id,
                              ...item.candidateTransactionIds,
                              ...unclearBills.map((u) => u.id),
                            ])
                          );
                          return (
                            <div className="flex items-center gap-1.5 text-[11px] bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5">
                              <span className="text-slate-400 shrink-0">匹配账单：</span>
                              <select
                                value={item.matchedTransactionId || ''}
                                onChange={(e) => {
                                  const nextId = e.target.value || null;
                                  setMatches((prev) =>
                                    prev.map((m, i) =>
                                      i === idx
                                        ? {
                                            ...m,
                                            matchedTransactionId: nextId,
                                            selected: Boolean(nextId),
                                          }
                                        : m
                                    )
                                  );
                                }}
                                className="flex-1 min-w-0 bg-transparent text-[11px] font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                              >
                                <option value="">暂不匹配（取消绑定）</option>
                                {optionIds.map((cid) => {
                                  const cTx = txMap.get(cid);
                                  if (!cTx) return null;
                                  return (
                                    <option key={cid} value={cid}>
                                      {cTx.date} {cTx.merchant || cTx.title} (¥{formatCompactNumber(cTx.amount)})
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                          );
                        })()}

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            {item.matchBasis === 'name_and_amount' ? (
                              <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                                店名+金额双重确认
                              </span>
                            ) : item.matchBasis === 'ecommerce_bnpl_date' ? (
                              <span className="px-1.5 py-0.5 rounded-md bg-violet-500/12 text-violet-700 dark:text-violet-300 text-[10px] font-semibold">
                                先用后付·金额+日期对齐
                              </span>
                            ) : (
                              <>
                                <span>已手动绑定</span>
                                <ArrowRight className="w-3 h-3" />
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {nextCat && (
                              <CategoryIcon
                                icon={nextCat.icon}
                                color={nextCat.color}
                                size="xs"
                              />
                            )}
                            <select
                              value={item.suggestedCategoryId}
                              onChange={(e) =>
                                setMatches((prev) =>
                                  prev.map((m, i) =>
                                    i === idx
                                      ? { ...m, suggestedCategoryId: e.target.value }
                                      : m
                                  )
                                )
                              }
                              className="bg-slate-100 dark:bg-white/[0.08] rounded-lg px-2 py-1 text-xs font-semibold text-slate-800 dark:text-white focus:outline-none"
                            >
                              {expenseCategories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="pl-6 space-y-1.5">
                        <div className="text-[11px] text-slate-400">
                          {item.order.amount > 0
                            ? `未找到店名与金额（¥${formatCompactNumber(item.order.amount)}）同时吻合的账单，已防止误绑，可手动指定：`
                            : `已自动推荐分类「${nextCat?.name || '其他'}」，请选择要补全的待确认账单：`}
                        </div>
                        {unclearBills.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              const nextId = e.target.value || null;
                              if (!nextId) return;
                              setMatches((prev) =>
                                prev.map((m, i) =>
                                  i === idx
                                    ? { ...m, matchedTransactionId: nextId, selected: true }
                                    : m
                                )
                              );
                            }}
                            className="w-full bg-slate-100 dark:bg-white/[0.06] rounded-xl px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-slate-300 focus:outline-none"
                          >
                            <option value="">可手动绑定到某笔待确认账单...</option>
                            {unclearBills.map((uTx) => (
                              <option key={uTx.id} value={uTx.id}>
                                {uTx.date} {uTx.merchant || uTx.title} · ¥{formatCompactNumber(uTx.amount)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部确认回填按钮 */}
        {matches.length > 0 && (
          <div className="px-4 pt-3 safe-pb border-t border-slate-100 dark:border-white/[0.06] bg-white dark:bg-[#131620]">
            <button
              type="button"
              disabled={selectedMatches.length === 0}
              onClick={handleConfirmBackfill}
              className="w-full h-11 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold text-sm flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>确认回填商品并更新分类（{selectedMatches.length} 笔）</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
