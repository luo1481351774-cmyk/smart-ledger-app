import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  BillSource,
  Category,
  CategoryRule,
  ParsedBillItem,
  ParsedBillResult,
  Transaction,
  TransactionType,
} from '../types/ledger';
import { buildLocalLearningIndex, categorizeTransaction } from './categorizer';
import {
  ExtractedOrder,
  REFUNDED_ORDER_STATUS_RE,
  extractOrdersFromText,
} from './orderMatcher';

import {
  VISION_AI_PRESETS,
  VisionAIConfig,
  VisionModelOption,
  VisionPreset,
  VisionPresetId,
  VisionUsageStats,
  createEmptyVisionUsage,
  loadVisionAIConfig,
  loadVisionUsageStats,
  normalizeModelForProvider,
  recordVisionUsage,
  resetVisionUsageStats,
  saveVisionAIConfig,
  saveVisionUsageStats,
  switchVisionPreset,
} from './visionConfig';

export {
  VISION_AI_PRESETS,
  createEmptyVisionUsage,
  loadVisionAIConfig,
  loadVisionUsageStats,
  normalizeModelForProvider,
  recordVisionUsage,
  resetVisionUsageStats,
  saveVisionAIConfig,
  saveVisionUsageStats,
  switchVisionPreset,
};
export type {
  VisionAIConfig,
  VisionModelOption,
  VisionPreset,
  VisionPresetId,
  VisionUsageStats,
};

export interface VisionExtractResult {
  orders: ExtractedOrder[];
  warnings: string[];
  aborted: boolean;
  processedFrames: number;
  skippedDuplicateFrames?: number;
  /** 视觉 AI 自动识别并忽略的已退款/交易关闭订单数 */
  ignoredRefundCount?: number;
}

export interface VisionTargetHint {
  amount: number;
  date: string;
  merchant?: string;
}

const DEV_PROXY_RULES: Array<[string, string]> = [
  ['https://open.bigmodel.cn', '/api/ai-proxy/zhipu'],
  ['https://dashscope.aliyuncs.com', '/api/ai-proxy/qwen'],
  ['https://api.deepseek.com', '/api/ai-proxy/deepseek'],
  ['https://api.siliconflow.cn', '/api/ai-proxy/siliconflow'],
  ['https://api.openai.com', '/api/ai-proxy/openai'],
];

/**
 * 在网页 / 苹果 iPhone 桌面 PWA 模式下优先走同源无状态边缘代理 (/api/ai-proxy/*)，
 * 规避手机 Safari / 浏览器户外 5G 跨域 (CORS) 报错；若部署在纯静态无函数托管上则自动回退直连
 */
function resolveRequestEndpoint(rawEndpoint: string): string {
  const trimmed = rawEndpoint.trim();
  // 在安卓 / iOS 原生 APK/IPA 内直接请求真实厂商接口，走原生网络无跨域限制
  if (Capacitor.isNativePlatform()) {
    return trimmed;
  }
  if (typeof window !== 'undefined') {
    for (const [origin, proxyPrefix] of DEV_PROXY_RULES) {
      if (trimmed.startsWith(origin)) {
        return trimmed.replace(origin, proxyPrefix);
      }
    }
  }
  return trimmed;
}

interface HttpPostResult {
  ok: boolean;
  status: number;
  json: <T>() => Promise<T>;
  text: () => Promise<string>;
}

async function postJsonWithTimeoutAndRetry(
  rawEndpoint: string,
  headers: Record<string, string>,
  bodyObj: Record<string, unknown>,
  options: {
    timeoutMs?: number;
    maxRetries?: number;
    signal?: AbortSignal;
    onRetry?: (waitSec: number, status: number) => void;
  } = {}
): Promise<HttpPostResult> {
  const { timeoutMs = 35000, maxRetries = 2, signal, onRetry } = options;
  const targetUrl = resolveRequestEndpoint(rawEndpoint);

  // 原生 APK 环境下直接调用 CapacitorHttp，彻底绕过 WebView CORS，走手机 4G/5G/Wi-Fi 直连
  if (Capacitor.isNativePlatform()) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('已取消识别', 'AbortError');
      }
      try {
        const res = await CapacitorHttp.post({
          url: targetUrl,
          headers,
          data: bodyObj,
          connectTimeout: Math.min(20000, timeoutMs),
          readTimeout: timeoutMs,
        });

        const retryable =
          res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
        if (retryable && attempt < maxRetries) {
          const waitMs = 2000 * (attempt + 1);
          onRetry?.(Math.round(waitMs / 1000), res.status);
          await sleepWithAbort(waitMs, signal);
          continue;
        }

        const rawData = res.data;
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          json: async <T>() =>
            (typeof rawData === 'string' ? JSON.parse(rawData) : rawData) as T,
          text: async () =>
            typeof rawData === 'string' ? rawData : JSON.stringify(rawData ?? ''),
        };
      } catch (err) {
        if (signal?.aborted) {
          throw new DOMException('已取消识别', 'AbortError');
        }
        // 切后台/锁屏导致系统临时断开连接时，等回到前台自动续传重试，不直接中断
        if (attempt < maxRetries) {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            onRetry?.(2, 0);
            await waitUntilVisibleOrTimeout(signal);
          } else {
            const waitMs = 1800 * (attempt + 1);
            onRetry?.(Math.round(waitMs / 1000), 0);
            await sleepWithAbort(waitMs, signal);
          }
          continue;
        }
        throw err;
      }
    }
    throw new Error('接口多次重试后仍不可用，请稍后再试');
  }

  let res = await fetchWithTimeoutAndRetry(
    targetUrl,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
    },
    options
  );

  // 如果部署在不含云函数的纯静态网站（同源 /api/ai-proxy 返回 404/405 或 SPA 的 HTML），自动回退直连厂商地址
  const directUrl = rawEndpoint.trim();
  const contentType = res.headers.get('content-type') || '';
  if (
    targetUrl !== directUrl &&
    (res.status === 404 || res.status === 405 || contentType.includes('text/html'))
  ) {
    res = await fetchWithTimeoutAndRetry(
      directUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
      },
      options
    );
  }

  return {
    ok: res.ok,
    status: res.status,
    json: <T>() => res.json() as Promise<T>,
    text: () => res.text(),
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('已取消识别', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('已取消识别', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function waitUntilVisibleOrTimeout(signal?: AbortSignal, maxWaitMs = 120000): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('已取消识别', 'AbortError'));
      return;
    }
    const cleanup = () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
      signal?.removeEventListener('abort', onAbort);
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        cleanup();
        resolve();
      }
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('已取消识别', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, maxWaitMs);
    document.addEventListener('visibilitychange', onVis);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  options: {
    timeoutMs?: number;
    maxRetries?: number;
    signal?: AbortSignal;
    onRetry?: (waitSec: number, status: number) => void;
  } = {}
): Promise<Response> {
  const { timeoutMs = 35000, maxRetries = 2, signal, onRetry } = options;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('已取消识别', 'AbortError');
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      const retryable = response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504;
      if (retryable && attempt < maxRetries) {
        const waitMs = 2000 * (attempt + 1);
        onRetry?.(Math.round(waitMs / 1000), response.status);
        await sleepWithAbort(waitMs, signal);
        continue;
      }

      return response;
    } catch (err) {
      if (signal?.aborted) {
        throw new DOMException('已取消识别', 'AbortError');
      }
      if (timedOut) {
        if (attempt < maxRetries) {
          const waitMs = 1500 * (attempt + 1);
          onRetry?.(Math.round(waitMs / 1000), 408);
          await sleepWithAbort(waitMs, signal);
          continue;
        }
        throw new Error(`请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未响应），请检查网络后重试`);
      }
      // 手机切后台/锁屏导致 Safari 或 WebView 暂停网络连接时，等待切回前台后自动重试续传
      if (attempt < maxRetries) {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          onRetry?.(2, 0);
          await waitUntilVisibleOrTimeout(signal);
        } else {
          const waitMs = 1800 * (attempt + 1);
          onRetry?.(Math.round(waitMs / 1000), 0);
          await sleepWithAbort(waitMs, signal);
        }
        continue;
      }
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  throw new Error('接口多次重试后仍不可用，请稍后再试');
}

/**
 * 轻量测试视觉 AI 接口与 API Key 是否连通可用（带 20 秒超时控制）
 */
export async function testVisionAIConnection(config: VisionAIConfig): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('请先填写 API Key');
  }
  if (!config.endpoint.trim() || !config.model.trim()) {
    throw new Error('请完善接口地址与模型名称');
  }

  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  let response: HttpPostResult;
  try {
    response = await postJsonWithTimeoutAndRetry(
      config.endpoint,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      {
        model: effectiveModel,
        max_tokens: 16,
        messages: [{ role: 'user', content: '请回复OK' }],
      },
      { timeoutMs: 20000, maxRetries: 1 }
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`网络请求失败（${detail}），可能是网络异常或接口不可达`);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const hint =
      response.status === 404
        ? `（模型「${effectiveModel}」或接口路径不存在，请检查模型选择与接口地址）`
        : response.status === 401
        ? '（API Key 无效、过期或与当前厂商不匹配）'
        : '';
    throw new Error(
      `连接失败 (${response.status})${hint}${errText ? `：${errText.slice(0, 160)}` : ''}`
    );
  }

  const testPayload = (await response.json().catch(() => ({}))) as {
    usage?: { total_tokens?: number };
  };
  recordVisionUsage({
    calls: 1,
    images: 0,
    tokens: testPayload.usage?.total_tokens ?? 20,
  });

  return '连接成功，视觉 AI 接口可用！';
}

/**
 * 浏览器端高清预处理截图：
 * - 普通手机截图：保持高清宽度（<=1280px），JPEG 0.90 清晰压缩
/**
 * 图片预处理：
 * - 普通手机单屏截图（高宽比 <= 2.8，如 1080×2400 / 1260×2800）：严格保持一整张完整画面，
 *   绝不误切导致顶部商品名与底部「实付款」总价被割裂！
 * - 真正的超长滚动长截图（高宽比 > 2.8 且缩放后高度 > 2600px）：自动按 1600px 分段 + 280px 重叠区切片，
 *   解决超长图被整体压糊、小字看不清以及订单卡片被腰斩的问题。
 */
async function prepareImageSlicesForVision(
  file: File,
  maxWidth = 1280,
  options: { forceWhole?: boolean } = {}
): Promise<Array<{ dataUrl: string; sliceLabel: string }>> {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<Array<{ dataUrl: string; sliceLabel: string }>>((resolve, reject) => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片格式不支持或文件损坏'));
      img.onload = () => {
        const aspectRatio = img.height / Math.max(1, img.width);
        const shouldSlice =
          !options.forceWhole && aspectRatio > 2.8 && img.height * Math.min(1, maxWidth / Math.max(1, img.width)) > 2600;

        const maxSingleHeight = options.forceWhole ? 2600 : 2400;
        const scale = shouldSlice
          ? Math.min(1, maxWidth / Math.max(1, img.width))
          : Math.min(
              1,
              maxWidth / Math.max(1, img.width),
              maxSingleHeight / Math.max(1, img.height)
            );
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const slices: Array<{ dataUrl: string; sliceLabel: string }> = [];
        const canvas = document.createElement('canvas');
        try {
          if (!shouldSlice) {
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('浏览器画布不可用'));
              return;
            }
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            slices.push({
              dataUrl: canvas.toDataURL('image/jpeg', 0.9),
              sliceLabel: file.name,
            });
          } else {
            // 超长滚动截图自动高清切片（每段 1600px，重叠 280px 防止订单被切断，最多 8 段）
            const sliceH = 1600;
            const overlap = 280;
            const step = sliceH - overlap;
            const maxSlices = 8;
            let yDst = 0;
            let idx = 0;
            while (yDst < targetH && idx < maxSlices) {
              const curDstH = Math.min(sliceH, targetH - yDst);
              const srcY = yDst / scale;
              const srcH = curDstH / scale;
              canvas.width = targetW;
              canvas.height = curDstH;
              const ctx = canvas.getContext('2d');
              if (!ctx) break;
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, targetW, curDstH);
              ctx.drawImage(img, 0, srcY, img.width, srcH, 0, 0, targetW, curDstH);
              idx++;
              slices.push({
                dataUrl: canvas.toDataURL('image/jpeg', 0.9),
                sliceLabel: `${file.name} (第${idx}段)`,
              });
              if (yDst + curDstH >= targetH) break;
              yDst += step;
            }
          }
          resolve(slices);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      };
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const ORDER_FEE_ITEM_RE =
  /^(?:打包费|包装费|餐盒费|配送费|基础配送费|跑腿费|运费|快递费|服务费|保价费|加急费|夜间配送费|商品小计|小计|优惠|总优惠|满减)(?:\s*[(（].*[)）])?$/i;

const ORDER_SUMMARY_NAME_RE =
  /^(?:实付款|实付|合计|总计|应付|支付金额|订单总价|全部商品|商品合计|订单金额|外卖订单|闪购订单|订单实付|总实付)$/i;

function normalizeShopKey(shop?: string): string {
  return (shop || '')
    .replace(/[(（][^()（）]*[)）]/g, '')
    .replace(/[\s·\-_/]+/g, '')
    .toLowerCase();
}

function joinUniqueNames(names: string[], maxLen = 60): string {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const raw of names) {
    const clean = raw.trim();
    if (!clean || ORDER_FEE_ITEM_RE.test(clean) || ORDER_SUMMARY_NAME_RE.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(clean);
  }
  return picked.join('+').slice(0, maxLen);
}

/**
 * 兜底纠偏：当视觉模型把「同一笔外卖/闪购/电商订单详情页」拆成多条单品 + 打包费/实付款总计时，
 * 自动合并为 1 笔按「实付款总和」计价的完整订单，防止导入或账单匹配失败。
 */
function collapseSingleOrderExtractedOrders(
  realItems: ExtractedOrder[],
  feeItems: Array<{ name: string; amount: number; shopName?: string }>
): ExtractedOrder[] {
  if (realItems.length === 0) return [];
  const feeSum = feeItems.reduce((acc, f) => acc + f.amount, 0);

  const distinctShops = new Set(
    realItems.map((o) => normalizeShopKey(o.shopName)).filter(Boolean)
  );
  const commonShop = realItems.find((o) => o.shopName)?.shopName || feeItems.find((f) => f.shopName)?.shopName;
  const commonDate = realItems.find((o) => o.orderDate)?.orderDate;

  // 情况 A：AI 同时输出了每个子商品 + 底部「实付款」总价项
  if (realItems.length >= 2) {
    let maxIdx = 0;
    for (let i = 1; i < realItems.length; i++) {
      if (realItems[i].amount > realItems[maxIdx].amount) maxIdx = i;
    }
    const maxItem = realItems[maxIdx];
    const others = realItems.filter((_, idx) => idx !== maxIdx);
    const othersSum = others.reduce((acc, o) => acc + o.amount, 0);
    const isMaxSummaryLike =
      ORDER_SUMMARY_NAME_RE.test(maxItem.productName) ||
      (Boolean(commonShop) &&
        normalizeShopKey(maxItem.productName) === normalizeShopKey(commonShop));
    const singleShopScope = distinctShops.size <= 1 || isMaxSummaryLike;

    if (singleShopScope && (others.length >= 2 || feeItems.length >= 1)) {
      const exactWithFees = Math.abs(othersSum + feeSum - maxItem.amount) <= 0.06;
      const exactWithoutFees = Math.abs(othersSum - maxItem.amount) <= 0.06;
      const summaryPlusSmallFee =
        isMaxSummaryLike &&
        maxItem.amount >= othersSum - 0.05 &&
        maxItem.amount - othersSum <= 15;

      if (exactWithFees || exactWithoutFees || summaryPlusSmallFee) {
        const mergedProduct =
          joinUniqueNames(others.map((o) => o.productName)) || maxItem.productName;
        return [
          {
            ...maxItem,
            productName: mergedProduct,
            shopName: commonShop || maxItem.shopName,
            orderDate: maxItem.orderDate || commonDate,
          },
        ];
      }
    }
  }

  // 情况 B：AI 拆出了单品并把「打包费/配送费/餐盒费」也列了出来（此类费用只存在于单笔订单详情页），但漏了总计行
  if (feeItems.length >= 1 && distinctShops.size <= 1) {
    const totalAmount =
      Math.round((realItems.reduce((acc, o) => acc + o.amount, 0) + feeSum) * 100) / 100;
    const mergedProduct = joinUniqueNames(realItems.map((o) => o.productName)) || realItems[0].productName;
    return [
      {
        ...realItems[0],
        productName: mergedProduct,
        shopName: commonShop,
        amount: totalAmount,
        orderDate: commonDate,
      },
    ];
  }

  return realItems;
}

function collapseFrameOrdersWithTargetHints(
  frameOrders: ExtractedOrder[],
  targetHints?: VisionTargetHint[]
): ExtractedOrder[] {
  if (!targetHints || targetHints.length === 0 || frameOrders.length < 2) {
    return frameOrders;
  }
  // 只要已有任意一条单品精确命中待补全金额，就说明这是多笔独立订单列表，不做合并
  const anyIndividualHit = frameOrders.some((ord) =>
    targetHints.some((h) => Math.abs(h.amount - ord.amount) <= 0.02)
  );
  if (anyIndividualHit) return frameOrders;

  const distinctShops = new Set(
    frameOrders.map((o) => normalizeShopKey(o.shopName)).filter(Boolean)
  );
  if (distinctShops.size > 1) return frameOrders;

  const subSum =
    Math.round(frameOrders.reduce((acc, o) => acc + o.amount, 0) * 100) / 100;

  // 优先找金额恰好等于各单品总和的待补全账单；若仅聚焦单笔待补全账单且差额在合理打包/配送费范围（<=12元）内亦自动归并
  let matchedHint = targetHints.find((h) => Math.abs(h.amount - subSum) <= 0.05);
  if (!matchedHint && targetHints.length === 1) {
    const only = targetHints[0];
    if (only.amount >= subSum - 0.05 && only.amount - subSum <= 12) {
      matchedHint = only;
    }
  }
  if (!matchedHint) return frameOrders;

  const mergedProduct =
    joinUniqueNames(frameOrders.map((o) => o.productName)) || frameOrders[0].productName;
  return [
    {
      ...frameOrders[0],
      productName: mergedProduct,
      shopName: frameOrders.find((o) => o.shopName)?.shopName,
      amount: matchedHint.amount,
      orderDate: frameOrders.find((o) => o.orderDate)?.orderDate || matchedHint.date,
    },
  ];
}

export function parseJsonOrdersFromAIContent(
  content: string,
  fileName: string
): { orders: ExtractedOrder[]; ignoredRefundCount: number } {
  const cleaned = content
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  const candidate = (arrayMatch ? arrayMatch[0] : cleaned)
    // 修复大模型偶发的尾逗号导致 JSON.parse 失败
    .replace(/,\s*([}\]])/g, '$1');

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    // 容错回退：若模型某帧未严格按 JSON 返回，尝试用本地文本提取器兜底解析而不崩溃
    return { orders: extractOrdersFromText(cleaned, fileName), ignoredRefundCount: 0 };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { orders?: unknown[] }).orders)
    ? (parsed as { orders: unknown[] }).orders
    : [];

  const results: ExtractedOrder[] = [];
  const feeItems: Array<{ name: string; amount: number; shopName?: string }> = [];
  let ignoredRefundCount = 0;

  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') continue;

    const statusStr = String(item.status || item.orderStatus || '').trim();
    const productName = String(item.productName || item.product || item.title || '').trim();
    const rawAmt = String(item.amount ?? item.price ?? '').replace(/[¥￥,\s]/g, '');
    const amount = Math.round(Math.abs(Number.parseFloat(rawAmt) || 0) * 100) / 100;
    const shopName = item.shopName ? String(item.shopName).trim() : undefined;
    const orderDate =
      item.orderDate && /^\d{4}-\d{2}-\d{2}$/.test(String(item.orderDate))
        ? String(item.orderDate)
        : undefined;

    // 自动忽略视觉 AI 标注为已退款/交易关闭/已取消的订单，不计入消费
    const isMarkedRefunded =
      item.isRefunded === true ||
      String(item.isRefunded).toLowerCase() === 'true' ||
      REFUNDED_ORDER_STATUS_RE.test(statusStr) ||
      REFUNDED_ORDER_STATUS_RE.test(productName);

    if (isMarkedRefunded) {
      ignoredRefundCount++;
      continue;
    }

    if (productName && amount > 0) {
      if (ORDER_FEE_ITEM_RE.test(productName)) {
        feeItems.push({ name: productName, amount, shopName });
        continue;
      }
      results.push({
        id: `ai_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        productName: productName.slice(0, 60),
        shopName: shopName || undefined,
        amount,
        orderDate,
        sourceImage: fileName,
      });
    }
  }
  return {
    orders: collapseSingleOrderExtractedOrders(results, feeItems),
    ignoredRefundCount,
  };
}

const VISION_SYSTEM_PROMPT = `你是一个精通中国主流电商与外卖平台（美团外卖、美团闪购、饿了么、拼多多、淘宝、天猫、京东、抖音商城、盒马）手机订单截图与录屏画面的高精度信息提取专家。
请提取画面中所有【正常成交且未退款】订单的商品信息，严格返回纯 JSON 数组（不要任何额外解释文字或 Markdown 注释）。

【单笔订单详情页合并规则 — 极其重要，务必严格遵守！】
- 如果整张截图是【同一笔订单的详情页】（典型特征：顶部显示「订单已送达 / 订单已完成 / 待收货 / 交易成功」或只有一家店铺标题如美团闪购/7-Eleven/外卖店铺，中间列出多件商品、每件右侧可能各自标有「实付 ¥2.75」「实付 ¥5.2」，底部有「打包费」「配送费」「总优惠」「实付款 ¥11.5」）：
  - 这整张图只属于 **1 笔订单**！**绝对不要按每件商品拆成多条记录！**
  - 必须**只输出 1 个 JSON 对象**：
    - amount 必须严格填最底部的整单总实付金额（例如「实付款 ¥11.5」就填 11.5），绝不要填单个商品的实付价，也绝不要把打包费/配送费单独输出为一条记录！
    - productName 把这笔订单内的所有商品名用「+」拼接（例如「芝士蜂蜜芥末鸡肉元气堡+火腿扒元气堡+山珍五菌卤肉饭」），不要把「打包费」「配送费」写进商品名。
- 只有当截图是【多笔独立订单的列表页】（每个订单卡片各自有独立店铺/订单状态和独立合计实付金额）时，才分别输出多条记录。

核心字段规则：
1. productName: string（完整具体的商品名称，务必保留核心品类词如元气堡、卤肉饭、外套、纯棉男袜、洗发水、手机壳等；同一笔订单的多件商品必须用「+」拼接；剔除“交易成功/申请售后/再次购买/加入购物车/先用后付/0元下单”等按钮词）
2. shopName: string（店铺名，看不清可填空字符串 ""）
3. amount: number（该笔订单的整单实际支付总金额/实付款，纯数字最多两位小数；拼多多「先用后付/0元下单」提取真实实付总价绝不填 0；绝不要取划掉的原价或单件商品分摊价）
4. orderDate: string（下单或付款日期，格式 YYYY-MM-DD；如果画面只写了「12月24日」可按当前年份补全；若完全无日期则填空字符串 ""）
5. status: string（订单状态文字，如「订单已送达」「交易成功」「已签收」「退款成功」「已退款」「交易关闭」等）
6. isRefunded: boolean（极其重要！请仔细检查每笔订单状态：如果显示「退款成功」「已退款」「全额退款」「退货退款」「仅退款」「退款中」「售后完成」「交易关闭」「已取消」「拼单失败」，必须将 isRefunded 设为 true 或直接跳过不输出！注意：不要把服务保障标签「坏必赔」「极速退款」「退货包运费」误判成已退款）

如果画面中没有任何有效未退款订单（如纯桌面/过渡动画/全部为已退款订单），返回空数组 []。`;

/**
 * 提取 32x32 灰度指纹并计算两帧平均像素差异，用于自动跳过录屏中的静止重复画面（省 30%-50% 请求与耗时）
 */
function computeThumbnailGray(
  sourceCanvas: HTMLCanvasElement,
  thumbCanvas: HTMLCanvasElement
): Uint8Array | null {
  const tctx = thumbCanvas.getContext('2d', { willReadFrequently: true });
  if (!tctx) return null;
  tctx.drawImage(sourceCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const { data } = tctx.getImageData(0, 0, thumbCanvas.width, thumbCanvas.height);
  const gray = new Uint8Array(thumbCanvas.width * thumbCanvas.height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return gray;
}

function calcMeanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 255;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / len;
}

/**
 * 流式逐帧处理录屏视频：
 * - 每次只保留 1 帧在内存中（低内存峰值，不闪退）
 * - 智能画面变化检测：自动跳过手指停顿/静止的重复帧，只把发生滚动变化的高清关键帧送给视觉 AI！
 */
async function streamVideoFrames(
  file: File,
  onFrame: (frame: { dataUrl: string; label: string; index: number; total: number }) => Promise<void>,
  options: {
    signal?: AbortSignal;
    maxFrames?: number;
    maxDimension?: number;
    onSkipDuplicate?: (skippedCount: number, index: number, total: number) => void;
  } = {}
): Promise<{ skippedDuplicateFrames: number }> {
  const { signal, maxFrames = 22, maxDimension = 1440, onSkipDuplicate } = options;
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  const waitForEvent = (target: HTMLVideoElement, eventName: string, timeoutMs = 10000) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('已取消识别', 'AbortError'));
        return;
      }
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error('视频加载超时，请确认视频格式受浏览器支持（推荐 MP4 / MOV / WebM）'));
      }, timeoutMs);
      const onDone = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('视频解码失败，请换用 MP4 格式录屏或改传截图'));
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('已取消识别', 'AbortError'));
      };
      const cleanup = () => {
        window.clearTimeout(timer);
        target.removeEventListener(eventName, onDone);
        target.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
      };
      target.addEventListener(eventName, onDone, { once: true });
      target.addEventListener('error', onErr, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
    });

  const canvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 32;
  thumbCanvas.height = 32;
  let skippedDuplicateFrames = 0;

  try {
    await waitForEvent(video, 'loadedmetadata');
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration <= 0 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      throw new Error('无法读取视频画面或时长，请确认录屏文件未损坏');
    }

    const targetInterval = duration <= 4 ? 0.8 : Math.max(0.9, duration / maxFrames);
    const timestamps: number[] = [];
    for (let t = Math.min(0.2, duration * 0.05); t < duration - 0.1; t += targetInterval) {
      timestamps.push(Number(t.toFixed(2)));
      if (timestamps.length >= maxFrames) break;
    }
    if (timestamps.length === 0) {
      timestamps.push(0);
    }

    const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器不支持画面抽帧');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let prevSentThumb: Uint8Array | null = null;

    for (let i = 0; i < timestamps.length; i++) {
      if (signal?.aborted) {
        throw new DOMException('已取消识别', 'AbortError');
      }
      const t = timestamps[i];
      video.currentTime = t;
      await waitForEvent(video, 'seeked');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(video, 0, 0, width, height);

      // 静止/重复画面自动跳过（首帧必发；后续帧与上一已发帧差异 < 5.5 说明画面未滚动）
      const curThumb = computeThumbnailGray(canvas, thumbCanvas);
      if (prevSentThumb && curThumb && calcMeanAbsDiff(prevSentThumb, curThumb) < 5.5) {
        skippedDuplicateFrames++;
        onSkipDuplicate?.(skippedDuplicateFrames, i, timestamps.length);
        continue;
      }
      prevSentThumb = curThumb;

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      await onFrame({
        dataUrl,
        label: `${file.name} (${t.toFixed(1)}s)`,
        index: i,
        total: timestamps.length,
      });
    }
    return { skippedDuplicateFrames };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name);
}

/**
 * 对跨帧/多张截图识别出的订单去重（滑动录屏时相邻帧常出现同一笔订单）
 * 同金额且商品名高度相似时合并，保留信息更完整的一条
 */
function deduplicateExtractedOrders(orders: ExtractedOrder[]): ExtractedOrder[] {
  const normalizeName = (s: string) =>
    s.replace(/[\s,，.。!！?？()（）[\]【】\-_/·]/g, '').toLowerCase();

  const isSimilar = (a: string, b: string) => {
    const na = normalizeName(a);
    const nb = normalizeName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const shorter = na.length <= nb.length ? na : nb;
    const longer = na.length <= nb.length ? nb : na;
    if (shorter.length >= 4 && longer.includes(shorter)) return true;
    // 字符集合重叠度（覆盖轻微 OCR/视觉模型字差）
    const setA = new Set(na.split(''));
    const setB = new Set(nb.split(''));
    let overlap = 0;
    for (const ch of setA) {
      if (setB.has(ch)) overlap++;
    }
    return overlap / Math.max(1, Math.min(setA.size, setB.size)) >= 0.72;
  };

  const merged: ExtractedOrder[] = [];
  for (const ord of orders) {
    const existingIdx = merged.findIndex(
      (m) => Math.abs(m.amount - ord.amount) < 0.005 && isSimilar(m.productName, ord.productName)
    );
    if (existingIdx === -1) {
      merged.push(ord);
    } else {
      const existing = merged[existingIdx];
      // 保留商品名更长、店铺/日期更完整的记录
      if (ord.productName.length > existing.productName.length) {
        existing.productName = ord.productName;
      }
      if (!existing.shopName && ord.shopName) {
        existing.shopName = ord.shopName;
      }
      if (!existing.orderDate && ord.orderDate) {
        existing.orderDate = ord.orderDate;
      }
    }
  }
  return merged;
}

function isTextOnlyModel(config: VisionAIConfig): boolean {
  const m = config.model.trim().toLowerCase();
  // deepseek-flash（DeepSeek-V4.1-Flash）已原生支持视觉输入，只有纯文本模型才需要本地 OCR 中转
  return m === 'deepseek-v4-pro' || m === 'deepseek-chat' || m === 'deepseek-reasoner';
}

function buildVisionUserPrompt(targetHints?: VisionTargetHint[]): string {
  const base =
    '请提取这张订单截图/录屏画面中的所有【正常未退款】订单（商品名称、店铺名、整单实付总金额、日期、订单状态）。注意：如果整张图是同一笔外卖/闪购/电商订单详情页（里面包含多件单品及各自单价，底部有打包费/配送费/实付款总价），请务必合并成 1 条订单，amount 取底部「实付款」总和，不要按单品拆成多条！若显示已退款/交易关闭/已取消请直接忽略，严格按 JSON 数组输出。';
  if (!targetHints || targetHints.length === 0) {
    return base;
  }
  const summary = targetHints
    .slice(0, 18)
    .map((h) => `¥${h.amount.toFixed(2)}(${h.date})`)
    .join('、');
  return `${base}\n\n【重点核对线索】用户待补全的账单金额与日期包含：${summary}。请特别留意画面中是否出现这些实付金额对应的商品名称（同时仍需提取画面中其他清晰可见且未退款的订单）。`;
}

async function recognizeSingleFrameWithVisionAI(
  dataUrl: string,
  label: string,
  config: VisionAIConfig,
  options: {
    signal?: AbortSignal;
    onProgress?: (msg: string) => void;
    progressPrefix: string;
    targetHints?: VisionTargetHint[];
  }
): Promise<{ orders: ExtractedOrder[]; ignoredRefundCount: number }> {
  options.onProgress?.(options.progressPrefix);

  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  const response = await postJsonWithTimeoutAndRetry(
    config.endpoint,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    {
      model: effectiveModel,
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content: VISION_SYSTEM_PROMPT,
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: buildVisionUserPrompt(options.targetHints),
            },
            {
              type: 'image_url',
              image_url: {
                url: dataUrl,
              },
            },
          ],
        },
      ],
    },
    {
      timeoutMs: 35000,
      maxRetries: 2,
      signal: options.signal,
      onRetry: (waitSec, status) => {
        options.onProgress?.(
          status === 429
            ? `触发免费模型限流，${waitSec} 秒后自动重试...`
            : `接口暂时繁忙 (${status})，${waitSec} 秒后自动重试...`
        );
      },
    }
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `视觉 AI 接口返回错误 (${response.status})${errText ? `：${errText.slice(0, 120)}` : ''}`
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    usage?: { total_tokens?: number };
  };

  recordVisionUsage({
    calls: 1,
    images: 1,
    tokens: payload.usage?.total_tokens ?? 1200,
  });

  const rawContent = payload.choices?.[0]?.message?.content;
  const textContent = Array.isArray(rawContent)
    ? rawContent.map((part) => part.text || '').join('\n')
    : String(rawContent || '');

  const parsed = parseJsonOrdersFromAIContent(textContent, label);
  return {
    orders: collapseFrameOrdersWithTargetHints(parsed.orders, options.targetHints),
    ignoredRefundCount: parsed.ignoredRefundCount,
  };
}

/**
 * 调用用户配置的视觉 AI 大模型提取拼多多/淘宝订单截图或录屏视频中的商品名与实付金额：
 * - 流式逐帧处理（低内存峰值）
 * - 支持 429 限流退避重试、单帧超时、随时手动取消，且保留已识别成功的局部结果！
 */
export async function extractOrdersWithVisionAI(
  files: File[],
  config: VisionAIConfig,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
  extraOptions?: {
    targetHints?: VisionTargetHint[];
    onPartialOrders?: (orders: ExtractedOrder[]) => void;
  }
): Promise<VisionExtractResult> {
  if (!config.apiKey.trim()) {
    throw new Error('请先填写视觉 AI 的 API Key');
  }
  if (!config.endpoint.trim() || !config.model.trim()) {
    throw new Error('请完善视觉 AI 的接口地址与模型名称');
  }

  const targetHints = extraOptions?.targetHints;
  const onPartialOrders = extraOptions?.onPartialOrders;

  // 纯文本模型（如 deepseek-chat / deepseek-v4-pro）：先本地流式 OCR 抽字，再由大模型精准解析
  if (isTextOnlyModel(config)) {
    const { rawText, aborted } = await extractOrdersWithLocalOCR(
      files,
      (msg) => onProgress?.(msg.replace('本地 OCR 识别', '提取文字（供 AI 解析）')),
      signal
    );
    if (aborted || !rawText.trim()) {
      return { orders: [], warnings: [], aborted, processedFrames: 0 };
    }

    onProgress?.(`正在调用 ${config.model} 精准整理订单商品与金额...`);
    const response = await postJsonWithTimeoutAndRetry(
      config.endpoint,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      {
        model: config.model.trim(),
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content: VISION_SYSTEM_PROMPT,
          },
          {
            role: 'user',
            content: `以下是从拼多多/电商订单截图或录屏中识别出的原始文字（可能包含轻微错别字和按钮干扰词），请修复干扰并提取全部订单，严格返回纯 JSON 数组：\n\n${rawText.slice(0, 12000)}`,
          },
        ],
      },
      { timeoutMs: 35000, maxRetries: 2, signal }
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `AI 接口返回错误 (${response.status})${errText ? `：${errText.slice(0, 120)}` : ''}`
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };

    recordVisionUsage({
      calls: 1,
      images: files.length,
      tokens: payload.usage?.total_tokens ?? 800,
    });

    const textContent = String(payload.choices?.[0]?.message?.content || '');
    const parsedTextOrders = parseJsonOrdersFromAIContent(textContent, config.model);
    return {
      orders: deduplicateExtractedOrders(parsedTextOrders.orders),
      warnings: [],
      aborted: false,
      processedFrames: files.length,
      ignoredRefundCount: parsedTextOrders.ignoredRefundCount,
    };
  }

  const allOrders: ExtractedOrder[] = [];
  const warnings: string[] = [];
  let processedFrames = 0;
  let skippedDuplicateFrames = 0;
  let ignoredRefundCount = 0;
  let aborted = false;

  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }

    const file = files[fileIdx];
    const filePrefix = files.length > 1 ? `[文件 ${fileIdx + 1}/${files.length}] ` : '';

    if (isVideoFile(file)) {
      try {
        const videoStats = await streamVideoFrames(
          file,
          async ({ dataUrl, label, index, total }) => {
            try {
              const frameRes = await recognizeSingleFrameWithVisionAI(dataUrl, label, config, {
                signal,
                onProgress,
                targetHints,
                progressPrefix: `${filePrefix}正在高清识别关键帧 (${index + 1}/${total})...`,
              });
              ignoredRefundCount += frameRes.ignoredRefundCount;
              if (frameRes.orders.length > 0) {
                allOrders.push(...frameRes.orders);
                onPartialOrders?.(deduplicateExtractedOrders(allOrders));
              }
              processedFrames++;
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') {
                throw err;
              }
              const msg = err instanceof Error ? err.message : '识别失败';
              // 若为鉴权或模型不存在等致命错误（401/403/404），直接停止避免浪费后续帧请求
              if (/\((401|403|404)\)/.test(msg)) {
                throw err;
              }
              warnings.push(`第 ${index + 1} 帧跳过：${msg}`);
            }
          },
          {
            signal,
            onSkipDuplicate: (skipped, idx, total) => {
              onProgress?.(`${filePrefix}扫描进度 ${idx + 1}/${total}（已自动跳过 ${skipped} 帧静止重复画面）...`);
            },
          }
        );
        skippedDuplicateFrames += videoStats.skippedDuplicateFrames;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          aborted = true;
          break;
        }
        if (allOrders.length > 0) {
          warnings.push(err instanceof Error ? err.message : '视频中断，已保留前面识别到的订单');
        } else {
          throw err;
        }
      }
    } else {
      try {
        onProgress?.(`${filePrefix}正在高清预处理第 ${fileIdx + 1}/${files.length} 张截图...`);
        const slices = await prepareImageSlicesForVision(file);
        for (let sIdx = 0; sIdx < slices.length; sIdx++) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          const slice = slices[sIdx];
          const sliceHint =
            slices.length > 1 ? `（长图切片 ${sIdx + 1}/${slices.length}）` : '';
          const imgRes = await recognizeSingleFrameWithVisionAI(
            slice.dataUrl,
            slice.sliceLabel,
            config,
            {
              signal,
              onProgress,
              targetHints,
              progressPrefix: `${filePrefix}正在用视觉 AI 识别第 ${fileIdx + 1}/${files.length} 张截图${sliceHint}...`,
            }
          );
          ignoredRefundCount += imgRes.ignoredRefundCount;
          if (imgRes.orders.length > 0) {
            allOrders.push(...imgRes.orders);
            onPartialOrders?.(deduplicateExtractedOrders(allOrders));
          }
          processedFrames++;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          aborted = true;
          break;
        }
        const msg = err instanceof Error ? err.message : '截图识别失败';
        if (/\((401|403|404)\)/.test(msg) || files.length === 1) {
          throw err;
        }
        warnings.push(`${file.name} 识别失败：${msg}`);
      }
    }
  }

  return {
    orders: deduplicateExtractedOrders(allOrders),
    warnings,
    aborted,
    processedFrames,
    skippedDuplicateFrames,
    ignoredRefundCount,
  };
}

/**
 * 备用方案：浏览器本地 OCR（tesseract.js）流式识别中文订单截图或视频帧，无需 API Key
 */
export async function extractOrdersWithLocalOCR(
  files: File[],
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<{ orders: ExtractedOrder[]; rawText: string; aborted: boolean }> {
  const Tesseract = await import('tesseract.js');
  let combinedText = '';
  const allOrders: ExtractedOrder[] = [];
  let aborted = false;

  const recognizeSource = async (source: File | string, label: string, prefix: string) => {
    if (signal?.aborted) {
      throw new DOMException('已取消识别', 'AbortError');
    }
    onProgress?.(`${prefix}正在加载本地 OCR...`);
    const result = await Tesseract.recognize(source, 'chi_sim+eng', {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(`${prefix}${Math.round(m.progress * 100)}%`);
        }
      },
    });
    const text = result.data.text || '';
    combinedText += (combinedText ? '\n\n' : '') + text;
    allOrders.push(...extractOrdersFromText(text, label));
  };

  for (let i = 0; i < files.length; i++) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const file = files[i];
    try {
      if (isVideoFile(file)) {
        await streamVideoFrames(
          file,
          async ({ dataUrl, label, index, total }) => {
            await recognizeSource(dataUrl, label, `本地 OCR 识别第 ${index + 1}/${total} 帧：`);
          },
          { signal, maxFrames: 10, maxDimension: 1280 }
        );
      } else {
        await recognizeSource(file, file.name, `本地 OCR 识别第 ${i + 1}/${files.length} 张：`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        aborted = true;
        break;
      }
      throw err;
    }
  }

  return { orders: deduplicateExtractedOrders(allOrders), rawText: combinedText, aborted };
}

export interface AIClassificationResult {
  id: string;
  categoryId: string;
  keyword?: string;
}

const BATCH_CLASSIFY_PROMPT = `你是一个精通中国日常消费与微信/支付宝账单语义分析的深度学习记账分类专家。
请根据给定的可选消费分类列表，为每一笔待分类账单判断最准确的消费类别。
判断要点：
1. 仔细理解中国常见食物、零食、饮品、菜品、调味料、生鲜、水果、地方小吃（全部归入饮食）；
2. 仔细理解服饰鞋包、袜子（男袜/女袜/短袜/船袜等）、内衣、帽子、饰品、配饰、洗衣干洗（全部归入穿搭）；
3. 区分「颜色修饰词」（如奶茶色阔腿裤、咖啡色大衣是穿搭，不是饮食；苹果醋、黄小米是饮食，不是数码）；
4. 收入账单（type=income）重点识别「红包（red_packet）」：微信红包、节日/生日祝福转账、520/666/888/1314等吉利金额转账、亲友长辈转账及常规小额个人转账优先归入 red_packet；但含 AA平摊/还钱/借款/房租押金 的转账归入 other_income，公司报销归入 reimbursement；
5. 如果某笔账单完全没有任何有效信息（如仅「拼多多先用后付自动扣款」或纯人名扫码消费且无任何线索），可返回 "other_expense" 或 "other_income"，不要瞎猜。

严格返回纯 JSON 数组（不要任何解释或 Markdown 注释），每项包含：
- id: string（原样返回输入账单的 id）
- categoryId: string（必须严格从提供的分类 id 列表中选择，且与该笔账单的收支 type 一致）
- keyword: string（提炼 2-6 字的核心识别词，如「棉袜」「魔芋爽」「烤冷面」）`;

/**
 * 批量调用用户配置的大模型（深度语义理解）对「待确认」账单进行高精度智能分类：
 * 自动按每批 30 笔打包请求，支持安卓 APK 原生网络与 PC 代理，智谱免费版 0 成本！
 */
export async function classifyBillsWithAI(
  bills: Array<
    Pick<
      Transaction,
      'id' | 'type' | 'title' | 'merchant' | 'product' | 'note' | 'amount' | 'time' | 'rawCategory'
    >
  >,
  categories: Category[],
  config: VisionAIConfig,
  onProgress?: (msg: string) => void,
  onBatchComplete?: (batchResults: AIClassificationResult[]) => void
): Promise<AIClassificationResult[]> {
  if (!config.apiKey.trim()) {
    throw new Error('请先在「设置 → 视觉 AI 识别设置」中填写 API Key（智谱 glm-4v-flash 免费）');
  }
  if (!config.endpoint.trim() || !config.model.trim()) {
    throw new Error('请先在「设置」中完善 AI 模型与接口地址');
  }
  if (bills.length === 0) return [];

  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  const expenseCatList = categories
    .filter((c) => c.type === 'expense')
    .map((c) => `${c.id}:${c.name}`)
    .join('、');
  const incomeCatList = categories
    .filter((c) => c.type === 'income')
    .map((c) => `${c.id}:${c.name}`)
    .join('、');

  const validExpenseIds = new Set(categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const validIncomeIds = new Set(categories.filter((c) => c.type === 'income').map((c) => c.id));
  const billById = new Map(bills.map((b) => [b.id, b]));

  const BATCH_SIZE = 20;
  const allResults: AIClassificationResult[] = [];
  const totalBatches = Math.ceil(bills.length / BATCH_SIZE);

  for (let b = 0; b < totalBatches; b++) {
    const chunk = bills.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
    onProgress?.(
      totalBatches > 1
        ? `AI 正在深度识别第 ${b + 1}/${totalBatches} 批（共 ${bills.length} 笔）...`
        : `AI 正在深度理解 ${chunk.length} 笔账单语义...`
    );

    const compactBills = chunk.map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      merchant: item.merchant || '',
      product: item.product || '',
      note: item.note || '',
      amount: item.amount,
      time: item.time,
      rawCategory: item.rawCategory || '',
    }));

    const userPrompt = `可选支出分类（type=expense）：${expenseCatList}
可选收入分类（type=income）：${incomeCatList}

待分类账单 JSON：
${JSON.stringify(compactBills)}

请严格返回纯 JSON 数组：`;

    const response = await postJsonWithTimeoutAndRetry(
      config.endpoint,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      {
        model: effectiveModel,
        temperature: 0.1,
        messages: [
          { role: 'system', content: BATCH_CLASSIFY_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      },
      {
        timeoutMs: 35000,
        maxRetries: 2,
        onRetry: (waitSec, status) => {
          onProgress?.(`接口限流/繁忙 (${status})，${waitSec} 秒后自动重试...`);
        },
      }
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(
        `AI 深度分类失败 (${response.status})${errText ? `：${errText.slice(0, 120)}` : ''}`
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      usage?: { total_tokens?: number };
    };

    recordVisionUsage({
      calls: 1,
      images: 0,
      tokens: payload.usage?.total_tokens ?? 600,
    });

    const rawContent = payload.choices?.[0]?.message?.content;
    const textContent = Array.isArray(rawContent)
      ? rawContent.map((part) => part.text || '').join('\n')
      : String(rawContent || '');

    const cleaned = textContent
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/g, '')
      .trim();
    const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
    const jsonCandidate = (arrayMatch ? arrayMatch[0] : cleaned).replace(/,\s*([}\]])/g, '$1');

    try {
      const parsed = JSON.parse(jsonCandidate) as unknown;
      if (!Array.isArray(parsed)) continue;
      const batchResults: AIClassificationResult[] = [];
      for (const row of parsed) {
        if (!row || typeof row !== 'object') continue;
        const rec = row as Record<string, unknown>;
        const id = String(rec.id || '').trim();
        const categoryId = String(rec.categoryId || '').trim();
        const keyword = rec.keyword ? String(rec.keyword).trim().slice(0, 14) : undefined;
        const orig = billById.get(id);
        if (!orig) continue;

        const allowed = orig.type === 'expense' ? validExpenseIds : validIncomeIds;
        if (!allowed.has(categoryId)) continue;
        // 跳过依旧归入「其他」的无进展项
        if (categoryId === 'other_expense' || categoryId === 'other_income') continue;

        const itemResult = { id, categoryId, keyword };
        allResults.push(itemResult);
        batchResults.push(itemResult);
      }
      if (batchResults.length > 0) {
        onBatchComplete?.(batchResults);
      }
    } catch {
      // 单批 JSON 格式异常时不中断后续批次
    }
  }

  return allResults;
}

export interface AIBankBillRow {
  date: string;
  time?: string;
  type: TransactionType;
  amount: number;
  merchant?: string;
  summary?: string;
  note?: string;
  isNeutral?: boolean;
  categoryId?: string;
}

const BANK_BILL_AI_SYSTEM_PROMPT = `你是中国各大银行电子对账单/交易流水（招行、工行、建行、农行、中行、交行、邮储、浦发、兴业、中信、光大、民生、平安、广发、微众、网商等）的精准识别专家。

请逐条提取账单页面/文本里的【每一笔真实交易明细】，不要遗漏，也不要把页眉、页脚、表头、合计行、余额列误当成交易金额！

返回严格纯 JSON 对象（不要任何 Markdown 注释或多余文字）：
{
  "bankName": "招商银行" (从表头识别银行名称，认不出填 "银行卡"),
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "time": "HH:mm" (没有时间填 "12:00"),
      "type": "expense" 或 "income",
      "amount": 28.50 (必须为正数，严格取交易发生额，绝不能取余额列！),
      "merchant": "对方户名或商户名（如瑞幸咖啡、中石化、某科技公司，没有留空）",
      "summary": "交易摘要或用途（如快捷支付、代发工资、手机话费充值、跨行转出）",
      "isNeutral": false (如果是以下情况必须设为 true：微信/支付宝/零钱/钱包充值、银行卡提现、跨行/行内转出、汇出、本人互转、朝朝宝/余额宝/理财申赎、信用卡还款；但如果是手机话费充值、加油卡充值、游戏充值、水电燃气/公交卡充值则属于真实消费，必须为 false！),
      "categoryId": "可选：从给定分类 id 中选最匹配的"
    }
  ]
}

注意：
1. 仔细区分支出（-、借、DR、出账、支出列）和收入（+、贷、CR、入账、收入列、工资、退款、分红、结息）。
2. 每行如果有长文字换行，请合并到同一笔交易的 merchant 或 summary 中。
3. 绝不要编造不存在的交易；如果本页没有交易明细（如封面/说明页），返回 {"bankName": "", "transactions": []}。`;

export function parseAIBankBillJson(content: string): {
  bankName: string;
  transactions: AIBankBillRow[];
} {
  const cleaned = content
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  const arrMatch = cleaned.match(/\[[\s\S]*\]/);
  const candidate = (objMatch ? objMatch[0] : arrMatch ? arrMatch[0] : cleaned).replace(
    /,\s*([}\]])/g,
    '$1'
  );

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return { bankName: '', transactions: [] };
  }

  let bankName = '';
  let rawList: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as { bankName?: unknown; transactions?: unknown[] };
    if (typeof obj.bankName === 'string') bankName = obj.bankName.trim();
    if (Array.isArray(obj.transactions)) rawList = obj.transactions;
  }

  const out: AIBankBillRow[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawDate = String(row.date || '').trim();
    const dm = rawDate.match(/(\d{4})[-/.年]?(\d{1,2})[-/.月]?(\d{1,2})/);
    if (!dm) continue;
    const pad = (n: string) => n.padStart(2, '0');
    const date = `${dm[1]}-${pad(dm[2])}-${pad(dm[3])}`;

    const rawTime = String(row.time || '').trim();
    const tm = rawTime.match(/(\d{1,2}):(\d{2})/);
    const time = tm ? `${pad(tm[1])}:${tm[2]}` : '12:00';

    const rawAmt = String(row.amount ?? '').replace(/[¥￥,\s+元]/g, '');
    const amtNum = Number.parseFloat(rawAmt);
    if (!Number.isFinite(amtNum) || amtNum === 0) continue;
    const amount = Math.round(Math.abs(amtNum) * 100) / 100;

    const type: TransactionType =
      row.type === 'income' || String(row.type || '').includes('收') ? 'income' : 'expense';
    const merchant = typeof row.merchant === 'string' ? row.merchant.trim() || undefined : undefined;
    const summary = typeof row.summary === 'string' ? row.summary.trim() || undefined : undefined;
    const note = typeof row.note === 'string' ? row.note.trim() || undefined : undefined;
    const isNeutral = Boolean(row.isNeutral);
    const categoryId =
      typeof row.categoryId === 'string' ? row.categoryId.trim() || undefined : undefined;

    out.push({ date, time, type, amount, merchant, summary, note, isNeutral, categoryId });
  }

  return { bankName, transactions: out };
}

function buildParsedBankResultFromAIRows(
  rows: AIBankBillRow[],
  bankName: string,
  fileName: string,
  encodingLabel: string,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  extraWarnings: string[] = []
): ParsedBillResult {
  const existingFps = new Set<string>();
  for (const tx of existingTransactions) {
    const amt = tx.originalAmount ?? tx.amount;
    existingFps.add(`${tx.date}|${amt.toFixed(2)}|${tx.type}|${tx.merchant || ''}|${tx.product || ''}`);
  }
  const seenBatch = new Set<string>();
  const learningIndex = buildLocalLearningIndex(existingTransactions);
  const validCatIds = new Set(categories.map((c) => c.id));
  const validCatById = new Map(categories.map((c) => [c.id, c]));

  const items: ParsedBillItem[] = [];
  let minDate = '';
  let maxDate = '';
  let proxyPayCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const [y, m, d] = r.date.split('-').map(Number);
    const [hh, mm] = (r.time || '12:00').split(':').map(Number);
    const timestamp = new Date(y, m - 1, d, hh || 12, mm || 0).getTime();

    const combined = `${r.merchant || ''} ${r.summary || ''} ${r.note || ''}`;
    if (/(财付通|微信支付|支付宝|美团支付|抖音支付)/.test(combined)) {
      proxyPayCount++;
    }

    const fp = `${r.date}|${r.amount.toFixed(2)}|${r.type}|${r.merchant || ''}|${r.summary || ''}`;
    const isDuplicate = existingFps.has(fp) || seenBatch.has(fp);
    seenBatch.add(fp);

    const localCat = categorizeTransaction(
      {
        type: r.type,
        amount: r.amount,
        merchant: r.merchant,
        product: r.summary,
        note: r.note,
      },
      customRules,
      categories,
      learningIndex
    );

    const aiCatValid =
      r.categoryId &&
      validCatIds.has(r.categoryId) &&
      validCatById.get(r.categoryId)?.type === r.type
        ? r.categoryId
        : undefined;

    const useAiFallback =
      (localCat.matchReason === 'fallback' || localCat.categoryId === 'other_expense' || localCat.categoryId === 'other_income') &&
      aiCatValid &&
      aiCatValid !== 'other_expense' &&
      aiCatValid !== 'other_income';

    const categoryId = useAiFallback ? aiCatValid! : localCat.categoryId;
    const matchReason = useAiFallback ? ('ai_classified' as const) : localCat.matchReason;
    const confidence = useAiFallback ? ('high' as const) : localCat.confidence;

    const title = (r.merchant || r.summary || '银行流水').slice(0, 32);
    const isNeutral = Boolean(r.isNeutral);
    const selected = !isDuplicate && !isNeutral;

    if (!minDate || r.date < minDate) minDate = r.date;
    if (!maxDate || r.date > maxDate) maxDate = r.date;

    items.push({
      id: `bank_ai_${Date.now()}_${i}`,
      type: r.type,
      amount: r.amount,
      categoryId,
      title,
      merchant: r.merchant,
      product: r.summary,
      note: r.note,
      date: r.date,
      time: r.time || '12:00',
      timestamp: Number.isFinite(timestamp) ? timestamp : Date.now(),
      source: 'bank',
      bankName: bankName || '银行卡',
      paymentMethod: bankName || '银行卡',
      matchReason,
      matchedKeyword: useAiFallback ? 'AI银行识单' : localCat.matchedKeyword,
      confidence,
      selected,
      isDuplicate,
      isNeutral,
      isRefundOrClosed: false,
    });
  }

  items.sort((a, b) => b.timestamp - a.timestamp);
  const validItems = items.filter((it) => !it.isNeutral);
  const warnings = [...extraWarnings];
  if (proxyPayCount > 0) {
    warnings.push(
      `检测到 ${proxyPayCount} 笔含「微信支付/支付宝/财付通」等第三方代扣流水；如果你已导入过微信/支付宝账单，建议取消勾选避免重复计算。`
    );
  }

  return {
    platform: 'bank',
    bankName: bankName || '银行卡',
    fileName,
    encoding: encodingLabel,
    dateRange: minDate && maxDate ? { start: minDate, end: maxDate } : undefined,
    items,
    stats: {
      totalRows: rows.length,
      validCount: validItems.filter((it) => !it.isDuplicate).length,
      expenseCount: validItems.filter((it) => it.type === 'expense' && !it.isDuplicate).length,
      incomeCount: validItems.filter((it) => it.type === 'income' && !it.isDuplicate).length,
      duplicateCount: validItems.filter((it) => it.isDuplicate).length,
      neutralCount: items.filter((it) => it.isNeutral).length,
      refundOrClosedCount: 0,
      refundedOffsetCount: 0,
      autoCategorizedCount: validItems.filter(
        (it) => it.confidence !== 'low' && it.matchReason !== 'fallback'
      ).length,
      needsReviewCount: validItems.filter(
        (it) => it.confidence === 'low' || it.matchReason === 'fallback'
      ).length,
    },
    warnings,
  };
}

/**
 * 使用用户配置的视觉 AI 逐页「看图」识别银行账单（支持 PDF 渲染图 / 银行截图），
 * 通杀任何复杂排版、扫描件、矢量字体错乱 PDF。
 */
export async function extractBankBillFromImagesWithAI(
  images: Array<{ label: string; dataUrl: string }>,
  fileName: string,
  config: VisionAIConfig,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  onProgress?: (msg: string) => void,
  extraWarnings: string[] = []
): Promise<ParsedBillResult> {
  if (!config.apiKey.trim()) {
    throw new Error('请先在「设置 → AI 识别」中填写 API Key（智谱 glm-4v-flash 免费支持看图）');
  }
  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  if (isTextOnlyModel(config)) {
    throw new Error(`当前模型 ${effectiveModel} 不支持看图，请切换到 glm-4v-flash / qwen-vl-plus 等视觉模型`);
  }

  const catHint = categories.map((c) => `${c.id}:${c.name}(${c.type})`).join('、');
  const allRows: AIBankBillRow[] = [];
  let detectedBank = '';
  const seenKey = new Set<string>();

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    onProgress?.(
      `视觉 AI 正在识读第 ${i + 1}/${images.length} 页（${img.label}）· 已提取 ${allRows.length} 笔...`
    );

    const response = await postJsonWithTimeoutAndRetry(
      config.endpoint,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      {
        model: effectiveModel,
        temperature: 0.05,
        messages: [
          { role: 'system', content: BANK_BILL_AI_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `这是银行电子流水账单的第 ${i + 1}/${images.length} 页。可选分类：${catHint}\n请完整提取本页所有交易明细并严格返回纯 JSON：`,
              },
              {
                type: 'image_url',
                image_url: { url: img.dataUrl },
              },
            ],
          },
        ],
      },
      { timeoutMs: 55000, maxRetries: 2 }
    );

    const respText = await response.text();
    if (!response.ok) {
      throw new Error(`视觉 AI 识读失败（${response.status}）：${respText.slice(0, 140)}`);
    }

    const payload = JSON.parse(respText) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    recordVisionUsage({
      calls: 1,
      images: 1,
      tokens: payload.usage?.total_tokens ?? 1200,
    });

    const content = payload.choices?.[0]?.message?.content || '';
    const parsed = parseAIBankBillJson(content);
    if (!detectedBank && parsed.bankName) detectedBank = parsed.bankName;

    for (const r of parsed.transactions) {
      const key = `${r.date}|${r.time}|${r.type}|${r.amount.toFixed(2)}|${r.merchant || ''}|${r.summary || ''}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      allRows.push(r);
    }
  }

  return buildParsedBankResultFromAIRows(
    allRows,
    detectedBank || '银行卡',
    fileName,
    `视觉 AI 识别 (${images.length} 页)`,
    existingTransactions,
    customRules,
    categories,
    extraWarnings
  );
}

/**
 * 使用文本/视觉 AI 直接解析不规则的银行 CSV / Excel 文本内容
 */
export async function extractBankBillFromTextWithAI(
  rawText: string,
  fileName: string,
  config: VisionAIConfig,
  existingTransactions: Transaction[],
  customRules: CategoryRule[],
  categories: Category[],
  onProgress?: (msg: string) => void
): Promise<ParsedBillResult> {
  if (!config.apiKey.trim()) {
    throw new Error('请先在「设置 → AI 识别」中填写 API Key（智谱 glm-4v-flash 免费）');
  }
  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  const catHint = categories.map((c) => `${c.id}:${c.name}(${c.type})`).join('、');

  const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const CHUNK_LINES = 55;
  const totalChunks = Math.max(1, Math.ceil(lines.length / CHUNK_LINES));
  const headerSample = lines.slice(0, Math.min(8, lines.length)).join('\n');

  const allRows: AIBankBillRow[] = [];
  let detectedBank = '';
  const seenKey = new Set<string>();

  for (let c = 0; c < totalChunks; c++) {
    const chunkLines = lines.slice(c * CHUNK_LINES, (c + 1) * CHUNK_LINES);
    const chunkText = c === 0 ? chunkLines.join('\n') : `${headerSample}\n---\n${chunkLines.join('\n')}`;
    onProgress?.(
      totalChunks > 1
        ? `AI 正在解析第 ${c + 1}/${totalChunks} 段银行账单文本...`
        : 'AI 正在智能解析银行账单表格...'
    );

    const response = await postJsonWithTimeoutAndRetry(
      config.endpoint,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      {
        model: effectiveModel,
        temperature: 0.05,
        messages: [
          { role: 'system', content: BANK_BILL_AI_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `以下是银行导出账单的原始文本（第 ${c + 1}/${totalChunks} 段）。可选分类：${catHint}\n\n${chunkText}\n\n请提取全部交易明细并返回纯 JSON：`,
          },
        ],
      },
      { timeoutMs: 45000, maxRetries: 2 }
    );

    const respText = await response.text();
    if (!response.ok) {
      throw new Error(`AI 解析失败（${response.status}）：${respText.slice(0, 140)}`);
    }

    const payload = JSON.parse(respText) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    recordVisionUsage({
      calls: 1,
      tokens: payload.usage?.total_tokens ?? 900,
    });

    const content = payload.choices?.[0]?.message?.content || '';
    const parsed = parseAIBankBillJson(content);
    if (!detectedBank && parsed.bankName) detectedBank = parsed.bankName;

    for (const r of parsed.transactions) {
      const key = `${r.date}|${r.time}|${r.type}|${r.amount.toFixed(2)}|${r.merchant || ''}|${r.summary || ''}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      allRows.push(r);
    }
  }

  return buildParsedBankResultFromAIRows(
    allRows,
    detectedBank || '银行卡',
    fileName,
    `AI 文本识别 (${totalChunks} 段)`,
    existingTransactions,
    customRules,
    categories
  );
}

// ==================== 新增记账：截图直接识图填单 ====================

export interface QuickAddVisionBill {
  type: TransactionType;
  amount: number;
  title: string;
  merchant?: string;
  product?: string;
  date?: string;
  time?: string;
  source: BillSource;
  bankName?: string;
  categoryId: string;
}

const QUICK_ADD_VISION_SYSTEM_PROMPT = `你是中国记账软件「轻账」的支付截图识别助手。用户会上传微信支付/支付宝/银行卡付款凭证、美团外卖/闪购/饿了么/淘宝/拼多多/京东订单详情页或线下消费小票截图。
请精确提取截图中的记账信息，严格仅输出一个纯 JSON 对象（不要任何 Markdown 代码块或多余文字）：
{
  "bills": [
    {
      "type": "expense 或 income（消费/付款填 expense；收款/红包收入/工资/返现填 income）",
      "amount": 11.5,
      "merchant": "商户名或对方名称，可留空",
      "product": "具体商品名或消费内容；同一笔订单多件商品用「+」拼接",
      "date": "YYYY-MM-DD（截图有明确日期则填，若只有月日如 12-27 则补全年份，无日期留空）",
      "time": "HH:mm（截图有则填，无则留空）",
      "source": "wechat | alipay | bank | manual（微信支付填 wechat，支付宝填 alipay，银行卡/云闪付填 bank，外卖订单页/小票或无法判断填 manual）",
      "bankName": "仅当 source 为 bank 且可识别具体银行名（如 招商银行/工商银行）时填写",
      "categoryId": "从用户提供的分类列表中选择最精准的 categoryId"
    }
  ]
}
规则（极其重要）：
1. 【单笔订单详情页严禁拆分】：如果截图是同一笔外卖/闪购/超市/电商订单详情页或购物小票（里面列出多件食物/商品，每件旁边可能写着「实付 ¥2.75」「实付 ¥5.2」，底部有「打包费 / 配送费 / 总优惠 / 实付款 ¥11.5」），这整张图只是一笔消费！必须只输出 1 条 bill：
   - amount 必须严格填最底部的整单总实付金额（如 11.5），绝对不要把每件食物拆成多条，也绝对不要把打包费/配送费单独列成一条！
   - product 把所有商品名用「+」拼接（如「芝士蜂蜜芥末鸡肉元气堡+火腿扒元气堡+山珍五菌卤肉饭」）。
2. amount 必须是正数实付总金额（优先「实付款 / 合计实付 / 实付金额 / 付款金额」，不要取原价或优惠金额）。
3. 若截图明确标注「已退款 / 退款成功 / 交易关闭 / 已取消」，忽略该条不要输出（注意「坏必赔 / 极速退款」不是已退款）。
4. 只有当截图是「多笔独立订单列表」或「账单明细列表」（每行是不同时间/不同商户的独立交易）时，才输出多条 bill。`;

function normalizeQuickAddDate(raw?: string): string | undefined {
  const s = (raw || '').trim();
  if (!s) return undefined;
  const full = s.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (full) {
    const mm = full[2].padStart(2, '0');
    const dd = full[3].padStart(2, '0');
    return `${full[1]}-${mm}-${dd}`;
  }
  const md = s.match(/^(\d{1,2})[-/.月](\d{1,2})日?$/);
  if (md) {
    const yr = new Date().getFullYear();
    return `${yr}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
  }
  return undefined;
}

function normalizeQuickAddSource(raw?: string, hintText = ''): BillSource {
  const s = `${raw || ''} ${hintText}`.toLowerCase();
  if (s.includes('wechat') || s.includes('微信') || s.includes('财付通')) return 'wechat';
  if (s.includes('alipay') || s.includes('支付宝') || s.includes('花呗')) return 'alipay';
  if (s.includes('bank') || s.includes('银行') || s.includes('储蓄卡') || s.includes('信用卡')) {
    return 'bank';
  }
  return 'manual';
}

export function parseQuickAddBillsFromAIContent(
  content: string,
  categories: Category[],
  customRules: CategoryRule[] = [],
  existingTransactions: Transaction[] = []
): QuickAddVisionBill[] {
  const trimmed = (content || '').trim();
  if (!trimmed) return [];

  let jsonText = trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    jsonText = fenced[1].trim();
  } else {
    const startObj = trimmed.indexOf('{');
    const endObj = trimmed.lastIndexOf('}');
    const startArr = trimmed.indexOf('[');
    const endArr = trimmed.lastIndexOf(']');
    if (startObj !== -1 && endObj > startObj && (startArr === -1 || startObj < startArr)) {
      jsonText = trimmed.slice(startObj, endObj + 1);
    } else if (startArr !== -1 && endArr > startArr) {
      jsonText = trimmed.slice(startArr, endArr + 1);
    }
  }

  let rawList: unknown[] = [];
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.bills)) rawList = obj.bills;
      else if (Array.isArray(obj.items)) rawList = obj.items;
      else if (Array.isArray(obj.orders)) rawList = obj.orders;
      else if (typeof obj.amount === 'number' || typeof obj.amount === 'string') rawList = [obj];
    }
  } catch {
    return [];
  }

  const validCatMap = new Map(categories.map((c) => [c.id, c]));
  const learningIndex =
    existingTransactions.length > 0 ? buildLocalLearningIndex(existingTransactions) : undefined;

  const results: QuickAddVisionBill[] = [];
  const feeItems: Array<{ name: string; amount: number; merchant?: string }> = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawAmt =
      typeof rec.amount === 'number'
        ? rec.amount
        : Number.parseFloat(String(rec.amount || '').replace(/[^0-9.-]/g, ''));
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) continue;
    const amount = Math.round(Math.abs(rawAmt) * 100) / 100;

    const statusText = String(rec.status || '');
    if (statusText && REFUNDED_ORDER_STATUS_RE.test(statusText)) continue;

    const type: TransactionType =
      String(rec.type || '').toLowerCase() === 'income' ? 'income' : 'expense';
    const merchant = String(rec.merchant || rec.shop || '').trim() || undefined;
    const product = String(rec.product || rec.title || rec.name || rec.note || '').trim() || undefined;
    if (product && ORDER_FEE_ITEM_RE.test(product)) {
      feeItems.push({ name: product, amount, merchant });
      continue;
    }
    const title =
      merchant && product && !product.includes(merchant)
        ? `${merchant} · ${product}`.slice(0, 48)
        : (product || merchant || (type === 'income' ? '截图收入' : '截图消费')).slice(0, 48);

    const date = normalizeQuickAddDate(String(rec.date || ''));
    const rawTime = String(rec.time || '').trim();
    const timeMatch = rawTime.match(/(\d{1,2}):(\d{2})/);
    const time = timeMatch
      ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`
      : undefined;
    const source = normalizeQuickAddSource(
      String(rec.source || ''),
      `${merchant || ''} ${product || ''} ${String(rec.bankName || '')}`
    );
    const bankName = String(rec.bankName || '').trim() || undefined;

    // 先跑本地规则引擎（尊重用户的自定义规则与历史习惯），本地未命中时采纳 AI 推荐分类
    const localCat = categorizeTransaction(
      { type, amount, merchant, product, note: title },
      customRules,
      categories,
      learningIndex
    );
    const aiCatId = String(rec.categoryId || '').trim();
    const aiCatValid =
      aiCatId && validCatMap.get(aiCatId)?.type === type ? aiCatId : undefined;

    const fallbackId = type === 'income' ? 'other_income' : 'other_expense';
    const finalCatId =
      localCat.categoryId !== fallbackId && localCat.confidence !== 'low'
        ? localCat.categoryId
        : aiCatValid || localCat.categoryId || fallbackId;

    results.push({
      type,
      amount,
      title,
      merchant,
      product,
      date,
      time,
      source,
      bankName,
      categoryId: finalCatId,
    });
  }

  // 兜底合并：防止小模型把同一笔外卖/闪购/小票详情页拆成多件单品 + 打包费/实付款总计
  const expenseBills = results.filter((b) => b.type === 'expense');
  if (expenseBills.length === results.length && results.length > 0) {
    const feeSum = feeItems.reduce((acc, f) => acc + f.amount, 0);
    const distinctMerchants = new Set(
      results.map((b) => normalizeShopKey(b.merchant)).filter(Boolean)
    );
    const commonMerchant =
      results.find((b) => b.merchant)?.merchant || feeItems.find((f) => f.merchant)?.merchant;
    const commonDate = results.find((b) => b.date)?.date;
    const commonTime = results.find((b) => b.time)?.time;

    const buildMergedBill = (
      targetAmount: number,
      itemBills: QuickAddVisionBill[],
      anchor: QuickAddVisionBill
    ): QuickAddVisionBill => {
      const mergedProduct =
        joinUniqueNames(itemBills.map((b) => b.product || b.title), 60) || anchor.product;
      const mergedTitle =
        commonMerchant && mergedProduct && !mergedProduct.includes(commonMerchant)
          ? `${commonMerchant} · ${mergedProduct}`.slice(0, 48)
          : (mergedProduct || commonMerchant || anchor.title).slice(0, 48);
      const localCat = categorizeTransaction(
        {
          type: 'expense',
          amount: targetAmount,
          merchant: commonMerchant,
          product: mergedProduct,
          note: mergedTitle,
        },
        customRules,
        categories,
        learningIndex
      );
      const finalCatId =
        localCat.categoryId !== 'other_expense' && localCat.confidence !== 'low'
          ? localCat.categoryId
          : itemBills[0]?.categoryId || anchor.categoryId;
      return {
        ...anchor,
        amount: Math.round(targetAmount * 100) / 100,
        merchant: commonMerchant,
        product: mergedProduct,
        title: mergedTitle,
        date: anchor.date || commonDate,
        time: anchor.time || commonTime,
        categoryId: finalCatId,
      };
    };

    if (results.length >= 2) {
      let maxIdx = 0;
      for (let i = 1; i < results.length; i++) {
        if (results[i].amount > results[maxIdx].amount) maxIdx = i;
      }
      const maxBill = results[maxIdx];
      const others = results.filter((_, idx) => idx !== maxIdx);
      const othersSum = others.reduce((acc, b) => acc + b.amount, 0);
      const maxLabel = maxBill.product || maxBill.title;
      const isMaxSummaryLike =
        ORDER_SUMMARY_NAME_RE.test(maxLabel) ||
        (Boolean(commonMerchant) &&
          normalizeShopKey(maxLabel) === normalizeShopKey(commonMerchant));
      const singleMerchantScope = distinctMerchants.size <= 1 || isMaxSummaryLike;

      if (singleMerchantScope && (others.length >= 2 || feeItems.length >= 1)) {
        const exactWithFees = Math.abs(othersSum + feeSum - maxBill.amount) <= 0.06;
        const exactWithoutFees = Math.abs(othersSum - maxBill.amount) <= 0.06;
        const summaryPlusSmallFee =
          isMaxSummaryLike &&
          maxBill.amount >= othersSum - 0.05 &&
          maxBill.amount - othersSum <= 15;
        if (exactWithFees || exactWithoutFees || summaryPlusSmallFee) {
          return [buildMergedBill(maxBill.amount, others, maxBill)];
        }
      }
    }

    if (feeItems.length >= 1 && distinctMerchants.size <= 1) {
      const totalAmt = results.reduce((acc, b) => acc + b.amount, 0) + feeSum;
      return [buildMergedBill(totalAmt, results, results[0])];
    }
  }

  return results;
}

export async function extractQuickAddBillsFromImage(
  file: File,
  categories: Category[],
  customRules: CategoryRule[],
  existingTransactions: Transaction[],
  config: VisionAIConfig,
  onProgress?: (msg: string) => void
): Promise<QuickAddVisionBill[]> {
  if (!config.apiKey.trim()) {
    throw new Error('请先在「设置 → AI 识别」中配置免费视觉 AI API Key（如智谱 glm-4v-flash）');
  }
  const effectiveModel = normalizeModelForProvider(config.presetId, config.endpoint, config.model);
  if (isTextOnlyModel(config)) {
    throw new Error(
      `当前模型 ${effectiveModel} 为纯文本模型不支持看图，请在设置中切换到 glm-4v-flash 等视觉模型`
    );
  }

  onProgress?.('正在高清预处理截图...');
  // 记一笔识图强制保留完整单张图，防止手机长屏截图底部的「实付款」总价被切掉
  const slices = await prepareImageSlicesForVision(file, 1280, { forceWhole: true });
  const firstSlice = slices[0];
  if (!firstSlice) {
    throw new Error('未能读取图片内容，请重试');
  }

  const expenseCats = categories
    .filter((c) => c.type === 'expense')
    .map((c) => `${c.id}:${c.name}`)
    .join('、');
  const incomeCats = categories
    .filter((c) => c.type === 'income')
    .map((c) => `${c.id}:${c.name}`)
    .join('、');
  const today = new Date().toISOString().slice(0, 10);

  onProgress?.(`正在用 ${effectiveModel} 识图提取金额与分类...`);

  const response = await postJsonWithTimeoutAndRetry(
    config.endpoint,
    {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    {
      model: effectiveModel,
      temperature: 0.05,
      messages: [
        { role: 'system', content: QUICK_ADD_VISION_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `今天日期是 ${today}。\n支出可选分类：${expenseCats}\n收入可选分类：${incomeCats}\n请提取这张截图中的支付/消费信息并返回纯 JSON：`,
            },
            {
              type: 'image_url',
              image_url: { url: firstSlice.dataUrl },
            },
          ],
        },
      ],
    },
    { timeoutMs: 45000, maxRetries: 1 }
  );

  const respText = await response.text();
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('视觉 AI 鉴权失败（401），请检查「设置 → AI 识别」中的 API Key');
    }
    throw new Error(`识图失败（HTTP ${response.status}）：${respText.slice(0, 120)}`);
  }

  const payload = JSON.parse(respText) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { total_tokens?: number };
  };
  recordVisionUsage({
    calls: 1,
    images: 1,
    tokens: payload.usage?.total_tokens ?? 900,
  });

  const content = payload.choices?.[0]?.message?.content || '';
  return parseQuickAddBillsFromAIContent(content, categories, customRules, existingTransactions);
}
