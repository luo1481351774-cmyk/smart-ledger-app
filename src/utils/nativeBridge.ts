import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * 同步手机原生状态栏颜色与深浅色图标（适配安卓 / iOS）
 */
export async function syncNativeStatusBar(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: isDark ? '#090B10' : '#F6F7F9' });
    }
  } catch {
    // 非支持环境忽略
  }
}

/**
 * 移动端原生触感微震动反馈（计算器按键、保存记账成功）
 */
export function triggerHaptic(kind: 'light' | 'success' = 'light'): void {
  if (!Capacitor.isNativePlatform()) return;
  if (kind === 'success') {
    void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
  } else {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  }
}

/**
 * 跨平台文件导出：
 * - 在安卓 / iOS APK 中：写入系统缓存目录并拉起原生分享/保存面板（可存本地或发微信）
 * - 在网页浏览器中：走标准浏览器下载
 */
export async function exportTextFileCrossPlatform(
  content: string,
  fileName: string,
  mimeType: string
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const safeName = fileName.replace(/[\\/:*?"<>|]/g, '_');
      const written = await Filesystem.writeFile({
        path: safeName,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: safeName,
        url: written.uri,
        dialogTitle: '保存或分享账单文件',
      });
      return;
    } catch {
      // 若用户取消分享或插件失败，继续降级到 Web 方式
    }
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 注册安卓物理返回键监听：优先关闭弹窗/切回首页，首页双按退出
 */
export function registerAndroidBackButton(handler: () => boolean): () => void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return () => {};
  }

  let removed = false;
  let cleanupHandle: { remove: () => Promise<void> } | null = null;

  void CapApp.addListener('backButton', () => {
    const handled = handler();
    if (!handled) {
      void CapApp.exitApp();
    }
  }).then((handle) => {
    if (removed) {
      void handle.remove();
    } else {
      cleanupHandle = handle;
    }
  });

  return () => {
    removed = true;
    if (cleanupHandle) {
      void cleanupHandle.remove();
    }
  };
}
