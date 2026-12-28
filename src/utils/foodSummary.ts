import { CustomFoodRule, Transaction } from '../types/ledger';
import { StatsScope } from './statsEngine';

export interface FoodVarietyBucket {
  id: string;
  label: string;
  emoji: string;
  count: number;
  totalAmount: number;
  items: Transaction[];
}

export interface FoodSummaryResult {
  totalMeals: number;
  totalAmount: number;
  varieties: FoodVarietyBucket[];
  favorite: FoodVarietyBucket | null;
  learnedCount: number;
}

export interface FoodVarietyOption {
  id: string;
  label: string;
  emoji: string;
}

interface FoodVarietyRule extends FoodVarietyOption {
  keywords: string[];
  /** 低优先级通用渠道词（如 7-Eleven、食堂、超市），只有具体菜品名未命中时才生效 */
  generic?: boolean;
}

const FOOD_VARIETY_RULES: FoodVarietyRule[] = [
  {
    id: 'burger',
    label: '汉堡炸鸡',
    emoji: '🍔',
    keywords: [
      '汉堡', '麦当劳', '肯德基', 'kfc', '汉堡王', '塔斯汀', '华莱士', '德克士', '赛百味',
      '炸鸡', '鸡排', '鸡腿堡', '牛肉堡', '鸡肉堡', '元气堡', '鱼堡', '鳕鱼堡', '虾堡', '肉堡',
      '双层吉士', '麦辣', '板烧', '巨无霸', '麦乐鸡', '吮指原味鸡', '奥尔良', '正新鸡排',
      '叫了个炸鸡', '韩式炸鸡', '脆皮鸡', '薯条', '鸡块', '鸡米花', '帕尼尼', '热狗',
      'shake shack', 'popeyes', '鸡肉卷', '嫩牛五方',
    ],
  },
  {
    id: 'coffee',
    label: '咖啡',
    emoji: '☕',
    keywords: [
      '咖啡', '瑞幸', '星巴克', '库迪', 'manner', '挪瓦', '幸运咖', 'tims', 'costa',
      '肯悦咖啡', '皮爷', 'peets', 'm stand', 'seesaw', 'arabica', 'grid coffee', 't97',
      '拿铁', '美式', '卡布奇诺', '摩卡', '生椰', '澳白', '冷萃', '浓缩', '星冰乐',
      '厚乳', '燕麦拿铁', '丝绒拿铁', '手冲', '耶加雪菲', '瑰夏', '瑞纳冰', '冰美式',
    ],
  },
  {
    id: 'milktea',
    label: '奶茶果茶',
    emoji: '🧋',
    keywords: [
      '奶茶', '喜茶', '奈雪', '霸王茶姬', '茶百道', '古茗', '沪上阿姨', '一点点', '蜜雪冰城',
      '书亦', '益禾堂', '茶颜悦色', '爷爷不泡茶', '茉莉奶白', '乐乐茶', 'coco', '都可',
      '柠季', '林里', '丘大叔', '阿嬷手作', '茶理宜世', '去茶山', '茉酸奶', 'k22',
      '柠檬茶', '果茶', '杨枝甘露', '烧仙草', '波霸', '珍珠', '芝士茶', '轻乳茶',
      '多肉葡萄', '芝芝莓莓', '芋泥波波', '生打椰', '冰鲜柠檬水', '厚芋泥', '鲜榨果汁',
    ],
  },
  {
    id: 'rice',
    label: '米饭快餐',
    emoji: '🍚',
    keywords: [
      '米饭', '盖浇饭', '盖饭', '煲仔饭', '木桶饭', '卤肉饭', '黄焖鸡', '猪脚饭', '隆江猪脚',
      '烤肉饭', '石锅拌饭', '拌饭', '炒饭', '蛋炒饭', '扬州炒饭', '便当', '快餐', '盒饭',
      '老乡鸡', '乡村基', '真功夫', '吉野家', '大米先生', '南城香', '米村拌饭', '咖喱饭',
      '鸡公煲', '滑蛋饭', '叉烧饭', '烧腊', '烧鹅', '白切鸡', '盐焗鸡', '排骨饭', '牛肉饭',
      '鳗鱼饭', '牛丼', '猪排饭', '鸡排饭', '照烧鸡', '铁板饭', '石锅饭', '茶泡饭', '腊味饭',
      '猪肚鸡饭', '鸡扒饭', '牛腩饭', '咖喱鸡', '工作餐', '碟头饭',
    ],
  },
  {
    id: 'noodles',
    label: '面条拉面',
    emoji: '🍜',
    keywords: [
      '牛肉面', '拉面', '小面', '拌面', '炸酱面', '热干面', '刀削面', '重庆小面', '兰州拉面',
      '和府捞面', '味千', '乌冬面', '意面', '意大利面', '炒面', '焖面', '烩面', '板面',
      '油泼面', 'biangbiang面', '担担面', '阳春面', '打卤面', '葱油拌面', '冷面', '面馆',
      '面条', '燃面', '豌杂面', '肥肠面', '排骨面', '鸡丝面', '云吞面', '竹升面', '车仔面',
      '豚骨拉面', '马记永', '陈香贵', '张拉拉', '遇见小面', '五爷拌面', '泡面', '方便面', '火鸡面',
    ],
  },
  {
    id: 'rice_noodles',
    label: '米粉米线',
    emoji: '🥢',
    keywords: [
      '米线', '螺蛳粉', '米粉', '河粉', '肠粉', '酸辣粉', '桂林米粉', '过桥米线', '肥肠粉',
      '牛腩粉', '汤粉', '炒粉', '宽粉', '粉丝', '鸭血粉丝', '花甲粉', '土豆粉', '粉馆', '粉店',
      '干炒牛河', '猪杂粉', '牛肉粉', '羊肉粉', '拌粉', '南昌拌粉', '湖南米粉', '常德米粉',
      '绵阳米粉', '新疆炒米粉', '霸蛮', '蒙自源', '谭仔', '阿香米线', '云海肴米线',
    ],
  },
  {
    id: 'dumpling',
    label: '饺子包子馄饨',
    emoji: '🥟',
    keywords: [
      '饺子', '水饺', '煎饺', '锅贴', '馄饨', '云吞', '抄手', '包子', '小笼包', '生煎',
      '灌汤包', '袁记云饺', '吉祥馄饨', '蒸饺', '烧麦', '汤包', '肉包', '菜包', '巴比馒头',
      '喜家德', '熊大爷', '千里香馄饨', '红油抄手', '鲜肉包', '叉烧包', '奶黄包', '虾饺', '早茶', '点心',
    ],
  },
  {
    id: 'hotpot',
    label: '火锅麻辣烫',
    emoji: '🍲',
    keywords: [
      '火锅', '海底捞', '巴奴', '呷哺', '凑凑', '小龙坎', '大龙燚', '楠火锅', '朱光玉',
      '麻辣烫', '杨国福', '张亮', '冒菜', '串串', '麻辣香锅', '涮肉', '寿喜烧', '潮汕牛肉',
      '椰子鸡', '猪肚鸡', '打边炉', '关东煮', '钵钵鸡', '毛肚', '肥牛', '牛肉火锅', '羊蝎子火锅',
      '烤鱼火锅', '旋转小火锅', '冒烤鸭', '麻辣拌', '东北麻辣烫', '黏糊麻辣烫',
    ],
  },
  {
    id: 'bbq',
    label: '烧烤烤肉',
    emoji: '🍢',
    keywords: [
      '烧烤', '烤肉', '烤串', '羊肉串', '烤鱼', '铁板烧', '烤翅', '炸串', '烤冷面',
      '淀粉肠', '烤肠', '火山石烤肠', '韩式烤肉', '西塔老太太', '木屋烧烤', '丰茂烤串',
      '烤鸡', '烤鸭', '烤猪蹄', '烤生蚝', '烤茄子', '烤五花', '烧鸟', '探鱼', '烤匠', '很久以前',
      '夸父炸串', '喜姐炸串', '正新烤肠', '撸串',
    ],
  },
  {
    id: 'western',
    label: '披萨西餐轻食',
    emoji: '🍕',
    keywords: [
      '披萨', '必胜客', '达美乐', '尊宝', '棒约翰', '牛排', '西餐', '萨莉亚', '三明治', '贝果',
      '轻食', '沙拉', '减脂餐', '鸡胸肉', 'poke', '波奇饭', '塔可', 'taco', '卷饼', '法棍',
      '意式', '焗饭', '奶油蘑菇汤', '黑椒牛排', 'wagas', 'gaga', '绿茶西餐', '超能鹿战队',
    ],
  },
  {
    id: 'japanese',
    label: '日料寿司',
    emoji: '🍣',
    keywords: [
      '寿司', '日料', '刺身', '三文鱼', '天妇罗', '章鱼小丸子', '居酒屋', '寿喜锅',
      '大阪烧', '滨寿司', '争鲜', '寿司郎', '日式', '饭团', '手卷', '鳗鱼', '鹅肝寿司',
      '元气寿司', '大渔', '摩打食堂', '日式咖喱', '亲子丼', '胜博殿',
    ],
  },
  {
    id: 'bakery',
    label: '面包蛋糕甜品',
    emoji: '🥐',
    keywords: [
      '面包', '吐司', '可颂', '牛角包', '蛋糕', '甜品', '鲍师傅', '好利来', '巴黎贝甜',
      '85度c', '蛋挞', '泡芙', '提拉米苏', '甜甜圈', '华夫饼', '双皮奶', '糖水', '芋圆',
      '冰激凌', '冰淇淋', '雪糕', '哈根达斯', 'dq', '烘焙', '糕点', '桃酥', '肉松小贝',
      '麻薯', '瑞士卷', '芝士蛋糕', '布丁', '龟苓膏', '姜撞奶', '满记甜品', '鲜芋仙', '许留山',
      '墨茉点心局', '泸溪河', '詹记', '虎头局', '面包新语', '美心西饼', '奈雪软欧包', '欧包',
    ],
  },
  {
    id: 'breakfast',
    label: '早餐粥饼',
    emoji: '🥣',
    keywords: [
      '粥', '豆浆', '油条', '煎饼', '手抓饼', '鸡蛋灌饼', '杂粮煎饼', '早餐', '早点',
      '胡辣汤', '豆腐脑', '馒头', '花卷', '茶叶蛋', '肉夹馍', '烧饼', '锅盔', '葱油饼',
      '酱香饼', '韭菜盒子', '馅饼', '驴肉火烧', '煎饼果子', '皮蛋瘦肉粥', '白粥', '小米粥',
      '南瓜粥', '八宝粥', '永和大王', '嘉和一品', '曼玲粥', '三米粥铺', '玉米', '红薯', '烤红薯',
    ],
  },
  {
    id: 'fruit',
    label: '水果',
    emoji: '🍎',
    keywords: [
      '水果', '草莓', '车厘子', '苹果', '香蕉', '西瓜', '葡萄', '青提', '阳光玫瑰', '芒果',
      '橙子', '橘子', '砂糖橘', '榴莲', '蓝莓', '桃子', '水蜜桃', '梨', '百果园', '鲜丰水果',
      '果切', '水果捞', '椰青', '椰子', '哈密瓜', '火龙果', '猕猴桃', '柚子', '石榴', '荔枝',
      '龙眼', '山竹', '牛油果', '圣女果', '小番茄', '甘蔗', '凤梨', '菠萝',
    ],
  },
  {
    id: 'snack',
    label: '零食卤味',
    emoji: '🍿',
    keywords: [
      '零食', '薯片', '坚果', '瓜子', '牛肉干', '鸭脖', '周黑鸭', '绝味', '煌上煌', '紫燕百味鸡',
      '良品铺子', '三只松鼠', '来伊份', '魔芋爽', '辣条', '饼干', '巧克力', '糖果', '果冻',
      '卤味', '熟食', '鸡爪', '凤爪', '爆米花', '卫龙', '零食很忙', '赵一鸣', '好想来', '卤鸭',
      '鸭锁骨', '鸭翅', '猪蹄', '素毛肚', '肉脯', '话梅', '果脯', '海苔', '锅巴', '沙琪玛', '威化',
    ],
  },
  {
    id: 'drink',
    label: '饮料乳品',
    emoji: '🥤',
    keywords: [
      '可乐', '雪碧', '矿泉水', '农夫山泉', '怡宝', '百岁山', '气泡水', '元气森林', '东方树叶',
      '红牛', '东鹏特饮', '战马', '脉动', '宝矿力', '尖叫', '外星人电解质', '电解质水',
      '果汁', '酸奶', '牛奶', '纯牛奶', '鲜奶', '燕麦奶', '饮料', '苹果醋', '维他奶', '维他柠檬茶',
      '椰汁', '椰树', '冰红茶', '绿茶', '乌龙茶', '茉莉花茶', '王老吉', '加多宝', '养乐多', '旺仔',
    ],
  },
  {
    id: 'chinese_dish',
    label: '炒菜正餐',
    emoji: '🥘',
    keywords: [
      '炒菜', '川菜', '湘菜', '粤菜', '东北菜', '本帮菜', '茶餐厅', '大排档', '酸菜鱼',
      '太二', '费大厨', '外婆家', '绿茶餐厅', '小炒', '农家菜', '私房菜', '干锅', '土菜',
      '海鲜', '小龙虾', '螃蟹', '烤全羊', '羊蝎子', '大盘鸡', '铁锅炖', '农耕记', '湘辣辣',
      '蛙来哒', '炭火蛙锅', '牛蛙', '水煮鱼', '毛血旺', '辣子鸡', '红烧肉', '烤鸭店', '全聚德',
      '西贝', '九毛九', '陶陶居', '点都德', '广州酒家', '海底捞正餐', '饭店', '酒楼', '食府',
    ],
  },
  {
    id: 'grocery',
    label: '买菜生鲜',
    emoji: '🥬',
    keywords: [
      '菜市场', '买菜', '生鲜', '叮咚买菜', '盒马', '朴朴', '山姆', '永辉', '大润发',
      '美团买菜', '小象超市', '钱大妈', '猪肉', '牛肉', '鸡肉', '鸡蛋', '蔬菜', '排骨',
      '鲜肉', '水产', '活鱼', '活虾', '豆腐', '青菜', '生菜', '白菜', '土豆', '超市',
    ],
    generic: true,
  },
  {
    id: 'canteen',
    label: '食堂简餐',
    emoji: '🍱',
    keywords: [
      '食堂', '饭堂', '校园卡', '一卡通', '餐卡', '员工餐', '教工餐厅', '学生餐厅',
      '美食城', '档口', '餐饮中心', '自选餐', '称重餐', '快餐厅',
    ],
    generic: true,
  },
  {
    id: 'convenience',
    label: '便利店轻食',
    emoji: '🏪',
    keywords: [
      '7-eleven', '711', '7-11', '全家', 'familymart', '罗森', 'lawson', '美宜佳',
      '便利蜂', '天福便利', '喜士多', '苏宁小店', '十足', '今日便利', '便利店', '闪购',
    ],
    generic: true,
  },
];

export const BUILT_IN_FOOD_VARIETIES: FoodVarietyOption[] = FOOD_VARIETY_RULES.map((r) => ({
  id: r.id,
  label: r.label,
  emoji: r.emoji,
}));

export const FOOD_RULE_EMOJI_CHOICES = [
  '🍔', '🍚', '🍜', '🥢', '🥟', '🍲', '🍢', '🍕', '🍣', '🥐', '🥣', '🍎', '🍿', '🥤', '☕', '🧋', '🥘', '🍱', '🏪', '🍽️',
];

function splitKeywords(raw: string): string[] {
  return raw
    .split(/[|｜,，、\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeMerchantKey(merchant?: string): string {
  const s = (merchant || '')
    .replace(/[(（][^()（）]*[)）]/g, '')
    .replace(/[\s·\-_/]+/g, '')
    .toLowerCase();
  if (s.length < 2) return '';
  // 排除过泛的聚合平台名，避免「美团外卖」把不同食物错绑成同一种
  if (
    /^(美团|美团外卖|美团闪购|饿了么|支付宝|微信|微信支付|扫码付款|收钱吧|京东|京东到家|淘宝|拼多多|抖音|超市|便利店)$/.test(
      s
    )
  ) {
    return '';
  }
  return s;
}

function extractFoodNgrams(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[0-9a-z\s.,/\\\-_+()（）【】[\]·¥￥:：;；!！?？]+/g, '');
  const tokens: string[] = [];
  for (let i = 0; i <= cleaned.length - 2; i++) {
    tokens.push(cleaned.slice(i, i + 2));
    if (i <= cleaned.length - 3) {
      tokens.push(cleaned.slice(i, i + 3));
    }
  }
  return tokens;
}

function matchByDirectRules(
  tx: Transaction,
  customFoodRules: CustomFoodRule[]
): FoodVarietyOption | null {
  const primaryText = `${tx.product || ''} ${tx.title || ''}`.toLowerCase();
  const fullText = `${primaryText} ${tx.merchant || ''} ${tx.note || ''}`.toLowerCase();

  // 1. 用户自定义食物规则（最高优先级，先查商品名/标题，再查全字段）
  const activeCustom = customFoodRules.filter((r) => r.enabled && r.keyword.trim());
  for (const text of [primaryText, fullText]) {
    for (const rule of activeCustom) {
      const kws = splitKeywords(rule.keyword);
      if (kws.some((kw) => text.includes(kw))) {
        return {
          id: rule.varietyId,
          label: rule.varietyLabel,
          emoji: rule.emoji || '🍽️',
        };
      }
    }
  }

  // 2. 内置具体食物品类（按商品名/标题命中次数打分，避免多菜品合单只按数组顺序盲猜）
  const scoreRules = (text: string, includeGeneric: boolean): FoodVarietyOption | null => {
    let bestRule: FoodVarietyRule | null = null;
    let bestScore = 0;
    for (const rule of FOOD_VARIETY_RULES) {
      if (Boolean(rule.generic) !== includeGeneric) continue;
      let score = 0;
      for (const kw of rule.keywords) {
        if (!text.includes(kw)) continue;
        let idx = 0;
        let hits = 0;
        while ((idx = text.indexOf(kw, idx)) !== -1) {
          hits++;
          idx += kw.length;
        }
        score += hits * (kw.length >= 3 ? 2 : 1);
      }
      if (score > bestScore) {
        bestScore = score;
        bestRule = rule;
      }
    }
    return bestRule ? { id: bestRule.id, label: bestRule.label, emoji: bestRule.emoji } : null;
  };

  return (
    scoreRules(primaryText, false) ||
    scoreRules(fullText, false) ||
    scoreRules(fullText, true)
  );
}

interface FoodLearningIndex {
  merchantVotes: Map<string, Map<string, number>>;
  ngramVotes: Map<string, Map<string, number>>;
  varietyMeta: Map<string, FoodVarietyOption>;
}

/**
 * 本地自学习引擎：从用户全部历史饮食账单与自定义食物规则中学习「常去店铺 -> 食物种类」与「菜品字词 N-gram -> 食物种类」
 */
function buildFoodLearningIndex(
  transactions: Transaction[],
  customFoodRules: CustomFoodRule[]
): FoodLearningIndex {
  const merchantVotes = new Map<string, Map<string, number>>();
  const ngramVotes = new Map<string, Map<string, number>>();
  const varietyMeta = new Map<string, FoodVarietyOption>();

  const addVote = (
    table: Map<string, Map<string, number>>,
    key: string,
    variety: FoodVarietyOption,
    weight = 1
  ) => {
    if (!key) return;
    varietyMeta.set(variety.id, variety);
    let votes = table.get(key);
    if (!votes) {
      votes = new Map();
      table.set(key, votes);
    }
    votes.set(variety.id, (votes.get(variety.id) || 0) + weight);
  };

  for (const rule of customFoodRules) {
    if (!rule.enabled || !rule.keyword.trim()) continue;
    const variety: FoodVarietyOption = {
      id: rule.varietyId,
      label: rule.varietyLabel,
      emoji: rule.emoji || '🍽️',
    };
    for (const kw of splitKeywords(rule.keyword)) {
      for (const ng of extractFoodNgrams(kw)) {
        addVote(ngramVotes, ng, variety, 3);
      }
    }
  }

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx.type !== 'expense' || tx.isRefunded || tx.categoryId !== 'food') continue;
    const direct = matchByDirectRules(tx, customFoodRules);
    if (!direct) continue;

    const mKey = normalizeMerchantKey(tx.merchant || tx.title);
    if (mKey) {
      addVote(merchantVotes, mKey, direct, 2);
    }
    const textForNgram = `${tx.product || ''} ${tx.title || ''}`;
    const uniqNgrams = new Set(extractFoodNgrams(textForNgram));
    for (const ng of uniqNgrams) {
      addVote(ngramVotes, ng, direct, 1);
    }
  }

  return { merchantVotes, ngramVotes, varietyMeta };
}

function inferFoodByLearning(
  tx: Transaction,
  index: FoodLearningIndex
): FoodVarietyOption | null {
  const mKey = normalizeMerchantKey(tx.merchant || tx.title);
  if (mKey) {
    const mVotes = index.merchantVotes.get(mKey);
    if (mVotes && mVotes.size > 0) {
      let bestId = '';
      let bestScore = 0;
      for (const [vid, score] of mVotes) {
        if (score > bestScore) {
          bestScore = score;
          bestId = vid;
        }
      }
      if (bestId && bestScore >= 2) {
        return index.varietyMeta.get(bestId) || null;
      }
    }
  }

  const ngrams = Array.from(new Set(extractFoodNgrams(`${tx.product || ''} ${tx.title || ''}`)));
  if (ngrams.length === 0) return null;

  const scores = new Map<string, number>();
  for (const ng of ngrams) {
    const votes = index.ngramVotes.get(ng);
    if (!votes) continue;
    if (votes.size > 4) continue;
    for (const [vid, weight] of votes) {
      scores.set(vid, (scores.get(vid) || 0) + weight * (ng.length >= 3 ? 2 : 1));
    }
  }

  let bestId = '';
  let bestScore = 0;
  let secondScore = 0;
  for (const [vid, sc] of scores) {
    if (sc > bestScore) {
      secondScore = bestScore;
      bestScore = sc;
      bestId = vid;
    } else if (sc > secondScore) {
      secondScore = sc;
    }
  }

  if (bestId && bestScore >= 3 && bestScore >= secondScore * 1.4) {
    return index.varietyMeta.get(bestId) || null;
  }
  return null;
}

/**
 * 统计指定时间范围内（按月 / 按年 / 全部）饮食分类下吃了哪些食物种类、各吃了几次与花费
 * 优先级：用户自定义食物规则 > 内置 20 类精细词库 > 历史店铺与菜品 N-gram 本地自学习 > 其他餐饮
 */
export function computeFoodSummary(
  transactions: Transaction[],
  options: {
    scope: StatsScope;
    selectedMonth: string;
    selectedYear: string;
    customFoodRules?: CustomFoodRule[];
  }
): FoodSummaryResult {
  const customFoodRules = options.customFoodRules || [];
  const learningIndex = buildFoodLearningIndex(transactions, customFoodRules);
  const bucketMap = new Map<string, FoodVarietyBucket>();
  let totalMeals = 0;
  let totalAmount = 0;
  let learnedCount = 0;

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx.type !== 'expense' || tx.isRefunded || tx.categoryId !== 'food') continue;

    if (options.scope === 'month' && !tx.date.startsWith(options.selectedMonth)) continue;
    if (options.scope === 'year' && !tx.date.startsWith(options.selectedYear)) continue;

    totalMeals++;
    totalAmount += tx.amount;

    let matched = matchByDirectRules(tx, customFoodRules);
    if (!matched) {
      const learned = inferFoodByLearning(tx, learningIndex);
      if (learned) {
        matched = learned;
        learnedCount++;
      } else {
        matched = { id: 'other_food', label: '其他餐饮', emoji: '🍽️' };
      }
    }

    let bucket = bucketMap.get(matched.id);
    if (!bucket) {
      bucket = {
        id: matched.id,
        label: matched.label,
        emoji: matched.emoji,
        count: 0,
        totalAmount: 0,
        items: [],
      };
      bucketMap.set(matched.id, bucket);
    }
    bucket.count++;
    bucket.totalAmount += tx.amount;
    if (bucket.items.length < 10) {
      bucket.items.push(tx);
    }
  }

  const varieties = Array.from(bucketMap.values())
    .map((b) => ({
      ...b,
      totalAmount: Math.round(b.totalAmount * 100) / 100,
    }))
    .sort((a, b) => {
      if (a.id === 'other_food' && b.id !== 'other_food') return 1;
      if (b.id === 'other_food' && a.id !== 'other_food') return -1;
      if (b.count !== a.count) return b.count - a.count;
      return b.totalAmount - a.totalAmount;
    });

  const specificFav = varieties.find((v) => v.id !== 'other_food') || varieties[0] || null;

  return {
    totalMeals,
    totalAmount: Math.round(totalAmount * 100) / 100,
    varieties,
    favorite: specificFav,
    learnedCount,
  };
}
