import {
  Transaction,
  WalletAccount,
  WalletAccountKind,
  WalletCardThemeId,
  WalletTransfer,
} from '../types/ledger';

export interface WalletCardTheme {
  id: WalletCardThemeId;
  label: string;
  badgeText: string;
  gradient: string;
  edgeColor: string;
  isLight?: boolean;
}

export const WALLET_CARD_THEMES: WalletCardTheme[] = [
  {
    id: 'wechat',
    label: '微信翠绿',
    badgeText: '微',
    gradient: 'linear-gradient(135deg, #16A34A 0%, #059669 55%, #047857 100%)',
    edgeColor: '#10B981',
  },
  {
    id: 'alipay',
    label: '支付宝蓝',
    badgeText: '支',
    gradient: 'linear-gradient(135deg, #1677FF 0%, #2563EB 55%, #1D4ED8 100%)',
    edgeColor: '#2563EB',
  },
  {
    id: 'cmb',
    label: '招行绯红',
    badgeText: '招',
    gradient: 'linear-gradient(135deg, #DC2626 0%, #B91C1C 58%, #7F1D1D 100%)',
    edgeColor: '#DC2626',
  },
  {
    id: 'icbc',
    label: '工行赤红',
    badgeText: '工',
    gradient: 'linear-gradient(135deg, #C81E1E 0%, #9B1C1C 60%, #6B1111 100%)',
    edgeColor: '#B91C1C',
  },
  {
    id: 'ccb',
    label: '建行深蓝',
    badgeText: '建',
    gradient: 'linear-gradient(135deg, #0369A1 0%, #1E40AF 58%, #1E3A8A 100%)',
    edgeColor: '#0284C7',
  },
  {
    id: 'abc',
    label: '农行松绿',
    badgeText: '农',
    gradient: 'linear-gradient(135deg, #0D9488 0%, #0F766E 58%, #115E59 100%)',
    edgeColor: '#0D9488',
  },
  {
    id: 'boc',
    label: '中行绛红',
    badgeText: '中',
    gradient: 'linear-gradient(135deg, #9F1239 0%, #881337 58%, #4C0519 100%)',
    edgeColor: '#9F1239',
  },
  {
    id: 'indigo',
    label: '深空靛蓝',
    badgeText: '卡',
    gradient: 'linear-gradient(135deg, #4338CA 0%, #3730A3 58%, #1E1B4B 100%)',
    edgeColor: '#4F46E5',
  },
  {
    id: 'obsidian',
    label: '黑金曜石',
    badgeText: '信',
    gradient: 'linear-gradient(135deg, #334155 0%, #1E293B 55%, #0F172A 100%)',
    edgeColor: '#1E293B',
  },
  {
    id: 'titanium',
    label: '钛灰磨砂',
    badgeText: '储',
    gradient: 'linear-gradient(135deg, #E2E8F0 0%, #CBD5E1 55%, #94A3B8 100%)',
    edgeColor: '#CBD5E1',
    isLight: true,
  },
  {
    id: 'gold',
    label: '暖金现金',
    badgeText: '现',
    gradient: 'linear-gradient(135deg, #D97706 0%, #B45309 58%, #78350F 100%)',
    edgeColor: '#D97706',
  },
  {
    id: 'rose',
    label: '玫瑰微醺',
    badgeText: '礼',
    gradient: 'linear-gradient(135deg, #E11D48 0%, #BE185D 58%, #831843 100%)',
    edgeColor: '#E11D48',
  },
];

export const WALLET_THEME_MAP = new Map<WalletCardThemeId, WalletCardTheme>(
  WALLET_CARD_THEMES.map((t) => [t.id, t])
);

export const WALLET_KIND_LABELS: Record<WalletAccountKind, string> = {
  wechat: '钱包',
  alipay: '钱包',
  bank: '储蓄卡',
  credit: '信用卡',
  cash: '现金',
  other: '其他账户',
};

export const DEFAULT_WALLET_ACCOUNTS: WalletAccount[] = [
  {
    id: 'acc_wechat',
    name: '微信',
    kind: 'wechat',
    themeId: 'wechat',
    baseBalance: 0,
    balanceUpdatedAt: 0,
    includeInTotal: true,
    order: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc_alipay',
    name: '支付宝',
    kind: 'alipay',
    themeId: 'alipay',
    baseBalance: 0,
    balanceUpdatedAt: 0,
    includeInTotal: true,
    order: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc_cmb',
    name: '招商银行',
    kind: 'bank',
    bankName: '招商银行',
    themeId: 'cmb',
    baseBalance: 0,
    balanceUpdatedAt: 0,
    includeInTotal: true,
    order: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc_cash',
    name: '现金 / 零花',
    kind: 'cash',
    themeId: 'gold',
    baseBalance: 0,
    balanceUpdatedAt: 0,
    includeInTotal: true,
    order: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export function inferThemeForBankName(bankName?: string): WalletCardThemeId {
  const name = (bankName || '').trim();
  if (/招商|招行/.test(name)) return 'cmb';
  if (/工商|工行/.test(name)) return 'icbc';
  if (/建设|建行/.test(name)) return 'ccb';
  if (/农业|农行|邮储|邮政/.test(name)) return 'abc';
  if (/中国银行|中行|中信|广发/.test(name)) return 'boc';
  if (/交通|浦发|兴业|微众|网商/.test(name)) return 'indigo';
  if (/平安|光大|民生|华夏/.test(name)) return 'gold';
  return 'obsidian';
}

export function getWalletTheme(themeId: WalletCardThemeId): WalletCardTheme {
  return WALLET_THEME_MAP.get(themeId) || WALLET_CARD_THEMES[0];
}

export function getAccountDefaultSource(kind: WalletAccountKind): Transaction['source'] {
  if (kind === 'wechat') return 'wechat';
  if (kind === 'alipay') return 'alipay';
  if (kind === 'bank' || kind === 'credit') return 'bank';
  return 'manual';
}

export function matchTransactionToAccount(
  tx: Transaction,
  accounts: WalletAccount[]
): WalletAccount | null {
  if (accounts.length === 0) return null;

  if (tx.accountId) {
    const exact = accounts.find((a) => a.id === tx.accountId);
    if (exact) return exact;
  }

  if (tx.source === 'wechat') {
    return accounts.find((a) => a.kind === 'wechat') || null;
  }

  if (tx.source === 'alipay') {
    return accounts.find((a) => a.kind === 'alipay') || null;
  }

  if (tx.source === 'bank') {
    const bName = (tx.bankName || '').trim();
    if (bName) {
      const matched = accounts.find(
        (a) =>
          (a.kind === 'bank' || a.kind === 'credit') &&
          ((a.bankName && (a.bankName.includes(bName) || bName.includes(a.bankName))) ||
            a.name.includes(bName) ||
            bName.includes(a.name))
      );
      if (matched) return matched;
    }
    return accounts.find((a) => a.kind === 'bank' || a.kind === 'credit') || null;
  }

  // manual 交易优先归入现金账户
  return accounts.find((a) => a.kind === 'cash') || null;
}

export interface WalletAccountSummary {
  account: WalletAccount;
  currentBalance: number;
  monthExpense: number;
  monthIncome: number;
  monthCount: number;
  totalCount: number;
  recentTransactions: Transaction[];
}

export interface WalletSnapshot {
  netWorth: number;
  totalAssets: number;
  totalLiabilities: number;
  includedCount: number;
  summaries: WalletAccountSummary[];
  byAccountId: Map<string, WalletAccountSummary>;
}

/**
 * 单遍 O(N) 计算全部钱包卡片实时余额、总资产、负债及当月各卡收支
 */
export function computeWalletSnapshot(
  accounts: WalletAccount[],
  transactions: Transaction[],
  selectedMonth: string
): WalletSnapshot {
  const sortedAccounts = [...accounts].sort((a, b) => a.order - b.order);
  const byAccountId = new Map<string, WalletAccountSummary>();

  for (const acc of sortedAccounts) {
    byAccountId.set(acc.id, {
      account: acc,
      currentBalance: acc.baseBalance,
      monthExpense: 0,
      monthIncome: 0,
      monthCount: 0,
      totalCount: 0,
      recentTransactions: [],
    });
  }

  // transactions 默认按时间倒序排列，直接单遍扫描即可同时拿到每张卡最近 6 笔明细
  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    const matched = matchTransactionToAccount(tx, sortedAccounts);
    if (!matched) continue;
    const summary = byAccountId.get(matched.id);
    if (!summary) continue;

    summary.totalCount++;
    if (summary.recentTransactions.length < 6) {
      summary.recentTransactions.push(tx);
    }

    const amt = tx.isRefunded ? 0 : tx.amount;

    // 当月收支统计
    if (tx.date.startsWith(selectedMonth)) {
      summary.monthCount++;
      if (tx.type === 'income') {
        summary.monthIncome += amt;
      } else {
        summary.monthExpense += amt;
      }
    }

    // 实时余额联动规则：
    // 1) 账户尚未手动校准余额（balanceUpdatedAt === 0）：全部关联流水直接实时计入余额，不再停在 ¥0.00
    // 2) 账户已校准余额（balanceUpdatedAt > 0）：发生时间或记入/同步导入时间晚于校准时间点，即实时增减余额
    const effectiveSyncTs = Math.max(tx.timestamp, tx.walletSyncAt ?? 0);
    if (matched.balanceUpdatedAt === 0 || effectiveSyncTs > matched.balanceUpdatedAt) {
      summary.currentBalance += tx.type === 'income' ? amt : -amt;
    }
  }

  let netWorth = 0;
  let totalAssets = 0;
  let totalLiabilities = 0;
  let includedCount = 0;

  const summaries: WalletAccountSummary[] = [];
  for (const acc of sortedAccounts) {
    const s = byAccountId.get(acc.id)!;
    s.currentBalance = Math.round(s.currentBalance * 100) / 100;
    s.monthExpense = Math.round(s.monthExpense * 100) / 100;
    s.monthIncome = Math.round(s.monthIncome * 100) / 100;
    summaries.push(s);

    if (acc.includeInTotal) {
      includedCount++;
      netWorth += s.currentBalance;
      if (s.currentBalance >= 0) {
        totalAssets += s.currentBalance;
      } else {
        totalLiabilities += Math.abs(s.currentBalance);
      }
    }
  }

  return {
    netWorth: Math.round(netWorth * 100) / 100,
    totalAssets: Math.round(totalAssets * 100) / 100,
    totalLiabilities: Math.round(totalLiabilities * 100) / 100,
    includedCount,
    summaries,
    byAccountId,
  };
}

export interface WalletStatementItem {
  id: string;
  entryType: 'transaction' | 'transfer_in' | 'transfer_out';
  date: string;
  time: string;
  timestamp: number;
  title: string;
  subtitle?: string;
  amount: number;
  /** 对该卡片余额的净影响（正为加，负为减） */
  signedDelta: number;
  /** 是否计入了当前实时余额（校准前的历史账单为 false） */
  countedInBalance: boolean;
  /** 该笔交易变动前的卡片余额（仅 countedInBalance 为 true 时有精确值） */
  balanceBefore?: number;
  /** 该笔交易变动后的卡片余额（仅 countedInBalance 为 true 时有精确值） */
  balanceAfter?: number;
  transaction?: Transaction;
  counterpartyAccountName?: string;
}

export interface WalletAccountStatement {
  account: WalletAccount;
  baseBalance: number;
  currentBalance: number;
  deltaSinceBase: number;
  totalIncome: number;
  totalExpense: number;
  totalCount: number;
  items: WalletStatementItem[];
}

/**
 * 计算某张银行卡/钱包账户的完整流水明细、原有基准金额、校准后净变动及每笔交易前后余额变化
 */
export function computeAccountStatement(
  account: WalletAccount,
  accounts: WalletAccount[],
  transactions: Transaction[],
  transfers: WalletTransfer[] = []
): WalletAccountStatement {
  const sortedAccounts = [...accounts].sort((a, b) => a.order - b.order);
  const accNameMap = new Map(sortedAccounts.map((a) => [a.id, a.name]));

  const matchedTxs: Array<{
    tx: Transaction;
    signedDelta: number;
    countedInBalance: boolean;
    effectiveSyncTs: number;
  }> = [];

  let totalIncome = 0;
  let totalExpense = 0;
  let deltaSinceBase = 0;

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    const matched = matchTransactionToAccount(tx, sortedAccounts);
    if (!matched || matched.id !== account.id) continue;

    const amt = tx.isRefunded ? 0 : tx.amount;
    if (tx.type === 'income') totalIncome += amt;
    else totalExpense += amt;

    const effectiveSyncTs = Math.max(tx.timestamp, tx.walletSyncAt ?? 0);
    const countedInBalance =
      account.balanceUpdatedAt === 0 || effectiveSyncTs > account.balanceUpdatedAt;
    const signedDelta = tx.type === 'income' ? amt : -amt;
    if (countedInBalance) {
      deltaSinceBase += signedDelta;
    }

    matchedTxs.push({
      tx,
      signedDelta,
      countedInBalance,
      effectiveSyncTs,
    });
  }

  const currentBalance = Math.round((account.baseBalance + deltaSinceBase) * 100) / 100;

  // 对计入实时余额的流水按「最新 -> 最旧」倒推每笔变动前/变动后的精确余额
  const syncedRows = matchedTxs
    .filter((m) => m.countedInBalance)
    .sort((a, b) => b.effectiveSyncTs - a.effectiveSyncTs || b.tx.timestamp - a.tx.timestamp);

  const balanceTraceMap = new Map<string, { before: number; after: number }>();
  let running = currentBalance;
  for (const row of syncedRows) {
    const after = Math.round(running * 100) / 100;
    const before = Math.round((running - row.signedDelta) * 100) / 100;
    balanceTraceMap.set(row.tx.id, { before, after });
    running = before;
  }

  const items: WalletStatementItem[] = matchedTxs.map(({ tx, signedDelta, countedInBalance }) => {
    const trace = balanceTraceMap.get(tx.id);
    return {
      id: tx.id,
      entryType: 'transaction',
      date: tx.date,
      time: tx.time,
      timestamp: tx.timestamp,
      title: tx.title,
      subtitle: tx.note && tx.note !== tx.title ? tx.note : undefined,
      amount: tx.isRefunded ? 0 : tx.amount,
      signedDelta,
      countedInBalance,
      balanceBefore: trace?.before,
      balanceAfter: trace?.after,
      transaction: tx,
    };
  });

  // 合并该账户的内部互转记录
  for (const trf of transfers) {
    if (trf.fromAccountId !== account.id && trf.toAccountId !== account.id) continue;
    const isOut = trf.fromAccountId === account.id;
    const peerId = isOut ? trf.toAccountId : trf.fromAccountId;
    const peerName = accNameMap.get(peerId) || '其他账户';
    const ts = Date.parse(trf.createdAt) || Date.parse(`${trf.date}T12:00:00`) || 0;
    const d = new Date(ts);
    const timeStr = Number.isNaN(d.getTime())
      ? '00:00'
      : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    items.push({
      id: trf.id,
      entryType: isOut ? 'transfer_out' : 'transfer_in',
      date: trf.date,
      time: timeStr,
      timestamp: ts,
      title: isOut ? `转出至 ${peerName}` : `转入自 ${peerName}`,
      subtitle: trf.note || '账户内部互转（已计入基准余额）',
      amount: trf.amount,
      signedDelta: isOut ? -trf.amount : trf.amount,
      countedInBalance: false,
      counterpartyAccountName: peerName,
    });
  }

  items.sort((a, b) => b.timestamp - a.timestamp);

  return {
    account,
    baseBalance: Math.round(account.baseBalance * 100) / 100,
    currentBalance,
    deltaSinceBase: Math.round(deltaSinceBase * 100) / 100,
    totalIncome: Math.round(totalIncome * 100) / 100,
    totalExpense: Math.round(totalExpense * 100) / 100,
    totalCount: items.length,
    items,
  };
}
