import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { DEFAULT_CATEGORIES } from '../data/defaultCategories';
import { Category, LedgerDataBackup } from '../types/ledger';

const PRIVATE_BACKUP_PATH = 'smart-ledger-auto-backup.json';
const DOCUMENTS_BACKUP_DIR = 'SmartLedger';
const DOCUMENTS_BACKUP_PATH = `${DOCUMENTS_BACKUP_DIR}/lightledger-auto-backup.json`;
const LAST_AUTO_BACKUP_KEY = 'smart_ledger_last_native_backup_at_v1';

/**
 * 合并旧版本备份里的分类与当前版本的内置分类：
 * 既保留用户全部自定义分类，又自动补齐新版本增加的内置分类，绝不丢分类。
 */
export function mergeCategoriesWithBuiltIns(saved: Category[]): Category[] {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_CATEGORIES;
  }
  const existingIds = new Set(saved.map((c) => c.id));
  const missingExpense = DEFAULT_CATEGORIES.filter(
    (c) => c.type === 'expense' && !existingIds.has(c.id)
  );
  const missingIncome = DEFAULT_CATEGORIES.filter(
    (c) => c.type === 'income' && !existingIds.has(c.id)
  );

  const merged = [...saved];
  if (missingExpense.length > 0) {
    const idx = merged.findIndex((c) => c.id === 'other_expense');
    if (idx >= 0) merged.splice(idx, 0, ...missingExpense);
    else merged.push(...missingExpense);
  }
  if (missingIncome.length > 0) {
    const idx = merged.findIndex((c) => c.id === 'other_income');
    if (idx >= 0) merged.splice(idx, 0, ...missingIncome);
    else merged.push(...missingIncome);
  }
  return merged;
}

export function getLastNativeBackupTime(): string | null {
  try {
    return localStorage.getItem(LAST_AUTO_BACKUP_KEY);
  } catch {
    return null;
  }
}

function setLastNativeBackupTime(iso: string): void {
  try {
    localStorage.setItem(LAST_AUTO_BACKUP_KEY, iso);
  } catch {
    // ignore
  }
}

/**
 * 在安卓 / iOS 原生 App 中异步写入双层本地安全备份：
 * 1. Directory.Data（应用私有区）：随覆盖更新永久保留，且即便系统清理 WebView 缓存也能自动无感恢复；
 * 2. Directory.Documents/SmartLedger/（手机文档目录）：即便用户误卸载 App，备份文件依然留在手机里，重装后可一键恢复。
 */
export async function saveNativeAutoBackup(backup: LedgerDataBackup): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;

  const serialized = JSON.stringify(backup);
  let savedAny = false;

  // 层 1：应用私有原生存储（支持 Android Auto Backup 与覆盖更新）
  try {
    await Filesystem.writeFile({
      path: PRIVATE_BACKUP_PATH,
      data: serialized,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    savedAny = true;
  } catch {
    // 忽略单项写入失败
  }

  // 层 2：手机公共「文档/SmartLedger」目录（误卸载后仍保留在手机存储中）
  try {
    await Filesystem.writeFile({
      path: DOCUMENTS_BACKUP_PATH,
      data: serialized,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    savedAny = true;
  } catch {
    // 部分 Android 11+ 重装后若存在旧安装留下的同名只读文件，写入带版本后缀的兜底文件名
    try {
      await Filesystem.writeFile({
        path: `${DOCUMENTS_BACKUP_DIR}/lightledger-backup-latest.json`,
        data: serialized,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      savedAny = true;
    } catch {
      // ignore
    }
  }

  if (savedAny) {
    const nowIso = backup.exportedAt || new Date().toISOString();
    setLastNativeBackupTime(nowIso);
    return nowIso;
  }
  return null;
}

/**
 * 启动自动兜底恢复：当 WebView 缓存/IndexedDB 意外被系统清空时，自动从原生私有区或文档目录无感恢复
 */
export async function loadNativeAutoBackup(): Promise<LedgerDataBackup | null> {
  if (!Capacitor.isNativePlatform()) return null;

  const candidates: Array<{ path: string; directory: Directory }> = [
    { path: PRIVATE_BACKUP_PATH, directory: Directory.Data },
    { path: DOCUMENTS_BACKUP_PATH, directory: Directory.Documents },
    { path: `${DOCUMENTS_BACKUP_DIR}/lightledger-backup-latest.json`, directory: Directory.Documents },
  ];

  for (const cand of candidates) {
    try {
      const res = await Filesystem.readFile({
        path: cand.path,
        directory: cand.directory,
        encoding: Encoding.UTF8,
      });
      const raw = typeof res.data === 'string' ? res.data : '';
      if (!raw) continue;
      const parsed = JSON.parse(raw) as LedgerDataBackup;
      if (parsed && Array.isArray(parsed.transactions)) {
        return parsed;
      }
    } catch {
      // 尝试下一个备份源
    }
  }

  return null;
}

/**
 * 仅在用户主动点击「清空账单」时同步清理私有自动备份，避免下次启动误把已清空的数据恢复回来
 */
export async function clearNativePrivateBackup(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Filesystem.deleteFile({
      path: PRIVATE_BACKUP_PATH,
      directory: Directory.Data,
    });
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(LAST_AUTO_BACKUP_KEY);
  } catch {
    // ignore
  }
}
