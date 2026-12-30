import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { BottomNav } from './components/BottomNav';
import { IosInstallPrompt } from './components/IosInstallPrompt';
import {
  LegalDisclaimerModal,
  hasAcceptedLegalDisclaimer,
  markLegalDisclaimerAccepted,
} from './components/LegalDisclaimerModal';
import { UpdateNoticeModal } from './components/UpdateNoticeModal';
import { useLedgerStore } from './hooks/useLedgerStore';
import { BillSource, TabKey, Transaction, WalletAccount } from './types/ledger';
import { buildLocalLearningIndex, categorizeTransaction } from './utils/categorizer';
import {
  addTransactionToDedupIndex,
  buildDedupIndex,
  findDuplicateTransaction,
} from './utils/dedupEngine';
import { getCurrentMonthString } from './utils/format';
import {
  NativeSharedPayload,
  consumeNativePendingNotifications,
  consumeNativePendingShares,
  sharedPayloadToFile,
  subscribeNativeAutoEvents,
} from './utils/nativeAutoBridge';
import {
  registerAndroidBackButton,
  syncNativeStatusBar,
  triggerHaptic,
} from './utils/nativeBridge';
import { isPendingReviewBill, isUnclearBill } from './utils/orderMatcher';
import {
  RawPaymentNotification,
  parsePaymentNotification,
} from './utils/paymentNotificationParser';
import { getAccountDefaultSource } from './utils/walletEngine';
import { LedgerView } from './views/LedgerView';

// 非首屏视图与高频弹窗按需分包懒加载，显著压缩首屏 JS 体积与手机冷启动耗时
const StatsView = lazy(() =>
  import('./views/StatsView').then((m) => ({ default: m.StatsView }))
);
const WalletView = lazy(() =>
  import('./views/WalletView').then((m) => ({ default: m.WalletView }))
);
const ImportView = lazy(() =>
  import('./views/ImportView').then((m) => ({ default: m.ImportView }))
);
const ManageView = lazy(() =>
  import('./views/ManageView').then((m) => ({ default: m.ManageView }))
);
const QuickAddSheet = lazy(() =>
  import('./components/QuickAddSheet').then((m) => ({ default: m.QuickAddSheet }))
);
const TransactionDetailSheet = lazy(() =>
  import('./components/TransactionDetailSheet').then((m) => ({
    default: m.TransactionDetailSheet,
  }))
);
const OrderEnrichSheet = lazy(() =>
  import('./components/OrderEnrichSheet').then((m) => ({ default: m.OrderEnrichSheet }))
);

function ViewLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-16">
      <div className="w-6 h-6 rounded-full border-2 border-slate-300 dark:border-slate-700 border-t-slate-900 dark:border-t-white animate-spin" />
    </div>
  );
}

export function App() {
  const store = useLedgerStore();
  // 通过 ref 持有最新 store，确保原生事件订阅与异步回调保持稳定引用，避免每次渲染反复解绑/重绑
  const storeRef = useRef(store);
  storeRef.current = store;
  const [activeTab, setActiveTab] = useState<TabKey>('ledger');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthString());
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddPreset, setQuickAddPreset] = useState<{
    source: BillSource;
    accountId: string;
    bankName?: string;
  } | null>(null);
  const [incomingImportFile, setIncomingImportFile] = useState<File | null>(null);
  const [incomingQuickScreenshot, setIncomingQuickScreenshot] = useState<File | null>(null);
  const processedNotifIdsRef = useRef<Set<string>>(new Set());
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [enrichOpen, setEnrichOpen] = useState(false);
  const [enrichMounted, setEnrichMounted] = useState(false);
  const [enrichFocusTxId, setEnrichFocusTxId] = useState<string | null>(null);
  const [enrichBgState, setEnrichBgState] = useState({
    processing: false,
    progressText: '',
    readyCount: 0,
  });
  const [importMounted, setImportMounted] = useState(false);
  const [importBgState, setImportBgState] = useState({
    running: false,
    progressText: '',
  });
  const [aiClassifying, setAiClassifying] = useState(false);
  const [aiClassifyProgress, setAiClassifyProgress] = useState('');
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [showUpdateNotice, setShowUpdateNotice] = useState(false);
  const [manualUpdateCheckTick, setManualUpdateCheckTick] = useState(0);
  const [legalAccepted, setLegalAccepted] = useState<boolean>(() =>
    hasAcceptedLegalDisclaimer()
  );
  const [showLegalModal, setShowLegalModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const lastBackPressRef = useRef<number>(0);

  useEffect(() => {
    if (activeTab === 'import' && !importMounted) {
      setImportMounted(true);
    }
  }, [activeTab, importMounted]);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  const openOrderEnrich = useCallback((focusTxId?: string) => {
    setEnrichFocusTxId(focusTxId || null);
    setEnrichMounted(true);
    setEnrichOpen(true);
  }, []);

  const handleAIClassifyBills = useCallback(
    async (targets: Transaction[]) => {
      const currentStore = storeRef.current;
      if (!currentStore.visionConfig.apiKey.trim()) {
        showToast('请先在「设置」填写 AI API Key（智谱 glm-4v-flash 免费）');
        setActiveTab('manage');
        return;
      }
      const validTargets = targets.filter((t) => !t.isRefunded && !isUnclearBill(t));
      if (validTargets.length === 0) {
        showToast('当前没有可文本识别的待确认账单（缺商品名的先用后付请点「上传截图/视频」）');
        return;
      }

      setAiClassifying(true);
      setAiClassifyProgress(`AI 正在后台识别 ${validTargets.length} 笔账单...`);
      let totalApplied = 0;
      try {
        const { classifyBillsWithAI } = await import('./utils/visionOrderExtractor');
        await classifyBillsWithAI(
          validTargets,
          storeRef.current.categories,
          storeRef.current.visionConfig,
          (msg) => setAiClassifyProgress(msg),
          (batchResults) => {
            // 每完成一批立即落盘写入账单库，切后台或中途退出也不会丢失已识别成果
            const applied = storeRef.current.applyAIClassifications(batchResults);
            totalApplied += applied;
            storeRef.current.refreshVisionUsage();
          }
        );
        storeRef.current.refreshVisionUsage();
        if (totalApplied > 0) {
          triggerHaptic('success');
          showToast(`AI 深度学习已完成：成功归类 ${totalApplied} 笔待确认账单！`);
        } else {
          showToast('AI 暂未发现更明确的分类，可手动点选或上传订单截图');
        }
      } catch (err) {
        if (totalApplied > 0) {
          showToast(`已先保存前面归类的 ${totalApplied} 笔；剩余遇到网络异常，可稍后重试`);
        } else {
          showToast(err instanceof Error ? err.message : 'AI 深度分类失败');
        }
      } finally {
        setAiClassifying(false);
        setAiClassifyProgress('');
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!store.recoveredNotice) return;
    showToast(store.recoveredNotice);
    store.clearRecoveredNotice();
  }, [store.recoveredNotice, store.clearRecoveredNotice, showToast]);

  const [isDarkActive, setIsDarkActive] = useState<boolean>(() => {
    if (store.themeMode === 'dark') return true;
    if (store.themeMode === 'light') return false;
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (store.themeMode === 'dark') {
      setIsDarkActive(true);
      return;
    }
    if (store.themeMode === 'light') {
      setIsDarkActive(false);
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setIsDarkActive(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsDarkActive(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [store.themeMode]);

  const handleToggleTheme = useCallback(() => {
    storeRef.current.setThemeMode(isDarkActive ? 'light' : 'dark');
  }, [isDarkActive]);

  const handleGoImport = useCallback(() => setActiveTab('import'), []);
  const handleOpenQuickAdd = useCallback(() => {
    setQuickAddPreset(null);
    setQuickAddOpen(true);
  }, []);

  // 同步安卓 / iOS 原生状态栏深浅色风格
  useEffect(() => {
    void syncNativeStatusBar(isDarkActive);
  }, [isDarkActive]);

  // 处理来自安卓通知栏的纯本地支付动账记录（自动归类 + 同步银行卡余额）
  const ingestPaymentNotifications = useCallback(
    (rawItems: RawPaymentNotification[], silentWhenEmpty = true) => {
      if (!rawItems || rawItems.length === 0) {
        if (!silentWhenEmpty) showToast('当前没有待入账的支付通知');
        return;
      }
      const currentStore = storeRef.current;
      const dedupIndex = buildDedupIndex(currentStore.transactions);
      const learningIndex =
        currentStore.transactions.length > 0
          ? buildLocalLearningIndex(currentStore.transactions)
          : undefined;
      const catNameMap = new Map(currentStore.categories.map((c) => [c.id, c.name]));

      let addedCount = 0;
      let lastTitle = '';
      let lastAmount = 0;
      let lastCatName = '';
      let lastType: 'expense' | 'income' = 'expense';

      for (const raw of rawItems) {
        if (!raw?.id || processedNotifIdsRef.current.has(raw.id)) continue;

        const parsed = parsePaymentNotification(raw);
        if (!parsed) continue;

        if (
          findDuplicateTransaction(
            {
              type: parsed.type,
              amount: parsed.amount,
              date: parsed.date,
              time: parsed.time,
              timestamp: parsed.timestamp,
              source: parsed.source,
              merchant: parsed.merchant,
              product: parsed.product,
              title: parsed.title,
              externalId: parsed.externalId,
            },
            dedupIndex
          )
        ) {
          processedNotifIdsRef.current.add(raw.id);
          continue;
        }

        processedNotifIdsRef.current.add(raw.id);

        const catRes = categorizeTransaction(
          {
            type: parsed.type,
            amount: parsed.amount,
            merchant: parsed.merchant,
            product: parsed.product,
            transferRedPacketMax: currentStore.transferRedPacketLimit,
          },
          currentStore.customRules,
          currentStore.categories,
          learningIndex
        );

        const createdTx = currentStore.addTransaction({
          type: parsed.type,
          amount: parsed.amount,
          categoryId: catRes.categoryId,
          title: parsed.title,
          merchant: parsed.merchant,
          product: parsed.product,
          note: `通知自动记账 · ${parsed.product || parsed.title}`,
          date: parsed.date,
          time: parsed.time,
          timestamp: parsed.timestamp,
          source: parsed.source,
          bankName: parsed.bankName,
          externalId: parsed.externalId,
          matchReason: catRes.matchReason,
          matchedKeyword: catRes.matchedKeyword,
        });
        addTransactionToDedupIndex(dedupIndex, createdTx);

        if (parsed.latestBankBalance) {
          currentStore.syncBankBalanceToWallet(parsed.latestBankBalance);
        }

        addedCount++;
        lastTitle = parsed.title;
        lastAmount = parsed.amount;
        lastType = parsed.type;
        lastCatName = catNameMap.get(catRes.categoryId) || '其他';
      }

      if (addedCount === 1) {
        triggerHaptic('success');
        showToast(
          `自动记账：${lastTitle} ${lastType === 'income' ? '+' : '-'}¥${lastAmount.toFixed(2)} [${lastCatName}]`
        );
      } else if (addedCount > 1) {
        triggerHaptic('success');
        showToast(`已从支付通知自动记入 ${addedCount} 笔账单`);
      } else if (!silentWhenEmpty) {
        showToast('待处理通知已全部入账或无可记账动账');
      }
    },
    [showToast]
  );

  // 处理来自安卓系统「分享到轻账」的文件或付款截图
  const handleSharedPayload = useCallback(
    (payload: NativeSharedPayload) => {
      try {
        const file = sharedPayloadToFile(payload);
        if (payload.isImage) {
          setQuickAddPreset(null);
          setIncomingQuickScreenshot(file);
          setQuickAddOpen(true);
          showToast('已接收分享截图，正在自动识图填单...');
        } else {
          setImportMounted(true);
          setActiveTab('import');
          setIncomingImportFile(file);
        }
      } catch {
        showToast('读取分享文件失败，请重新分享或手动导入');
      }
    },
    [showToast]
  );

  const syncPendingAutoEvents = useCallback(
    async (silentWhenEmpty = true) => {
      const [notifs, shares] = await Promise.all([
        consumeNativePendingNotifications(),
        consumeNativePendingShares(),
      ]);
      if (notifs.length > 0 || !silentWhenEmpty) {
        ingestPaymentNotifications(notifs, silentWhenEmpty);
      }
      if (shares.length > 0) {
        handleSharedPayload(shares[shares.length - 1]);
      }
    },
    [ingestPaymentNotifications, handleSharedPayload]
  );

  // 冷启动、前后台切换与实时事件订阅：仅在挂载时绑定一次，并通过 disposed 标记杜绝异步竞态泄漏
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | null = null;
    void syncPendingAutoEvents(true);
    void subscribeNativeAutoEvents({
      onNotification: (item) => ingestPaymentNotifications([item], true),
      onSharedFile: (payload) => handleSharedPayload(payload),
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        cleanup = fn;
      }
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncPendingAutoEvents(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisible);
      cleanup?.();
    };
  }, [syncPendingAutoEvents, ingestPaymentNotifications, handleSharedPayload]);

  // 安卓物理返回键处理：优先关闭弹窗 -> 返回账单首页 -> 2秒内双按退出
  useEffect(() => {
    return registerAndroidBackButton(() => {
      if (enrichOpen) {
        setEnrichOpen(false);
        setEnrichFocusTxId(null);
        return true;
      }
      if (editingTx) {
        setEditingTx(null);
        return true;
      }
      if (quickAddOpen) {
        setQuickAddOpen(false);
        return true;
      }
      if (activeTab !== 'ledger') {
        setActiveTab('ledger');
        return true;
      }
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        return false; // 放行退出 App
      }
      lastBackPressRef.current = now;
      showToast('再按一次返回键退出轻账');
      return true;
    });
  }, [enrichOpen, editingTx, quickAddOpen, activeTab, showToast]);

  return (
    <div className="min-h-dvh w-full flex justify-center items-start sm:items-center sm:py-4 sm:px-4">
      {/* 手机端 App 主容器：移动端全屏铺满，桌面端呈现精致手机窗口 */}
      <div className="relative w-full sm:max-w-[430px] h-dvh sm:h-[852px] sm:max-h-[94dvh] bg-[#F6F7F9] dark:bg-[#090B10] sm:rounded-[34px] sm:shadow-[0_24px_80px_rgba(15,23,42,0.16)] dark:sm:shadow-[0_24px_80px_rgba(0,0,0,0.65)] sm:border sm:border-slate-200/80 dark:sm:border-white/[0.08] flex flex-col overflow-hidden">
        {/* 顶部轻提示 Toast */}
        {toast && (
          <div className="absolute top-3 left-1/2 z-50 w-[calc(100%-32px)] max-w-[360px] bg-slate-900/95 dark:bg-white/95 text-white dark:text-slate-950 text-xs font-semibold px-4 py-2.5 rounded-2xl shadow-lg text-center animate-toast-in pointer-events-none">
            {toast}
          </div>
        )}

        {/* 苹果 Safari / 微信打开时的自动桌面安装引导条 */}
        <IosInstallPrompt
          forceOpen={showInstallGuide}
          onCloseForce={() => setShowInstallGuide(false)}
          onNotify={showToast}
        />

        {/* 首次启动隐私保护与免责声明确认弹窗（同意一次后不再打扰；设置页可随时回看） */}
        <LegalDisclaimerModal
          open={!legalAccepted || showLegalModal}
          requireConsent={!legalAccepted}
          onAccept={() => {
            markLegalDisclaimerAccepted();
            setLegalAccepted(true);
            setShowLegalModal(false);
          }}
          onClose={() => setShowLegalModal(false)}
        />

        {/* 新版本更新通告弹窗 & 苹果/安卓双端自动版本检测横幅（等隐私声明确认后再展示，避免弹窗叠加） */}
        {legalAccepted && (
          <UpdateNoticeModal
            forceOpen={showUpdateNotice}
            onCloseForce={() => setShowUpdateNotice(false)}
            manualCheckTick={manualUpdateCheckTick}
            onNotify={showToast}
          />
        )}

        {/* AI 后台识别状态浮条（切页面、最小化弹窗均不中断，随时点此返回查看） */}
        {((!enrichOpen && (enrichBgState.processing || enrichBgState.readyCount > 0)) ||
          (activeTab !== 'import' && importBgState.running) ||
          (aiClassifying && Boolean(aiClassifyProgress))) && (
          <div className="px-4 pt-2 space-y-1.5 shrink-0">
            {!enrichOpen && (enrichBgState.processing || enrichBgState.readyCount > 0) && (
              <button
                type="button"
                onClick={() => setEnrichOpen(true)}
                className={`w-full rounded-2xl px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2 shadow-sm cursor-pointer transition-colors ${
                  enrichBgState.processing
                    ? 'bg-violet-600 text-white'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {enrichBgState.processing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">
                    {enrichBgState.processing
                      ? enrichBgState.progressText || '视觉 AI 正在后台识别订单...'
                      : `视觉 AI 识别完成（${enrichBgState.readyCount} 笔订单待确认写入）`}
                  </span>
                </div>
                <span className="text-[11px] bg-white/20 px-2 py-0.5 rounded-lg shrink-0">
                  {enrichBgState.processing ? '查看进度' : '去确认'}
                </span>
              </button>
            )}

            {activeTab !== 'import' && importBgState.running && (
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className="w-full rounded-2xl bg-indigo-600 text-white px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2 shadow-sm cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    {importBgState.progressText || '导账预览 AI 正在后台分类...'}
                  </span>
                </div>
                <span className="text-[11px] bg-white/20 px-2 py-0.5 rounded-lg shrink-0">
                  返回导入
                </span>
              </button>
            )}

            {aiClassifying && aiClassifyProgress && (
              <div className="w-full rounded-2xl bg-indigo-500/12 dark:bg-indigo-500/20 border border-indigo-500/25 text-indigo-800 dark:text-indigo-200 px-3.5 py-2 text-xs font-semibold flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{aiClassifyProgress}（切页面不中断，每批自动保存）</span>
              </div>
            )}
          </div>
        )}

        {/* 主内容滚动区 */}
        <main className="flex-1 overflow-y-auto no-scrollbar px-4 pt-3 safe-pt">
          <Suspense fallback={<ViewLoadingFallback />}>
            {activeTab === 'ledger' && (
              <LedgerView
                transactions={store.transactions}
                categories={store.categories}
                selectedMonth={selectedMonth}
                onChangeMonth={setSelectedMonth}
                categoryFilter={categoryFilter}
                onChangeCategoryFilter={setCategoryFilter}
                isDark={isDarkActive}
                onToggleTheme={handleToggleTheme}
                privacyHidden={store.walletPrivacyHidden}
                onTogglePrivacy={store.toggleWalletPrivacy}
                onSelectTransaction={setEditingTx}
                onGoImport={handleGoImport}
                onOpenQuickAdd={handleOpenQuickAdd}
                onOpenOrderEnrich={openOrderEnrich}
                onAIClassifyPending={handleAIClassifyBills}
                aiClassifying={aiClassifying}
              />
            )}

            {activeTab === 'stats' && (
              <StatsView
                transactions={store.transactions}
                categories={store.categories}
                customFoodRules={store.customFoodRules}
                selectedMonth={selectedMonth}
                onChangeMonth={setSelectedMonth}
                monthlyBudget={store.monthlyBudget}
                onChangeBudget={(val) => {
                  store.setMonthlyBudget(val);
                  showToast(`已更新月度预算为 ¥${val.toLocaleString('zh-CN')}`);
                }}
                privacyHidden={store.walletPrivacyHidden}
                onTogglePrivacy={store.toggleWalletPrivacy}
                onAddFoodRule={(kw, varietyId, varietyLabel, emoji) => {
                  const created = store.addCustomFoodRule(kw, varietyId, varietyLabel, emoji);
                  if (created) {
                    showToast(`已添加饮食规则：「${kw}」→ ${emoji}${varietyLabel}`);
                  }
                }}
                onToggleFoodRule={store.toggleCustomFoodRule}
                onDeleteFoodRule={store.deleteCustomFoodRule}
                onJumpToCategory={(catId) => {
                  setCategoryFilter(catId);
                  setActiveTab('ledger');
                }}
                onSelectTransaction={setEditingTx}
              />
            )}

            {activeTab === 'wallet' && (
              <WalletView
                accounts={store.walletAccounts}
                transactions={store.transactions}
                categories={store.categories}
                transfers={store.walletTransfers}
                selectedMonth={selectedMonth}
                selectedAccountId={store.walletSelectedAccountId}
                onSelectAccountId={store.setWalletSelectedAccountId}
                privacyHidden={store.walletPrivacyHidden}
                onTogglePrivacy={store.toggleWalletPrivacy}
                onAddAccount={store.addWalletAccount}
                onUpdateAccount={store.updateWalletAccount}
                onDeleteAccount={store.deleteWalletAccount}
                onReorderAccount={store.reorderWalletAccount}
                onCalibrateBalance={store.calibrateWalletBalance}
                onTransfer={store.transferBetweenAccounts}
                onQuickAddForAccount={(account: WalletAccount) => {
                  setQuickAddPreset({
                    source: getAccountDefaultSource(account.kind),
                    accountId: account.id,
                    bankName: account.bankName,
                  });
                  setQuickAddOpen(true);
                }}
                onSelectTransaction={setEditingTx}
                onGoImport={() => setActiveTab('import')}
                onNotify={showToast}
              />
            )}

            {importMounted && (
              <div className={activeTab === 'import' ? '' : 'hidden'}>
                <ImportView
                  transactions={store.transactions}
                  categories={store.categories}
                  customRules={store.customRules}
                  importHistory={store.importHistory}
                  walletAccounts={store.walletAccounts}
                  visionConfig={store.visionConfig}
                  onConfirmImport={(items, meta, openEnrichAfter) => {
                    store.importTransactions(items, meta);
                    const syncedBankName =
                      meta.latestBankBalance && meta.syncWalletBalance !== false
                        ? store.syncBankBalanceToWallet(
                            meta.latestBankBalance,
                            true,
                            meta.targetAccountId
                          )
                        : null;
                    triggerHaptic('success');
                    if (items.length > 0) {
                      setSelectedMonth(items[0].date.slice(0, 7));
                    }
                    setCategoryFilter(null);
                    const balHint =
                      syncedBankName && meta.latestBankBalance
                        ? `，已同步「${syncedBankName}」余额 ¥${meta.latestBankBalance.balance.toFixed(2)}`
                        : meta.syncWalletBalance !== false && items.length > 0
                        ? '，已实时更新钱包余额'
                        : '';
                    if (openEnrichAfter) {
                      setActiveTab('ledger');
                      openOrderEnrich();
                      showToast(`已导入 ${items.length} 笔${balHint}，请上传截图或录屏由视觉 AI 补全`);
                      return;
                    }
                    const offsetCount = meta.existingRefundOffsets?.length || 0;
                    const refundedInBatch = items.filter((i) => i.isRefunded).length;
                    const missingCount = items.filter((i) => isUnclearBill(i)).length;
                    if (missingCount > 0) {
                      setActiveTab('ledger');
                      showToast(
                        `已导入 ${items.length} 笔${balHint}（含 ${missingCount} 笔缺明细，可点上方上传截图 AI 识别）`
                      );
                    } else {
                      setActiveTab('stats');
                      const refundHint =
                        refundedInBatch + offsetCount > 0
                          ? `，自动冲抵 ${refundedInBatch + offsetCount} 笔退款为支出 ¥0`
                          : '';
                      showToast(`成功导入 ${items.length} 笔账单${refundHint}${balHint}`);
                    }
                  }}
                  onSaveRule={(kw, catId, type) => {
                    store.upsertCustomRule(kw, catId, type);
                    store.applyRuleToExisting(kw, catId, type);
                  }}
                  onUpdateVisionConfig={store.updateVisionConfig}
                  onOpenOrderEnrich={() => openOrderEnrich()}
                  onOpenSettings={() => setActiveTab('manage')}
                  onRefreshVisionUsage={store.refreshVisionUsage}
                  onAiStateChange={setImportBgState}
                  incomingFile={incomingImportFile}
                  onConsumedIncomingFile={() => setIncomingImportFile(null)}
                  onNotify={showToast}
                />
              </div>
            )}

            {activeTab === 'manage' && (
              <ManageView
                transactions={store.transactions}
                categories={store.categories}
                customRules={store.customRules}
                themeMode={store.themeMode}
                transferRedPacketLimit={store.transferRedPacketLimit}
                visionConfig={store.visionConfig}
                visionUsage={store.visionUsage}
                onChangeTheme={store.setThemeMode}
                onChangeTransferRedPacketLimit={(limit) => {
                  store.setTransferRedPacketLimit(limit);
                  const updated = store.recategorizeImportedTransactions(false, limit);
                  showToast(
                    updated > 0
                      ? `已更新红包识别规则，并同步归类 ${updated} 笔历史转账/红包`
                      : '已更新个人转账视为红包的额度规则'
                  );
                }}
                onUpdateVisionConfig={store.updateVisionConfig}
                onSelectVisionPreset={store.selectVisionPreset}
                onRefreshVisionUsage={store.refreshVisionUsage}
                onResetVisionUsage={store.resetVisionUsage}
                onAddRule={(kw, catId, type) => {
                  store.upsertCustomRule(kw, catId, type);
                  const synced = store.applyRuleToExisting(kw, catId, type);
                  if (synced > 0) {
                    showToast(`已保存规则并同步归类 ${synced} 笔现有同类账单`);
                  }
                }}
                onUpdateRule={(id, kw, catId, type) => {
                  const ok = store.updateCustomRule(id, kw, catId, type);
                  if (!ok) return;
                  const synced = store.applyRuleToExisting(kw, catId, type);
                  showToast(
                    synced > 0
                      ? `已更新规则并同步归类 ${synced} 笔同类账单`
                      : '已更新自动分类规则'
                  );
                }}
                onToggleRule={store.toggleCustomRule}
                onDeleteRule={store.deleteCustomRule}
                onRecategorize={store.recategorizeImportedTransactions}
                onAIClassifyAllPending={() => {
                  const allPending = store.transactions.filter(
                    (t) => isPendingReviewBill(t) && !isUnclearBill(t)
                  );
                  return handleAIClassifyBills(allPending);
                }}
                aiClassifying={aiClassifying}
                onAddCategory={store.addCategory}
                onUpdateCategory={store.updateCategory}
                onDeleteCategory={store.deleteCategory}
                onExportBackup={store.exportBackup}
                onRestoreBackup={store.restoreBackup}
                onClearAll={store.clearAllData}
                lastNativeBackupAt={store.lastNativeBackupAt}
                onOpenInstallGuide={() => setShowInstallGuide(true)}
                onOpenUpdateNotice={() => setShowUpdateNotice(true)}
                onOpenLegalDisclaimer={() => setShowLegalModal(true)}
                onCheckUpdate={() => setManualUpdateCheckTick((n) => n + 1)}
                onSyncPendingAutoNotifications={() => syncPendingAutoEvents(false)}
                onNotify={showToast}
              />
            )}
          </Suspense>
        </main>

        {/* 底部导航栏 */}
        <BottomNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenQuickAdd={handleOpenQuickAdd}
        />

        {/* 快速记账弹窗（按需懒加载，不阻塞首屏冷启动） */}
        {quickAddOpen && (
          <Suspense fallback={null}>
            <QuickAddSheet
              open={quickAddOpen}
              categories={store.categories}
              walletAccounts={store.walletAccounts}
              transactions={store.transactions}
              customRules={store.customRules}
              visionConfig={store.visionConfig}
              defaultSource={quickAddPreset?.source}
              defaultAccountId={quickAddPreset?.accountId}
              defaultBankName={quickAddPreset?.bankName}
              incomingScreenshot={incomingQuickScreenshot}
              onConsumedIncomingScreenshot={() => setIncomingQuickScreenshot(null)}
              onClose={() => {
                setQuickAddOpen(false);
                setQuickAddPreset(null);
                setIncomingQuickScreenshot(null);
              }}
              onSave={(tx) => {
                store.addTransaction(tx);
                setSelectedMonth(tx.date.slice(0, 7));
                showToast('已记入账单');
              }}
              onSaveBatch={(txs) => {
                for (const tx of txs) store.addTransaction(tx);
                if (txs.length > 0) setSelectedMonth(txs[0].date.slice(0, 7));
              }}
              onOpenSettings={() => setActiveTab('manage')}
              onRefreshVisionUsage={store.refreshVisionUsage}
              onNotify={showToast}
            />
          </Suspense>
        )}

        {/* 账单编辑与规则记忆弹窗（按需懒加载） */}
        {editingTx && (
          <Suspense fallback={null}>
            <TransactionDetailSheet
              transaction={editingTx}
              allTransactions={store.transactions}
              categories={store.categories}
              walletAccounts={store.walletAccounts}
              onClose={() => setEditingTx(null)}
              onUpdate={(id, patch, rememberRule) => {
                const syncedOthers = store.updateTransactionWithRule(id, patch, rememberRule);
                if (rememberRule) {
                  store.upsertCustomRule(
                    rememberRule.keyword,
                    rememberRule.categoryId,
                    rememberRule.type
                  );
                  showToast(
                    syncedOthers > 0
                      ? `已记住规则「${rememberRule.keyword}」，并同步归类其余 ${syncedOthers} 笔同类账单`
                      : `已更新分类，并记住规则「${rememberRule.keyword}」`
                  );
                } else {
                  showToast('账单修改已保存');
                }
              }}
              onDelete={(id) => {
                store.deleteTransaction(id);
                showToast('已删除该笔账单');
              }}
              onOpenOrderEnrich={(id) => openOrderEnrich(id)}
              onAIClassifySingle={(tx) => handleAIClassifyBills([tx])}
              aiClassifying={aiClassifying}
            />
          </Suspense>
        )}

        {/* 视觉 AI 补全缺明细订单弹窗（开启后保活挂载，关闭仅最小化不中断后台识别） */}
        {(enrichMounted || enrichOpen) && (
          <Suspense fallback={null}>
            <OrderEnrichSheet
              open={enrichOpen}
              transactions={store.transactions}
              categories={store.categories}
              customRules={store.customRules}
              visionConfig={store.visionConfig}
              focusTransactionId={enrichFocusTxId}
              onClose={() => {
                store.refreshVisionUsage();
                setEnrichOpen(false);
                setEnrichFocusTxId(null);
              }}
              onOpenSettings={() => setActiveTab('manage')}
              onApplyBackfills={(updates) => {
                store.applyOrderBackfills(updates);
                store.refreshVisionUsage();
                showToast(`已成功补全 ${updates.length} 笔商品明细并完成自动分类`);
              }}
              onBackgroundStateChange={setEnrichBgState}
              onNotify={showToast}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}

export default App;
