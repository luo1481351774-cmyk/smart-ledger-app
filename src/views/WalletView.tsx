import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  ImagePlus,
  ListOrdered,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import {
  Category,
  Transaction,
  WalletAccount,
  WalletAccountKind,
  WalletCardThemeId,
  WalletTransfer,
} from '../types/ledger';
import { formatCompactNumber } from '../utils/format';
import { triggerHaptic } from '../utils/nativeBridge';
import {
  WALLET_CARD_THEMES,
  WALLET_KIND_LABELS,
  computeAccountStatement,
  computeWalletSnapshot,
  getWalletTheme,
  inferThemeForBankName,
} from '../utils/walletEngine';

interface WalletViewProps {
  accounts: WalletAccount[];
  transactions: Transaction[];
  categories?: Category[];
  transfers?: WalletTransfer[];
  selectedMonth: string;
  selectedAccountId: string;
  onSelectAccountId: (id: string) => void;
  privacyHidden: boolean;
  onTogglePrivacy: () => void;
  onAddAccount: (
    input: Omit<WalletAccount, 'id' | 'order' | 'createdAt' | 'balanceUpdatedAt'>
  ) => WalletAccount;
  onUpdateAccount: (
    id: string,
    patch: Partial<Omit<WalletAccount, 'id' | 'createdAt'>>
  ) => void;
  onDeleteAccount: (id: string) => void;
  onReorderAccount: (id: string, direction: 'up' | 'down') => void;
  onCalibrateBalance: (id: string, newBalance: number) => void;
  onTransfer: (
    fromId: string,
    toId: string,
    amount: number,
    currentBalances: Map<string, number>,
    note?: string
  ) => boolean;
  onQuickAddForAccount: (account: WalletAccount) => void;
  onSelectTransaction?: (tx: Transaction) => void;
  onGoImport: () => void;
  onNotify: (msg: string) => void;
}

interface CardQuickPreset {
  name: string;
  kind: WalletAccountKind;
  themeId: WalletCardThemeId;
}

const CARD_QUICK_PRESETS: CardQuickPreset[] = [
  { name: '微信', kind: 'wechat', themeId: 'wechat' },
  { name: '支付宝', kind: 'alipay', themeId: 'alipay' },
  { name: '招商银行', kind: 'bank', themeId: 'cmb' },
  { name: '工商银行', kind: 'bank', themeId: 'icbc' },
  { name: '建设银行', kind: 'bank', themeId: 'ccb' },
  { name: '农业银行', kind: 'bank', themeId: 'abc' },
  { name: '中国银行', kind: 'bank', themeId: 'boc' },
  { name: '交通银行', kind: 'bank', themeId: 'indigo' },
  { name: '邮储银行', kind: 'bank', themeId: 'abc' },
  { name: '浦发银行', kind: 'bank', themeId: 'indigo' },
  { name: '兴业银行', kind: 'bank', themeId: 'ccb' },
  { name: '中信银行', kind: 'bank', themeId: 'boc' },
  { name: '平安银行', kind: 'bank', themeId: 'gold' },
  { name: '广发银行', kind: 'bank', themeId: 'cmb' },
  { name: '光大银行', kind: 'bank', themeId: 'gold' },
  { name: '民生银行', kind: 'bank', themeId: 'abc' },
  { name: '花呗', kind: 'credit', themeId: 'alipay' },
  { name: '信用卡', kind: 'credit', themeId: 'obsidian' },
  { name: '现金', kind: 'cash', themeId: 'gold' },
];

function splitMoneyParts(amount: number): { sign: string; intPart: string; decPart: string } {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  const fixed = abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const dotIdx = fixed.lastIndexOf('.');
  if (dotIdx === -1) return { sign, intPart: fixed, decPart: '.00' };
  return {
    sign,
    intPart: fixed.slice(0, dotIdx),
    decPart: fixed.slice(dotIdx),
  };
}

function formatSyncShortDate(ts: number): string {
  if (!ts || ts <= 0) return '尚未校准余额';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '已校准';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `已同步 ${mm}-${dd}`;
}

/** 将用户选择的卡面图片本地压缩为 760×480 左右的轻量化 JPEG dataURL，离线秒开且不占存储 */
async function compressCardImageFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片格式暂不支持'));
    el.src = dataUrl;
  });

  const maxW = 760;
  const scale = img.width > maxW ? maxW / img.width : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84);
}

/** 实体银行卡金属 EMV 芯片 SVG */
const BankChipSvg: React.FC<{ isLight?: boolean; small?: boolean }> = ({ isLight, small }) => (
  <svg
    viewBox="0 0 40 30"
    className={small ? 'w-7 h-[21px] shrink-0' : 'w-9 h-[27px] shrink-0'}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id={isLight ? 'chipSilver' : 'chipGold'} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={isLight ? '#E2E8F0' : '#FDE68A'} />
        <stop offset="50%" stopColor={isLight ? '#94A3B8' : '#EAB308'} />
        <stop offset="100%" stopColor={isLight ? '#CBD5E1' : '#CA8A04'} />
      </linearGradient>
    </defs>
    <rect
      x="1"
      y="1"
      width="38"
      height="28"
      rx="5"
      fill={`url(#${isLight ? 'chipSilver' : 'chipGold'})`}
      stroke={isLight ? 'rgba(15,23,42,0.28)' : 'rgba(120,53,15,0.35)'}
      strokeWidth="1"
    />
    <path
      d="M13 1v28M27 1v28M1 10h12M1 20h12M27 10h12M27 20h12M13 15h14"
      stroke={isLight ? 'rgba(15,23,42,0.25)' : 'rgba(120,53,15,0.32)'}
      strokeWidth="0.9"
      fill="none"
    />
  </svg>
);

/** 非接触 NFC 波纹图标 SVG */
const ContactlessSvg: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M7.5 16.5a6.5 6.5 0 0 0 0-9M11.5 19a10 10 0 0 0 0-14M15.5 21.5a13.5 13.5 0 0 0 0-19"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
  </svg>
);

/** 实体银行卡表面质感纹路（纯矢量弧光 + 倾斜拉丝高光） */
const CardTextureOverlay: React.FC<{ isLight?: boolean }> = ({ isLight }) => (
  <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
    <svg
      viewBox="0 0 360 227"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full opacity-[0.16]"
    >
      <circle cx="310" cy="40" r="140" fill="none" stroke={isLight ? '#0F172A' : '#FFFFFF'} strokeWidth="1" />
      <circle cx="310" cy="40" r="185" fill="none" stroke={isLight ? '#0F172A' : '#FFFFFF'} strokeWidth="1" />
      <circle cx="310" cy="40" r="230" fill="none" stroke={isLight ? '#0F172A' : '#FFFFFF'} strokeWidth="0.8" />
    </svg>
    <div
      className="absolute inset-0"
      style={{
        background: isLight
          ? 'linear-gradient(118deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.08) 38%, rgba(255,255,255,0) 60%)'
          : 'linear-gradient(118deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.04) 36%, rgba(255,255,255,0) 58%, rgba(0,0,0,0.18) 100%)',
      }}
    />
    <div
      className="absolute -bottom-16 -left-12 w-48 h-48 rounded-full opacity-15 blur-2xl"
      style={{ background: 'radial-gradient(circle, #000000 0%, transparent 70%)' }}
    />
  </div>
);

/** 卡组织微标（银联 / 电子钱包） */
const CardNetworkBadge: React.FC<{ kind: WalletAccountKind; isLight?: boolean }> = ({ kind, isLight }) => {
  if (kind === 'bank' || kind === 'credit') {
    return (
      <div className="flex items-center shrink-0" aria-label={kind === 'credit' ? '信用卡' : '银联卡'}>
        <span className="inline-flex items-center -space-x-1.5">
          <span className="w-5 h-5 rounded-full bg-red-500/90 ring-1 ring-white/40" />
          <span className="w-5 h-5 rounded-full bg-sky-500/85 ring-1 ring-white/40" />
          <span className="w-5 h-5 rounded-full bg-teal-500/85 ring-1 ring-white/40" />
        </span>
      </div>
    );
  }
  return (
    <span
      className={`text-[10px] font-bold tracking-wider uppercase opacity-80 ${
        isLight ? 'text-slate-700' : 'text-white'
      }`}
    >
      {kind === 'wechat' ? 'WeChat Pay' : kind === 'alipay' ? 'Alipay' : 'Wallet'}
    </span>
  );
};

export const WalletView: React.FC<WalletViewProps> = ({
  accounts,
  transactions,
  categories = [],
  transfers = [],
  selectedMonth,
  selectedAccountId,
  onSelectAccountId,
  privacyHidden,
  onTogglePrivacy,
  onAddAccount,
  onUpdateAccount,
  onDeleteAccount,
  onReorderAccount,
  onCalibrateBalance,
  onTransfer,
  onQuickAddForAccount,
  onSelectTransaction,
  onGoImport,
  onNotify,
}) => {
  const snapshot = useMemo(
    () => computeWalletSnapshot(accounts, transactions, selectedMonth),
    [accounts, transactions, selectedMonth]
  );

  const deckRef = useRef<HTMLDivElement>(null);
  const [deckWidth, setDeckWidth] = useState<number>(358);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = deckRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setDeckWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // 调余额弹窗
  const [showCalibrateModal, setShowCalibrateModal] = useState(false);
  const [calibrateDraft, setCalibrateDraft] = useState('');

  // 单卡流水与原有金额详情弹窗
  const [showStatementModal, setShowStatementModal] = useState(false);
  const [statementScope, setStatementScope] = useState<'all' | 'month'>('all');
  const [statementFlow, setStatementFlow] = useState<'all' | 'expense' | 'income' | 'transfer'>('all');
  const [statementQuery, setStatementQuery] = useState('');
  const [statementLimit, setStatementLimit] = useState(60);

  // 转账弹窗
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferFromId, setTransferFromId] = useState('');
  const [transferToId, setTransferToId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferNote, setTransferNote] = useState('');

  // 添加 / 编辑卡片弹窗
  const [showCardModal, setShowCardModal] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [cardName, setCardName] = useState('');
  const [cardKind, setCardKind] = useState<WalletAccountKind>('bank');
  const [cardThemeId, setCardThemeId] = useState<WalletCardThemeId>('cmb');
  const [cardImageUrl, setCardImageUrl] = useState<string>('');
  const [cardInitialBalance, setCardInitialBalance] = useState('0');
  const [cardIncludeInTotal, setCardIncludeInTotal] = useState(true);
  const [confirmDeleteCard, setConfirmDeleteCard] = useState(false);
  const cardImgInputRef = React.useRef<HTMLInputElement>(null);

  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const activeSummary =
    snapshot.byAccountId.get(selectedAccountId) || snapshot.summaries[0] || null;
  const activeAccount = activeSummary?.account || null;

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const activeStatement = useMemo(
    () =>
      activeAccount
        ? computeAccountStatement(activeAccount, accounts, transactions, transfers)
        : null,
    [activeAccount, accounts, transactions, transfers]
  );

  const filteredStatementItems = useMemo(() => {
    if (!activeStatement) return [];
    const q = statementQuery.trim().toLowerCase();
    return activeStatement.items.filter((item) => {
      if (statementScope === 'month' && !item.date.startsWith(selectedMonth)) return false;
      if (statementFlow === 'transfer') {
        if (item.entryType === 'transaction') return false;
      } else if (statementFlow === 'expense') {
        if (item.entryType !== 'transaction' || item.transaction?.type !== 'expense') return false;
      } else if (statementFlow === 'income') {
        if (item.entryType !== 'transaction' || item.transaction?.type !== 'income') return false;
      }
      if (q) {
        const catName = item.transaction
          ? categoryMap.get(item.transaction.categoryId)?.name || ''
          : '转账';
        const hay = `${item.title} ${item.subtitle || ''} ${catName} ${item.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeStatement, statementScope, statementFlow, statementQuery, selectedMonth, categoryMap]);

  const openStatement = () => {
    setStatementScope('all');
    setStatementFlow('all');
    setStatementQuery('');
    setStatementLimit(60);
    setShowStatementModal(true);
  };
  const netParts = splitMoneyParts(snapshot.netWorth);

  const handleSelectCard = (id: string) => {
    if (id === activeAccount?.id) return;
    triggerHaptic('light');
    onSelectAccountId(id);
  };

  const cycleCard = (dir: 1 | -1) => {
    if (snapshot.summaries.length <= 1 || !activeAccount) return;
    const idx = snapshot.summaries.findIndex((s) => s.account.id === activeAccount.id);
    if (idx === -1) return;
    const nextIdx = (idx + dir + snapshot.summaries.length) % snapshot.summaries.length;
    handleSelectCard(snapshot.summaries[nextIdx].account.id);
  };

  const handleDeckTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleDeckTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      cycleCard(dx < 0 ? 1 : -1);
    }
  };

  const openCalibrate = () => {
    if (!activeSummary) return;
    setCalibrateDraft(String(activeSummary.currentBalance));
    setShowCalibrateModal(true);
  };

  const handleConfirmCalibrate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAccount) return;
    const val = Number.parseFloat(calibrateDraft.replace(/[,¥￥\s]/g, ''));
    if (!Number.isFinite(val)) {
      onNotify('请输入有效的余额数字');
      return;
    }
    onCalibrateBalance(activeAccount.id, val);
    triggerHaptic('success');
    setShowCalibrateModal(false);
    onNotify(`已更新「${activeAccount.name}」余额为 ¥${val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  };

  const openTransfer = () => {
    if (snapshot.summaries.length < 2) {
      onNotify('至少需要 2 个账户才能互转，先点右上角 + 添加一张卡吧');
      return;
    }
    const fromId = activeAccount?.id || snapshot.summaries[0].account.id;
    const fallbackTo =
      snapshot.summaries.find((s) => s.account.id !== fromId)?.account.id || fromId;
    setTransferFromId(fromId);
    setTransferToId(fallbackTo);
    setTransferAmount('');
    setTransferNote('');
    setShowTransferModal(true);
  };

  const handleConfirmTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number.parseFloat(transferAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('请输入大于 0 的转账金额');
      return;
    }
    if (transferFromId === transferToId) {
      onNotify('转出账户和转入账户不能相同');
      return;
    }
    const currentBalances = new Map<string, number>();
    for (const s of snapshot.summaries) {
      currentBalances.set(s.account.id, s.currentBalance);
    }
    const ok = onTransfer(transferFromId, transferToId, amt, currentBalances, transferNote);
    if (ok) {
      triggerHaptic('success');
      setShowTransferModal(false);
      const fromName = accountMap.get(transferFromId)?.name || '转出卡';
      const toName = accountMap.get(transferToId)?.name || '转入卡';
      onNotify(`已完成内部互转：${fromName} → ${toName} ¥${amt.toFixed(2)}（不计入消费）`);
    }
  };

  const openAddCard = () => {
    setEditingAccountId(null);
    setCardName('');
    setCardKind('bank');
    setCardThemeId('cmb');
    setCardImageUrl('');
    setCardInitialBalance('0');
    setCardIncludeInTotal(true);
    setConfirmDeleteCard(false);
    setShowCardModal(true);
  };

  const openEditCard = (acc: WalletAccount) => {
    const curBal = snapshot.byAccountId.get(acc.id)?.currentBalance ?? acc.baseBalance;
    setEditingAccountId(acc.id);
    setCardName(acc.name);
    setCardKind(acc.kind);
    setCardThemeId(acc.themeId);
    setCardImageUrl(acc.cardImageUrl || '');
    setCardInitialBalance(String(curBal));
    setCardIncludeInTotal(acc.includeInTotal);
    setConfirmDeleteCard(false);
    setShowCardModal(true);
  };

  const handleUploadCardImage = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const compressed = await compressCardImageFile(files[0]);
      setCardImageUrl(compressed);
      onNotify('已载入自定义卡面，记得点「保存卡片」');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '卡面图片加载失败');
    } finally {
      if (cardImgInputRef.current) cardImgInputRef.current.value = '';
    }
  };

  const handleCardNameChange = (val: string) => {
    setCardName(val);
    if (!editingAccountId && cardKind === 'bank' && val.trim().length >= 2) {
      setCardThemeId(inferThemeForBankName(val));
    }
  };

  const handleSaveCard = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = cardName.trim();
    if (!cleanedName) {
      onNotify('请选择或输入账户名称');
      return;
    }
    const parsedBal = Number.parseFloat(cardInitialBalance.replace(/[,¥￥\s]/g, ''));
    const safeBal = Number.isFinite(parsedBal) ? Math.round(parsedBal * 100) / 100 : 0;

    if (editingAccountId) {
      const existing = accountMap.get(editingAccountId);
      const curBal = snapshot.byAccountId.get(editingAccountId)?.currentBalance ?? 0;
      const balanceChanged = Math.abs(safeBal - curBal) > 0.005;
      onUpdateAccount(editingAccountId, {
        name: cleanedName,
        kind: cardKind,
        cardLast4: undefined,
        bankName: cardKind === 'bank' || cardKind === 'credit' ? cleanedName : undefined,
        themeId: cardThemeId,
        cardImageUrl: cardImageUrl.trim() || undefined,
        includeInTotal: cardIncludeInTotal,
        ...(balanceChanged
          ? { baseBalance: safeBal, balanceUpdatedAt: Date.now() }
          : existing
          ? {}
          : { baseBalance: safeBal, balanceUpdatedAt: Date.now() }),
      });
      triggerHaptic('success');
      setShowCardModal(false);
      onNotify(`已更新「${cleanedName}」`);
      return;
    }

    const created = onAddAccount({
      name: cleanedName,
      kind: cardKind,
      bankName: cardKind === 'bank' || cardKind === 'credit' ? cleanedName : undefined,
      themeId: cardThemeId,
      cardImageUrl: cardImageUrl.trim() || undefined,
      baseBalance: safeBal,
      includeInTotal: cardIncludeInTotal,
    });
    onSelectAccountId(created.id);
    triggerHaptic('success');
    setShowCardModal(false);
    onNotify(`已添加账户「${cleanedName}」`);
  };

  const handleDeleteCard = () => {
    if (!editingAccountId) return;
    if (accounts.length <= 1) {
      onNotify('至少需要保留 1 个钱包账户');
      return;
    }
    if (!confirmDeleteCard) {
      setConfirmDeleteCard(true);
      return;
    }
    const targetName = accountMap.get(editingAccountId)?.name || '账户';
    onDeleteAccount(editingAccountId);
    const remaining = accounts.find((a) => a.id !== editingAccountId);
    if (remaining) onSelectAccountId(remaining.id);
    setShowCardModal(false);
    onNotify(`已删除「${targetName}」`);
  };

  const previewTheme = getWalletTheme(cardThemeId);
  const previewBalNum = Number.parseFloat(cardInitialBalance) || 0;
  const previewParts = splitMoneyParts(previewBalNum);

  const previewHasImage = Boolean(cardImageUrl.trim());
  const previewIsLightSurface = !previewHasImage && Boolean(previewTheme.isLight);
  const previewCardStyle: React.CSSProperties = previewHasImage
    ? {
        backgroundImage: `url(${cardImageUrl.trim()})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : { background: previewTheme.gradient };

  // 计算 Apple Wallet 层叠卡包精确高度与每个卡片的 GPU 动画坐标
  const cardHeight = Math.max(196, Math.round(deckWidth / 1.586));
  const otherCount = Math.max(0, snapshot.summaries.length - 1);
  const peekStep = otherCount <= 3 ? 48 : otherCount <= 5 ? 42 : 36;
  const deckTotalHeight = otherCount * peekStep + cardHeight;

  // 为所有非激活卡分配稳定的叠放槽位（0..otherCount-1）
  const bgSlotMap = useMemo(() => {
    const map = new Map<string, number>();
    let slot = 0;
    for (const s of snapshot.summaries) {
      if (s.account.id !== activeAccount?.id) {
        map.set(s.account.id, slot++);
      }
    }
    return map;
  }, [snapshot.summaries, activeAccount?.id]);

  return (
    <div className="flex flex-col gap-3.5 pb-6">
      {/* 顶栏 + 净资产汇总区 */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">钱包</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onGoImport}
              className="h-8 px-3 rounded-full bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-2xs active:scale-95 transition-transform cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>导入账单</span>
            </button>
            <button
              type="button"
              onClick={openAddCard}
              aria-label="添加账户"
              title="添加账户"
              className="w-8 h-8 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 flex items-center justify-center shadow-xs active:scale-95 transition-transform cursor-pointer"
            >
              <Plus className="w-4 h-4" strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* 净资产数字展示 */}
        <div className="px-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-slate-400">净资产</span>
            <button
              type="button"
              onClick={onTogglePrivacy}
              className="p-1 -m-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              aria-label={privacyHidden ? '显示金额' : '隐藏金额'}
              title={privacyHidden ? '显示金额' : '隐藏金额'}
            >
              {privacyHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="mt-0.5 flex items-baseline gap-1 tabular-nums text-slate-900 dark:text-white">
            {privacyHidden ? (
              <span className="text-[32px] leading-tight font-bold tracking-widest">¥••••</span>
            ) : (
              <>
                <span className="text-xl font-semibold text-slate-400">
                  {netParts.sign}¥
                </span>
                <span className="text-[34px] leading-tight font-bold tracking-tight">
                  {netParts.intPart}
                </span>
                <span className="text-lg font-semibold text-slate-400 dark:text-slate-500">
                  {netParts.decPart}
                </span>
              </>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
            <span>{snapshot.includedCount} 个账户计入</span>
            <span>·</span>
            <span>
              总资产 {privacyHidden ? '¥••••' : `¥${formatCompactNumber(snapshot.totalAssets)}`}
            </span>
            {snapshot.totalLiabilities > 0 && (
              <>
                <span>·</span>
                <span className="text-[#E04F33] dark:text-rose-400 font-semibold">
                  负债 {privacyHidden ? '¥••••' : `¥${formatCompactNumber(snapshot.totalLiabilities)}`}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Apple Wallet 原生 60fps 实体叠卡包（每张卡露 48px 顶栏一触即切 + 左右滑切） */}
      {snapshot.summaries.length > 0 && activeAccount ? (
        <div
          ref={deckRef}
          onTouchStart={handleDeckTouchStart}
          onTouchEnd={handleDeckTouchEnd}
          className="relative w-full select-none"
          style={{
            height: `${deckTotalHeight}px`,
            transition: 'height 380ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {snapshot.summaries.map((item) => {
            const acc = item.account;
            const isActive = acc.id === activeAccount.id;
            const theme = getWalletTheme(acc.themeId);
            const hasImg = Boolean(acc.cardImageUrl?.trim());
            const isLightSurface = !hasImg && Boolean(theme.isLight);
            const parts = splitMoneyParts(item.currentBalance);
            const bgSlot = bgSlotMap.get(acc.id) ?? 0;

            const translateY = isActive ? otherCount * peekStep : bgSlot * peekStep;
            const depthRatio = otherCount > 1 ? bgSlot / (otherCount - 1) : 1;
            const scale = isActive ? 1 : 0.945 + depthRatio * 0.035;
            const zIndex = isActive ? 40 : bgSlot + 1;

            const cardBgStyle: React.CSSProperties = hasImg
              ? {
                  backgroundImage: `url(${acc.cardImageUrl})`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : { background: theme.gradient };

            return (
              <div
                key={acc.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!isActive) handleSelectCard(acc.id);
                }}
                onKeyDown={(e) => {
                  if (!isActive && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    handleSelectCard(acc.id);
                  }
                }}
                style={{
                  ...cardBgStyle,
                  height: `${cardHeight}px`,
                  transform: `translate3d(0, ${translateY}px, 0) scale(${scale})`,
                  transformOrigin: 'top center',
                  zIndex,
                  transition:
                    'transform 440ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms ease, filter 300ms ease',
                  willChange: 'transform',
                }}
                className={`absolute inset-x-0 top-0 rounded-[20px] px-4 py-3.5 flex flex-col justify-between overflow-hidden ring-1 ring-inset ${
                  isLightSurface ? 'text-slate-900 ring-white/80' : 'text-white ring-white/25'
                } ${
                  isActive
                    ? 'shadow-2xl shadow-slate-900/25 dark:shadow-black/60 cursor-default'
                    : 'shadow-md shadow-slate-900/15 dark:shadow-black/40 cursor-pointer brightness-[0.96] hover:brightness-100 active:brightness-95'
                }`}
              >
                {hasImg ? (
                  <>
                    {/* 真实卡面：后台叠放时绝不叠加左上银行名（避免和原卡面银行标重合），仅右上角显示轻透余额胶囊 */}
                    <div
                      className={`relative flex items-center justify-end transition-opacity duration-300 ${
                        isActive ? 'opacity-0 pointer-events-none' : 'opacity-100'
                      }`}
                    >
                      <span className="px-2.5 py-0.5 rounded-full bg-black/50 backdrop-blur-md ring-1 ring-white/15 text-xs font-bold tabular-nums text-white shadow-xs">
                        {privacyHidden
                          ? '¥••••'
                          : `${item.currentBalance < 0 ? '-' : ''}¥${formatCompactNumber(Math.abs(item.currentBalance))}`}
                      </span>
                    </div>

                    {/* 前台真卡：仅左下角轻透毛玻璃余额胶囊（不重复写银行名，100% 避开原卡面图案） */}
                    <div
                      className={`relative flex items-end justify-between gap-2 transition-opacity duration-300 ${
                        isActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      <div className="inline-flex flex-col rounded-2xl bg-black/45 backdrop-blur-md px-3 py-1.5 ring-1 ring-white/15 shadow-sm">
                        <div className="flex items-center gap-1.5 text-[10px] text-white/75 leading-tight">
                          <span>当前余额</span>
                          {!acc.includeInTotal && (
                            <span className="px-1 rounded bg-white/20 text-[9px] shrink-0">
                              不计总资产
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-baseline gap-0.5 tabular-nums text-white">
                          {privacyHidden ? (
                            <span className="text-lg leading-tight font-bold tracking-widest">
                              ¥••••
                            </span>
                          ) : (
                            <>
                              <span className="text-xs font-semibold text-white/80 mr-0.5">
                                {parts.sign}¥
                              </span>
                              <span className="text-xl leading-none font-bold tracking-tight">
                                {parts.intPart}
                              </span>
                              <span className="text-xs font-semibold text-white/80">
                                {parts.decPart}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <CardTextureOverlay isLight={isLightSurface} />

                    {/* 顶行：银行/平台徽章 + 名称；后台态右侧直接显示余额便于一瞥选卡 */}
                    <div className="relative flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 backdrop-blur-md ring-1 ring-inset ${
                            isLightSurface
                              ? 'bg-slate-900/10 text-slate-900 ring-slate-900/10'
                              : 'bg-white/20 text-white ring-white/25'
                          }`}
                        >
                          {theme.badgeText}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold tracking-tight truncate leading-tight">
                            {acc.name}
                          </div>
                          {isActive && (
                            <div
                              className={`text-[10px] font-medium leading-tight mt-0.5 ${
                                isLightSurface ? 'text-slate-600' : 'text-white/70'
                              }`}
                            >
                              {WALLET_KIND_LABELS[acc.kind]}
                              {!acc.includeInTotal ? ' · 不计入总资产' : ''}
                            </div>
                          )}
                        </div>
                      </div>

                      {isActive ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <ContactlessSvg
                            className={`w-4 h-4 ${
                              isLightSurface ? 'text-slate-700/60' : 'text-white/65'
                            }`}
                          />
                          <CardNetworkBadge kind={acc.kind} isLight={isLightSurface} />
                        </div>
                      ) : (
                        <div className="text-xs font-bold tabular-nums shrink-0 opacity-95">
                          {privacyHidden
                            ? '¥••••'
                            : `${item.currentBalance < 0 ? '-' : ''}¥${formatCompactNumber(Math.abs(item.currentBalance))}`}
                        </div>
                      )}
                    </div>

                    {/* 中行：金属 EMV 芯片 + 实时余额 */}
                    <div
                      className={`relative flex items-center justify-between gap-3 transition-opacity duration-300 ${
                        isActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      {acc.kind === 'bank' || acc.kind === 'credit' ? (
                        <BankChipSvg isLight={isLightSurface} />
                      ) : (
                        <div
                          className={`text-[11px] font-medium ${
                            isLightSurface ? 'text-slate-600' : 'text-white/75'
                          }`}
                        >
                          当前余额
                        </div>
                      )}

                      <div className="text-right min-w-0">
                        {(acc.kind === 'bank' || acc.kind === 'credit') && (
                          <div
                            className={`text-[10px] font-medium leading-none mb-0.5 ${
                              isLightSurface ? 'text-slate-600' : 'text-white/70'
                            }`}
                          >
                            当前余额
                          </div>
                        )}
                        <div className="flex items-baseline justify-end gap-0.5 tabular-nums">
                          {privacyHidden ? (
                            <span className="text-[26px] leading-tight font-bold tracking-widest">
                              ¥••••
                            </span>
                          ) : (
                            <>
                              <span
                                className={`text-base font-semibold mr-0.5 ${
                                  isLightSurface ? 'text-slate-600' : 'text-white/75'
                                }`}
                              >
                                {parts.sign}¥
                              </span>
                              <span className="text-[28px] leading-none font-bold tracking-tight">
                                {parts.intPart}
                              </span>
                              <span
                                className={`text-sm font-semibold ${
                                  isLightSurface ? 'text-slate-600' : 'text-white/75'
                                }`}
                              >
                                {parts.decPart}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 底部：状态胶囊 + 同步日期 */}
                    <div
                      className={`relative flex items-center justify-between gap-2 transition-opacity duration-300 ${
                        isActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold backdrop-blur-md tabular-nums ${
                          item.currentBalance < 0
                            ? 'bg-rose-500/85 text-white'
                            : isLightSurface
                            ? 'bg-slate-900/10 text-slate-800'
                            : 'bg-white/18 text-white'
                        }`}
                      >
                        {item.currentBalance < 0
                          ? '待还账单'
                          : item.monthExpense > 0
                          ? `本月支 ${privacyHidden ? '¥••' : `¥${formatCompactNumber(item.monthExpense)}`}`
                          : '余额正常'}
                      </span>

                      <span
                        className={`text-[10px] tabular-nums truncate ${
                          isLightSurface ? 'text-slate-600' : 'text-white/70'
                        }`}
                      >
                        {formatSyncShortDate(acc.balanceUpdatedAt)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-6 border border-slate-200/70 dark:border-white/[0.07] text-center space-y-2">
          <Wallet className="w-7 h-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            还没有钱包卡片
          </div>
          <button
            type="button"
            onClick={openAddCard}
            className="px-4 h-9 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer"
          >
            添加第一张卡片
          </button>
        </div>
      )}

      {/* 四格快捷操作栏（记一笔 / 转账 / 调余额 / 编辑） */}
      {activeAccount && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-4 gap-2">
            {[
              {
                label: '记一笔',
                icon: Plus,
                onClick: () => onQuickAddForAccount(activeAccount),
              },
              {
                label: '转账',
                icon: ArrowLeftRight,
                onClick: openTransfer,
              },
              {
                label: '调余额',
                icon: SlidersHorizontal,
                onClick: openCalibrate,
              },
              {
                label: '编辑',
                icon: Pencil,
                onClick: () => openEditCard(activeAccount),
              },
            ].map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.label}
                  type="button"
                  onClick={act.onClick}
                  className="bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] rounded-2xl py-3 flex flex-col items-center justify-center gap-1.5 shadow-2xs active:scale-95 transition-transform cursor-pointer"
                >
                  <Icon className="w-4 h-4 text-slate-700 dark:text-slate-200" />
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {act.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 精简入口：一键查看当前卡片流水明细与原有基准金额 */}
          {activeStatement && (
            <button
              type="button"
              onClick={openStatement}
              className="w-full bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] rounded-2xl px-3.5 py-3 flex items-center justify-between gap-2.5 shadow-2xs active:scale-[0.99] transition-transform cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                  <ListOrdered className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    查看「{activeAccount.name}」流水与原有金额
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums truncate">
                    原有{' '}
                    {privacyHidden
                      ? '¥••••'
                      : `${activeStatement.baseBalance < 0 ? '-' : ''}¥${formatCompactNumber(
                          Math.abs(activeStatement.baseBalance)
                        )}`}
                    {' · '}变动{' '}
                    <span
                      className={
                        activeStatement.deltaSinceBase > 0
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : activeStatement.deltaSinceBase < 0
                          ? 'text-rose-500 dark:text-rose-400 font-semibold'
                          : ''
                      }
                    >
                      {privacyHidden
                        ? '••••'
                        : `${activeStatement.deltaSinceBase >= 0 ? '+' : '-'}¥${formatCompactNumber(
                            Math.abs(activeStatement.deltaSinceBase)
                          )}`}
                    </span>
                    {' · '}共 {activeStatement.totalCount} 笔
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* ==================== 0. 某张银行卡/钱包完整流水与原有金额弹窗 ==================== */}
      {showStatementModal && activeAccount && activeStatement && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] animate-fade-in">
          <div className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl flex flex-col max-h-[90dvh] overflow-hidden animate-sheet-up">
            {/* 顶栏 */}
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-white/[0.06] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: getWalletTheme(activeAccount.themeId).edgeColor }}
                />
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {activeAccount.name} · 流水与余额明细
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowStatementModal(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 原有金额 / 校准后变动 / 当前余额 三栏概览 */}
            <div className="px-4 pt-3 pb-2.5 bg-slate-50/80 dark:bg-white/[0.02] border-b border-slate-100 dark:border-white/[0.06] space-y-2.5 shrink-0">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-white dark:bg-[#171B26] border border-slate-200/70 dark:border-white/[0.06] px-2.5 py-2">
                  <div className="text-[10px] text-slate-400 truncate">
                    原有金额{activeAccount.balanceUpdatedAt > 0 ? `(${formatSyncShortDate(activeAccount.balanceUpdatedAt).replace('已同步 ', '')})` : '(初始)'}
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 truncate">
                    {privacyHidden
                      ? '¥••••'
                      : `${activeStatement.baseBalance < 0 ? '-' : ''}¥${formatCompactNumber(
                          Math.abs(activeStatement.baseBalance)
                        )}`}
                  </div>
                </div>

                <div className="rounded-2xl bg-white dark:bg-[#171B26] border border-slate-200/70 dark:border-white/[0.06] px-2.5 py-2">
                  <div className="text-[10px] text-slate-400 truncate">校准后净变动</div>
                  <div
                    className={`text-sm font-bold tabular-nums mt-0.5 truncate ${
                      activeStatement.deltaSinceBase > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : activeStatement.deltaSinceBase < 0
                        ? 'text-rose-500 dark:text-rose-400'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {privacyHidden
                      ? '••••'
                      : `${activeStatement.deltaSinceBase >= 0 ? '+' : '-'}¥${formatCompactNumber(
                          Math.abs(activeStatement.deltaSinceBase)
                        )}`}
                  </div>
                </div>

                <div className="rounded-2xl bg-slate-900 dark:bg-white px-2.5 py-2">
                  <div className="text-[10px] text-white/70 dark:text-slate-500 truncate">当前余额</div>
                  <div className="text-sm font-bold text-white dark:text-slate-950 tabular-nums mt-0.5 truncate">
                    {privacyHidden
                      ? '¥••••'
                      : `${activeStatement.currentBalance < 0 ? '-' : ''}¥${formatCompactNumber(
                          Math.abs(activeStatement.currentBalance)
                        )}`}
                  </div>
                </div>
              </div>

              {/* 筛选与搜索栏 */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    ['all', `全部 (${activeStatement.totalCount})`],
                    ['month', `本月 (${selectedMonth.slice(5)}月)`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setStatementScope(k)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold shrink-0 cursor-pointer ${
                      statementScope === k
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                        : 'bg-white dark:bg-[#171B26] text-slate-500 dark:text-slate-300 border border-slate-200/70 dark:border-white/[0.06]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <span className="w-px h-3.5 bg-slate-200 dark:bg-white/10 shrink-0 mx-0.5" />
                {(
                  [
                    ['all', '全部类型'],
                    ['expense', '支出'],
                    ['income', '收入'],
                    ['transfer', '互转'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setStatementFlow(k)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-medium shrink-0 cursor-pointer ${
                      statementFlow === k
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white dark:bg-[#171B26] text-slate-500 dark:text-slate-300 border border-slate-200/70 dark:border-white/[0.06]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={statementQuery}
                  onChange={(e) => setStatementQuery(e.target.value)}
                  placeholder="搜索该卡商户、商品、分类或日期..."
                  className="w-full bg-white dark:bg-[#171B26] border border-slate-200/80 dark:border-white/[0.08] rounded-xl pl-8 pr-7 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />
                {statementQuery && (
                  <button
                    type="button"
                    onClick={() => setStatementQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* 流水列表 */}
            <div className="flex-1 overflow-y-auto no-scrollbar divide-y divide-slate-100 dark:divide-white/[0.05] safe-pb">
              {filteredStatementItems.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                    暂无匹配的该卡流水记录
                  </p>
                  <p className="text-[11px] text-slate-400">
                    点击「记一笔」或导入对应银行/渠道账单即可自动汇总到这里
                  </p>
                </div>
              ) : (
                <>
                  {filteredStatementItems.slice(0, statementLimit).map((item) => {
                    const tx = item.transaction;
                    const cat = tx ? categoryMap.get(tx.categoryId) : undefined;
                    const isTransfer = item.entryType !== 'transaction';
                    const isPositive = item.signedDelta > 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={!tx || !onSelectTransaction}
                        onClick={() => {
                          if (tx && onSelectTransaction) {
                            setShowStatementModal(false);
                            onSelectTransaction(tx);
                          }
                        }}
                        className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                          tx && onSelectTransaction
                            ? 'hover:bg-slate-50 dark:hover:bg-white/[0.03] cursor-pointer'
                            : 'cursor-default'
                        }`}
                      >
                        {isTransfer ? (
                          <div className="w-9 h-9 rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                            <ArrowLeftRight className="w-4 h-4" />
                          </div>
                        ) : (
                          <CategoryIcon
                            icon={cat?.icon || 'Tag'}
                            color={cat?.color || '#64748B'}
                            size="sm"
                          />
                        )}

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </span>
                            {tx?.isRefunded && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-teal-500/15 text-teal-700 dark:text-teal-300 shrink-0">
                                退款
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-400">
                            <span className="tabular-nums shrink-0">
                              {item.date} {item.time}
                            </span>
                            {!isTransfer && cat && (
                              <>
                                <span>·</span>
                                <span
                                  className="shrink-0 font-medium"
                                  style={{ color: cat.color }}
                                >
                                  {cat.name}
                                </span>
                              </>
                            )}
                            {item.subtitle && (
                              <span className="truncate">· {item.subtitle}</span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`text-sm font-bold tabular-nums ${
                              tx?.isRefunded
                                ? 'text-slate-400'
                                : isTransfer
                                ? 'text-indigo-600 dark:text-indigo-400'
                                : isPositive
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {privacyHidden
                              ? '••••'
                              : tx?.isRefunded
                              ? '¥0.00'
                              : `${isPositive ? '+' : '-'}¥${formatCompactNumber(item.amount)}`}
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                            {item.countedInBalance &&
                            item.balanceBefore !== undefined &&
                            item.balanceAfter !== undefined
                              ? privacyHidden
                                ? '原 •• → 余 ••'
                                : `原¥${formatCompactNumber(item.balanceBefore)} → 余¥${formatCompactNumber(
                                    item.balanceAfter
                                  )}`
                              : isTransfer
                              ? '内部互转'
                              : '校准前历史'}
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  {filteredStatementItems.length > statementLimit && (
                    <div className="p-3">
                      <button
                        type="button"
                        onClick={() => setStatementLimit((n) => n + 60)}
                        className="w-full h-9 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        加载更多（还有 {filteredStatementItems.length - statementLimit} 笔）
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 1. 调余额弹窗 ==================== */}
      {showCalibrateModal && activeAccount && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in">
          <form
            onSubmit={handleConfirmCalibrate}
            className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] sm:rounded-[28px] p-5 border border-slate-200/70 dark:border-white/[0.08] shadow-2xl space-y-4 animate-sheet-up safe-pb"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                校准「{activeAccount.name}」余额
              </h3>
              <button
                type="button"
                onClick={() => setShowCalibrateModal(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              填入该账户现在的真实存款（信用卡欠款可填负数，如 <code className="font-semibold">-1200</code>）。校准后，从此起的新记一笔、截图导入与勾选同步的账单导入都会实时增减余额，不会重复扣减校准前的旧账。
            </p>

            <div className="flex items-center gap-2 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.1] rounded-2xl px-3.5 py-2.5">
              <span className="text-lg font-bold text-slate-400">¥</span>
              <input
                type="number"
                step="0.01"
                value={calibrateDraft}
                onChange={(e) => setCalibrateDraft(e.target.value)}
                placeholder="0.00"
                autoFocus
                className="flex-1 bg-transparent text-xl font-bold tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="w-full h-11 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>确认校准余额</span>
            </button>
          </form>
        </div>
      )}

      {/* ==================== 2. 账户互转弹窗 ==================== */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in">
          <form
            onSubmit={handleConfirmTransfer}
            className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] sm:rounded-[28px] p-5 border border-slate-200/70 dark:border-white/[0.08] shadow-2xl space-y-3.5 animate-sheet-up safe-pb"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">账户内部转账</h3>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[11px] text-slate-400">
              如银行卡充值微信零钱、还信用卡等，仅在两张卡之间划转余额，不计入消费支出或收入。
            </p>

            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">转出账户</label>
                <select
                  value={transferFromId}
                  onChange={(e) => setTransferFromId(e.target.value)}
                  className="w-full h-10 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                >
                  {snapshot.summaries.map((s) => (
                    <option key={s.account.id} value={s.account.id}>
                      {s.account.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pt-5 text-slate-400">
                <ArrowLeftRight className="w-4 h-4" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">转入账户</label>
                <select
                  value={transferToId}
                  onChange={(e) => setTransferToId(e.target.value)}
                  className="w-full h-10 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                >
                  {snapshot.summaries.map((s) => (
                    <option key={s.account.id} value={s.account.id}>
                      {s.account.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-2 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.1] rounded-2xl px-3.5 py-2.5">
              <span className="text-lg font-bold text-slate-400">¥</span>
              <input
                type="number"
                step="0.01"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                placeholder="输入转账金额"
                autoFocus
                className="flex-1 bg-transparent text-lg font-bold tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={transferNote}
              onChange={(e) => setTransferNote(e.target.value)}
              placeholder="备注（可选，如：零钱充值 / 还花呗）"
              className="w-full h-9 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />

            <button
              type="submit"
              className="w-full h-11 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold cursor-pointer"
            >
              确认转账
            </button>
          </form>
        </div>
      )}

      {/* ==================== 3. 添加 / 编辑卡片弹窗（带实时卡面预览） ==================== */}
      {showCardModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] animate-fade-in">
          <form
            onSubmit={handleSaveCard}
            className="w-full max-w-[430px] bg-white dark:bg-[#131620] rounded-t-[28px] shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden animate-sheet-up"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-white/[0.06] shrink-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingAccountId ? '编辑账户卡片' : '添加账户卡片'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCardModal(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto no-scrollbar space-y-4">
              {/* 顶部实时银行卡面预览（1.586:1 实体比例） */}
              <div
                style={previewCardStyle}
                className={`relative aspect-[1.586/1] max-h-[195px] w-full mx-auto rounded-[18px] px-4 py-3.5 flex flex-col justify-between overflow-hidden shadow-lg ring-1 ring-inset ${
                  previewIsLightSurface
                    ? 'text-slate-900 ring-white/80'
                    : 'text-white ring-white/25'
                }`}
              >
                {previewHasImage ? (
                  <>
                    <div className="relative" />
                    <div className="relative inline-flex flex-col self-start rounded-xl bg-black/45 backdrop-blur-md px-2.5 py-1 ring-1 ring-white/15">
                      <span className="text-[9px] text-white/75">当前余额</span>
                      <div className="flex items-baseline gap-0.5 tabular-nums text-white">
                        <span className="text-[11px] font-semibold text-white/80">
                          {previewParts.sign}¥
                        </span>
                        <span className="text-base font-bold leading-tight">
                          {previewParts.intPart}
                        </span>
                        <span className="text-[10px] font-semibold text-white/80">
                          {previewParts.decPart}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <CardTextureOverlay isLight={previewIsLightSurface} />
                    <div className="relative flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                            previewIsLightSurface ? 'bg-slate-900/10' : 'bg-white/20'
                          }`}
                        >
                          {previewTheme.badgeText}
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-bold truncate leading-tight">
                            {cardName.trim() || '账户名称'}
                          </div>
                          <div
                            className={`text-[10px] ${
                              previewIsLightSurface ? 'text-slate-600' : 'text-white/70'
                            }`}
                          >
                            {WALLET_KIND_LABELS[cardKind]}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <ContactlessSvg
                          className={`w-3.5 h-3.5 ${
                            previewIsLightSurface ? 'text-slate-700/60' : 'text-white/65'
                          }`}
                        />
                        <CardNetworkBadge kind={cardKind} isLight={previewIsLightSurface} />
                      </div>
                    </div>

                    <div className="relative flex items-center justify-between gap-2">
                      {cardKind === 'bank' || cardKind === 'credit' ? (
                        <BankChipSvg isLight={previewIsLightSurface} small />
                      ) : (
                        <span className="text-[10px] opacity-75">当前余额</span>
                      )}
                      <div className="flex items-baseline gap-0.5 tabular-nums">
                        <span className="text-sm font-semibold opacity-75">
                          {previewParts.sign}¥
                        </span>
                        <span className="text-2xl font-bold leading-none">{previewParts.intPart}</span>
                        <span className="text-xs font-semibold opacity-75">{previewParts.decPart}</span>
                      </div>
                    </div>

                    <div
                      className={`relative text-[10px] font-medium opacity-75 ${
                        previewIsLightSurface ? 'text-slate-700' : 'text-white/80'
                      }`}
                    >
                      {WALLET_KIND_LABELS[cardKind]} · 自动联动收支余额
                    </div>
                  </>
                )}
              </div>

              {/* 快捷选择常见银行/钱包 + 自定义名称 */}
              <div className="space-y-2">
                <label className="block text-[11px] font-medium text-slate-400">
                  快捷选择（点击即填，也可下方自定义输入）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {CARD_QUICK_PRESETS.map((preset) => {
                    const active = cardName.trim() === preset.name;
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setCardName(preset.name);
                          setCardKind(preset.kind);
                          setCardThemeId(preset.themeId);
                        }}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                            : 'bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-white/[0.12]'
                        }`}
                      >
                        {preset.name}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={cardName}
                  onChange={(e) => handleCardNameChange(e.target.value)}
                  maxLength={16}
                  placeholder="自定义账户名称（如：工资卡、零钱通、公积金）"
                  className="w-full h-10 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              {/* 账户类型胶囊 */}
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                  账户类型
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['bank', '储蓄卡'],
                      ['credit', '信用卡'],
                      ['wechat', '微信'],
                      ['alipay', '支付宝'],
                      ['cash', '现金'],
                      ['other', '其他'],
                    ] as [WalletAccountKind, string][]
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setCardKind(k);
                        if (k === 'wechat') setCardThemeId('wechat');
                        else if (k === 'alipay') setCardThemeId('alipay');
                        else if (k === 'credit') setCardThemeId('obsidian');
                        else if (k === 'cash') setCardThemeId('gold');
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        cardKind === k
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 当前余额 */}
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  当前余额（元，信用卡欠款可填负数）
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={cardInitialBalance}
                  onChange={(e) => setCardInitialBalance(e.target.value)}
                  className="w-full h-10 bg-slate-50 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 text-sm font-bold tabular-nums text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              {/* 自定义真实卡面图片（支持本地上传 & CardFaceDB 挑图） */}
              <div className="space-y-2 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    自定义真实卡面（可选）
                  </span>
                  <a
                    href="https://cardfacedb.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400"
                  >
                    <span>去 CardFaceDB 找国内卡面</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <input
                  ref={cardImgInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUploadCardImage(e.target.files)}
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cardImgInputRef.current?.click()}
                    className="px-3 h-8 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>上传卡面图</span>
                  </button>
                  <input
                    type="url"
                    value={cardImageUrl.startsWith('data:') ? '' : cardImageUrl}
                    onChange={(e) => setCardImageUrl(e.target.value)}
                    placeholder={
                      cardImageUrl.startsWith('data:')
                        ? '已使用本地卡面图片'
                        : '或粘贴卡面图片直链 URL'
                    }
                    className="flex-1 min-w-0 h-8 bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 text-[11px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                  {cardImageUrl && (
                    <button
                      type="button"
                      onClick={() => setCardImageUrl('')}
                      className="px-2 h-8 rounded-xl bg-white dark:bg-white/[0.08] text-slate-500 hover:text-red-500 text-[10px] font-semibold shrink-0 cursor-pointer"
                    >
                      清除
                    </button>
                  )}
                </div>
              </div>

              {/* 12 款品牌渐变卡面色板 */}
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                  卡面配色
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {WALLET_CARD_THEMES.map((t) => {
                    const selected = cardThemeId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setCardThemeId(t.id)}
                        style={{ background: t.gradient }}
                        className={`h-10 rounded-xl px-2 flex items-center justify-center text-[11px] font-semibold transition-all cursor-pointer ${
                          t.isLight ? 'text-slate-900' : 'text-white'
                        } ${
                          selected
                            ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-[#131620] scale-[1.03]'
                            : 'opacity-85 hover:opacity-100'
                        }`}
                      >
                        <span className="truncate">{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 调整卡叠顺序（仅编辑已有卡且多于 1 张卡时显示） */}
              {editingAccountId && snapshot.summaries.length > 1 && (() => {
                const curIdx = snapshot.summaries.findIndex(
                  (s) => s.account.id === editingAccountId
                );
                return (
                  <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        卡叠排列顺序（第 {curIdx + 1} / {snapshot.summaries.length} 位）
                      </div>
                      <div className="text-[10px] text-slate-400">
                        自由调整卡片在钱包里的先后顺序
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={curIdx <= 0}
                        onClick={() => {
                          onReorderAccount(editingAccountId, 'up');
                          triggerHaptic('light');
                        }}
                        className="h-8 px-2.5 rounded-xl bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" />
                        <span>上移</span>
                      </button>
                      <button
                        type="button"
                        disabled={curIdx < 0 || curIdx >= snapshot.summaries.length - 1}
                        onClick={() => {
                          onReorderAccount(editingAccountId, 'down');
                          triggerHaptic('light');
                        }}
                        className="h-8 px-2.5 rounded-xl bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" />
                        <span>下移</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* 是否计入总资产开关 */}
              <label className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.06] px-3.5 py-2.5 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    计入净资产 / 总资产
                  </div>
                  <div className="text-[10px] text-slate-400">
                    关闭后仅记录单卡流水，不参与顶部总资产汇总
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={cardIncludeInTotal}
                  onChange={(e) => setCardIncludeInTotal(e.target.checked)}
                  className="w-4 h-4 rounded accent-slate-900 dark:accent-white shrink-0"
                />
              </label>
            </div>

            {/* 底部操作栏 */}
            <div className="px-4 py-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center gap-2 safe-pb shrink-0">
              {editingAccountId && accounts.length > 1 && (
                <button
                  type="button"
                  onClick={handleDeleteCard}
                  className={`h-11 px-3.5 rounded-2xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                    confirmDeleteCard
                      ? 'bg-red-500 text-white'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{confirmDeleteCard ? '确认删除' : '删除'}</span>
                </button>
              )}
              <button
                type="submit"
                className="flex-1 h-11 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-sm font-semibold cursor-pointer"
              >
                {editingAccountId ? '保存卡片' : '添加到钱包'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
