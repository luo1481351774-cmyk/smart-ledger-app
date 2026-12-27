import { Transaction } from '../types/ledger';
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
}

interface FoodVarietyRule {
  id: string;
  label: string;
  emoji: string;
  keywords: string[];
}

const FOOD_VARIETY_RULES: FoodVarietyRule[] = [
  {
    id: 'burger',
    label: '汉堡炸鸡',
    emoji: '🍔',
    keywords: [
      '汉堡', '麦当劳', '肯德基', 'kfc', '汉堡王', '塔斯汀', '华莱士', '德克士', '赛百味',
      '炸鸡', '鸡排', '鸡腿堡', '薯条', '鸡块', '鸡米花', '帕尼尼', '热狗', 'shake shack',
    ],
  },
  {
    id: 'coffee',
    label: '咖啡',
    emoji: '☕',
    keywords: [
      '咖啡', '瑞幸', '星巴克', '库迪', 'manner', '挪瓦', '幸运咖', 'tims', 'costa',
      '拿铁', '美式', '卡布奇诺', '摩卡', '生椰', '澳白', '冷萃', '浓缩', '星冰乐',
    ],
  },
  {
    id: 'milktea',
    label: '奶茶果茶',
    emoji: '🧋',
    keywords: [
      '奶茶', '喜茶', '奈雪', '霸王茶姬', '茶百道', '古茗', '沪上阿姨', '一点点', '蜜雪冰城',
      '书亦', '益禾堂', '茶颜悦色', '爷爷不泡茶', '茉莉奶白', '乐乐茶', 'coco', '都可',
      '柠檬茶', '果茶', '杨枝甘露', '烧仙草', '波霸', '珍珠', '芝士茶', '轻乳茶',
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
      '鸡公煲', '滑蛋饭', '叉烧饭', '烧腊', '白切鸡', '排骨饭', '牛肉饭', '鳗鱼饭',
    ],
  },
  {
    id: 'noodles',
    label: '面条拉面',
    emoji: '🍜',
    keywords: [
      '牛肉面', '拉面', '小面', '拌面', '炸酱面', '热干面', '刀削面', '重庆小面', '兰州拉面',
      '和府捞面', '味千', '乌冬面', '意面', '意大利面', '炒面', '焖面', '烩面', '板面',
      '油泼面', 'biangbiang面', '担担面', '阳春面', '打卤面', '葱油拌面', '冷面', '面馆', '面条',
    ],
  },
  {
    id: 'rice_noodles',
    label: '米粉米线',
    emoji: '🥢',
    keywords: [
      '米线', '螺蛳粉', '米粉', '河粉', '肠粉', '酸辣粉', '桂林米粉', '过桥米线', '肥肠粉',
      '牛腩粉', '汤粉', '炒粉', '宽粉', '粉丝', '鸭血粉丝', '花甲粉', '土豆粉', '粉馆', '粉店',
    ],
  },
  {
    id: 'dumpling',
    label: '饺子包子馄饨',
    emoji: '🥟',
    keywords: [
      '饺子', '水饺', '煎饺', '锅贴', '馄饨', '云吞', '抄手', '包子', '小笼包', '生煎',
      '灌汤包', '袁记云饺', '吉祥馄饨', '蒸饺', '烧麦', '汤包', '肉包', '菜包',
    ],
  },
  {
    id: 'hotpot',
    label: '火锅麻辣烫',
    emoji: '🍲',
    keywords: [
      '火锅', '海底捞', '巴奴', '呷哺', '凑凑', '小龙坎', '大龙燚', '楠火锅', '朱光玉',
      '麻辣烫', '杨国福', '张亮', '冒菜', '串串', '麻辣香锅', '涮肉', '寿喜烧', '潮汕牛肉', '椰子鸡',
    ],
  },
  {
    id: 'bbq',
    label: '烧烤烤肉',
    emoji: '🍢',
    keywords: [
      '烧烤', '烤肉', '烤串', '羊肉串', '烤鱼', '铁板烧', '烤翅', '炸串', '钵钵鸡',
      '淀粉肠', '烤冷面', '韩式烤肉', '西塔老太太', '木屋烧烤', '丰茂烤串', '烤鸡', '烤鸭',
    ],
  },
  {
    id: 'western',
    label: '披萨西餐轻食',
    emoji: '🍕',
    keywords: [
      '披萨', '必胜客', '达美乐', '尊宝', '牛排', '西餐', '萨莉亚', '三明治', '贝果',
      '轻食', '沙拉', '减脂餐', '鸡胸肉', 'poke', '波奇饭', '塔可', 'taco', '卷饼',
    ],
  },
  {
    id: 'japanese',
    label: '日料寿司',
    emoji: '🍣',
    keywords: [
      '寿司', '日料', '刺身', '三文鱼', '天妇罗', '章鱼小丸子', '居酒屋', '寿喜锅',
      '大阪烧', '烧鸟', '滨寿司', '争鲜', '寿司郎', '日式',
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
    ],
  },
  {
    id: 'breakfast',
    label: '早餐粥饼',
    emoji: '🥣',
    keywords: [
      '粥', '豆浆', '油条', '煎饼', '手抓饼', '鸡蛋灌饼', '杂粮煎饼', '早餐', '早点',
      '胡辣汤', '豆腐脑', '馒头', '花卷', '饭团', '茶叶蛋', '肉夹馍', '烧饼', '锅盔', '葱油饼',
    ],
  },
  {
    id: 'fruit',
    label: '水果',
    emoji: '🍎',
    keywords: [
      '水果', '草莓', '车厘子', '苹果', '香蕉', '西瓜', '葡萄', '青提', '阳光玫瑰', '芒果',
      '橙子', '橘子', '砂糖橘', '榴莲', '蓝莓', '桃子', '梨', '百果园', '鲜丰水果', '果切',
    ],
  },
  {
    id: 'snack',
    label: '零食卤味',
    emoji: '🍿',
    keywords: [
      '零食', '薯片', '坚果', '瓜子', '牛肉干', '鸭脖', '周黑鸭', '绝味', '煌上煌',
      '良品铺子', '三只松鼠', '来伊份', '魔芋爽', '辣条', '饼干', '巧克力', '糖果',
      '果冻', '卤味', '熟食', '鸡爪', '凤爪', '爆米花', '卫龙',
    ],
  },
  {
    id: 'drink',
    label: '饮料乳品',
    emoji: '🥤',
    keywords: [
      '可乐', '雪碧', '矿泉水', '农夫山泉', '怡宝', '气泡水', '元气森林', '东方树叶',
      '红牛', '果汁', '酸奶', '牛奶', '纯牛奶', '饮料', '苹果醋', '维他奶', '椰汁',
    ],
  },
  {
    id: 'chinese_dish',
    label: '炒菜正餐',
    emoji: '🥘',
    keywords: [
      '炒菜', '川菜', '湘菜', '粤菜', '东北菜', '本帮菜', '茶餐厅', '大排档', '酸菜鱼',
      '太二', '费大厨', '外婆家', '绿茶餐厅', '小炒', '农家菜', '私房菜', '干锅', '土菜',
      '海鲜', '小龙虾', '螃蟹', '烤全羊', '羊蝎子', '大盘鸡', '铁锅炖',
    ],
  },
  {
    id: 'grocery',
    label: '买菜生鲜',
    emoji: '🥬',
    keywords: [
      '菜市场', '买菜', '生鲜', '叮咚买菜', '盒马', '朴朴', '山姆', '永辉', '大润发',
      '美团买菜', '小象超市', '钱大妈', '猪肉', '牛肉', '鸡肉', '鸡蛋', '蔬菜', '排骨', '超市',
    ],
  },
];

function matchFoodVariety(tx: Transaction): { id: string; label: string; emoji: string } {
  const haystack = `${tx.product || ''} ${tx.title || ''} ${tx.merchant || ''} ${tx.note || ''}`.toLowerCase();
  for (const rule of FOOD_VARIETY_RULES) {
    for (const kw of rule.keywords) {
      if (haystack.includes(kw)) {
        return { id: rule.id, label: rule.label, emoji: rule.emoji };
      }
    }
  }
  return { id: 'other_food', label: '其他餐饮', emoji: '🍽️' };
}

/**
 * 统计指定时间范围内（按月 / 按年 / 全部）饮食分类下吃了哪些食物种类、各吃了几次与花费
 */
export function computeFoodSummary(
  transactions: Transaction[],
  options: { scope: StatsScope; selectedMonth: string; selectedYear: string }
): FoodSummaryResult {
  const bucketMap = new Map<string, FoodVarietyBucket>();
  let totalMeals = 0;
  let totalAmount = 0;

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx.type !== 'expense' || tx.isRefunded || tx.categoryId !== 'food') continue;

    if (options.scope === 'month' && !tx.date.startsWith(options.selectedMonth)) continue;
    if (options.scope === 'year' && !tx.date.startsWith(options.selectedYear)) continue;

    totalMeals++;
    totalAmount += tx.amount;

    const matched = matchFoodVariety(tx);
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
    if (bucket.items.length < 8) {
      bucket.items.push(tx);
    }
  }

  const varieties = Array.from(bucketMap.values())
    .map((b) => ({
      ...b,
      totalAmount: Math.round(b.totalAmount * 100) / 100,
    }))
    .sort((a, b) => {
      // 「其他餐饮」尽量排在有明确品类的后面，同类按次数降序、金额降序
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
  };
}
