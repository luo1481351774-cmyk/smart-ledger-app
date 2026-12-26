import { BillSource, Category, Transaction } from '../types/ledger';
import { exportTextFileCrossPlatform } from './nativeBridge';

export function formatCurrency(amount: number, showSign?: '+' | '-'): string {
  const formatted = Math.abs(amount).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return showSign ? `${showSign}¥${formatted}` : `¥${formatted}`;
}

export function formatCompactNumber(amount: number): string {
  return Math.abs(amount).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentMonthString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getCurrentTimeString(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  if (!y || !m) return monthKey;
  return `${y}年${Number(m)}月`;
}

export function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function formatDayHeader(dateStr: string): string {
  const today = getTodayDateString();
  const [y, m, d] = dateStr.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const weekday = WEEKDAYS[dateObj.getDay()] || '';

  if (dateStr === today) {
    return `${m}月${d}日 · 今天`;
  }

  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayStr = `${yesterdayDate.getFullYear()}-${String(
    yesterdayDate.getMonth() + 1
  ).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;

  if (dateStr === yesterdayStr) {
    return `${m}月${d}日 · 昨天`;
  }

  return `${m}月${d}日 ${weekday}`;
}

export function getSourceLabel(source: BillSource, bankName?: string): string {
  switch (source) {
    case 'wechat':
      return '微信';
    case 'alipay':
      return '支付宝';
    case 'bank':
      return bankName || '银行卡';
    case 'manual':
    default:
      return '手动';
  }
}

export function exportTransactionsToCsv(
  transactions: Transaction[],
  categories: Category[]
): string {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const headers = [
    '日期',
    '时间',
    '收/支',
    '消费分类',
    '金额(元)',
    '状态',
    '标题/商户',
    '商品说明',
    '备注',
    '来源',
    '支付方式',
  ];

  const escapeCsv = (val?: string | number) => {
    const str = val === undefined || val === null ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.join(','),
    ...transactions.map((tx) =>
      [
        tx.date,
        tx.time,
        tx.type === 'expense' ? '支出' : '收入',
        catMap.get(tx.categoryId) || '其他',
        tx.amount.toFixed(2),
        tx.isRefunded
          ? `已退款(原¥${(tx.originalAmount ?? tx.refundedAmount ?? 0).toFixed(2)})`
          : tx.refundedAmount
          ? `部分退款(-¥${tx.refundedAmount.toFixed(2)})`
          : '正常',
        tx.merchant || tx.title,
        tx.product || '',
        tx.note || '',
        getSourceLabel(tx.source, tx.bankName),
        tx.paymentMethod || '',
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  // 添加 UTF-8 BOM，确保 Excel 打开中文不乱码
  return '\ufeff' + lines.join('\r\n');
}

export function downloadTextFile(content: string, fileName: string, mimeType: string): void {
  void exportTextFileCrossPlatform(content, fileName, mimeType);
}
