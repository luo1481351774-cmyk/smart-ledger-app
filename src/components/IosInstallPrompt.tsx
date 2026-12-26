import React, { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronUp,
  Compass,
  Copy,
  Download,
  PlusSquare,
  QrCode,
  Share,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';

const DISMISS_KEY = 'smart_ledger_ios_install_dismissed_v1';

interface IosInstallPromptProps {
  /** 从设置页主动点开安装与分享指南时强制展示弹窗 */
  forceOpen?: boolean;
  onCloseForce?: () => void;
  onNotify?: (msg: string) => void;
}

function detectEnvironment() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isNative: false, isStandalone: false, isIOS: false, isWeChat: false };
  }
  const isNative = Capacitor.isNativePlatform();
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isWeChat = /MicroMessenger/i.test(ua);
  const isStandalone =
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone) ||
    window.matchMedia('(display-mode: standalone)').matches;

  return { isNative, isStandalone, isIOS, isWeChat };
}

/** 只有部署到公网 https 地址后才生成分享海报，本地/内网地址对朋友无意义 */
function getShareUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const { protocol, hostname, origin } = window.location;
  if (protocol !== 'https:') return null;
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname.startsWith('192.168.') ||
    hostname.startsWith('10.') ||
    hostname.startsWith('172.')
  ) {
    return null;
  }
  return `${origin}/`;
}

const GUIDE_STEPS = [
  { short: '点 Safari 底部中间的「分享」图标（方框 + 向上箭头）' },
  { short: '向上滑分享菜单，点「添加到主屏幕」' },
  { short: '点右上角「添加」，桌面出现「轻账」App' },
];

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  const nativeRoundRect = (
    ctx as unknown as { roundRect?: (x: number, y: number, w: number, h: number, radii: number) => void }
  ).roundRect;
  if (typeof nativeRoundRect === 'function') {
    nativeRoundRect.call(ctx, x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

async function buildSharePoster(url: string): Promise<string> {
  const QRCode = await import('qrcode');
  const qrDataUrl = await QRCode.toDataURL(url, {
    width: 640,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });

  const [qrImg, iconImg] = await Promise.all([
    loadImage(qrDataUrl),
    loadImage('/apple-touch-icon.png').catch(() => null),
  ]);

  const W = 720;
  const H = 1120;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unsupported');

  const fontFamily = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1220');
  bg.addColorStop(0.5, '#111b32');
  bg.addColorStop(1, '#0a2e26');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.15, H * 0.06, 0, W * 0.15, H * 0.06, 380);
  glow.addColorStop(0, 'rgba(52, 211, 153, 0.28)');
  glow.addColorStop(1, 'rgba(52, 211, 153, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.9, H * 0.92, 0, W * 0.9, H * 0.92, 440);
  glow2.addColorStop(0, 'rgba(99, 102, 241, 0.26)');
  glow2.addColorStop(1, 'rgba(99, 102, 241, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';

  if (iconImg) {
    const size = 108;
    const iconX = (W - size) / 2;
    const iconY = 72;
    roundRectPath(ctx, iconX, iconY, size, size, 26);
    ctx.save();
    ctx.clip();
    ctx.drawImage(iconImg, iconX, iconY, size, size);
    ctx.restore();
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 62px ${fontFamily}`;
  ctx.fillText('轻账', W / 2, 254);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
  ctx.font = `400 26px ${fontFamily}`;
  ctx.fillText('微信 / 支付宝账单 · 智能分类记账', W / 2, 302);

  const qrSize = 396;
  const pad = 24;
  const cardW = qrSize + pad * 2;
  const cardX = (W - cardW) / 2;
  const cardY = 344;
  ctx.fillStyle = '#ffffff';
  roundRectPath(ctx, cardX, cardY, cardW, cardW, 36);
  ctx.fill();
  ctx.drawImage(qrImg, cardX + pad, cardY + pad, qrSize, qrSize);

  const textTop = cardY + cardW;
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 32px ${fontFamily}`;
  ctx.fillText('iPhone 相机扫码，直接用 Safari 打开', W / 2, textTop + 86);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.font = `400 25px ${fontFamily}`;
  ctx.fillText('① 点「分享」  ② 点「添加到主屏幕」  ③ 点「添加」', W / 2, textTop + 134);
  ctx.fillText('桌面即刻出现全屏独立 App，永久不过期', W / 2, textTop + 176);

  const pillText = '数据 100% 存本机 · 不收集不上传';
  ctx.font = `600 22px ${fontFamily}`;
  const pillW = ctx.measureText(pillText).width + 56;
  const pillH = 56;
  const pillX = (W - pillW) / 2;
  const pillY = H - 120;
  ctx.fillStyle = 'rgba(52, 211, 153, 0.16)';
  roundRectPath(ctx, pillX, pillY, pillW, pillH, 28);
  ctx.fill();
  ctx.fillStyle = '#6ee7b7';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, W / 2, pillY + pillH / 2 + 1);
  ctx.textBaseline = 'alphabetic';

  return canvas.toDataURL('image/png');
}

export const IosInstallPrompt: React.FC<IosInstallPromptProps> = ({
  forceOpen = false,
  onCloseForce,
  onNotify,
}) => {
  const env = useMemo(() => detectEnvironment(), []);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [copied, setCopied] = useState(false);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [posterLoading, setPosterLoading] = useState(false);
  const [guideStep, setGuideStep] = useState<number | null>(null);

  useEffect(() => {
    if (forceOpen) {
      setShowGuideModal(true);
    }
  }, [forceOpen]);

  // 箭头引导自动推进：第 1 步 → 第 2 步 → 第 3 步（之后停留，等用户点完成/关闭）
  useEffect(() => {
    if (guideStep === null || guideStep >= GUIDE_STEPS.length - 1) return;
    const timer = window.setTimeout(() => {
      setGuideStep((step) => (step === null ? null : Math.min(step + 1, GUIDE_STEPS.length - 1)));
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [guideStep]);

  const shouldShowFloatingBanner =
    !env.isNative && !env.isStandalone && (env.isIOS || env.isWeChat) && !dismissed;
  const canArrowGuide = env.isIOS && !env.isWeChat && !env.isNative && !env.isStandalone;

  const closeModal = () => {
    setShowGuideModal(false);
    setPosterUrl(null);
    onCloseForce?.();
  };

  const dismissBanner = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  const handleCopyLink = async () => {
    try {
      const url = window.location.href;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      onNotify?.('已复制分享链接，可直接发给微信好友');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.('请直接复制浏览器地址栏链接分享给好友');
    }
  };

  const handleGeneratePoster = async () => {
    const shareUrl = getShareUrl();
    if (!shareUrl) {
      onNotify?.('请先部署到 https 公网地址后再生成海报（当前是本地预览地址）');
      return;
    }
    setPosterLoading(true);
    try {
      const dataUrl = await buildSharePoster(shareUrl);
      setPosterUrl(dataUrl);
    } catch {
      onNotify?.('海报生成失败，请改用「复制分享链接」');
    } finally {
      setPosterLoading(false);
    }
  };

  const startArrowGuide = () => {
    setShowGuideModal(false);
    setPosterUrl(null);
    onCloseForce?.();
    setGuideStep(0);
  };

  return (
    <>
      {/* 苹果 Safari / 微信内置浏览器顶部或底部轻量安装提示条 */}
      {shouldShowFloatingBanner && !showGuideModal && guideStep === null && (
        <div className="mx-4 mt-3 mb-0.5 rounded-2xl bg-slate-900 dark:bg-indigo-600 text-white px-3.5 py-2.5 shadow-lg flex items-center justify-between gap-2.5 animate-fade-in">
          <button
            type="button"
            onClick={() => setShowGuideModal(true)}
            className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                {env.isWeChat
                  ? '在浏览器打开即可安装到手机桌面'
                  : '将「轻账」安装到苹果桌面独立运行'}
              </div>
              <div className="text-[11px] text-white/80 truncate">
                {env.isWeChat
                  ? '点右上角 ··· 选择 Safari 打开，享全屏 App 体验'
                  : '全屏无地址栏 · 永久不过期 · 数据100%存本机'}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowGuideModal(true)}
              className="px-2.5 h-7 rounded-xl bg-white text-slate-900 text-[11px] font-bold cursor-pointer"
            >
              安装教程
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="关闭安装提示"
              className="w-6 h-6 rounded-full flex items-center justify-center text-white/70 hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 图文步骤弹窗（苹果 Safari / 微信打开 / 分享给好友通用） */}
      {showGuideModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 animate-fade-in">
          <div className="w-full max-w-[400px] bg-white dark:bg-[#161925] rounded-[28px] p-5 border border-slate-200/80 dark:border-white/[0.1] shadow-2xl space-y-4 animate-sheet-up">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <img
                  src="/apple-touch-icon.png"
                  alt="轻账"
                  className="w-11 h-11 rounded-2xl shadow-sm border border-slate-200/50 dark:border-white/10"
                />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    苹果 iPhone 安装「轻账」到桌面
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    无需越狱 · 永不掉签 · 全屏原生体验
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {env.isWeChat && (
              <div className="rounded-2xl bg-amber-500/12 border border-amber-500/25 p-3 flex items-start gap-2.5">
                <Compass className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>当前在微信内打开：</strong>请先点击右上角{' '}
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 font-bold">···</span> ，选择{' '}
                  <strong>「在默认浏览器 (Safari) 中打开」</strong>，再按下面两步添加到桌面。
                </div>
              </div>
            )}

            <div className="space-y-2.5">
              <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3 flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Share className="w-4 h-4" />
                </div>
                <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <span className="font-bold text-slate-900 dark:text-white">第 1 步：</span>
                  用苹果自带 <strong>Safari</strong> 打开本页，点击屏幕底部中间的{' '}
                  <strong>「分享」</strong> 图标（方框带向上箭头）。
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3 flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <PlusSquare className="w-4 h-4" />
                </div>
                <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <span className="font-bold text-slate-900 dark:text-white">第 2 步：</span>
                  向上滑动分享菜单，点击 <strong>「添加到主屏幕」</strong> → 再点右上角{' '}
                  <strong>「添加」</strong> 即可在桌面生成独立 App！
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-2xl bg-emerald-500/[0.07] dark:bg-emerald-500/[0.12] px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>
                隐私隔离：每位用户的账单、分类规则与 AI Key 均 <strong>100% 独立保存在各自手机本地</strong>，分享者与其他人完全无法看到你的任何账单数据。
              </span>
            </div>

            {!env.isNative && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="h-10 rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? '已复制链接' : '复制分享链接'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleGeneratePoster()}
                  disabled={posterLoading}
                  className="h-10 rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{posterLoading ? '生成中…' : '生成分享海报'}</span>
                </button>
              </div>
            )}

            {canArrowGuide && (
              <button
                type="button"
                onClick={startArrowGuide}
                className="w-full h-11 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowDown className="w-4 h-4 text-emerald-400 dark:text-emerald-600 animate-guide-down" />
                <span>跟着箭头操作，3 步装到桌面</span>
              </button>
            )}

            <button
              type="button"
              onClick={closeModal}
              className={`w-full h-10 rounded-xl text-xs font-semibold cursor-pointer ${
                canArrowGuide
                  ? 'bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                  : 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
              }`}
            >
              我知道了
            </button>
          </div>
        </div>
      )}

      {/* 分享海报弹窗 */}
      {posterUrl && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4 animate-fade-in"
          onClick={() => setPosterUrl(null)}
        >
          <div className="w-full max-w-[320px] space-y-3" onClick={(e) => e.stopPropagation()}>
            <img
              src={posterUrl}
              alt="轻账苹果安装海报"
              className="w-full rounded-2xl shadow-2xl border border-white/10"
            />
            <p className="text-center text-[11px] text-white/80 leading-relaxed">
              手机上长按图片可保存或转发微信；电脑上点「保存图片」
            </p>
            <div className="grid grid-cols-2 gap-2">
              <a
                href={posterUrl}
                download="轻账-苹果安装海报.png"
                className="h-10 rounded-xl bg-white text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>保存图片</span>
              </a>
              <button
                type="button"
                onClick={() => setPosterUrl(null)}
                className="h-10 rounded-xl bg-white/15 text-white text-xs font-semibold cursor-pointer"
              >
                返回
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 苹果 Safari 箭头动画引导浮层（不拦截页面点击，Safari 工具栏仍可正常操作） */}
      {guideStep !== null && (
        <div className="fixed inset-0 z-[70] pointer-events-none overflow-hidden">
          <div className="pointer-events-auto absolute top-[11%] left-1/2 -translate-x-1/2 w-[88%] max-w-[344px] rounded-2xl bg-slate-900/95 text-white shadow-2xl p-4 space-y-2.5 animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-emerald-300 tracking-wide">
                苹果桌面安装 · 跟着箭头做
              </span>
              <button
                type="button"
                onClick={() => setGuideStep(null)}
                aria-label="退出引导"
                className="w-6 h-6 rounded-full flex items-center justify-center text-white/60 hover:bg-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {GUIDE_STEPS.map((item, index) => {
                const active = index === guideStep;
                const done = index < guideStep;
                return (
                  <div
                    key={index}
                    className={`flex items-start gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                      active ? 'bg-white/12 text-white' : done ? 'text-emerald-300/90' : 'text-white/45'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                        active
                          ? 'bg-emerald-400 text-slate-950'
                          : done
                            ? 'bg-emerald-400/25 text-emerald-300'
                            : 'bg-white/10 text-white/60'
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className={`text-xs leading-relaxed ${active ? 'font-semibold' : ''}`}>
                      {item.short}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {GUIDE_STEPS.map((_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 rounded-full transition-all ${
                      i === guideStep ? 'w-5 bg-emerald-400' : 'w-1.5 bg-white/25'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {guideStep > 0 && (
                  <button
                    type="button"
                    onClick={() => setGuideStep((s) => (s === null ? null : Math.max(0, s - 1)))}
                    className="px-3 h-7 rounded-lg bg-white/12 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    上一步
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    guideStep >= GUIDE_STEPS.length - 1
                      ? setGuideStep(null)
                      : setGuideStep((s) => (s === null ? null : s + 1))
                  }
                  className="px-3 h-7 rounded-lg bg-white text-slate-900 text-[11px] font-bold cursor-pointer"
                >
                  {guideStep >= GUIDE_STEPS.length - 1 ? '完成' : '下一步'}
                </button>
              </div>
            </div>
          </div>

          {guideStep === 0 && (
            <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex flex-col items-center">
              <div className="px-3 py-1.5 rounded-full bg-white text-slate-900 text-xs font-bold shadow-lg whitespace-nowrap">
                点底部中间的「分享」图标
              </div>
              <ArrowDown
                className="w-14 h-14 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] animate-guide-down"
                strokeWidth={3}
              />
            </div>
          )}

          {guideStep === 1 && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
              <div className="px-3 py-1.5 rounded-full bg-white text-slate-900 text-xs font-bold shadow-lg whitespace-nowrap">
                在分享菜单里向上滑动
              </div>
              <ChevronUp
                className="w-10 h-10 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] animate-guide-swipe"
                strokeWidth={3}
              />
            </div>
          )}

          {guideStep === 2 && (
            <div className="absolute top-2 right-3 flex items-center gap-1">
              <div className="px-3 py-1.5 rounded-full bg-white text-slate-900 text-xs font-bold shadow-lg whitespace-nowrap">
                点这里「添加」
              </div>
              <ArrowUpRight
                className="w-12 h-12 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)] animate-guide-corner"
                strokeWidth={3}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
};
