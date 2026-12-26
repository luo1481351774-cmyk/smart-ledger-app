import React from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';

export const LEGAL_ACCEPTED_KEY = 'smart_ledger_legal_accepted_v1';

export function hasAcceptedLegalDisclaimer(): boolean {
  try {
    return localStorage.getItem(LEGAL_ACCEPTED_KEY) === '1';
  } catch {
    return true;
  }
}

export function markLegalDisclaimerAccepted(): void {
  try {
    localStorage.setItem(LEGAL_ACCEPTED_KEY, '1');
  } catch {
    // ignore
  }
}

interface LegalDisclaimerModalProps {
  open: boolean;
  /** 是否为首次启动强确认模式（需要点「同意并开始使用」，否则为设置页查看模式可点 × 关闭） */
  requireConsent?: boolean;
  onAccept: () => void;
  onClose?: () => void;
}

const LEGAL_SECTIONS: Array<{ title: string; body: string }> = [
  {
    title: '1. 隐私保护声明（零数据收集）',
    body: '本应用无需注册账号，不收集姓名、手机号、设备识别码或任何个人隐私。所有账单、分类规则、预算及 AI API Key 均 100% 保存在你自己的设备本地，不上传开发者服务器；相册与文件权限仅在你主动选择导入时使用，绝不后台读取。',
  },
  {
    title: '2. 本地数据与自行备份免责',
    body: '因采用纯本地存储架构，本应用不提供云端存储与数据找回服务。因清理浏览器缓存、使用无痕模式、卸载应用、刷机或设备损坏导致的数据丢失，开发者不承担赔偿责任；请定期使用「设置 → 备份 JSON / 导出 CSV」自行留底。',
  },
  {
    title: '3. 第三方 AI 接口声明',
    body: 'AI 深度分类与订单截图/录屏识图均为可选功能，需由你自行申请并填写第三方平台（智谱、DeepSeek、通义千问、硅基流动、OpenAI 等）的 API Key 并主动授权调用。接口产生的费用、额度、服务稳定性、识别偏差及数据合规由对应第三方服务商负责；网页端边缘代理仅做无状态转发，不记录、不存储任何 Key 或账单内容。',
  },
  {
    title: '4. 记账与统计准确性免责',
    body: '自动分类、红包/转账识别、退款冲抵及 AI 识图结果仅供参考，可能存在一定误差，不构成财务审计、税务申报、报销或法律凭证，请以微信支付、支付宝及银行官方原始记录为准。',
  },
  {
    title: '5. 非官方关联与按现状提供声明',
    body: '「轻账」为独立个人记账工具，与微信、支付宝、拼多多、淘宝、京东等平台无任何官方隶属、授权或合作关系，仅用于解析你本人合法导出的个人对账文件。本工具按「现状」免费供个人学习、使用与分享，禁止用于违法违规用途，开发者不对使用过程中的间接损失承担法律责任。',
  },
];

export const LegalDisclaimerModal: React.FC<LegalDisclaimerModalProps> = ({
  open,
  requireConsent = false,
  onAccept,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 animate-fade-in">
      <div className="w-full max-w-[400px] max-h-[88dvh] bg-white dark:bg-[#161925] rounded-[28px] border border-slate-200/80 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden animate-sheet-up">
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-2 px-5 pt-5 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                隐私保护与免责声明
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                本地优先 · 账单 100% 仅存你自己的设备
              </p>
            </div>
          </div>
          {!requireConsent && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭声明"
              className="w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 条款正文 */}
        <div className="px-5 py-3.5 overflow-y-auto no-scrollbar space-y-3">
          {LEGAL_SECTIONS.map((sec) => (
            <div
              key={sec.title}
              className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] p-3 space-y-1"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>{sec.title}</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {sec.body}
              </p>
            </div>
          ))}
        </div>

        {/* 底部按钮 */}
        <div className="px-5 pt-3 pb-4 border-t border-slate-100 dark:border-white/[0.06] bg-white dark:bg-[#161925]">
          {requireConsent ? (
            <button
              type="button"
              onClick={onAccept}
              className="w-full h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer active:scale-[0.99] transition-transform"
            >
              我已阅读并同意开始使用
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose || onAccept}
              className="w-full h-10 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer"
            >
              我知道了
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
