import {
  BUILT_IN_RULES,
  COLOR_MODIFIER_PATTERN,
  PLATFORM_CATEGORY_MAP,
  SHOP_SUFFIX_PATTERNS,
} from '../data/defaultRules';
import {
  Category,
  CategoryMatchReason,
  CategoryRule,
  MatchConfidence,
  Transaction,
  TransactionType,
} from '../types/ledger';
import { loadTransferRedPacketLimit } from './storage';

export interface CategorizeInput {
  type: TransactionType;
  amount?: number;
  title?: string;
  merchant?: string;
  product?: string;
  note?: string;
  rawCategory?: string;
  /** 可选覆盖「个人转账视为红包」的金额上限（默认读取本地设置，初始为 1000 元） */
  transferRedPacketMax?: number;
}

export interface CategorizeOutput {
  categoryId: string;
  matchReason: CategoryMatchReason;
  matchedKeyword?: string;
  confidence: MatchConfidence;
}

export interface LocalLearningIndex {
  merchantVotes: Map<string, Map<string, number>>;
  /** 基于字符二元组 (Chinese Bigram) 的本地轻量朴素贝叶斯机器学习索引 */
  bigramCounts: Map<string, Map<string, number>>;
  categoryTotals: Map<string, number>;
}

/**
 * 提取中文 2-gram 与英文词元，供纯本地机器学习分类器做语义相似度打分
 */
function extractTextTokens(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[\d\s\-_/·.,，。!！?？()（）[\]【】¥￥:+*]+/g, ' ')
    .trim();
  if (!cleaned) return [];

  const tokens: string[] = [];
  // 提取连续中文串的 2-gram（如「纯棉抗菌男袜」-> 纯棉、棉抗、抗菌、菌男、男袜）
  const zhRuns = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  for (const run of zhRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      tokens.push(run.slice(i, i + 2));
    }
  }
  // 提取英文单词
  const enWords = cleaned.match(/[a-z]{3,}/g) || [];
  tokens.push(...enWords);
  return tokens;
}

// 预编译内置词库先验 N-Gram 语料，零耗时缓存，支撑纯本地机器学习推断
let cachedBuiltInBigrams: {
  expense: { bigramCounts: Map<string, Map<string, number>>; categoryTotals: Map<string, number> };
  income: { bigramCounts: Map<string, Map<string, number>>; categoryTotals: Map<string, number> };
} | null = null;

function getBuiltInBigramPriors() {
  if (cachedBuiltInBigrams) return cachedBuiltInBigrams;
  const makeBucket = () => ({
    bigramCounts: new Map<string, Map<string, number>>(),
    categoryTotals: new Map<string, number>(),
  });
  const expense = makeBucket();
  const income = makeBucket();

  for (const rule of BUILT_IN_RULES) {
    if (rule.priority < 50) continue; // 不让泛平台兜底词污染语义模型
    const bucket = rule.type === 'expense' ? expense : income;
    for (const kw of rule.keywords) {
      const tokens = extractTextTokens(kw);
      for (const tk of tokens) {
        let catMap = bucket.bigramCounts.get(tk);
        if (!catMap) {
          catMap = new Map<string, number>();
          bucket.bigramCounts.set(tk, catMap);
        }
        catMap.set(rule.categoryId, (catMap.get(rule.categoryId) || 0) + 1);
        bucket.categoryTotals.set(
          rule.categoryId,
          (bucket.categoryTotals.get(rule.categoryId) || 0) + 1
        );
      }
    }
  }

  cachedBuiltInBigrams = { expense, income };
  return cachedBuiltInBigrams;
}

/**
 * 本地机器学习推断：基于内置中文 N-Gram 先验 + 用户历史账单增量训练的朴素贝叶斯打分
 */
function inferCategoryByLocalML(
  input: CategorizeInput,
  isValidCategory: (id: string) => boolean,
  learningIndex?: LocalLearningIndex
): { categoryId: string; matchedToken: string; margin: number } | null {
  const rawText = `${input.product || ''} ${input.merchant || ''} ${input.note || ''}`;
  const cleaned = stripColorModifiersForFood(rawText);
  const tokens = Array.from(new Set(extractTextTokens(cleaned)));
  if (tokens.length < 2) return null;

  const priors = getBuiltInBigramPriors()[input.type];
  const candidateCats = new Set<string>();
  const scores = new Map<string, number>();
  const bestTokenByCat = new Map<string, { token: string; weight: number }>();

  for (const tk of tokens) {
    const priorMap = priors.bigramCounts.get(tk);
    const userMap = learningIndex?.bigramCounts.get(`${input.type}:${tk}`);
    if (!priorMap && !userMap) continue;

    // 计算该 bigram 的区分度（IDF 风格：只出现在 1-2 个分类的词区分度最高）
    const activeCats = new Set<string>();
    if (priorMap) priorMap.forEach((_v, c) => activeCats.add(c));
    if (userMap) userMap.forEach((_v, c) => activeCats.add(c));
    const specificity = 1 / Math.max(1, activeCats.size);

    for (const catId of activeCats) {
      if (!isValidCategory(catId)) continue;
      candidateCats.add(catId);
      const pCount = priorMap?.get(catId) || 0;
      const uCount = userMap?.get(catId) || 0;
      // 用户历史确认样本权重显著高于通用先验，实现个性化学习
      const w = (Math.log1p(pCount) + Math.log1p(uCount) * 2.4) * specificity;
      scores.set(catId, (scores.get(catId) || 0) + w);

      const prevBest = bestTokenByCat.get(catId);
      if (!prevBest || w > prevBest.weight) {
        bestTokenByCat.set(catId, { token: tk, weight: w });
      }
    }
  }

  if (candidateCats.size === 0) return null;
  const ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]);
  const [topCat, topScore] = ranked[0];
  const secondScore = ranked[1]?.[1] ?? 0;

  // 需达到足够置信阈值且明显领先第二名，避免瞎猜
  if (topScore >= 1.15 && topScore >= secondScore * 1.35) {
    return {
      categoryId: topCat,
      matchedToken: bestTokenByCat.get(topCat)?.token || '',
      margin: topScore - secondScore,
    };
  }
  return null;
}

export function splitRuleKeywords(raw: string): string[] {
  return raw
    .split(/[|,，;；\n]+/)
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length > 0);
}

/**
 * 判断某笔账单是否命中自定义规则关键词（综合检索标题、商户、商品说明、备注与原生分类）
 */
export function matchTransactionByRuleKeyword(
  tx: Pick<Transaction, 'title' | 'merchant' | 'product' | 'note' | 'rawCategory'>,
  rawKeyword: string
): string | null {
  const keywords = splitRuleKeywords(rawKeyword);
  if (keywords.length === 0) return null;
  const haystack = `${tx.title || ''} ${tx.merchant || ''} ${tx.product || ''} ${tx.note || ''} ${tx.rawCategory || ''}`.toLowerCase();
  for (const kw of keywords) {
    if (haystack.includes(kw)) return kw;
  }
  return null;
}

function normalizeMerchantKey(raw?: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[(（][^()（）]{0,20}[)）]/g, '')
    .replace(/\d{5,}/g, '')
    .replace(/[\s\-_/·.,，。]/g, '')
    .trim();
}

const ECOMMERCE_GENERIC_MERCHANTS = [
  '拼多多',
  '上海寻梦',
  '淘宝',
  '天猫',
  '京东',
  '抖音电商',
  '抖音小店',
  '快手小店',
  '小红书',
];

const MISSING_PRODUCT_PATTERNS = [
  /^$/,
  /^[/\-—无暂无]+$/,
  /^[A-Za-z0-9_\-\s]{6,}$/, // 纯数字或订单编号，如 261224-88291031
  /^(拼多多|淘宝|天猫|京东|抖音).{0,6}(订单|商品|购物|消费|商户|先用后付|自动扣款|免密)/i,
  /(先用后付|免密支付|自动扣款|合并支付|商户消费|扫码付款|收款方)/i,
];

const GENERIC_PLATFORM_CATEGORIES = new Set([
  '',
  '/',
  '-',
  '其他',
  '其它',
  '商户消费',
  '扫二维码付款',
  '二维码收款',
  '群收款',
  '购物',
  '消费',
]);

/**
 * 判断一笔账单是否属于「泛电商但缺少真实商品明细」（典型场景：微信里的拼多多先用后付扣款）
 */
export function isMissingProductDetail(input: Pick<CategorizeInput, 'merchant' | 'product'>): boolean {
  const merchant = (input.merchant || '').trim();
  const product = (input.product || '').trim();
  const isEcommerce = ECOMMERCE_GENERIC_MERCHANTS.some((m) => merchant.includes(m));
  const mentionsBnpl = /先用后付|上海寻梦/.test(`${merchant} ${product}`);
  if (!isEcommerce && !mentionsBnpl) return false;

  return MISSING_PRODUCT_PATTERNS.some((re) => re.test(product));
}

/**
 * 从用户历史上已确认/手动修改过的账单中构建纯本地商户记忆 + 中文 N-Gram 机器学习索引
 */
export function buildLocalLearningIndex(history: Transaction[]): LocalLearningIndex {
  const merchantVotes = new Map<string, Map<string, number>>();
  const bigramCounts = new Map<string, Map<string, number>>();
  const categoryTotals = new Map<string, number>();

  for (const tx of history) {
    if (
      tx.isRefunded ||
      tx.categoryId === 'other_expense' ||
      tx.categoryId === 'other_income' ||
      tx.matchReason === 'fallback' ||
      tx.matchReason === 'missing_detail'
    ) {
      continue;
    }

    const weight = tx.matchReason === 'manual' ? 3 : 1;

    // 1. 独立商户精准记忆
    const rawMerchant = tx.merchant || '';
    if (rawMerchant && !ECOMMERCE_GENERIC_MERCHANTS.some((m) => rawMerchant.includes(m))) {
      const key = `${tx.type}:${normalizeMerchantKey(rawMerchant)}`;
      if (key.length > tx.type.length + 2) {
        let votes = merchantVotes.get(key);
        if (!votes) {
          votes = new Map<string, number>();
          merchantVotes.set(key, votes);
        }
        votes.set(tx.categoryId, (votes.get(tx.categoryId) || 0) + weight);
      }
    }

    // 2. 中文商品/商户 N-Gram 机器学习特征增量学习
    const sampleText = `${tx.product || ''} ${
      ECOMMERCE_GENERIC_MERCHANTS.some((m) => rawMerchant.includes(m)) ? '' : rawMerchant
    } ${tx.note || ''}`;
    for (const tk of extractTextTokens(sampleText)) {
      const bKey = `${tx.type}:${tk}`;
      let catMap = bigramCounts.get(bKey);
      if (!catMap) {
        catMap = new Map<string, number>();
        bigramCounts.set(bKey, catMap);
      }
      catMap.set(tx.categoryId, (catMap.get(tx.categoryId) || 0) + weight);
      categoryTotals.set(tx.categoryId, (categoryTotals.get(tx.categoryId) || 0) + weight);
    }
  }
  return { merchantVotes, bigramCounts, categoryTotals };
}

function findKeywordMatches(text: string, keywords: string[]): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const kw of keywords) {
    const normalized = kw.trim().toLowerCase();
    if (normalized && lower.includes(normalized)) {
      hits.push(kw);
    }
  }
  return hits;
}

/**
 * 去掉「奶茶色」「咖啡色」「牛油果绿」等颜色词后再参与饮食词匹配，防止服饰/美妆标题被误伤
 */
function stripColorModifiersForFood(text: string): string {
  return text.replace(COLOR_MODIFIER_PATTERN, '');
}

// ==================== 红包收入 & 个人转账视为红包多维识别引擎 ====================

const AUSPICIOUS_RED_PACKET_AMOUNTS = new Set<number>([
  5.2, 6.6, 6.66, 8.8, 8.88, 9.9, 9.99, 13.14, 16.8, 18.8, 18.88, 28.8, 28.88, 36.6, 38.8,
  52, 52.1, 66, 66.6, 66.66, 88, 88.8, 88.88, 99, 99.9, 99.99, 108, 128, 168, 188, 199,
  266, 288, 299, 366, 388, 520, 521, 588, 600, 666, 666.66, 688, 800, 888, 888.88, 999,
  999.99, 1314, 1688, 1888, 1999, 2666, 2888, 3888, 5200, 6666, 8888, 9999,
]);

const NON_RED_PACKET_INCOME_RE =
  /(二维码收款|收钱码|群收款|商业收款|经营收款|\baa\b|aa收款|aa平摊|平摊|拼单|垫付|代付|还款|还钱|欠款|借款|借给|押金|房租|租金|水电费|货款|尾款|定金|工资|薪资|报销|退款|退货|理赔)/i;

const CORPORATE_OR_INSTITUTION_RE =
  /(公司|有限|集团|企业|工作室|商行|银行|证券|基金|保险|理财|科技|网络|文化|传媒|财务|平台商户|官方|旗舰店|专营店|专卖店|超市|便利店|药房|医院|学校)/;

const RED_PACKET_BLESSING_RE =
  /(微信红包|支付宝红包|口令红包|拜年红包|红包|压岁钱|利是|礼金|随礼|份子钱|贺礼|恭喜发财|大吉大利|生日|生快|过年|新年|新春|除夕|春节|元宵|端午|中秋|七夕|情人节|女神节|母亲节|父亲节|儿童节|圣诞|元旦|新婚|乔迁|满月|周岁|升学|金榜题名|节日快乐|快乐)/;

const FAMILY_PARTNER_SENDER_RE =
  /(妈妈|爸爸|老妈|老爸|母亲|父亲|外婆|外公|奶奶|爷爷|姥姥|姥爷|老婆|老公|媳妇|对象|宝贝|姐姐|哥哥|老姐|老哥|大舅|小舅|舅舅|舅妈|阿姨|小姨|大姨|姑姑|姑父|叔叔|伯伯|婶婶)/;

function isAuspiciousRedPacketAmount(amount?: number): boolean {
  if (!amount || amount <= 0) return false;
  const rounded = Math.round(amount * 100) / 100;
  if (AUSPICIOUS_RED_PACKET_AMOUNTS.has(rounded)) return true;
  const cents = Math.round((rounded - Math.floor(rounded)) * 100);
  if (cents === 52 || cents === 66 || cents === 88 || cents === 99) {
    return true;
  }
  return false;
}

/**
 * 识别红包收入，以及智能判断哪些「个人转账」应视为红包：
 * 1. 排除二维码经营收款、群收款/AA平摊、借款还钱、房租押金、公司机构打款
 * 2. 含红包字样或节日/生日祝福语 -> 不限金额直接归为「红包」
 * 3. 亲友长辈/伴侣发来的转账 -> 不限金额直接归为「红包」
 * 4. 520 / 666 / 888 / 1314 / *.88 等红包吉利数字转账（突破微信 200 元红包上限）-> 不限金额直接归为「红包」
 * 5. 普通个人点对点转账（如微信「交易类型:转账」或支付宝个人转账）且金额 <= 设定阈值（默认 ¥1000）-> 自动视为「红包」
 */
function detectRedPacketTransferIncome(input: CategorizeInput): {
  matchedKeyword: string;
  confidence: MatchConfidence;
} | null {
  if (input.type !== 'income') return null;

  const merchant = (input.merchant || '').trim();
  const product = (input.product || '').trim();
  const note = (input.note || '').trim();
  const rawCategory = (input.rawCategory || '').trim();
  const title = (input.title || '').trim();
  const fullText = `${rawCategory} ${product} ${note} ${merchant} ${title}`.trim();

  if (!fullText) return null;
  if (NON_RED_PACKET_INCOME_RE.test(fullText)) return null;
  if (merchant && CORPORATE_OR_INSTITUTION_RE.test(merchant)) return null;

  // 1. 明确红包或祝福语备注
  const blessingMatch = fullText.match(RED_PACKET_BLESSING_RE);
  if (blessingMatch) {
    return {
      matchedKeyword: blessingMatch[1],
      confidence: 'high',
    };
  }

  const isTransferLike = /(转账|转账红包|发自|收款)/.test(`${rawCategory} ${product} ${note}`);
  if (!isTransferLike) return null;

  // 2. 亲友长辈/伴侣转账
  const familyMatch = `${merchant} ${note}`.match(FAMILY_PARTNER_SENDER_RE);
  if (familyMatch) {
    return {
      matchedKeyword: `${familyMatch[1]}转账`,
      confidence: 'high',
    };
  }

  // 3. 吉利数字转账（如 ¥520、¥666、¥888、¥1314、¥88.88）
  if (isAuspiciousRedPacketAmount(input.amount)) {
    return {
      matchedKeyword: `吉利金额¥${input.amount}`,
      confidence: 'high',
    };
  }

  // 4. 普通个人点对点转账：在用户设定的红包阈值内自动视为红包
  const isPeerTransfer = /(转账|转账红包)/.test(`${rawCategory} ${product}`);
  if (isPeerTransfer) {
    const maxLimit =
      input.transferRedPacketMax !== undefined
        ? input.transferRedPacketMax
        : loadTransferRedPacketLimit();
    if (maxLimit > 0 && input.amount !== undefined && input.amount > 0 && input.amount <= maxLimit) {
      return {
        matchedKeyword: '个人转账视为红包',
        confidence: 'medium',
      };
    }
    // 未传金额时的兜底（仅当用户开启了个人转账转红包）
    if (maxLimit > 0 && input.amount === undefined) {
      return {
        matchedKeyword: '个人转账视为红包',
        confidence: 'medium',
      };
    }
  }

  return null;
}

export function categorizeTransaction(
  input: CategorizeInput,
  customRules: CategoryRule[],
  categories: Category[],
  learningIndex?: LocalLearningIndex
): CategorizeOutput {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const isValidCategory = (id: string) => {
    const cat = categoryMap.get(id);
    return Boolean(cat && cat.type === input.type);
  };

  const title = (input.title || '').trim();
  const product = (input.product || '').trim();
  const merchant = (input.merchant || '').trim();
  const note = (input.note || '').trim();
  const rawCategory = (input.rawCategory || '').trim();
  const combined = `${title} ${product} ${merchant} ${note} ${rawCategory}`.trim();

  // 1. 用户自定义规则（最高优先级）
  for (const rule of customRules) {
    if (!rule.enabled || rule.type !== input.type) continue;
    if (!isValidCategory(rule.categoryId)) continue;
    const keywords = splitRuleKeywords(rule.keyword);
    const hits = findKeywordMatches(combined, keywords);
    if (hits.length > 0) {
      return {
        categoryId: rule.categoryId,
        matchReason: 'custom_rule',
        matchedKeyword: hits[0],
        confidence: 'high',
      };
    }
  }

  // 2. 本地历史商户自学习记忆（针对非泛电商的独立商户，如常去的小店/食堂）
  if (learningIndex && merchant && !ECOMMERCE_GENERIC_MERCHANTS.some((m) => merchant.includes(m))) {
    const mKey = `${input.type}:${normalizeMerchantKey(merchant)}`;
    const votes = learningIndex.merchantVotes.get(mKey);
    if (votes && votes.size > 0) {
      let bestCat = '';
      let bestScore = 0;
      let totalScore = 0;
      for (const [catId, score] of votes.entries()) {
        totalScore += score;
        if (score > bestScore && isValidCategory(catId)) {
          bestScore = score;
          bestCat = catId;
        }
      }
      if (bestCat && bestScore / Math.max(1, totalScore) >= 0.6) {
        return {
          categoryId: bestCat,
          matchReason: 'history_learned',
          matchedKeyword: merchant.slice(0, 12),
          confidence: 'high',
        };
      }
    }
  }

  const typedBuiltIn = BUILT_IN_RULES.filter(
    (r) => r.type === input.type && isValidCategory(r.categoryId)
  ).sort((a, b) => b.priority - a.priority);

  // 3. 超高优先级消歧与复合特例规则 (priority >= 95：如 苹果醋/小米粥/美团单车/美团买药/猫眼美甲/瑜伽裤)
  for (const rule of typedBuiltIn) {
    if (rule.priority < 95) break;
    const hitProduct = findKeywordMatches(product, rule.keywords);
    if (hitProduct.length > 0) {
      return {
        categoryId: rule.categoryId,
        matchReason: 'product_keyword',
        matchedKeyword: hitProduct.sort((a, b) => b.length - a.length)[0],
        confidence: 'high',
      };
    }
    const hitMerchant = findKeywordMatches(merchant, rule.keywords);
    if (hitMerchant.length > 0) {
      return {
        categoryId: rule.categoryId,
        matchReason: 'merchant_keyword',
        matchedKeyword: hitMerchant.sort((a, b) => b.length - a.length)[0],
        confidence: 'high',
      };
    }
  }

  // 4. 多词加权评分匹配引擎 (50 <= priority < 95)：
  //    - 综合统计「商品说明」「交易对方」「备注」命中的所有关键词
  //    - 长词权重更高、多词叠加得分更高、商品说明权重大于商户名
  //    - 饮食规则自动屏蔽「奶茶色/咖啡色/牛油果绿」等颜色修饰词，杜绝误分类
  const strongRules = typedBuiltIn.filter((r) => r.priority >= 50 && r.priority < 95);
  const productForFood = stripColorModifiersForFood(product);
  const noteForFood = stripColorModifiersForFood(note);

  interface CategoryScore {
    categoryId: string;
    score: number;
    bestKeyword: string;
    bestKeywordScore: number;
    reason: CategoryMatchReason;
  }
  const scoreMap = new Map<string, CategoryScore>();

  const addHitScore = (
    catId: string,
    kw: string,
    basePriority: number,
    fieldWeight: number,
    reason: CategoryMatchReason
  ) => {
    const lengthBonus = Math.min(kw.length, 6) * 4;
    const hitScore = (basePriority + lengthBonus) * fieldWeight;
    const prev = scoreMap.get(catId);
    if (!prev) {
      scoreMap.set(catId, {
        categoryId: catId,
        score: hitScore,
        bestKeyword: kw,
        bestKeywordScore: hitScore,
        reason,
      });
    } else {
      // 同分类多个不同关键词命中时累加（次要词按 0.35 系数叠加，形成强证据）
      prev.score += hitScore * 0.35;
      if (hitScore > prev.bestKeywordScore) {
        prev.bestKeyword = kw;
        prev.bestKeywordScore = hitScore;
        prev.reason = reason;
      }
    }
  };

  for (const rule of strongRules) {
    const prodText = rule.categoryId === 'food' ? productForFood : product;
    const noteText = rule.categoryId === 'food' ? noteForFood : note;

    for (const kw of findKeywordMatches(prodText, rule.keywords)) {
      addHitScore(rule.categoryId, kw, rule.priority, 1.35, 'product_keyword');
    }
    for (const kw of findKeywordMatches(merchant, rule.keywords)) {
      addHitScore(rule.categoryId, kw, rule.priority, 1.1, 'merchant_keyword');
    }
    for (const kw of findKeywordMatches(noteText, rule.keywords)) {
      addHitScore(rule.categoryId, kw, rule.priority, 0.75, 'product_keyword');
    }
    if (rawCategory && !GENERIC_PLATFORM_CATEGORIES.has(rawCategory)) {
      for (const kw of findKeywordMatches(rawCategory, rule.keywords)) {
        addHitScore(rule.categoryId, kw, rule.priority, 0.95, 'platform_category');
      }
    }
  }

  if (scoreMap.size > 0) {
    const ranked = Array.from(scoreMap.values()).sort((a, b) => b.score - a.score);
    const winner = ranked[0];
    return {
      categoryId: winner.categoryId,
      matchReason: winner.reason,
      matchedKeyword: winner.bestKeyword,
      confidence: winner.score >= 85 ? 'high' : 'medium',
    };
  }

  // 4.5 收入专项：红包与「个人转账视为红包」多维识别（覆盖群红包/祝福转账/520·888吉利数/个人小额转账）
  if (input.type === 'income' && isValidCategory('red_packet')) {
    const rpHit = detectRedPacketTransferIncome(input);
    if (rpHit) {
      return {
        categoryId: 'red_packet',
        matchReason: 'product_keyword',
        matchedKeyword: rpHit.matchedKeyword,
        confidence: rpHit.confidence,
      };
    }
  }

  // 5. 线下街边小店命名模式正则识别（如「老王牛肉面馆」「雅丝造型」「康宁大药房」）
  if (input.type === 'expense') {
    const shopText = `${merchant} ${product}`;
    for (const sp of SHOP_SUFFIX_PATTERNS) {
      if (!isValidCategory(sp.categoryId)) continue;
      const m = shopText.match(sp.pattern);
      if (m) {
        return {
          categoryId: sp.categoryId,
          matchReason: 'shop_pattern',
          matchedKeyword: m[1] || sp.label,
          confidence: 'medium',
        };
      }
    }
  }

  // 6. 平台原生交易分类映射（支付宝「交易分类」如 服饰装扮、餐饮美食 等）
  if (rawCategory && !GENERIC_PLATFORM_CATEGORIES.has(rawCategory)) {
    const mapped = PLATFORM_CATEGORY_MAP[rawCategory];
    if (
      mapped &&
      isValidCategory(mapped) &&
      mapped !== 'other_expense' &&
      mapped !== 'other_income'
    ) {
      return {
        categoryId: mapped,
        matchReason: 'platform_category',
        matchedKeyword: rawCategory,
        confidence: 'medium',
      };
    }
  }

  // 7. 检测「拼多多先用后付 / 泛电商缺少商品明细」：显式标记待补全商品，不盲目塞进日用
  if (input.type === 'expense' && isMissingProductDetail(input)) {
    const defaultId = isValidCategory('other_expense')
      ? 'other_expense'
      : categories.find((c) => c.type === 'expense')?.id || 'other_expense';
    return {
      categoryId: defaultId,
      matchReason: 'missing_detail',
      matchedKeyword: '缺少商品明细',
      confidence: 'low',
    };
  }

  // 7.5 纯本地中文 N-Gram 机器学习语义推断（利用内置先验 + 用户历史账单自动归纳生僻词/长尾商品）
  const mlResult = inferCategoryByLocalML(input, isValidCategory, learningIndex);
  if (mlResult) {
    return {
      categoryId: mlResult.categoryId,
      matchReason: 'ml_inferred',
      matchedKeyword: mlResult.matchedToken || '机器推断',
      confidence: 'medium',
    };
  }

  // 8. 泛平台兜底词 (priority < 50，如 美团->饮食、淘宝/拼多多->日用、转账->人情)
  const fallbackRules = typedBuiltIn.filter((r) => r.priority < 50);
  for (const rule of fallbackRules) {
    const hits = findKeywordMatches(combined, rule.keywords);
    if (hits.length > 0) {
      return {
        categoryId: rule.categoryId,
        matchReason: 'merchant_keyword',
        matchedKeyword: hits[0],
        confidence: 'medium',
      };
    }
  }

  // 9. 未识别，归入「其他」并标记待确认
  const defaultId = input.type === 'expense' ? 'other_expense' : 'other_income';
  const fallbackId = isValidCategory(defaultId)
    ? defaultId
    : categories.find((c) => c.type === input.type)?.id || defaultId;

  return {
    categoryId: fallbackId,
    matchReason: 'fallback',
    confidence: 'low',
  };
}

/**
 * 当用户手动调整某笔账单分类时，自动提炼适合保存为规则的干净关键词
 */
export function extractSuggestedKeyword(
  tx: Pick<Transaction, 'merchant' | 'product' | 'title'>
): string {
  const genericMerchants = [
    '淘宝平台商户',
    '淘宝',
    '天猫',
    '拼多多平台商户',
    '拼多多',
    '京东平台商户',
    '京东',
    '抖音电商',
    '收款方',
    '商户',
  ];

  const clean = (s?: string) =>
    (s || '')
      .replace(/[(（][^()（）]{1,20}[)）]/g, '')
      .replace(/\d{6,}/g, '')
      .replace(/^(收款方|商户|支付给)[:：\s-]*/g, '')
      .trim();

  const merchantClean = clean(tx.merchant);
  const productClean = clean(tx.product);

  const isGenericMerchant =
    !merchantClean ||
    merchantClean === '/' ||
    genericMerchants.some((g) => merchantClean === g || merchantClean.includes(g));

  if (!isGenericMerchant && merchantClean.length >= 2) {
    return merchantClean.slice(0, 16);
  }

  if (productClean && productClean !== '/' && productClean.length >= 2) {
    return productClean.slice(0, 14);
  }

  return clean(tx.title).slice(0, 14) || '';
}

export function getMatchReasonLabel(reason?: CategoryMatchReason): string {
  switch (reason) {
    case 'custom_rule':
      return '自定义规则';
    case 'ai_classified':
      return 'AI 智能识别';
    case 'history_learned':
      return '历史自学习';
    case 'ml_inferred':
      return '机器推断';
    case 'product_keyword':
      return '商品识别';
    case 'merchant_keyword':
      return '商户识别';
    case 'shop_pattern':
      return '店名识别';
    case 'platform_category':
      return '账单分类';
    case 'order_backfill':
      return '订单补全';
    case 'missing_detail':
      return '缺商品明细';
    case 'manual':
      return '手动记账';
    case 'fallback':
    default:
      return '待确认';
  }
}
