export type VisionPresetId =
  | 'zhipu'
  | 'qwen'
  | 'deepseek'
  | 'siliconflow'
  | 'openai'
  | 'custom';

export interface VisionModelOption {
  id: string;
  label: string;
}

export interface VisionAIConfig {
  presetId: VisionPresetId;
  endpoint: string;
  model: string;
  apiKey: string;
  /** 本地规则与机器学习无法识别时，是否已授权自动调用 AI 进行深度语义归类（默认 false，需用户明确授权） */
  autoClassifyUnknown?: boolean;
  /** 按厂商独立存储 API Key，切换不同 AI 时自动隔离，绝不串用其他厂商的 Key */
  presetKeys?: Partial<Record<VisionPresetId, string>>;
  /** 按厂商记忆各自选中的模型 */
  presetModels?: Partial<Record<VisionPresetId, string>>;
  /** 按厂商记忆各自接口地址（尤其自定义接口切走再切回不丢失） */
  presetEndpoints?: Partial<Record<VisionPresetId, string>>;
}

export interface VisionPreset {
  id: VisionPresetId;
  name: string;
  badge: string;
  endpoint: string;
  model: string;
  models: VisionModelOption[];
  hint: string;
  billingUrl?: string;
}

export interface VisionUsageStats {
  totalCalls: number;
  totalImages: number;
  totalTokens: number;
  monthKey: string;
  monthCalls: number;
  monthImages: number;
  monthTokens: number;
  lastUsedAt?: string;
}

export const VISION_AI_PRESETS: VisionPreset[] = [
  {
    id: 'zhipu',
    name: '智谱 GLM',
    badge: '多模态/免费',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-4v-flash',
    models: [
      { id: 'glm-4v-flash', label: 'glm-4v-flash（免费稳定推荐）' },
      { id: 'glm-4.6v-flash', label: 'glm-4.6v-flash（新版轻量免费）' },
      { id: 'glm-5.3-flash', label: 'glm-5.3-flash（最新原生多模态）' },
      { id: 'glm-5.4', label: 'glm-5.4（最新旗舰多模态）' },
    ],
    hint: '智谱官方 API 严格区分大小写（须全小写），默认 glm-4v-flash 免费且稳定，也可切换 glm-4.6v-flash / glm-5.3-flash',
    billingUrl: 'https://www.bigmodel.cn/',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: 'V4.1 原生视觉',
    endpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash',
    models: [
      { id: 'deepseek-flash', label: 'deepseek-flash（V4.1-Flash · 原生视觉）' },
      { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro（纯文本推理旗舰）' },
      { id: 'deepseek-chat', label: 'deepseek-chat（兼容旧称）' },
    ],
    hint: '官方 API ID deepseek-flash 对应 DeepSeek-V4.1-Flash，现已原生支持图片直传识别，无需本地 OCR 中转！',
    billingUrl: 'https://platform.deepseek.com/usage',
  },
  {
    id: 'qwen',
    name: '通义千问',
    badge: '中文极准',
    endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen3-vl-plus',
    models: [
      { id: 'qwen3-vl-plus', label: 'qwen3-vl-plus（Qwen3 视觉推荐）' },
      { id: 'qwen3.8-flash', label: 'qwen3.8-flash（轻量原生多模态）' },
      { id: 'qwen3.7-plus', label: 'qwen3.7-plus（主力原生多模态）' },
      { id: 'qwen4-max', label: 'qwen4-max（最新旗舰）' },
      { id: 'qwen-vl-plus', label: 'qwen-vl-plus（经典兼容）' },
    ],
    hint: '已同步阿里云百炼最新 Qwen3-VL / Qwen3.8 / Qwen4 模型 ID，中文订单识别极准',
    billingUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    badge: '聚合高速',
    endpoint: 'https://api.siliconflow.cn/v1/chat/completions',
    model: 'Qwen/Qwen2.5-VL-72B-Instruct',
    models: [
      { id: 'zai-org/GLM-5.3-Flash', label: 'GLM-5.3-Flash（最新多模态）' },
      { id: 'Qwen/Qwen2.5-VL-72B-Instruct', label: 'Qwen2.5-VL-72B（视觉）' },
      { id: 'Qwen/Qwen2.5-VL-32B-Instruct', label: 'Qwen2.5-VL-32B（均衡）' },
      { id: 'Qwen/Qwen2.5-VL-7B-Instruct', label: 'Qwen2.5-VL-7B（轻量）' },
    ],
    hint: '国内高速聚合平台，支持 GLM-5.3-Flash / Qwen2.5-VL 等多模态模型',
    billingUrl: 'https://cloud.siliconflow.cn/',
  },
  {
    id: 'openai',
    name: 'OpenAI / 兼容',
    badge: '通用',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    models: [
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini（高性价比）' },
      { id: 'gpt-4o', label: 'gpt-4o（高精度）' },
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
    ],
    hint: '支持 OpenAI 及任意兼容 /v1/chat/completions 的中转服务',
    billingUrl: 'https://platform.openai.com/usage',
  },
  {
    id: 'custom',
    name: '自定义接口',
    badge: '自由配置',
    endpoint: '',
    model: '',
    models: [],
    hint: '填写任意 OpenAI 视觉接口完整 URL 与模型名',
  },
];

const VISION_CONFIG_KEY = 'smart_ledger_vision_ai_config_v1';
const VISION_USAGE_KEY = 'smart_ledger_vision_usage_v1';

function getCurrentMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function createEmptyVisionUsage(): VisionUsageStats {
  return {
    totalCalls: 0,
    totalImages: 0,
    totalTokens: 0,
    monthKey: getCurrentMonthKey(),
    monthCalls: 0,
    monthImages: 0,
    monthTokens: 0,
  };
}

export function loadVisionUsageStats(): VisionUsageStats {
  const currentMonth = getCurrentMonthKey();
  try {
    const raw = localStorage.getItem(VISION_USAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as VisionUsageStats;
      if (parsed.monthKey !== currentMonth) {
        return {
          ...parsed,
          monthKey: currentMonth,
          monthCalls: 0,
          monthImages: 0,
          monthTokens: 0,
        };
      }
      return parsed;
    }
  } catch {
    // ignore
  }
  return createEmptyVisionUsage();
}

export function saveVisionUsageStats(stats: VisionUsageStats): void {
  try {
    localStorage.setItem(VISION_USAGE_KEY, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function recordVisionUsage(delta: { calls?: number; images?: number; tokens?: number }): VisionUsageStats {
  const prev = loadVisionUsageStats();
  const calls = delta.calls ?? 1;
  const images = delta.images ?? 0;
  const tokens = Math.max(0, Math.round(delta.tokens ?? 0));

  const next: VisionUsageStats = {
    totalCalls: prev.totalCalls + calls,
    totalImages: prev.totalImages + images,
    totalTokens: prev.totalTokens + tokens,
    monthKey: getCurrentMonthKey(),
    monthCalls: prev.monthCalls + calls,
    monthImages: prev.monthImages + images,
    monthTokens: prev.monthTokens + tokens,
    lastUsedAt: new Date().toISOString(),
  };
  saveVisionUsageStats(next);
  return next;
}

export function resetVisionUsageStats(): VisionUsageStats {
  const empty = createEmptyVisionUsage();
  saveVisionUsageStats(empty);
  return empty;
}

export function normalizeModelForProvider(
  presetId: VisionPresetId,
  endpoint: string,
  model: string
): string {
  const trimmed = model.trim();
  // 智谱官方开放平台 API 严格区分大小写，标准模型编码全部为小写（传入大写如 GLM-5.3-Flash 会触发 404）
  if (
    (presetId === 'zhipu' || endpoint.toLowerCase().includes('open.bigmodel.cn')) &&
    /^glm-/i.test(trimmed)
  ) {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

export function loadVisionAIConfig(): VisionAIConfig {
  try {
    const raw = localStorage.getItem(VISION_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as VisionAIConfig;
      const presetKeys: Partial<Record<VisionPresetId, string>> = {
        ...(parsed.presetKeys || {}),
      };
      const presetModels: Partial<Record<VisionPresetId, string>> = {
        ...(parsed.presetModels || {}),
      };
      // 兼容旧版本：如果之前只存了全局 apiKey，自动归属到当前厂商下
      if (parsed.apiKey && !presetKeys[parsed.presetId]) {
        presetKeys[parsed.presetId] = parsed.apiKey;
      }
      // 自动迁移旧版 APK 里保存的大写智谱模型 ID（如 GLM-5.3-Flash -> glm-5.3-flash）
      if (presetModels.zhipu && /^glm-/i.test(presetModels.zhipu)) {
        presetModels.zhipu = presetModels.zhipu.toLowerCase();
      }
      const normalizedModel = normalizeModelForProvider(
        parsed.presetId,
        parsed.endpoint || '',
        parsed.model || ''
      );
      return {
        ...parsed,
        model: normalizedModel,
        apiKey: presetKeys[parsed.presetId] ?? parsed.apiKey ?? '',
        autoClassifyUnknown: Boolean(parsed.autoClassifyUnknown),
        presetKeys,
        presetModels,
      };
    }
  } catch {
    // ignore
  }
  return {
    presetId: 'zhipu',
    endpoint: VISION_AI_PRESETS[0].endpoint,
    model: VISION_AI_PRESETS[0].model,
    apiKey: '',
    autoClassifyUnknown: false,
    presetKeys: {},
    presetModels: {},
  };
}

/**
 * 切换不同 AI 厂商预设：只保留各自独立的 Key（未配置过的新厂商自动清空 API Key，绝不带入其他厂商的 Key）
 */
export function switchVisionPreset(
  current: VisionAIConfig,
  nextPresetId: VisionPresetId
): VisionAIConfig {
  const preset = VISION_AI_PRESETS.find((p) => p.id === nextPresetId);
  const presetKeys: Partial<Record<VisionPresetId, string>> = {
    ...(current.presetKeys || {}),
    [current.presetId]: current.apiKey,
  };
  const presetModels: Partial<Record<VisionPresetId, string>> = {
    ...(current.presetModels || {}),
    [current.presetId]: current.model,
  };
  const presetEndpoints: Partial<Record<VisionPresetId, string>> = {
    ...(current.presetEndpoints || {}),
    [current.presetId]: current.endpoint,
  };

  return {
    presetId: nextPresetId,
    endpoint:
      nextPresetId === 'custom'
        ? presetEndpoints.custom || ''
        : preset?.endpoint || presetEndpoints[nextPresetId] || '',
    model: presetModels[nextPresetId] || (preset ? preset.model : ''),
    apiKey: presetKeys[nextPresetId] ?? '',
    autoClassifyUnknown: Boolean(current.autoClassifyUnknown),
    presetKeys,
    presetModels,
    presetEndpoints,
  };
}

export function saveVisionAIConfig(config: VisionAIConfig): void {
  try {
    localStorage.setItem(VISION_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}
