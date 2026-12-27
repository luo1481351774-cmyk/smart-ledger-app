import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { RawPaymentNotification } from './paymentNotificationParser';

export interface NotificationListenerStatus {
  supported: boolean;
  granted: boolean;
  enabled: boolean;
  pendingCount: number;
}

export interface NativeSharedPayload {
  fileName: string;
  mimeType: string;
  base64: string;
  isImage: boolean;
}

interface AutoLedgerPluginInterface {
  getNotificationListenerStatus(): Promise<{
    granted: boolean;
    enabled: boolean;
    pendingCount: number;
  }>;
  setNotificationCaptureEnabled(opts: { enabled: boolean }): Promise<{
    enabled: boolean;
    granted: boolean;
  }>;
  openNotificationListenerSettings(): Promise<void>;
  consumePendingNotifications(): Promise<{ items: RawPaymentNotification[] }>;
  consumePendingShares(): Promise<{ items: NativeSharedPayload[] }>;
  addListener(
    eventName: 'paymentNotification',
    cb: (item: RawPaymentNotification) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'sharedFileReceived',
    cb: (item: NativeSharedPayload) => void
  ): Promise<PluginListenerHandle>;
}

const AutoLedger = registerPlugin<AutoLedgerPluginInterface>('AutoLedger');

export function isAndroidNativeAutoSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getNativeAutoStatus(): Promise<NotificationListenerStatus> {
  if (!isAndroidNativeAutoSupported()) {
    return { supported: false, granted: false, enabled: false, pendingCount: 0 };
  }
  try {
    const res = await AutoLedger.getNotificationListenerStatus();
    return { supported: true, ...res };
  } catch {
    return { supported: false, granted: false, enabled: false, pendingCount: 0 };
  }
}

export async function setNativeAutoCaptureEnabled(
  enabled: boolean
): Promise<{ enabled: boolean; granted: boolean }> {
  if (!isAndroidNativeAutoSupported()) {
    return { enabled: false, granted: false };
  }
  return AutoLedger.setNotificationCaptureEnabled({ enabled });
}

export async function openNativeNotificationSettings(): Promise<void> {
  if (!isAndroidNativeAutoSupported()) return;
  await AutoLedger.openNotificationListenerSettings();
}

export async function consumeNativePendingNotifications(): Promise<RawPaymentNotification[]> {
  if (!isAndroidNativeAutoSupported()) return [];
  try {
    const res = await AutoLedger.consumePendingNotifications();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function consumeNativePendingShares(): Promise<NativeSharedPayload[]> {
  if (!isAndroidNativeAutoSupported()) return [];
  try {
    const res = await AutoLedger.consumePendingShares();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export function sharedPayloadToFile(payload: NativeSharedPayload): File {
  const binStr = atob(payload.base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const mime =
    payload.mimeType ||
    (payload.isImage ? 'image/jpeg' : 'application/octet-stream');
  return new File([bytes], payload.fileName || 'shared_file', { type: mime });
}

export async function subscribeNativeAutoEvents(handlers: {
  onNotification: (item: RawPaymentNotification) => void;
  onSharedFile: (item: NativeSharedPayload) => void;
}): Promise<() => void> {
  if (!isAndroidNativeAutoSupported()) return () => {};
  const handles: PluginListenerHandle[] = [];
  try {
    handles.push(await AutoLedger.addListener('paymentNotification', handlers.onNotification));
    handles.push(await AutoLedger.addListener('sharedFileReceived', handlers.onSharedFile));
  } catch {
    // ignore
  }
  return () => {
    for (const h of handles) {
      void h.remove();
    }
  };
}
