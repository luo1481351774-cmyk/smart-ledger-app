import { DEFAULT_CATEGORIES } from '../data/defaultCategories';
import {
  Category,
  CategoryRule,
  CustomFoodRule,
  ImportHistoryEntry,
  ThemeMode,
  Transaction,
  WalletAccount,
  WalletTransfer,
} from '../types/ledger';
import { DEFAULT_WALLET_ACCOUNTS } from './walletEngine';
import { idbGet, idbSet } from './indexedDb';

const STORAGE_KEYS = {
  transactions: 'smart_ledger_transactions_v1',
  categories: 'smart_ledger_categories_v1',
  categoriesSchemaVersion: 'smart_ledger_categories_schema_v',
  customRules: 'smart_ledger_rules_v1',
  customFoodRules: 'smart_ledger_food_rules_v1',
  budget: 'smart_ledger_budget_v1',
  transferRedPacketLimit: 'smart_ledger_transfer_red_packet_limit_v1',
  theme: 'smart_ledger_theme_v1',
  importHistory: 'smart_ledger_import_history_v1',
  walletAccounts: 'smart_ledger_wallet_accounts_v1',
  walletTransfers: 'smart_ledger_wallet_transfers_v1',
  walletPrivacyHidden: 'smart_ledger_wallet_privacy_v1',
  walletSelectedAccountId: 'smart_ledger_wallet_selected_acc_v1',
} as const;

const CURRENT_CATEGORIES_SCHEMA_VERSION = 4;

// 超过 ~1.8MB 或 2500 笔账单时仅写 IndexedDB，彻底跳过主线程 JSON.stringify，
// 避免撞上移动端 localStorage 5MB 配额或造成大账单保存卡顿
const LOCAL_MIRROR_MAX_CHARS = 1_800_000;
const LOCAL_MIRROR_MAX_TX_COUNT = 2_500;

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > LOCAL_MIRROR_MAX_CHARS) {
      return false;
    }
    localStorage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

export function loadTransactions(): Transaction[] {
  return safeReadJson<Transaction[]>(STORAGE_KEYS.transactions, []);
}

export async function loadTransactionsFromIdb(): Promise<Transaction[] | null> {
  const data = await idbGet<Transaction[]>(STORAGE_KEYS.transactions);
  return Array.isArray(data) ? data : null;
}

export function saveTransactions(transactions: Transaction[]): void {
  void idbSet(STORAGE_KEYS.transactions, transactions);
  if (transactions.length > LOCAL_MIRROR_MAX_TX_COUNT) {
    // 超过阈值时移除过期的 localStorage 镜像，只由大容量 IndexedDB 托管，避免同步序列化阻塞主线程
    try {
      localStorage.removeItem(STORAGE_KEYS.transactions);
    } catch {
      // ignore
    }
    return;
  }
  const wrote = safeWriteJson(STORAGE_KEYS.transactions, transactions);
  if (!wrote) {
    try {
      localStorage.removeItem(STORAGE_KEYS.transactions);
    } catch {
      // ignore
    }
  }
}

export async function loadImportHistoryFromIdb(): Promise<ImportHistoryEntry[] | null> {
  const data = await idbGet<ImportHistoryEntry[]>(STORAGE_KEYS.importHistory);
  return Array.isArray(data) ? data : null;
}

export function loadCategories(): Category[] {
  const saved = safeReadJson<Category[] | null>(STORAGE_KEYS.categories, null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) {
    safeWriteJson(STORAGE_KEYS.categoriesSchemaVersion, CURRENT_CATEGORIES_SCHEMA_VERSION);
    return DEFAULT_CATEGORIES;
  }

  // 版本升级自动合并新增的内置分类（如旅行、运动健身、通讯网费、会员订阅、养车等），不覆盖用户自定义分类
  const storedVer = safeReadJson<number>(STORAGE_KEYS.categoriesSchemaVersion, 1);
  if (storedVer < CURRENT_CATEGORIES_SCHEMA_VERSION) {
    const existingIds = new Set(saved.map((c) => c.id));
    const missingExpense = DEFAULT_CATEGORIES.filter(
      (c) => c.type === 'expense' && !existingIds.has(c.id)
    );
    const missingIncome = DEFAULT_CATEGORIES.filter(
      (c) => c.type === 'income' && !existingIds.has(c.id)
    );

    const merged = [...saved];
    if (missingExpense.length > 0) {
      const otherExpIdx = merged.findIndex((c) => c.id === 'other_expense');
      if (otherExpIdx >= 0) {
        merged.splice(otherExpIdx, 0, ...missingExpense);
      } else {
        merged.push(...missingExpense);
      }
    }
    if (missingIncome.length > 0) {
      const otherIncIdx = merged.findIndex((c) => c.id === 'other_income');
      if (otherIncIdx >= 0) {
        merged.splice(otherIncIdx, 0, ...missingIncome);
      } else {
        merged.push(...missingIncome);
      }
    }

    safeWriteJson(STORAGE_KEYS.categories, merged);
    safeWriteJson(STORAGE_KEYS.categoriesSchemaVersion, CURRENT_CATEGORIES_SCHEMA_VERSION);
    return merged;
  }

  return saved;
}

export function saveCategories(categories: Category[]): void {
  safeWriteJson(STORAGE_KEYS.categories, categories);
}

export function loadCustomRules(): CategoryRule[] {
  return safeReadJson<CategoryRule[]>(STORAGE_KEYS.customRules, []);
}

export function saveCustomRules(rules: CategoryRule[]): void {
  safeWriteJson(STORAGE_KEYS.customRules, rules);
}

export function loadCustomFoodRules(): CustomFoodRule[] {
  return safeReadJson<CustomFoodRule[]>(STORAGE_KEYS.customFoodRules, []);
}

export function saveCustomFoodRules(rules: CustomFoodRule[]): void {
  void idbSet(STORAGE_KEYS.customFoodRules, rules);
  safeWriteJson(STORAGE_KEYS.customFoodRules, rules);
}

export function loadMonthlyBudget(): number {
  return safeReadJson<number>(STORAGE_KEYS.budget, 3000);
}

export function saveMonthlyBudget(budget: number): void {
  safeWriteJson(STORAGE_KEYS.budget, budget);
}

/**
 * 个人点对点转账自动视为「红包」的金额上限（元）：
 * - 默认 1000（≤ ¥1000 的个人无敏感词转账视为红包；吉利数字/祝福语/亲友称谓不限金额）
 * - 0 表示仅明确红包、祝福语、亲友称谓与吉利数字视为红包
 * - 9999999 表示全部个人转账视为红包
 */
export function loadTransferRedPacketLimit(): number {
  const val = safeReadJson<number>(STORAGE_KEYS.transferRedPacketLimit, 1000);
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : 1000;
}

export function saveTransferRedPacketLimit(limit: number): void {
  safeWriteJson(STORAGE_KEYS.transferRedPacketLimit, Math.max(0, limit));
}

export function loadThemeMode(): ThemeMode {
  return safeReadJson<ThemeMode>(STORAGE_KEYS.theme, 'system');
}

export function saveThemeMode(mode: ThemeMode): void {
  safeWriteJson(STORAGE_KEYS.theme, mode);
}

export function loadImportHistory(): ImportHistoryEntry[] {
  return safeReadJson<ImportHistoryEntry[]>(STORAGE_KEYS.importHistory, []);
}

export function saveImportHistory(history: ImportHistoryEntry[]): void {
  void idbSet(STORAGE_KEYS.importHistory, history);
  safeWriteJson(STORAGE_KEYS.importHistory, history);
}

export function loadWalletAccounts(): WalletAccount[] {
  const saved = safeReadJson<WalletAccount[] | null>(STORAGE_KEYS.walletAccounts, null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_WALLET_ACCOUNTS;
  }
  return saved;
}

export async function loadWalletAccountsFromIdb(): Promise<WalletAccount[] | null> {
  const data = await idbGet<WalletAccount[]>(STORAGE_KEYS.walletAccounts);
  return Array.isArray(data) && data.length > 0 ? data : null;
}

export function saveWalletAccounts(accounts: WalletAccount[]): void {
  void idbSet(STORAGE_KEYS.walletAccounts, accounts);
  const wrote = safeWriteJson(STORAGE_KEYS.walletAccounts, accounts);
  if (!wrote) {
    // 当上传了多张高清自定义卡面图超出 localStorage 配额时，移除过期镜像，统一由大容量 IndexedDB 托管
    try {
      localStorage.removeItem(STORAGE_KEYS.walletAccounts);
    } catch {
      // ignore
    }
  }
}

export function loadWalletTransfers(): WalletTransfer[] {
  return safeReadJson<WalletTransfer[]>(STORAGE_KEYS.walletTransfers, []);
}

export async function loadWalletTransfersFromIdb(): Promise<WalletTransfer[] | null> {
  const data = await idbGet<WalletTransfer[]>(STORAGE_KEYS.walletTransfers);
  return Array.isArray(data) ? data : null;
}

export function saveWalletTransfers(transfers: WalletTransfer[]): void {
  void idbSet(STORAGE_KEYS.walletTransfers, transfers);
  const wrote = safeWriteJson(STORAGE_KEYS.walletTransfers, transfers);
  if (!wrote) {
    try {
      localStorage.removeItem(STORAGE_KEYS.walletTransfers);
    } catch {
      // ignore
    }
  }
}

export function loadWalletPrivacyHidden(): boolean {
  return safeReadJson<boolean>(STORAGE_KEYS.walletPrivacyHidden, false);
}

export function saveWalletPrivacyHidden(hidden: boolean): void {
  safeWriteJson(STORAGE_KEYS.walletPrivacyHidden, hidden);
}

export function loadWalletSelectedAccountId(): string {
  return safeReadJson<string>(STORAGE_KEYS.walletSelectedAccountId, '');
}

export function saveWalletSelectedAccountId(id: string): void {
  safeWriteJson(STORAGE_KEYS.walletSelectedAccountId, id);
}
