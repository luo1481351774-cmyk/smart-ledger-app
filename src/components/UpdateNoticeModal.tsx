import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { CheckCircle2, RefreshCw, Sparkles, X } from 'lucide-react';
import { APP_VERSION, LATEST_RELEASE_NOTE } from '../data/releaseNotes';

const SEEN_VERSION_KEY = 'smart_ledger_seen_release_version_v1';

interface RemoteVersionInfo {
  version: string;
  date?: string;
  title?: string;
}

interface UpdateNoticeModalProps {
  /** 从设置页主动打开更新通告 */
  forceOpen?: boolean;
  onCloseForce?: () => void;
  onNotify?: (msg: string) => void;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * 苹果 iPhone / 网页版自动更新通告 & 新版本检测组件：
 * 1. 新版首次打开自动弹出「更新通告」（每个版本仅弹一次），告知朋友本次升级内容；
 * 2. 切回桌面 App 时静默请求 /version.json，发现远端有更新立即弹出顶部「点击立即更新」横幅，
 *    一键清理旧缓存并热刷新（100% 保留手机本地 IndexedDB 账单与 AI Key）。
 */
export const UpdateNoticeModal: React.FC<UpdateNoticeModalProps> = ({
  forceOpen = false,
  onCloseForce,
  onNotify,
}) => {
  const isNative = Capacitor.isNativePlatform();
  const [showChangelog, setShowChangelog] = useState<boolean>(() => {
    try {
      const seen = localStorage.getItem(SEEN_VERSION_KEY);
      return seen !== APP_VERSION;
    } catch {
      return false;
    }
  });
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteVersionInfo | null>(null);
  const [updatingNow, setUpdatingNow] = useState(false);

  useEffect(() => {
    if (forceOpen) {
      setShowChangelog(true);
    }
  }, [forceOpen]);

  const checkRemoteVersion = useCallback(async () => {
    if (isNative || typeof window === 'undefined') return;
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = (await res.json()) as RemoteVersionInfo;
      if (data?.version && compareVersions(data.version, APP_VERSION) > 0) {
        setRemoteUpdate(data);
      }
    } catch {
      // 断网或离线时静默跳过
    }
  }, [isNative]);

  // 首次启动 & 从后台切回桌面 App 时自动检测新版本（苹果桌面图标常驻场景极有用）
  useEffect(() => {
    if (isNative) return;
    const timer = window.setTimeout(() => {
      void checkRemoteVersion();
    }, 1500);

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void checkRemoteVersion();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isNative, checkRemoteVersion]);

  const handleCloseChangelog = () => {
    setShowChangelog(false);
    try {
      localStorage.setItem(SEEN_VERSION_KEY, APP_VERSION);
    } catch {
      // ignore
    }
    onCloseForce?.();
  };

  const handleApplyRemoteUpdate = async () => {
    setUpdatingNow(true);
    try {
      // 只清理旧的静态网页缓存，绝不触碰 IndexedDB 和 localStorage 账单数据
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
      window.location.reload();
    } catch {
      setUpdatingNow(false);
      onNotify?.('请下拉刷新或重新打开桌面图标以完成更新');
    }
  };

  return (
    <>
      {/* 检测到远端已发布更新版本时的顶部立即刷新提示条（主要服务苹果 iPhone 桌面 PWA） */}
      {remoteUpdate && (
        <div className="mx-4 mt-2.5 mb-0.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white px-3.5 py-2.5 shadow-md flex items-center justify-between gap-2.5 animate-fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                发现新版本 v{remoteUpdate.version}
              </div>
              <div className="text-[11px] text-white/85 truncate">
                点击立即刷新升级，原有账单数据完整保留
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={updatingNow}
            onClick={() => void handleApplyRemoteUpdate()}
            className="px-2.5 h-7 rounded-xl bg-white text-indigo-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-70"
          >
            <RefreshCw className={`w-3 h-3 ${updatingNow ? 'animate-spin' : ''}`} />
            <span>{updatingNow ? '更新中...' : '立即更新'}</span>
          </button>
        </div>
      )}

      {/* 新版本更新通告弹窗 */}
      {showChangelog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 animate-fade-in">
          <div className="w-full max-w-[400px] bg-white dark:bg-[#161925] rounded-[28px] p-5 border border-slate-200/80 dark:border-white/[0.1] shadow-2xl space-y-4 animate-sheet-up">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {LATEST_RELEASE_NOTE.title}
                    </h3>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-300 tabular-nums">
                      v{LATEST_RELEASE_NOTE.version}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                    更新日期：{LATEST_RELEASE_NOTE.date} · 账单数据已自动保留
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseChangelog}
                aria-label="关闭更新通告"
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3.5 space-y-2.5">
              {LATEST_RELEASE_NOTE.highlights.map((item, idx) => (
                <div key={idx} className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={handleCloseChangelog}
              className="w-full h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer active:scale-[0.99] transition-transform"
            >
              知道了，开始使用
            </button>
          </div>
        </div>
      )}
    </>
  );
};
