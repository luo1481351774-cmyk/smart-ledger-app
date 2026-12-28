import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { CategoryIcon } from '../components/CategoryIcon';
import { AVAILABLE_COLORS, AVAILABLE_ICON_NAMES } from '../data/defaultCategories';
import { BUILT_IN_RULES } from '../data/defaultRules';
import { APP_VERSION } from '../data/releaseNotes';
import {
  Category,
  CategoryRule,
  LedgerDataBackup,
  ThemeMode,
  Transaction,
  TransactionType,
} from '../types/ledger';
import { downloadTextFile, exportTransactionsToCsv } from '../utils/format';
import {
  NotificationListenerStatus,
  getNativeAutoStatus,
  openNativeNotificationSettings,
  setNativeAutoCaptureEnabled,
} from '../utils/nativeAutoBridge';
import {
  VISION_AI_PRESETS,
  VisionAIConfig,
  VisionPresetId,
  VisionUsageStats,
  testVisionAIConnection,
} from '../utils/visionOrderExtractor';

interface ManageViewProps {
  transactions: Transaction[];
  categories: Category[];
  customRules: CategoryRule[];
  themeMode: ThemeMode;
  transferRedPacketLimit: number;
  visionConfig: VisionAIConfig;
  visionUsage: VisionUsageStats;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeTransferRedPacketLimit: (limit: number) => void;
  onUpdateVisionConfig: (patch: Partial<VisionAIConfig>) => void;
  onSelectVisionPreset: (presetId: VisionPresetId) => void;
  onRefreshVisionUsage: () => void;
  onResetVisionUsage: () => void;
  onAddRule: (keyword: string, categoryId: string, type: TransactionType) => void;
  onUpdateRule: (id: string, keyword: string, categoryId: string, type: TransactionType) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onRecategorize: (onlyUncategorized: boolean) => number;
  onAIClassifyAllPending: () => Promise<void>;
  aiClassifying?: boolean;
  onAddCategory: (cat: Omit<Category, 'id' | 'isBuiltIn'>) => void;
  onUpdateCategory: (id: string, patch: { name: string; icon: string; color: string }) => void;
  onDeleteCategory: (id: string) => void;
  onExportBackup: () => LedgerDataBackup;
  onRestoreBackup: (backup: LedgerDataBackup) => void;
  onClearAll: () => void;
  lastNativeBackupAt?: string | null;
  onOpenInstallGuide?: () => void;
  onOpenUpdateNotice?: () => void;
  onOpenLegalDisclaimer?: () => void;
  onCheckUpdate?: () => void;
  onSyncPendingAutoNotifications?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ManageView: React.FC<ManageViewProps> = ({
  transactions,
  categories,
  customRules,
  themeMode,
  transferRedPacketLimit,
  visionConfig,
  visionUsage,
  onChangeTheme,
  onChangeTransferRedPacketLimit,
  onUpdateVisionConfig,
  onSelectVisionPreset,
  onRefreshVisionUsage,
  onResetVisionUsage,
  onAddRule,
  onUpdateRule,
  onToggleRule,
  onDeleteRule,
  onRecategorize,
  onAIClassifyAllPending,
  aiClassifying = false,
  onAddCategory,
  onUpdateCategory,
  onDeleteCategory,
  onExportBackup,
  onRestoreBackup,
  onClearAll,
  lastNativeBackupAt,
  onOpenInstallGuide,
  onOpenUpdateNotice,
  onOpenLegalDisclaimer,
  onCheckUpdate,
  onSyncPendingAutoNotifications,
  onNotify,
}) => {
  const restoreInputRef = useRef<HTMLInputElement>(null);

  // 安卓通知栏自动记账状态
  const [autoStatus, setAutoStatus] = useState<NotificationListenerStatus>({
    supported: false,
    granted: false,
    enabled: false,
    pendingCount: 0,
  });

  const refreshAutoStatus = async () => {
    const st = await getNativeAutoStatus();
    setAutoStatus(st);
  };

  useEffect(() => {
    void refreshAutoStatus();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshAutoStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // 设置页分段导航（极简清爽分组，减少长页面滚动）
  const [activeSection, setActiveSection] = useState<'ai' | 'rules' | 'data' | 'about'>('ai');
  const [catListType, setCatListType] = useState<TransactionType>('expense');
  const [showAllCats, setShowAllCats] = useState(false);

  // 新增分类规则状态与规则列表折叠/搜索状态
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [rulesCollapsed, setRulesCollapsed] = useState(false);
  const [showAllCustomRules, setShowAllCustomRules] = useState(false);
  const [ruleSearchQuery, setRuleSearchQuery] = useState('');
  const [ruleType, setRuleType] = useState<TransactionType>('expense');
  const [ruleKeyword, setRuleKeyword] = useState('');
  const [ruleCategoryId, setRuleCategoryId] = useState('food');
  const [showBuiltInRules, setShowBuiltInRules] = useState(false);

  // 编辑现有规则状态
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editRuleKeyword, setEditRuleKeyword] = useState('');
  const [editRuleCategoryId, setEditRuleCategoryId] = useState('food');
  const [editRuleType, setEditRuleType] = useState<TransactionType>('expense');

  // 新增/编辑自定义分类状态
  const [showCatForm, setShowCatForm] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catType, setCatType] = useState<TransactionType>('expense');
  const [catName, setCatName] = useState('');
  const [catIcon, setCatIcon] = useState<string>('Tag');
  const [catColor, setCatColor] = useState<string>(AVAILABLE_COLORS[0]);

  const [confirmClear, setConfirmClear] = useState(false);

  // 视觉 AI 设置状态
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingVision, setTestingVision] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);

  const activeVisionPreset = VISION_AI_PRESETS.find((p) => p.id === visionConfig.presetId);
  const presetModelList = activeVisionPreset?.models || [];
  const isModelInPresetList = presetModelList.some((m) => m.id === visionConfig.model);

  const handleSelectVisionPreset = (presetId: VisionPresetId) => {
    const preset = VISION_AI_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onSelectVisionPreset(preset.id);
    setShowApiKey(false);
    setCustomModelMode(false);
    setTestResult(null);
    const hasOwnKey = Boolean(visionConfig.presetKeys?.[preset.id]?.trim());
    onNotify(
      hasOwnKey
        ? `已切换到 ${preset.name}（已恢复该平台保存的 Key）`
        : `已切换到 ${preset.name}，请填写该平台对应的 API Key`
    );
  };

  const handleTestVision = async () => {
    setTestingVision(true);
    setTestResult(null);
    try {
      const msg = await testVisionAIConnection(visionConfig);
      onRefreshVisionUsage();
      setTestResult({ ok: true, text: `${msg}（当前模型：${visionConfig.model}）` });
      onNotify(msg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '接口测试失败';
      setTestResult({ ok: false, text: errMsg });
      onNotify(errMsg);
    } finally {
      setTestingVision(false);
    }
  };

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const ruleCategories = useMemo(
    () => categories.filter((c) => c.type === ruleType),
    [categories, ruleType]
  );

  const handleSubmitRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleKeyword.trim()) {
      onNotify('请输入商户或商品关键词');
      return;
    }
    onAddRule(ruleKeyword.trim(), ruleCategoryId, ruleType);
    setRuleKeyword('');
    setShowRuleForm(false);
    onNotify('已保存自动分类规则');
  };

  const startEditRule = (rule: CategoryRule) => {
    setEditingRuleId(rule.id);
    setEditRuleKeyword(rule.keyword);
    setEditRuleCategoryId(rule.categoryId);
    setEditRuleType(rule.type);
  };

  const handleSaveEditRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRuleId) return;
    const cleaned = editRuleKeyword.trim();
    if (!cleaned) {
      onNotify('关键词不能为空');
      return;
    }
    onUpdateRule(editingRuleId, cleaned, editRuleCategoryId, editRuleType);
    setEditingRuleId(null);
  };

  const startEditCategory = (cat: Category) => {
    setEditingCatId(cat.id);
    setCatName(cat.name);
    setCatType(cat.type);
    setCatIcon(cat.icon);
    setCatColor(cat.color);
    setShowCatForm(true);
  };

  const handleSubmitCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = catName.trim();
    if (!cleaned) {
      onNotify('请输入分类名称');
      return;
    }
    if (
      categories.some(
        (c) => c.name === cleaned && c.type === catType && c.id !== editingCatId
      )
    ) {
      onNotify('已存在同名分类');
      return;
    }
    if (editingCatId) {
      onUpdateCategory(editingCatId, { name: cleaned, icon: catIcon, color: catColor });
      setEditingCatId(null);
      setCatName('');
      setShowCatForm(false);
      onNotify(`已更新分类「${cleaned}」`);
      return;
    }
    onAddCategory({
      name: cleaned,
      type: catType,
      icon: catIcon,
      color: catColor,
    });
    setCatName('');
    setShowCatForm(false);
    onNotify(`已新增分类「${cleaned}」`);
  };

  const handleExportCsv = () => {
    if (transactions.length === 0) {
      onNotify('暂无可导出的账单数据');
      return;
    }
    const csv = exportTransactionsToCsv(transactions, categories);
    downloadTextFile(
      csv,
      `轻账账单导出_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8'
    );
    onNotify(`已导出 ${transactions.length} 笔账单为 CSV 表格`);
  };

  const handleExportJson = () => {
    const backup = onExportBackup();
    downloadTextFile(
      JSON.stringify(backup, null, 2),
      `轻账完整备份_${new Date().toISOString().slice(0, 10)}.json`,
      'application/json'
    );
    onNotify('已下载完整本地备份文件');
  };

  const handleRestoreFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const text = await files[0].text();
      const parsed = JSON.parse(text) as LedgerDataBackup;
      onRestoreBackup(parsed);
      onNotify(`已成功恢复 ${parsed.transactions.length} 笔账单数据`);
    } catch {
      onNotify('备份文件解析失败，请确认选择的是轻账 JSON 备份文件');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const filteredManageCategories = useMemo(
    () => categories.filter((c) => c.type === catListType),
    [categories, catListType]
  );
  const displayedManageCategories = showAllCats
    ? filteredManageCategories
    : filteredManageCategories.slice(0, 12);

  return (
    <div className="flex flex-col gap-3.5 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">设置</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {activeSection === 'ai'
              ? '视觉 AI 识图与智能分类模型配置'
              : activeSection === 'rules'
              ? '自定义规则、红包阈值与 43 项消费分类'
              : activeSection === 'data'
              ? '外观主题切换与本地多重防丢备份'
              : `轻账 v${APP_VERSION} · 跨端更新、分享与隐私声明`}
          </p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white dark:bg-[#131620] border border-slate-200/70 dark:border-white/[0.07] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          v{APP_VERSION}
        </span>
      </div>

      {/* 顶部分段胶囊切换栏 */}
      <div className="grid grid-cols-4 gap-1 bg-white dark:bg-[#131620] p-1 rounded-2xl border border-slate-200/70 dark:border-white/[0.07] shadow-2xs sticky top-0 z-10">
        {(
          [
            ['ai', 'AI 识别', Boolean(visionConfig.apiKey.trim()) ? 'bg-emerald-500' : 'bg-amber-400'],
            ['rules', '规则分类', null],
            ['data', '数据外观', null],
            ['about', '关于更新', null],
          ] as ['ai' | 'rules' | 'data' | 'about', string, string | null][]
        ).map(([key, label, dotClass]) => {
          const active = activeSection === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveSection(key)}
              className={`h-8 rounded-xl text-[11px] font-semibold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                active
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <span>{label}</span>
              {dotClass && <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />}
            </button>
          );
        })}
      </div>

      {/* 0. 视觉 AI 识别设置 + 安卓通知栏自动记账与系统分享直导 */}
      {activeSection === 'ai' && (
      <>
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-violet-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              视觉 AI 识别设置
            </h3>
          </div>
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
              visionConfig.apiKey.trim()
                ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {visionConfig.apiKey.trim() ? '已配置' : '未填 Key'}
          </span>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          当微信账单出现「拼多多先用后付」等未显示商品的记录时，上传订单截图将使用此处配置的视觉 AI 进行识别。Key 仅存储在你的设备本地。
        </p>

        {/* 一键切换预设 */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            一键切换模型预设
          </div>
          <div className="flex flex-wrap gap-1.5">
            {VISION_AI_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectVisionPreset(p.id)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer transition-colors ${
                  visionConfig.presetId === p.id
                    ? 'bg-violet-600 text-white shadow-2xs'
                    : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/[0.1]'
                }`}
              >
                <span>{p.name}</span>
                <span className="ml-1 opacity-75 text-[10px]">{p.badge}</span>
              </button>
            ))}
          </div>
          {activeVisionPreset?.hint && (
            <div className="text-[11px] text-violet-600/85 dark:text-violet-300/85 bg-violet-500/8 rounded-xl px-2.5 py-1.5">
              {activeVisionPreset.hint}
            </div>
          )}
        </div>

        {/* API Key / 模型 / 接口地址 */}
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              API Key
            </label>
            <div className="relative">
              <input
                type={showApiKey ? 'text' : 'password'}
                value={visionConfig.apiKey}
                onChange={(e) => onUpdateVisionConfig({ apiKey: e.target.value })}
                placeholder="粘贴你的视觉大模型 API Key"
                className="w-full bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] rounded-xl pl-3 pr-9 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-400"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="显示或隐藏 API Key"
              >
                {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                模型选择
              </label>
              {presetModelList.length > 0 && !customModelMode && isModelInPresetList ? (
                <select
                  value={visionConfig.model}
                  onChange={(e) => {
                    if (e.target.value === '__custom__') {
                      setCustomModelMode(true);
                    } else {
                      onUpdateVisionConfig({ model: e.target.value });
                    }
                  }}
                  className="w-full bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-400"
                >
                  {presetModelList.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom__">手动输入其他模型...</option>
                </select>
              ) : (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={visionConfig.model}
                    onChange={(e) => onUpdateVisionConfig({ model: e.target.value })}
                    placeholder="输入模型 ID"
                    className="w-full min-w-0 bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-400"
                  />
                  {presetModelList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomModelMode(false);
                        if (!isModelInPresetList && presetModelList[0]) {
                          onUpdateVisionConfig({ model: presetModelList[0].id });
                        }
                      }}
                      className="text-[10px] text-violet-600 dark:text-violet-400 shrink-0 px-1 cursor-pointer"
                    >
                      列表
                    </button>
                  )}
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                接口地址 (Endpoint)
              </label>
              <input
                type="text"
                value={visionConfig.endpoint}
                onChange={(e) => onUpdateVisionConfig({ endpoint: e.target.value })}
                placeholder="https://.../chat/completions"
                className="w-full bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-violet-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              disabled={testingVision}
              onClick={handleTestVision}
              className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {testingVision ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-violet-500" />
              )}
              <span>{testingVision ? '测试中...' : '测试接口连接'}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onNotify(
                  visionConfig.apiKey.trim()
                    ? `已保存视觉 AI 配置（${visionConfig.model}）`
                    : '配置已自动保存，填写 API Key 后即可启用视觉 AI 识图'
                )
              }
              className="h-9 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>保存配置</span>
            </button>
          </div>

          {testResult && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] leading-relaxed break-all ${
                testResult.ok
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                  : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/20'
              }`}
            >
              {testResult.text}
            </div>
          )}

          {/* 本地无法识别时自动授权调用 AI 开关 */}
          <div className="rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                本地无法识别时，自动授权调用 AI
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed mt-0.5">
                {visionConfig.autoClassifyUnknown
                  ? '已授权：导账遇到本地词库与机器学习无法识别的记录时，自动调用当前 AI 归类'
                  : '未开启（默认）：导账遇到本地无法识别的记录时，先弹窗征得你的授权再调用 AI'}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(visionConfig.autoClassifyUnknown)}
              onClick={() => {
                const next = !visionConfig.autoClassifyUnknown;
                onUpdateVisionConfig({ autoClassifyUnknown: next });
                onNotify(
                  next
                    ? '已开启自动授权：本地无法识别时将自动调用 AI 归类'
                    : '已关闭自动授权：本地无法识别时将先弹窗询问你'
                );
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                visionConfig.autoClassifyUnknown
                  ? 'bg-violet-600'
                  : 'bg-slate-300 dark:bg-white/[0.15]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                  visionConfig.autoClassifyUnknown ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* 本地调用与额度统计 */}
        <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/60 dark:border-white/[0.06] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              本地调用统计（{visionUsage.monthKey}）
            </span>
            <div className="flex items-center gap-2">
              {activeVisionPreset?.billingUrl && (
                <a
                  href={activeVisionPreset.billingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                >
                  <span>查官方额度</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {visionUsage.totalCalls > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onResetVisionUsage();
                    onNotify('已清零本地视觉 AI 调用统计');
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  title="清零统计"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>清零</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-white dark:bg-[#131620] px-2.5 py-2 border border-slate-200/50 dark:border-white/[0.05]">
              <div className="text-[10px] text-slate-400">本月识图</div>
              <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {visionUsage.monthImages} 张
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#131620] px-2.5 py-2 border border-slate-200/50 dark:border-white/[0.05]">
              <div className="text-[10px] text-slate-400">累计调用</div>
              <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {visionUsage.totalCalls} 次
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#131620] px-2.5 py-2 border border-slate-200/50 dark:border-white/[0.05]">
              <div className="text-[10px] text-slate-400">累计 Tokens</div>
              <div className="text-sm font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {visionUsage.totalTokens >= 10000
                  ? `${(visionUsage.totalTokens / 10000).toFixed(1)}万`
                  : visionUsage.totalTokens.toLocaleString('zh-CN')}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 0.5 懒人自动化：安卓通知栏纯本地自动记账 + 系统分享直导 */}
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BellRing className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              自动记账与分享直导
            </h3>
          </div>
          {autoStatus.supported ? (
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                autoStatus.granted && autoStatus.enabled
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-100 dark:bg-white/[0.08] text-slate-500 dark:text-slate-400'
              }`}
            >
              {autoStatus.granted && autoStatus.enabled
                ? '监听运行中'
                : autoStatus.granted
                ? '已授权·未开启'
                : '未授权通知'}
            </span>
          ) : (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-400">
              安卓 APK 专属监听
            </span>
          )}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          <strong>100% 纯本地解析不上传云端</strong>：在安卓手机授权通知使用权后，收到微信/支付宝/银行卡支付或动账短信通知时自动提取金额、商户、分类及银行卡最新余额；同时已注册系统 <strong>「分享到轻账」</strong>，微信/邮箱里的 PDF/CSV/Excel 账单或付款截图可直接分享打开。
        </p>

        {autoStatus.supported ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  开启通知栏自动记账
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  自动忽略验证码与广告，仅捕获微信/支付宝/银行动账通知
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoStatus.enabled}
                onClick={() => {
                  const next = !autoStatus.enabled;
                  void setNativeAutoCaptureEnabled(next).then((res) => {
                    setAutoStatus((prev) => ({ ...prev, ...res }));
                    if (next && !res.granted) {
                      onNotify('已开启开关，请点击下方按钮授予系统「通知使用权」');
                    } else {
                      onNotify(next ? '已开启通知栏纯本地自动记账' : '已暂停通知栏自动记账');
                    }
                  });
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  autoStatus.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                    autoStatus.enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  void openNativeNotificationSettings().catch((err) =>
                    onNotify(err instanceof Error ? err.message : '无法打开系统设置')
                  );
                }}
                className="h-9 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-[11px] font-semibold cursor-pointer"
              >
                {autoStatus.granted ? '管理通知使用权' : '去授权通知使用权'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    await onSyncPendingAutoNotifications?.();
                    await refreshAutoStatus();
                  })();
                }}
                className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>同步待入账 ({autoStatus.pendingCount})</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06] px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            当前为网页/iPhone 端：安卓手机安装 APK 后可一键开启「通知栏静默自动记账」与「分享 PDF/截图到轻账」；iPhone 用户可使用记一笔右上角 <strong>「识图填单」</strong> 截屏秒记。
          </div>
        )}
      </div>
      </>
      )}

      {/* 1. 自动分类规则引擎 */}
      {activeSection === 'rules' && (
      <>
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setRulesCollapsed((v) => !v)}
            className="flex items-center gap-1.5 text-left cursor-pointer group"
            title={rulesCollapsed ? '点击展开规则列表' : '点击折叠规则列表'}
          >
            <Sparkles className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              我的自动分类规则
            </h3>
            <span className="text-[11px] text-slate-400">({customRules.length})</span>
            {customRules.length > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-slate-400 group-hover:text-indigo-500">
                {rulesCollapsed ? (
                  <>
                    <span>展开</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    <span>折叠</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowRuleForm((v) => !v);
              setRulesCollapsed(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-[11px] font-semibold cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新增规则</span>
          </button>
        </div>

        {/* 红包收入与个人转账视为红包档位设置 */}
        <div className="rounded-2xl bg-rose-500/[0.06] dark:bg-rose-500/[0.1] border border-rose-500/15 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              个人转账收入自动视为「红包」
            </span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300">
              智能识别
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            微信红包、节日/生日祝福、亲友长辈转账及 520 / 666 / 888 / 1314 等吉利金额不限额度自动归为红包；普通个人转账按以下上限自动归入红包（AA平摊/还钱/押金/公司打款会自动排除）：
          </p>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                [0, '仅祝福/吉利数'],
                [200, '≤ ¥200'],
                [1000, '≤ ¥1000 (推荐)'],
                [5000, '≤ ¥5000'],
                [9999999, '全部个人转账'],
              ] as [number, string][]
            ).map(([val, label]) => {
              const active = transferRedPacketLimit === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => onChangeTransferRedPacketLimit(val)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-rose-600 text-white'
                      : 'bg-white dark:bg-[#131620] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-white/[0.08]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 新增规则表单 */}
        {showRuleForm && (
          <form
            onSubmit={handleSubmitRule}
            className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] p-3 space-y-2.5 border border-slate-200/70 dark:border-white/[0.06]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                添加自定义关键词规则
              </span>
              <div className="inline-flex bg-white dark:bg-white/[0.07] p-0.5 rounded-lg">
                {(['expense', 'income'] as TransactionType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setRuleType(t);
                      const first = categories.find((c) => c.type === t);
                      if (first) setRuleCategoryId(first.id);
                    }}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-md cursor-pointer ${
                      ruleType === t
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                        : 'text-slate-500'
                    }`}
                  >
                    {t === 'expense' ? '支出' : '收入'}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={ruleKeyword}
              onChange={(e) => setRuleKeyword(e.target.value)}
              placeholder="输入关键词，多个可用 | 分隔（如：山姆|麦德龙）"
              className="w-full bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 shrink-0">自动归入</span>
              <select
                value={ruleCategoryId}
                onChange={(e) => setRuleCategoryId(e.target.value)}
                className="flex-1 bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
              >
                {ruleCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
              >
                保存
              </button>
            </div>
          </form>
        )}

        {/* 自定义规则列表（支持整体折叠 + 默认精简展示 5 条 + 关键词搜索） */}
        {customRules.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.03] px-3 py-3 text-xs text-slate-400 leading-relaxed">
            暂无自定义规则。导入账单或修改分类时勾选「记住规则」，或点击上方「新增规则」添加你常去的店名关键词（最高优先级生效）。
          </div>
        ) : rulesCollapsed ? (
          <button
            type="button"
            onClick={() => setRulesCollapsed(false)}
            className="w-full rounded-2xl bg-slate-50 dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.06] px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between cursor-pointer transition-colors"
          >
            <span>
              已折叠 {customRules.length} 条自定义规则（已启用{' '}
              {customRules.filter((r) => r.enabled).length} 条）
            </span>
            <span className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 font-semibold">
              展开查看
              <ChevronDown className="w-3.5 h-3.5" />
            </span>
          </button>
        ) : (
          <div className="space-y-2">
            {customRules.length > 5 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={ruleSearchQuery}
                  onChange={(e) => setRuleSearchQuery(e.target.value)}
                  placeholder={`在 ${customRules.length} 条规则中搜索关键词或分类...`}
                  className="w-full bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07] rounded-xl pl-8 pr-7 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-400"
                />
                {ruleSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setRuleSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label="清空搜索"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            {(() => {
              const q = ruleSearchQuery.trim().toLowerCase();
              const filtered = q
                ? customRules.filter((r) => {
                    const catName = categoryMap.get(r.categoryId)?.name || '';
                    return (
                      r.keyword.toLowerCase().includes(q) ||
                      catName.toLowerCase().includes(q)
                    );
                  })
                : customRules;
              const isShowingAll = showAllCustomRules || Boolean(q) || Boolean(editingRuleId);
              const displayed = isShowingAll ? filtered : filtered.slice(0, 5);
              const hiddenCount = filtered.length - displayed.length;

              if (filtered.length === 0) {
                return (
                  <div className="rounded-xl bg-slate-50 dark:bg-white/[0.03] px-3 py-2.5 text-xs text-slate-400 text-center">
                    没有找到包含「{ruleSearchQuery}」的规则
                  </div>
                );
              }

              return (
                <>
                  <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {displayed.map((rule) => {
                      const cat = categoryMap.get(rule.categoryId);
                      const isEditing = editingRuleId === rule.id;
                      const editCats = categories.filter((c) => c.type === editRuleType);

                      if (isEditing) {
                        return (
                          <form
                            key={rule.id}
                            onSubmit={handleSaveEditRule}
                            className="py-2.5 my-1 rounded-2xl bg-slate-50 dark:bg-white/[0.04] px-3 space-y-2 border border-indigo-500/25"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                                编辑分类规则
                              </span>
                              <div className="inline-flex bg-white dark:bg-white/[0.07] p-0.5 rounded-lg">
                                {(['expense', 'income'] as TransactionType[]).map((t) => (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => {
                                      setEditRuleType(t);
                                      const first = categories.find((c) => c.type === t);
                                      if (first) setEditRuleCategoryId(first.id);
                                    }}
                                    className={`px-2 py-0.5 text-[10px] font-medium rounded-md cursor-pointer ${
                                      editRuleType === t
                                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {t === 'expense' ? '支出' : '收入'}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <input
                              type="text"
                              value={editRuleKeyword}
                              onChange={(e) => setEditRuleKeyword(e.target.value)}
                              placeholder="关键词，多个可用 | 分隔"
                              className="w-full bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
                            />

                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-slate-500 shrink-0">归入</span>
                              <select
                                value={editRuleCategoryId}
                                onChange={(e) => setEditRuleCategoryId(e.target.value)}
                                className="flex-1 bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                              >
                                {editCats.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => setEditingRuleId(null)}
                                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 text-[11px] font-medium cursor-pointer"
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                保存
                              </button>
                            </div>
                          </form>
                        );
                      }

                      return (
                        <div key={rule.id} className="py-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onToggleRule(rule.id)}
                              className={`w-8 h-4.5 rounded-full transition-colors relative shrink-0 cursor-pointer ${
                                rule.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                              aria-label={rule.enabled ? '停用规则' : '启用规则'}
                            >
                              <span
                                className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                                  rule.enabled ? 'left-4' : 'left-0.5'
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditRule(rule)}
                              className="min-w-0 text-left flex-1 cursor-pointer group"
                              title="点击编辑此规则"
                            >
                              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                                {rule.keyword}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                归入{' '}
                                <span
                                  style={{ color: cat?.color || '#64748B' }}
                                  className="font-semibold"
                                >
                                  {cat?.name || '其他'}
                                </span>
                                <span className="ml-1.5 opacity-0 group-hover:opacity-100 transition-opacity text-indigo-500">
                                  点击修改
                                </span>
                              </div>
                            </button>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => startEditRule(rule)}
                              className="p-1.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                              aria-label="编辑规则"
                              title="编辑规则"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteRule(rule.id)}
                              className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                              aria-label="删除规则"
                              title="删除规则"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {!q && filtered.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCustomRules((v) => !v)}
                      className="w-full py-2 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.07] text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      {showAllCustomRules ? (
                        <>
                          <span>收起规则列表</span>
                          <ChevronUp className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <>
                          <span>展开剩余 {hiddenCount} 条规则（共 {filtered.length} 条）</span>
                          <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* 一键重新归类按钮 */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              const count = onRecategorize(true);
              onNotify(
                count > 0
                  ? `已按最新规则重新归类 ${count} 笔待确认账单`
                  : '当前没有可重新归类的待确认账单'
              );
            }}
            className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>重算待确认账单</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const count = onRecategorize(false);
              onNotify(
                count > 0
                  ? `已重新匹配并更新 ${count} 笔已导入账单`
                  : '所有已导入账单均已是最新分类'
              );
            }}
            className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>全量重算已导入</span>
          </button>
        </div>

        <button
          type="button"
          disabled={aiClassifying}
          onClick={() => void onAIClassifyAllPending()}
          className="w-full h-9 rounded-xl bg-indigo-500/12 hover:bg-indigo-500/18 disabled:opacity-60 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {aiClassifying ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>{aiClassifying ? 'AI 正在深度语义识别...' : 'AI 深度学习一键归类全部待确认账单'}</span>
        </button>

        {/* 内置词库透明查看 */}
        <div className="pt-1 border-t border-slate-100 dark:border-white/[0.05]">
          <button
            type="button"
            onClick={() => setShowBuiltInRules((v) => !v)}
            className="w-full flex items-center justify-between py-1 text-xs font-medium text-slate-500 dark:text-slate-400 cursor-pointer"
          >
            <span>查看内置智能识别词库（{BUILT_IN_RULES.length} 组规则）</span>
            {showBuiltInRules ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showBuiltInRules && (
            <div className="mt-2 space-y-2 max-h-56 overflow-y-auto no-scrollbar">
              {BUILT_IN_RULES.map((r) => {
                const cat = categoryMap.get(r.categoryId);
                return (
                  <div
                    key={r.id}
                    className="rounded-xl bg-slate-50 dark:bg-white/[0.03] p-2.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {r.label}
                      </span>
                      <span
                        className="px-1.5 py-0.5 rounded-md font-semibold text-[10px]"
                        style={{
                          backgroundColor: `${cat?.color || '#64748B'}18`,
                          color: cat?.color || '#64748B',
                        }}
                      >
                        {cat?.name || r.categoryId}
                      </span>
                    </div>
                    <div className="text-slate-400 leading-relaxed">
                      {r.keywords.slice(0, 12).join('、')}
                      {r.keywords.length > 12 ? ` 等 ${r.keywords.length} 个词` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. 消费分类管理 */}
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">消费分类管理</h3>
          <button
            type="button"
            onClick={() => {
              if (showCatForm && editingCatId) {
                setEditingCatId(null);
                setCatName('');
                setShowCatForm(false);
              } else {
                setEditingCatId(null);
                setCatName('');
                setShowCatForm((v) => !v);
              }
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>自定义分类</span>
          </button>
        </div>

        {showCatForm && (
          <form
            onSubmit={handleSubmitCategory}
            className="rounded-2xl bg-slate-50 dark:bg-white/[0.04] p-3 space-y-2.5 border border-slate-200/70 dark:border-white/[0.06]"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                maxLength={8}
                placeholder="分类名称（如：咖啡、运动、盲盒）"
                className="flex-1 bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none"
              />
              <select
                value={catType}
                disabled={Boolean(editingCatId)}
                onChange={(e) => setCatType(e.target.value as TransactionType)}
                className="bg-white dark:bg-[#131620] border border-slate-200/80 dark:border-white/[0.08] rounded-xl px-2 py-1.5 text-xs text-slate-900 dark:text-white disabled:opacity-50"
              >
                <option value="expense">支出</option>
                <option value="income">收入</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {AVAILABLE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setCatColor(color)}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                    catColor === color ? 'scale-115 ring-2 ring-offset-2 ring-slate-400 dark:ring-offset-[#131620]' : ''
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5 max-h-24 overflow-y-auto no-scrollbar">
              {AVAILABLE_ICON_NAMES.map((iconName) => (
                <button
                  key={iconName}
                  type="button"
                  onClick={() => setCatIcon(iconName)}
                  className="flex items-center justify-center cursor-pointer"
                >
                  <CategoryIcon
                    icon={iconName}
                    color={catColor}
                    size="sm"
                    active={catIcon === iconName}
                  />
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {editingCatId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCatId(null);
                    setCatName('');
                    setShowCatForm(false);
                  }}
                  className="px-4 h-9 rounded-xl bg-white dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  取消
                </button>
              )}
              <button
                type="submit"
                className="flex-1 h-9 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {editingCatId ? '保存修改' : '添加分类'}
              </button>
            </div>
          </form>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex bg-slate-100 dark:bg-white/[0.06] p-0.5 rounded-xl">
            {(['expense', 'income'] as TransactionType[]).map((t) => {
              const count = categories.filter((c) => c.type === t).length;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setCatListType(t);
                    setShowAllCats(false);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    catListType === t
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {t === 'expense' ? `支出 (${count})` : `收入 (${count})`}
                </button>
              );
            })}
          </div>
          {filteredManageCategories.length > 12 && (
            <button
              type="button"
              onClick={() => setShowAllCats((v) => !v)}
              className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 cursor-pointer"
            >
              {showAllCats ? '收起' : `展开全部 (${filteredManageCategories.length})`}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {displayedManageCategories.map((cat) => (
            <div
              key={cat.id}
              className="inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/60 dark:border-white/[0.06]"
            >
              <CategoryIcon icon={cat.icon} color={cat.color} size="xs" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {cat.name}
              </span>
              {!cat.isBuiltIn && (
                <div className="inline-flex items-center gap-0.5 ml-0.5">
                  <button
                    type="button"
                    onClick={() => startEditCategory(cat)}
                    className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                    aria-label={`编辑分类 ${cat.name}`}
                    title={`编辑分类 ${cat.name}`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCategory(cat.id)}
                    className="text-slate-400 hover:text-red-500 cursor-pointer"
                    aria-label={`删除分类 ${cat.name}`}
                    title={`删除分类 ${cat.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      </>
      )}

      {/* 3. 外观主题 */}
      {activeSection === 'data' && (
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">外观主题</h3>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['light', '浅色模式', Sun],
              ['dark', '深色模式', Moon],
              ['system', '跟随系统', Monitor],
            ] as [ThemeMode, string, React.ComponentType<{ className?: string }>][]
          ).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeTheme(mode)}
              className={`h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                themeMode === mode
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      )}

      {/* 3.5 分享给朋友 & 苹果 iPhone 桌面安装指引 */}
      {activeSection === 'about' && onOpenInstallGuide && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                苹果 iPhone 桌面安装 & 分享好友
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                生成扫码海报、Safari 箭头引导装到桌面，每位用户数据本地独立隔离
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenInstallGuide}
            className="px-3 h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>查看指引</span>
          </button>
        </div>
      )}

      {/* 4. 本地数据导出与备份 */}
      {activeSection === 'data' && (
      <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">数据备份与导出</h3>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            更新自动保留记录
          </span>
        </div>

        <div className="rounded-2xl bg-emerald-500/[0.07] dark:bg-emerald-500/[0.11] border border-emerald-500/15 px-3 py-2.5 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <div className="font-semibold text-slate-800 dark:text-slate-100">
              多重防丢保护：后续覆盖更新 APK 自动保留全部账单、规则与 AI 配置
            </div>
            <div className="mt-0.5 text-slate-500 dark:text-slate-400">
              安卓版每次修改会自动同步备份至应用安全区与手机「文档/SmartLedger/」目录，误卸载重装也可一键恢复。
              {lastNativeBackupAt && (
                <span className="ml-1 text-emerald-600 dark:text-emerald-400 font-medium">
                  （最近自动备份：{new Date(lastNativeBackupAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}）
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
            <span>导出 CSV 表格</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-blue-500" />
            <span>备份 JSON</span>
          </button>
        </div>

        <input
          ref={restoreInputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={(e) => handleRestoreFile(e.target.files)}
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="h-10 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-indigo-500" />
            <span>从备份恢复</span>
          </button>

          {confirmClear ? (
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setConfirmClear(false);
                onNotify('已清空全部账单记录');
              }}
              className="h-10 rounded-xl bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>再次点击确认清空</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>清空账单</span>
            </button>
          )}
        </div>
      </div>
      )}

      {/* 5. 版本号与更新通告 */}
      {activeSection === 'about' && onOpenUpdateNotice && (
        <div className="bg-white dark:bg-[#131620] rounded-[24px] p-4 border border-slate-200/70 dark:border-white/[0.07] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">轻账版本与更新通告</h3>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 tabular-nums">
                v{APP_VERSION}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            安卓版与苹果桌面端均支持自动检测新版本：有更新时弹窗一键升级，原有账单与 AI 配置全保留。
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenUpdateNotice}
              className="h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200/70 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
            >
              查看更新通告
            </button>
            {onCheckUpdate && (
              <button
                type="button"
                onClick={onCheckUpdate}
                className="h-9 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>检查新版本</span>
              </button>
            )}
          </div>
          {onOpenLegalDisclaimer && (
            <button
              type="button"
              onClick={onOpenLegalDisclaimer}
              className="w-full h-9 rounded-xl bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/70 dark:border-white/[0.06] text-slate-600 dark:text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>查看隐私保护与免责声明</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
