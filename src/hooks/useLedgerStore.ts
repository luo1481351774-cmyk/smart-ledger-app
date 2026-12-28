import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_CATEGORIES } from '../data/defaultCategories';
import {
  BankLatestBalance,
  Category,
  CategoryRule,
  CustomFoodRule,
  ExistingRefundOffset,
  ImportHistoryEntry,
  LedgerDataBackup,
  ThemeMode,
  Transaction,
  TransactionType,
  WalletAccount,
  WalletTransfer,
} from '../types/ledger';
import {
  buildLocalLearningIndex,
  categorizeTransaction,
  matchTransactionByRuleKeyword,
} from '../utils/categorizer';
import {
  loadCategories,
  loadCustomFoodRules,
  loadCustomRules,
  loadImportHistory,
  loadImportHistoryFromIdb,
  loadMonthlyBudget,
  loadThemeMode,
  loadTransactions,
  loadTransactionsFromIdb,
  loadTransferRedPacketLimit,
  loadWalletAccounts,
  loadWalletAccountsFromIdb,
  loadWalletPrivacyHidden,
  loadWalletSelectedAccountId,
  loadWalletTransfers,
  loadWalletTransfersFromIdb,
  saveCategories,
  saveCustomFoodRules,
  saveCustomRules,
  saveImportHistory,
  saveMonthlyBudget,
  saveThemeMode,
  saveTransactions,
  saveTransferRedPacketLimit,
  saveWalletAccounts,
  saveWalletPrivacyHidden,
  saveWalletSelectedAccountId,
  saveWalletTransfers,
} from '../utils/storage';
import { inferThemeForBankName } from '../utils/walletEngine';
import {
  clearNativePrivateBackup,
  getLastNativeBackupTime,
  loadNativeAutoBackup,
  mergeCategoriesWithBuiltIns,
  saveNativeAutoBackup,
} from '../utils/nativeBackup';
import type { AIClassificationResult } from '../utils/visionOrderExtractor';
import {
  VisionAIConfig,
  VisionPresetId,
  VisionUsageStats,
  loadVisionAIConfig,
  loadVisionUsageStats,
  resetVisionUsageStats,
  saveVisionAIConfig,
  switchVisionPreset,
} from '../utils/visionConfig';

function createUniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function useLedgerStore() {
  const [transactions, setTransactions] = useState<Transaction[]>(() => loadTransactions());
  const [categories, setCategories] = useState<Category[]>(() => loadCategories());
  const [customRules, setCustomRules] = useState<CategoryRule[]>(() => loadCustomRules());
  const [customFoodRules, setCustomFoodRules] = useState<CustomFoodRule[]>(() =>
    loadCustomFoodRules()
  );
  const [monthlyBudget, setMonthlyBudgetState] = useState<number>(() => loadMonthlyBudget());
  const [transferRedPacketLimit, setTransferRedPacketLimitState] = useState<number>(() =>
    loadTransferRedPacketLimit()
  );
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => loadThemeMode());
  const [importHistory, setImportHistory] = useState<ImportHistoryEntry[]>(() =>
    loadImportHistory()
  );
  const [walletAccounts, setWalletAccounts] = useState<WalletAccount[]>(() =>
    loadWalletAccounts()
  );
  const [walletTransfers, setWalletTransfers] = useState<WalletTransfer[]>(() =>
    loadWalletTransfers()
  );
  const [walletPrivacyHidden, setWalletPrivacyHiddenState] = useState<boolean>(() =>
    loadWalletPrivacyHidden()
  );
  const [walletSelectedAccountId, setWalletSelectedAccountIdState] = useState<string>(() =>
    loadWalletSelectedAccountId()
  );
  const [visionConfig, setVisionConfigState] = useState<VisionAIConfig>(() =>
    loadVisionAIConfig()
  );
  const [visionUsage, setVisionUsage] = useState<VisionUsageStats>(() =>
    loadVisionUsageStats()
  );
  const [lastNativeBackupAt, setLastNativeBackupAt] = useState<string | null>(() =>
    getLastNativeBackupTime()
  );
  const [recoveredNotice, setRecoveredNotice] = useState<string | null>(null);

  // 标记用户是否在 IndexedDB 异步恢复前已经操作过数据，避免覆盖新改动；
  // 同时保护冷启动水合完成前绝不用空数组覆盖 IndexedDB 中的数万笔历史账单
  const userMutatedTxRef = useRef(false);
  const userMutatedHistoryRef = useRef(false);
  const userMutatedWalletRef = useRef(false);
  const idbHydratedRef = useRef(false);
  const walletIdbHydratedRef = useRef(false);
  const latestTransactionsRef = useRef(transactions);
  const pendingSaveRef = useRef(false);
  latestTransactionsRef.current = transactions;

  // 启动时依次从 IndexedDB -> 安卓/iOS 原生安全备份恢复数据（双重防丢：更新/清缓存/重装均不丢记录）
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const idbTxs = await loadTransactionsFromIdb();
        if (!active) return;

        if (!userMutatedTxRef.current && idbTxs && idbTxs.length > 0) {
          setTransactions((prev) =>
            prev.length === 0 || idbTxs.length >= prev.length ? idbTxs : prev
          );
        } else if (
          !userMutatedTxRef.current &&
          latestTransactionsRef.current.length === 0 &&
          (!idbTxs || idbTxs.length === 0)
        ) {
          // 当 WebView 缓存 / IndexedDB 意外为空时，自动从安卓原生备份文件无感恢复
          const nativeBackup = await loadNativeAutoBackup();
          if (!active || userMutatedTxRef.current) return;
          if (
            nativeBackup &&
            (nativeBackup.transactions.length > 0 ||
              (nativeBackup.customRules && nativeBackup.customRules.length > 0))
          ) {
            setTransactions(nativeBackup.transactions);
            if (Array.isArray(nativeBackup.categories) && nativeBackup.categories.length > 0) {
              setCategories(mergeCategoriesWithBuiltIns(nativeBackup.categories));
            }
            if (Array.isArray(nativeBackup.customRules)) {
              setCustomRules(nativeBackup.customRules);
            }
            if (Array.isArray(nativeBackup.customFoodRules)) {
              setCustomFoodRules(nativeBackup.customFoodRules);
            }
            if (typeof nativeBackup.monthlyBudget === 'number') {
              setMonthlyBudgetState(nativeBackup.monthlyBudget);
            }
            if (typeof nativeBackup.transferRedPacketLimit === 'number') {
              setTransferRedPacketLimitState(nativeBackup.transferRedPacketLimit);
            }
            if (Array.isArray(nativeBackup.importHistory)) {
              setImportHistory(nativeBackup.importHistory);
            }
            if (Array.isArray(nativeBackup.walletAccounts) && nativeBackup.walletAccounts.length > 0) {
              setWalletAccounts(nativeBackup.walletAccounts);
            }
            if (Array.isArray(nativeBackup.walletTransfers)) {
              setWalletTransfers(nativeBackup.walletTransfers);
            }
            if (nativeBackup.visionConfig && typeof nativeBackup.visionConfig.endpoint === 'string') {
              setVisionConfigState(nativeBackup.visionConfig as VisionAIConfig);
            }
            if (nativeBackup.transactions.length > 0) {
              setRecoveredNotice(
                `已从本地安全备份自动恢复 ${nativeBackup.transactions.length} 笔账单`
              );
            }
          }
        }
      } catch {
        // ignore
      } finally {
        idbHydratedRef.current = true;
      }
    })();

    void loadImportHistoryFromIdb().then((idbHist) => {
      if (!active || userMutatedHistoryRef.current || !idbHist) return;
      if (idbHist.length > 0) {
        setImportHistory((prev) => (idbHist.length >= prev.length ? idbHist : prev));
      }
    });

    // 从大容量 IndexedDB 恢复钱包卡片（含高清自定义卡面）与转账流水，防止超出 localStorage 配额后丢失
    void Promise.all([
      loadWalletAccountsFromIdb().catch(() => null),
      loadWalletTransfersFromIdb().catch(() => null),
    ]).then(([idbAccounts, idbTransfers]) => {
      walletIdbHydratedRef.current = true;
      if (!active || userMutatedWalletRef.current) return;
      if (idbAccounts && idbAccounts.length > 0) {
        setWalletAccounts(idbAccounts);
      }
      if (idbTransfers && idbTransfers.length > 0) {
        setWalletTransfers((prev) =>
          idbTransfers.length >= prev.length ? idbTransfers : prev
        );
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // 账单自适应防抖持久化写入 IndexedDB（大数据量自动拉长防抖间隔，减少磁盘 I/O）
  useEffect(() => {
    if (!idbHydratedRef.current && !userMutatedTxRef.current) {
      return;
    }
    pendingSaveRef.current = true;
    const delayMs = transactions.length > 3000 ? 450 : 180;
    const timer = window.setTimeout(() => {
      pendingSaveRef.current = false;
      saveTransactions(transactions);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [transactions]);

  // 手机端切后台/锁屏前若仍有未落盘修改，立即冲刷写入 IndexedDB 防止丢数据
  useEffect(() => {
    const flushIfPending = () => {
      if (
        document.visibilityState === 'hidden' &&
        pendingSaveRef.current &&
        (idbHydratedRef.current || userMutatedTxRef.current)
      ) {
        pendingSaveRef.current = false;
        saveTransactions(latestTransactionsRef.current);
      }
    };
    document.addEventListener('visibilitychange', flushIfPending);
    return () => document.removeEventListener('visibilitychange', flushIfPending);
  }, []);

  useEffect(() => saveCategories(categories), [categories]);
  useEffect(() => saveCustomRules(customRules), [customRules]);
  useEffect(() => saveCustomFoodRules(customFoodRules), [customFoodRules]);
  useEffect(() => saveMonthlyBudget(monthlyBudget), [monthlyBudget]);
  useEffect(
    () => saveTransferRedPacketLimit(transferRedPacketLimit),
    [transferRedPacketLimit]
  );
  useEffect(() => saveThemeMode(themeMode), [themeMode]);
  useEffect(() => saveImportHistory(importHistory), [importHistory]);
  useEffect(() => {
    if (!walletIdbHydratedRef.current && !userMutatedWalletRef.current) return;
    saveWalletAccounts(walletAccounts);
  }, [walletAccounts]);
  useEffect(() => {
    if (!walletIdbHydratedRef.current && !userMutatedWalletRef.current) return;
    saveWalletTransfers(walletTransfers);
  }, [walletTransfers]);
  useEffect(() => saveWalletPrivacyHidden(walletPrivacyHidden), [walletPrivacyHidden]);
  useEffect(
    () => saveWalletSelectedAccountId(walletSelectedAccountId),
    [walletSelectedAccountId]
  );
  useEffect(() => saveVisionAIConfig(visionConfig), [visionConfig]);

  // 主题模式应用
  useEffect(() => {
    const root = document.documentElement;
    const apply = (isDark: boolean) => {
      root.classList.toggle('dark', isDark);
    };

    if (themeMode === 'dark') {
      apply(true);
      return;
    }
    if (themeMode === 'light') {
      apply(false);
      return;
    }

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    apply(mq.matches);
    const handler = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [themeMode]);

  const addTransaction = useCallback((tx: Omit<Transaction, 'id'>) => {
    userMutatedTxRef.current = true;
    const created: Transaction = {
      ...tx,
      walletSyncAt: tx.walletSyncAt ?? Date.now(),
      id: createUniqueId('tx'),
    };
    setTransactions((prev) => [created, ...prev].sort((a, b) => b.timestamp - a.timestamp));
    return created;
  }, []);

  const updateTransaction = useCallback((id: string, patch: Partial<Transaction>) => {
    userMutatedTxRef.current = true;
    setTransactions((prev) =>
      prev
        .map((tx) => (tx.id === id ? { ...tx, ...patch } : tx))
        .sort((a, b) => b.timestamp - a.timestamp)
    );
  }, []);

  /**
   * 原子更新单笔账单，并在勾选「记住规则」时立刻把同一关键词规则同步应用到其余同类账单上
   */
  const updateTransactionWithRule = useCallback(
    (
      id: string,
      patch: Partial<Transaction>,
      rememberRule?: { keyword: string; categoryId: string; type: TransactionType }
    ): number => {
      userMutatedTxRef.current = true;
      let syncedOthersCount = 0;

      const nextList = transactions
        .map((tx) => {
          if (tx.id === id) {
            return { ...tx, ...patch };
          }
          if (
            rememberRule &&
            rememberRule.keyword.trim() &&
            tx.type === rememberRule.type &&
            !tx.isRefunded
          ) {
            // 对同关键词的待确认/自动分类账单立刻批量同步归类（不强行覆盖用户已手动分类到具体大类的账单）
            const isManualSpecific =
              tx.matchReason === 'manual' &&
              tx.categoryId !== 'other_expense' &&
              tx.categoryId !== 'other_income';
            if (!isManualSpecific) {
              const hit = matchTransactionByRuleKeyword(tx, rememberRule.keyword);
              if (
                hit &&
                (tx.categoryId !== rememberRule.categoryId ||
                  tx.matchReason === 'fallback' ||
                  tx.matchReason === 'missing_detail' ||
                  tx.needsDetail)
              ) {
                syncedOthersCount++;
                return {
                  ...tx,
                  categoryId: rememberRule.categoryId,
                  matchReason: 'custom_rule' as const,
                  matchedKeyword: hit,
                  needsDetail: false,
                };
              }
            }
          }
          return tx;
        })
        .sort((a, b) => b.timestamp - a.timestamp);

      setTransactions(nextList);
      return syncedOthersCount;
    },
    [transactions]
  );

  /**
   * 新增/保存规则时，顺手将现有未确认/同关键词账单同步归类
   */
  const applyRuleToExisting = useCallback(
    (keyword: string, categoryId: string, type: TransactionType): number => {
      const cleaned = keyword.trim();
      if (!cleaned) return 0;
      let count = 0;
      const nextList = transactions.map((tx) => {
        if (tx.type !== type || tx.isRefunded) return tx;
        const isManualSpecific =
          tx.matchReason === 'manual' &&
          tx.categoryId !== 'other_expense' &&
          tx.categoryId !== 'other_income';
        if (isManualSpecific) return tx;
        const hit = matchTransactionByRuleKeyword(tx, cleaned);
        if (
          hit &&
          (tx.categoryId !== categoryId ||
            tx.matchReason === 'fallback' ||
            tx.matchReason === 'missing_detail' ||
            tx.needsDetail)
        ) {
          count++;
          return {
            ...tx,
            categoryId,
            matchReason: 'custom_rule' as const,
            matchedKeyword: hit,
            needsDetail: false,
          };
        }
        return tx;
      });
      if (count > 0) {
        userMutatedTxRef.current = true;
        setTransactions(nextList);
      }
      return count;
    },
    [transactions]
  );

  const deleteTransaction = useCallback((id: string) => {
    userMutatedTxRef.current = true;
    setTransactions((prev) => prev.filter((tx) => tx.id !== id));
  }, []);

  const applyOrderBackfills = useCallback(
    (
      updates: Array<{
        transactionId: string;
        productName: string;
        shopName?: string;
        categoryId: string;
        matchedKeyword?: string;
      }>
    ) => {
      userMutatedTxRef.current = true;
      const map = new Map(updates.map((u) => [u.transactionId, u]));
      setTransactions((prev) =>
        prev.map((tx) => {
          const u = map.get(tx.id);
          if (!u) return tx;
          return {
            ...tx,
            title: u.productName.slice(0, 32),
            product: u.productName,
            merchant: u.shopName || tx.merchant,
            note: u.shopName ? `${u.shopName} · ${u.productName}` : u.productName,
            categoryId: u.categoryId,
            matchReason: 'order_backfill',
            matchedKeyword: u.matchedKeyword || '视觉AI补全',
            needsDetail: false,
          };
        })
      );
    },
    []
  );

  const applyAIClassifications = useCallback(
    (results: AIClassificationResult[]): number => {
      if (results.length === 0) return 0;
      const map = new Map(results.map((r) => [r.id, r]));
      let updated = 0;
      const nextList = transactions.map((tx) => {
        const hit = map.get(tx.id);
        if (!hit) return tx;
        updated++;
        return {
          ...tx,
          categoryId: hit.categoryId,
          matchReason: 'ai_classified' as const,
          matchedKeyword: hit.keyword || 'AI深度识别',
          needsDetail: false,
        };
      });
      if (updated > 0) {
        userMutatedTxRef.current = true;
        setTransactions(nextList);
      }
      return updated;
    },
    [transactions]
  );

  const importTransactions = useCallback(
    (
      newItems: Transaction[],
      meta: {
        platform: 'wechat' | 'alipay' | 'bank';
        bankName?: string;
        fileName: string;
        skippedCount: number;
        existingRefundOffsets?: ExistingRefundOffset[];
      }
    ) => {
      userMutatedTxRef.current = true;
      userMutatedHistoryRef.current = true;
      const offsetMap = new Map(
        (meta.existingRefundOffsets || []).map((o) => [o.transactionId, o])
      );
      setTransactions((prev) => {
        const updatedPrev =
          offsetMap.size > 0
            ? prev.map((tx) => {
                const offset = offsetMap.get(tx.id);
                if (!offset) return tx;
                const orig = tx.originalAmount ?? tx.amount;
                return {
                  ...tx,
                  amount: 0,
                  originalAmount: orig,
                  refundedAmount: offset.refundAmount,
                  isRefunded: true,
                  needsDetail: false,
                  refundNote: `已自动匹配跨账单退款（${offset.refundDate} ¥${offset.refundAmount.toFixed(2)}）`,
                };
              })
            : prev;
        return [...newItems, ...updatedPrev].sort((a, b) => b.timestamp - a.timestamp);
      });

      const totalExpense = newItems
        .filter((i) => i.type === 'expense')
        .reduce((sum, i) => sum + i.amount, 0);
      const totalIncome = newItems
        .filter((i) => i.type === 'income')
        .reduce((sum, i) => sum + i.amount, 0);

      const entry: ImportHistoryEntry = {
        id: `hist_${Date.now()}`,
        importedAt: new Date().toISOString(),
        platform: meta.platform,
        bankName: meta.bankName,
        fileName: meta.fileName,
        importedCount: newItems.length,
        skippedCount: meta.skippedCount,
        totalExpense: Math.round(totalExpense * 100) / 100,
        totalIncome: Math.round(totalIncome * 100) / 100,
      };
      setImportHistory((prev) => [entry, ...prev].slice(0, 20));
    },
    []
  );

  const upsertCustomRule = useCallback(
    (keyword: string, categoryId: string, type: TransactionType) => {
      const cleaned = keyword.trim();
      if (!cleaned) return null;

      let createdRule: CategoryRule | null = null;
      setCustomRules((prev) => {
        const existingIndex = prev.findIndex(
          (r) => r.keyword.toLowerCase() === cleaned.toLowerCase() && r.type === type
        );
        if (existingIndex !== -1) {
          const updated = [...prev];
          updated[existingIndex] = {
            ...updated[existingIndex],
            categoryId,
            enabled: true,
          };
          createdRule = updated[existingIndex];
          return updated;
        }
        const next: CategoryRule = {
          id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          keyword: cleaned,
          categoryId,
          type,
          enabled: true,
          createdAt: new Date().toISOString(),
        };
        createdRule = next;
        return [next, ...prev];
      });
      return createdRule;
    },
    []
  );

  const toggleCustomRule = useCallback((id: string) => {
    setCustomRules((prev) =>
      prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  }, []);

  const updateCustomRule = useCallback(
    (id: string, keyword: string, categoryId: string, type: TransactionType) => {
      const cleaned = keyword.trim();
      if (!cleaned) return false;
      setCustomRules((prev) =>
        prev.map((r) =>
          r.id === id ? { ...r, keyword: cleaned, categoryId, type, enabled: true } : r
        )
      );
      return true;
    },
    []
  );

  const deleteCustomRule = useCallback((id: string) => {
    setCustomRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const addCustomFoodRule = useCallback(
    (keyword: string, varietyId: string, varietyLabel: string, emoji: string) => {
      const cleanedKw = keyword.trim();
      const cleanedLabel = varietyLabel.trim();
      if (!cleanedKw || !cleanedLabel) return null;
      const created: CustomFoodRule = {
        id: createUniqueId('foodrule'),
        keyword: cleanedKw,
        varietyId: varietyId.trim() || createUniqueId('custom_food'),
        varietyLabel: cleanedLabel,
        emoji: emoji.trim() || '🍽️',
        enabled: true,
        createdAt: new Date().toISOString(),
      };
      setCustomFoodRules((prev) => {
        const existingIdx = prev.findIndex(
          (r) => r.keyword.toLowerCase() === cleanedKw.toLowerCase()
        );
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = {
            ...next[existingIdx],
            varietyId: created.varietyId,
            varietyLabel: created.varietyLabel,
            emoji: created.emoji,
            enabled: true,
          };
          return next;
        }
        return [created, ...prev];
      });
      return created;
    },
    []
  );

  const toggleCustomFoodRule = useCallback((id: string) => {
    setCustomFoodRules((prev) =>
      prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  }, []);

  const deleteCustomFoodRule = useCallback((id: string) => {
    setCustomFoodRules((prev) => prev.filter((r) => r.id !== id));
  }, []);

  /**
   * 按当前规则重新智能归类已导入账单（默认只重算未确认/非手动修改的，或全部已导入账单）
   */
  const recategorizeImportedTransactions = useCallback(
    (onlyUncategorized: boolean, overrideTransferLimit?: number): number => {
      let changedCount = 0;
      const effectiveTransferLimit =
        overrideTransferLimit !== undefined ? overrideTransferLimit : transferRedPacketLimit;
      const learningIndex = buildLocalLearningIndex(transactions);
      const nextTransactions = transactions.map((tx) => {
        if (tx.source === 'manual') return tx;
        if (
          onlyUncategorized &&
          tx.categoryId !== 'other_expense' &&
          tx.categoryId !== 'other_income' &&
          tx.matchReason !== 'fallback' &&
          !tx.needsDetail
        ) {
          return tx;
        }
        const result = categorizeTransaction(
          {
            type: tx.type,
            amount: tx.amount,
            merchant: tx.merchant,
            product: tx.product,
            note: tx.note,
            rawCategory: tx.rawCategory,
            transferRedPacketMax: effectiveTransferLimit,
          },
          customRules,
          categories,
          learningIndex
        );
        const nextNeedsDetail = result.matchReason === 'missing_detail';
        if (
          result.categoryId !== tx.categoryId ||
          result.matchReason !== tx.matchReason ||
          Boolean(tx.needsDetail) !== nextNeedsDetail
        ) {
          changedCount++;
          return {
            ...tx,
            categoryId: result.categoryId,
            matchReason: result.matchReason,
            matchedKeyword: result.matchedKeyword,
            needsDetail: nextNeedsDetail,
          };
        }
        return tx;
      });
      if (changedCount > 0) {
        userMutatedTxRef.current = true;
        setTransactions(nextTransactions);
      }
      return changedCount;
    },
    [transactions, customRules, categories, transferRedPacketLimit]
  );

  const addCategory = useCallback((cat: Omit<Category, 'id' | 'isBuiltIn'>) => {
    const created: Category = {
      ...cat,
      id: `cat_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      isBuiltIn: false,
    };
    setCategories((prev) => [...prev, created]);
    return created;
  }, []);

  const updateCategory = useCallback(
    (id: string, patch: { name: string; icon: string; color: string }) => {
      const cleaned = patch.name.trim();
      if (!cleaned) return;
      setCategories((prev) =>
        prev.map((c) => (c.id === id && !c.isBuiltIn ? { ...c, ...patch, name: cleaned } : c))
      );
    },
    []
  );

  const deleteCategory = useCallback((id: string) => {
    const fallbackExpense = 'other_expense';
    const fallbackIncome = 'other_income';
    setCategories((prev) => prev.filter((c) => c.id !== id || c.isBuiltIn));
    setTransactions((prev) =>
      prev.map((tx) =>
        tx.categoryId === id
          ? { ...tx, categoryId: tx.type === 'expense' ? fallbackExpense : fallbackIncome }
          : tx
      )
    );
  }, []);

  const setMonthlyBudget = useCallback((amount: number) => {
    setMonthlyBudgetState(Math.max(0, Math.round(amount)));
  }, []);

  const setTransferRedPacketLimit = useCallback((limit: number) => {
    const clean = Math.max(0, limit);
    saveTransferRedPacketLimit(clean);
    setTransferRedPacketLimitState(clean);
  }, []);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
  }, []);

  const toggleWalletPrivacy = useCallback(() => {
    setWalletPrivacyHiddenState((prev) => !prev);
  }, []);

  const addWalletAccount = useCallback(
    (input: Omit<WalletAccount, 'id' | 'order' | 'createdAt' | 'balanceUpdatedAt'>) => {
      userMutatedWalletRef.current = true;
      const created: WalletAccount = {
        ...input,
        id: createUniqueId('acc'),
        order: walletAccounts.length,
        // 仅当用户明确填写了非 0 初始余额时才锁定校准基准时间；初始为 0 时允许后续导入/流水自由同步更新
        balanceUpdatedAt: input.baseBalance !== 0 ? Date.now() : 0,
        createdAt: new Date().toISOString(),
      };
      setWalletAccounts((prev) => [...prev, created]);
      return created;
    },
    [walletAccounts.length]
  );

  const updateWalletAccount = useCallback(
    (id: string, patch: Partial<Omit<WalletAccount, 'id' | 'createdAt'>>) => {
      userMutatedWalletRef.current = true;
      setWalletAccounts((prev) =>
        prev.map((acc) => (acc.id === id ? { ...acc, ...patch } : acc))
      );
    },
    []
  );

  const deleteWalletAccount = useCallback((id: string) => {
    userMutatedWalletRef.current = true;
    setWalletAccounts((prev) =>
      prev.filter((acc) => acc.id !== id).map((acc, idx) => ({ ...acc, order: idx }))
    );
  }, []);

  const reorderWalletAccount = useCallback((id: string, direction: 'up' | 'down') => {
    userMutatedWalletRef.current = true;
    setWalletAccounts((prev) => {
      const sorted = [...prev].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((a) => a.id === id);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) return prev;
      const tmp = sorted[idx];
      sorted[idx] = sorted[targetIdx];
      sorted[targetIdx] = tmp;
      return sorted.map((acc, i) => ({ ...acc, order: i }));
    });
  }, []);

  const calibrateWalletBalance = useCallback((id: string, newBalance: number) => {
    const clean = Math.round(newBalance * 100) / 100;
    if (!Number.isFinite(clean)) return;
    userMutatedWalletRef.current = true;
    setWalletAccounts((prev) =>
      prev.map((acc) =>
        acc.id === id
          ? { ...acc, baseBalance: clean, balanceUpdatedAt: Date.now() }
          : acc
      )
    );
  }, []);

  const transferBetweenAccounts = useCallback(
    (
      fromAccountId: string,
      toAccountId: string,
      amount: number,
      currentBalances: Map<string, number>,
      note?: string
    ) => {
      const cleanAmt = Math.round(Math.abs(amount) * 100) / 100;
      if (cleanAmt <= 0 || fromAccountId === toAccountId) return false;
      userMutatedWalletRef.current = true;
      const now = Date.now();
      setWalletAccounts((prev) =>
        prev.map((acc) => {
          if (acc.id === fromAccountId) {
            const cur = currentBalances.get(acc.id) ?? acc.baseBalance;
            return {
              ...acc,
              baseBalance: Math.round((cur - cleanAmt) * 100) / 100,
              balanceUpdatedAt: now,
            };
          }
          if (acc.id === toAccountId) {
            const cur = currentBalances.get(acc.id) ?? acc.baseBalance;
            return {
              ...acc,
              baseBalance: Math.round((cur + cleanAmt) * 100) / 100,
              balanceUpdatedAt: now,
            };
          }
          return acc;
        })
      );
      const record: WalletTransfer = {
        id: createUniqueId('trf'),
        fromAccountId,
        toAccountId,
        amount: cleanAmt,
        date: new Date().toISOString().slice(0, 10),
        note: note?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      setWalletTransfers((prev) => [record, ...prev].slice(0, 100));
      return true;
    },
    []
  );

  /**
   * 导入银行卡账单带「余额」列时，自动匹配（或新建）对应银行卡并同步最新余额
   */
  const syncBankBalanceToWallet = useCallback(
    (latest?: BankLatestBalance, force = false, targetAccountId?: string): string | null => {
      if (!latest || !Number.isFinite(latest.balance)) return null;
      userMutatedWalletRef.current = true;
      const targetBank = latest.bankName.trim() || '银行卡';
      let syncedName: string | null = null;

      setWalletAccounts((prev) => {
        let idx = targetAccountId ? prev.findIndex((a) => a.id === targetAccountId) : -1;
        if (idx === -1) {
          idx = prev.findIndex(
            (a) =>
              (a.kind === 'bank' || a.kind === 'credit') &&
              ((a.bankName && (a.bankName.includes(targetBank) || targetBank.includes(a.bankName))) ||
                a.name.includes(targetBank) ||
                targetBank.includes(a.name))
          );
        }

        if (idx >= 0) {
          const existing = prev[idx];
          // 显式导入同步或原账户尚未校准/余额为 0 时直接更新；否则仅当账单余额时间更新时覆盖
          if (
            !force &&
            existing.balanceUpdatedAt > 0 &&
            existing.baseBalance !== 0 &&
            existing.balanceUpdatedAt > latest.timestamp
          ) {
            return prev;
          }
          syncedName = existing.name;
          const next = [...prev];
          next[idx] = {
            ...existing,
            baseBalance: Math.round(latest.balance * 100) / 100,
            balanceUpdatedAt: latest.timestamp,
          };
          return next;
        }

        // 钱包里还没有这张银行卡时，自动新增一张对应品牌配色的储蓄卡
        syncedName = targetBank;
        const created: WalletAccount = {
          id: createUniqueId('acc'),
          name: targetBank,
          kind: 'bank',
          bankName: targetBank,
          themeId: inferThemeForBankName(targetBank),
          baseBalance: Math.round(latest.balance * 100) / 100,
          balanceUpdatedAt: latest.timestamp,
          includeInTotal: true,
          order: prev.length,
          createdAt: new Date().toISOString(),
        };
        return [...prev, created];
      });

      return syncedName;
    },
    []
  );

  const updateVisionConfig = useCallback((patch: Partial<VisionAIConfig>) => {
    setVisionConfigState((prev) => {
      const nextPresetId = patch.presetId ?? prev.presetId;
      const nextApiKey = patch.apiKey !== undefined ? patch.apiKey : prev.apiKey;
      const nextModel = patch.model !== undefined ? patch.model : prev.model;
      const nextEndpoint = patch.endpoint !== undefined ? patch.endpoint : prev.endpoint;
      return {
        ...prev,
        ...patch,
        presetKeys: {
          ...(prev.presetKeys || {}),
          ...(patch.presetKeys || {}),
          [nextPresetId]: nextApiKey,
        },
        presetModels: {
          ...(prev.presetModels || {}),
          ...(patch.presetModels || {}),
          [nextPresetId]: nextModel,
        },
        presetEndpoints: {
          ...(prev.presetEndpoints || {}),
          ...(patch.presetEndpoints || {}),
          [nextPresetId]: nextEndpoint,
        },
      };
    });
  }, []);

  const selectVisionPreset = useCallback((presetId: VisionPresetId) => {
    setVisionConfigState((prev) => switchVisionPreset(prev, presetId));
  }, []);

  const refreshVisionUsage = useCallback(() => {
    setVisionUsage(loadVisionUsageStats());
  }, []);

  const resetVisionUsage = useCallback(() => {
    setVisionUsage(resetVisionUsageStats());
  }, []);

  const exportBackup = useCallback((): LedgerDataBackup => {
    return {
      version: 3,
      exportedAt: new Date().toISOString(),
      transactions,
      categories,
      customRules,
      customFoodRules,
      monthlyBudget,
      importHistory,
      walletAccounts,
      walletTransfers,
      transferRedPacketLimit,
      themeMode,
      visionConfig,
    };
  }, [
    transactions,
    categories,
    customRules,
    customFoodRules,
    monthlyBudget,
    importHistory,
    walletAccounts,
    walletTransfers,
    transferRedPacketLimit,
    themeMode,
    visionConfig,
  ]);

  // 安卓 / iOS 原生 App 自动双层安全落盘（私有目录 + 手机文档/SmartLedger 目录，防更新/清缓存/误卸载丢记录）
  useEffect(() => {
    if (!idbHydratedRef.current && !userMutatedTxRef.current) return;
    if (
      transactions.length === 0 &&
      customRules.length === 0 &&
      !visionConfig.apiKey.trim()
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void saveNativeAutoBackup(exportBackup()).then((savedIso) => {
        if (savedIso) setLastNativeBackupAt(savedIso);
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [exportBackup, transactions.length, customRules.length, visionConfig.apiKey]);

  const restoreBackup = useCallback((backup: LedgerDataBackup) => {
    if (!backup || !Array.isArray(backup.transactions)) {
      throw new Error('备份文件格式无效');
    }
    userMutatedTxRef.current = true;
    userMutatedHistoryRef.current = true;
    userMutatedWalletRef.current = true;
    setTransactions(backup.transactions);
    if (Array.isArray(backup.categories) && backup.categories.length > 0) {
      setCategories(mergeCategoriesWithBuiltIns(backup.categories));
    } else {
      setCategories(DEFAULT_CATEGORIES);
    }
    if (Array.isArray(backup.customRules)) {
      setCustomRules(backup.customRules);
    }
    if (Array.isArray(backup.customFoodRules)) {
      setCustomFoodRules(backup.customFoodRules);
    }
    if (typeof backup.monthlyBudget === 'number') {
      setMonthlyBudgetState(backup.monthlyBudget);
    }
    if (typeof backup.transferRedPacketLimit === 'number') {
      setTransferRedPacketLimitState(backup.transferRedPacketLimit);
    }
    if (
      backup.themeMode === 'system' ||
      backup.themeMode === 'light' ||
      backup.themeMode === 'dark'
    ) {
      setThemeModeState(backup.themeMode);
    }
    if (Array.isArray(backup.importHistory)) {
      setImportHistory(backup.importHistory);
    }
    if (Array.isArray(backup.walletAccounts) && backup.walletAccounts.length > 0) {
      setWalletAccounts(backup.walletAccounts);
    }
    if (Array.isArray(backup.walletTransfers)) {
      setWalletTransfers(backup.walletTransfers);
    }
    if (backup.visionConfig && typeof backup.visionConfig.endpoint === 'string') {
      setVisionConfigState(backup.visionConfig as VisionAIConfig);
    }
  }, []);

  const clearAllData = useCallback(() => {
    userMutatedTxRef.current = true;
    userMutatedHistoryRef.current = true;
    setTransactions([]);
    setImportHistory([]);
    setLastNativeBackupAt(null);
    void clearNativePrivateBackup();
  }, []);

  const clearRecoveredNotice = useCallback(() => setRecoveredNotice(null), []);

  return {
    transactions,
    categories,
    customRules,
    customFoodRules,
    monthlyBudget,
    transferRedPacketLimit,
    themeMode,
    importHistory,
    walletAccounts,
    walletTransfers,
    walletPrivacyHidden,
    walletSelectedAccountId,
    visionConfig,
    visionUsage,
    lastNativeBackupAt,
    recoveredNotice,
    clearRecoveredNotice,
    addTransaction,
    updateTransaction,
    updateTransactionWithRule,
    applyRuleToExisting,
    deleteTransaction,
    applyOrderBackfills,
    applyAIClassifications,
    importTransactions,
    upsertCustomRule,
    updateCustomRule,
    toggleCustomRule,
    deleteCustomRule,
    addCustomFoodRule,
    toggleCustomFoodRule,
    deleteCustomFoodRule,
    recategorizeImportedTransactions,
    addCategory,
    updateCategory,
    deleteCategory,
    setMonthlyBudget,
    setTransferRedPacketLimit,
    setThemeMode,
    toggleWalletPrivacy,
    setWalletSelectedAccountId: setWalletSelectedAccountIdState,
    addWalletAccount,
    updateWalletAccount,
    deleteWalletAccount,
    reorderWalletAccount,
    calibrateWalletBalance,
    transferBetweenAccounts,
    syncBankBalanceToWallet,
    updateVisionConfig,
    selectVisionPreset,
    refreshVisionUsage,
    resetVisionUsage,
    exportBackup,
    restoreBackup,
    clearAllData,
  };
}
