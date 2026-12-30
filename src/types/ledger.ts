export type TransactionType = 'expense' | 'income';

export type BillSource = 'manual' | 'wechat' | 'alipay' | 'bank';

export type CategoryMatchReason =
  | 'manual'
  | 'custom_rule'
  | 'ai_classified'
  | 'history_learned'
  | 'ml_inferred'
  | 'product_keyword'
  | 'merchant_keyword'
  | 'shop_pattern'
  | 'platform_category'
  | 'order_backfill'
  | 'missing_detail'
  | 'fallback';

export type MatchConfidence = 'high' | 'medium' | 'low';

export type ThemeMode = 'system' | 'light' | 'dark';

export type TabKey = 'ledger' | 'stats' | 'wallet' | 'import' | 'manage';

export type WalletAccountKind = 'wechat' | 'alipay' | 'bank' | 'credit' | 'cash' | 'other';

export type WalletCardThemeId =
  | 'wechat'
  | 'alipay'
  | 'cmb'
  | 'icbc'
  | 'ccb'
  | 'abc'
  | 'boc'
  | 'indigo'
  | 'obsidian'
  | 'titanium'
  | 'gold'
  | 'rose';

export interface WalletAccount {
  id: string;
  name: string;
  kind: WalletAccountKind;
  cardLast4?: string;
  /** 绑定银行名，用于银行流水导入时自动匹配及同步余额 */
  bankName?: string;
  themeId: WalletCardThemeId;
  /** 可选自定义银行卡卡面图片（支持本地压缩上传 dataURL 或图片直链 URL，纯本地保存） */
  cardImageUrl?: string;
  /** 上次校准/同步时的基准余额（信用卡负债可为负数） */
  baseBalance: number;
  /** 上次校准/同步时间戳（ms），该时间点之后的新流水自动增减余额 */
  balanceUpdatedAt: number;
  /** 是否计入总资产 / 净资产 */
  includeInTotal: boolean;
  order: number;
  createdAt: string;
}

export interface WalletTransfer {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note?: string;
  createdAt: string;
}

export interface BankLatestBalance {
  bankName: string;
  balance: number;
  timestamp: number;
  date: string;
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  icon: string;
  color: string;
  isBuiltIn?: boolean;
}

export interface CategoryRule {
  id: string;
  keyword: string;
  categoryId: string;
  type: TransactionType;
  enabled: boolean;
  createdAt: string;
}

export interface CustomFoodRule {
  id: string;
  keyword: string; // 支持 | 或逗号分隔多个关键词（如「元气堡|鸡肉卷」）
  varietyId: string; // 内置食物品类 ID 或 custom_food_* 自定义品类 ID
  varietyLabel: string; // 显示名称（如「汉堡炸鸡」或「关东煮」）
  emoji: string; // 图标 emoji
  enabled: boolean;
  createdAt: string;
}

export interface BuiltInRule {
  id: string;
  categoryId: string;
  type: TransactionType;
  priority: number;
  keywords: string[];
  label: string;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number;
  categoryId: string;
  title: string;
  merchant?: string;
  product?: string;
  note?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  timestamp: number;
  /** 记账或手动导入时触发钱包余额实时联动的时间戳（确保校准后补记/导入立即可见余额变化，且下次校准不重复扣减） */
  walletSyncAt?: number;
  source: BillSource;
  /** 绑定的钱包账户 ID（手动选卡记账时写入，导入账单按渠道/银行名自动匹配） */
  accountId?: string;
  /** 银行卡账单来源名称（如：招商银行、工商银行、建设银行） */
  bankName?: string;
  paymentMethod?: string;
  externalId?: string;
  rawCategory?: string;
  matchReason?: CategoryMatchReason;
  matchedKeyword?: string;
  needsDetail?: boolean;
  /** 是否为已退款冲抵（支出计为 0，并标注退款） */
  isRefunded?: boolean;
  /** 退款前的原始消费金额 */
  originalAmount?: number;
  /** 已退款金额 */
  refundedAmount?: number;
  /** 退款冲抵说明 */
  refundNote?: string;
}

export interface ParsedBillItem extends Transaction {
  selected: boolean;
  isDuplicate: boolean;
  /** 重复判定原因（如：同订单号、同时间同金额、跨账单同笔） */
  duplicateReason?: string;
  isRefundOrClosed: boolean;
  isNeutral: boolean;
  /** 是否已被配对冲抵的独立退款流水（自动取消勾选避免重复计入收入） */
  isPairedRefund?: boolean;
  pairedExpenseId?: string;
  pairedExistingTransactionId?: string;
  rawStatus?: string;
  rawFlow?: string;
  confidence: MatchConfidence;
}

export interface ExistingRefundOffset {
  transactionId: string;
  refundDate: string;
  refundAmount: number;
  refundTitle: string;
}

export interface ParsedBillStats {
  totalRows: number;
  validCount: number;
  expenseCount: number;
  incomeCount: number;
  duplicateCount: number;
  neutralCount: number;
  refundOrClosedCount: number;
  refundedOffsetCount: number;
  autoCategorizedCount: number;
  needsReviewCount: number;
}

export interface ParsedBillResult {
  platform: 'wechat' | 'alipay' | 'bank' | 'unknown';
  /** 识别到的银行名称（仅 platform === 'bank' 时有值） */
  bankName?: string;
  fileName: string;
  encoding: string;
  items: ParsedBillItem[];
  stats: ParsedBillStats;
  /** 跨账单/跨月自动匹配到的已有历史支出冲抵列表 */
  matchedExistingRefunds?: ExistingRefundOffset[];
  /** 银行卡账单中解析出的最新一笔账户余额（用于自动同步到钱包卡片） */
  latestBankBalance?: BankLatestBalance;
  dateRange?: { start: string; end: string };
  warnings: string[];
}

export interface ImportHistoryEntry {
  id: string;
  importedAt: string;
  platform: 'wechat' | 'alipay' | 'bank';
  bankName?: string;
  fileName: string;
  importedCount: number;
  skippedCount: number;
  totalExpense: number;
  totalIncome: number;
}

export interface LedgerDataBackup {
  version: number;
  exportedAt: string;
  transactions: Transaction[];
  categories: Category[];
  customRules: CategoryRule[];
  customFoodRules?: CustomFoodRule[];
  monthlyBudget: number;
  importHistory: ImportHistoryEntry[];
  walletAccounts?: WalletAccount[];
  walletTransfers?: WalletTransfer[];
  transferRedPacketLimit?: number;
  themeMode?: ThemeMode;
  visionConfig?: {
    presetId: string;
    endpoint: string;
    model: string;
    apiKey: string;
    autoClassifyUnknown?: boolean;
    presetKeys?: Record<string, string | undefined>;
    presetModels?: Record<string, string | undefined>;
    presetEndpoints?: Record<string, string | undefined>;
  };
}
