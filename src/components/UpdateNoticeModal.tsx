import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { CheckCircle2, Download, RefreshCw, Sparkles, X } from 'lucide-react';
import {
  APP_VERSION,
  LATEST_RELEASE_NOTE,
  REMOTE_VERSION_URL,
} from '../data/releaseNotes';

const SEEN_VERSION_KEY = 'smart_ledger_seen_release_version_v1';

interface RemoteVersionInfo {
  version: string;
  date?: string;
  title?: string;
  androidApkUrl?: string;
  highlights?: string[];
}

interface UpdateNoticeModalProps {
  /** 从设置页主动打开更新通告 */
  forceOpen?: boolean;
  onCloseForce?: () => void;
  /** 递增计数器触发主动「检查更新」 */
  manualCheckTick?: number;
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
 * 双端统一更新通告与自动检测组件：
 * - 苹果 iPhone / 网页端：切回前台自动检测 /version.json，顶部弹出「立即更新」热刷新，保留本地数据；
 * - 安卓 APK 原生端：启动与切回前台通过 CapacitorHttp 检测云端 version.json，发现新版弹出「发现新版本」
 *   并一键拉起下载最新正式签名 APK，直接覆盖安装无需卸载、账单与 AI Key 全部保留！
 */
export const UpdateNoticeModal: React.FC<UpdateNoticeModalProps> = ({
  forceOpen = false,
  onCloseForce,
  manualCheckTick = 0,
  onNotify,
}) => {
  const isNative = Capacitor.isNativePlatform();
  const isAndroidNative = isNative && Capacitor.getPlatform() === 'android';

  const [showChangelog, setShowChangelog] = useState<boolean>(() => {
    try {
      const seen = localStorage.getItem(SEEN_VERSION_KEY);
      return seen !== APP_VERSION;
    } catch {
      return false;
    }
  });
  const [remoteUpdate, setRemoteUpdate] = useState<RemoteVersionInfo | null>(null);
  const [showAndroidUpdateModal, setShowAndroidUpdateModal] = useState(false);
  const [updatingNow, setUpdatingNow] = useState(false);

  useEffect(() => {
    if (forceOpen) {
      setShowChangelog(true);
    }
  }, [forceOpen]);

  const checkRemoteVersion = useCallback(
    async (isManual = false) => {
      if (typeof window === 'undefined') return;
      try {
        let data: RemoteVersionInfo | null = null;

        if (isNative) {
          const res = await CapacitorHttp.get({
            url: `${REMOTE_VERSION_URL}?t=${Date.now()}`,
            connectTimeout: 8000,
            readTimeout: 8000,
          });
          if (res.status >= 200 && res.status < 300 && res.data) {
            data = (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as RemoteVersionInfo;
          }
        } else {
          const res = await fetch(`/version.json?t=${Date.now()}`, {
            cache: 'no-store',
          });
          if (res.ok) {
            const ct = res.headers.get('content-type') || '';
            if (ct.includes('application/json')) {
              data = (await res.json()) as RemoteVersionInfo;
            }
          }
        }

        if (data?.version && compareVersions(data.version, APP_VERSION) > 0) {
          setRemoteUpdate(data);
          if (isAndroidNative) {
            setShowAndroidUpdateModal(true);
          } else if (isManual) {
            onNotify?.(`发现新版本 v${data.version}，点击顶部「立即更新」即可升级`);
          }
        } else if (isManual) {
          onNotify?.(`当前已是最新版本 v${APP_VERSION}`);
        }
      } catch {
        if (isManual) {
          onNotify?.('检查更新失败，请检查手机网络后重试');
        }
      }
    },
    [isNative, isAndroidNative, onNotify]
  );

  // 首次启动 & 切回前台自动静默检测新版本
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkRemoteVersion(false);
    }, 1500);

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void checkRemoteVersion(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [checkRemoteVersion]);

  // 响应设置页主动点击「检查更新」
  useEffect(() => {
    if (manualCheckTick > 0) {
      void checkRemoteVersion(true);
    }
  }, [manualCheckTick, checkRemoteVersion]);

  const handleCloseChangelog = () => {
    setShowChangelog(false);
    try {
      localStorage.setItem(SEEN_VERSION_KEY, APP_VERSION);
    } catch {
      // ignore
    }
    onCloseForce?.();
  };

  const handleApplyWebUpdate = async () => {
    setUpdatingNow(true);
    try {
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

  const handleDownloadAndroidApk = () => {
    const apkUrl =
      remoteUpdate?.androidApkUrl ||
      'https://qingzhang-share.pages.dev/downloads/smart-ledger-latest.apk';
    window.open(apkUrl, '_blank');
    onNotify?.('正在拉起浏览器下载新版 APK，下完直接点安装覆盖升级（无需卸载）');
  };

  return (
    <>
      {/* 顶部新版提示条（苹果/网页端：立即热刷新；安卓端：点击打开下载弹窗） */}
      {remoteUpdate && (
        <div className="mx-4 mt-2.5 mb-0.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white px-3.5 py-2.5 shadow-md flex items-center justify-between gap-2.5 animate-fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                发现新版本 v{remoteUpdate.version}
              </div>
              <div className="text-[11px] text-white/85 truncate">
                {isAndroidNative
                  ? '一键下载覆盖升级，无需卸载、原记录全保留'
                  : '点击立即刷新升级，原有账单数据完整保留'}
              </div>
            </div>
          </div>
          {isAndroidNative ? (
            <button
              type="button"
              onClick={() => setShowAndroidUpdateModal(true)}
              className="px-2.5 h-7 rounded-xl bg-white text-indigo-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>去更新</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={updatingNow}
              onClick={() => void handleApplyWebUpdate()}
              className="px-2.5 h-7 rounded-xl bg-white text-indigo-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-70"
            >
              <RefreshCw className={`w-3 h-3 ${updatingNow ? 'animate-spin' : ''}`} />
              <span>{updatingNow ? '更新中...' : '立即更新'}</span>
            </button>
          )}
        </div>
      )}

      {/* 安卓端发现新版本 → 一键下载覆盖升级弹窗 */}
      {isAndroidNative && showAndroidUpdateModal && remoteUpdate && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 animate-fade-in">
          <div className="w-full max-w-[400px] bg-white dark:bg-[#161925] rounded-[28px] p-5 border border-slate-200/80 dark:border-white/[0.1] shadow-2xl space-y-4 animate-sheet-up">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Download className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      发现新版本
                    </h3>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 tabular-nums">
                      v{APP_VERSION} → v{remoteUpdate.version}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    直接下载覆盖安装即可，无需卸载、原记录全保留
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAndroidUpdateModal(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {Array.isArray(remoteUpdate.highlights) && remoteUpdate.highlights.length > 0 && (
              <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3.5 space-y-2">
                {remoteUpdate.highlights.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 leading-relaxed"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowAndroidUpdateModal(false)}
                className="h-10 rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
              >
                稍后再说
              </button>
              <button
                type="button"
                onClick={handleDownloadAndroidApk}
                className="h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>立即下载更新</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 当前版本更新通告弹窗 */}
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
                <div
                  key={idx}
                  className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 leading-relaxed"
                >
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
