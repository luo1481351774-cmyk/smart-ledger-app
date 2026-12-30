import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { DEFAULT_CATEGORIES } from '../data/defaultCategories';
import {
  SAMPLE_ALIPAY_CSV,
  SAMPLE_BANK_CSV,
  SAMPLE_PDD_ORDERS_TEXT,
  SAMPLE_WECHAT_CSV,
} from '../data/sampleBills';
import { CategoryRule, Transaction, WalletAccount } from '../types/ledger';
import { parseBillArrayBuffer, parseBillRows, parseBillText } from '../utils/billParser';
import { buildDedupIndex, findDuplicateTransaction } from '../utils/dedupEngine';
import { computeFoodSummary } from '../utils/foodSummary';
import { parsePaymentNotification } from '../utils/paymentNotificationParser';
import { reconstructPdfTableRows } from '../utils/pdfBillParser';
import { computeAccountStatement, computeWalletSnapshot } from '../utils/walletEngine';
import { buildLocalLearningIndex, categorizeTransaction } from '../utils/categorizer';
import {
  extractOrdersFromText,
  isPendingReviewBill,
  isUnclearBill,
  matchOrdersToTransactions,
} from '../utils/orderMatcher';
import {
  VISION_AI_PRESETS,
  parseJsonOrdersFromAIContent,
  parseQuickAddBillsFromAIContent,
  switchVisionPreset,
} from '../utils/visionOrderExtractor';
import { computePeriodStats } from '../utils/statsEngine';

describe('WeChat Pay & Alipay Bill Parser + Auto-Categorizer', () => {
  it('parses WeChat Pay CSV accurately, filters neutral/refunded, and categorizes food/fashion/transport', () => {
    const result = parseBillText(
      SAMPLE_WECHAT_CSV,
      'wechat_sample.csv',
      [],
      [],
      DEFAULT_CATEGORIES
    );

    expect(result.platform).toBe('wechat');
    expect(result.items.length).toBe(17);

    // 拼多多先用后付（无具体商品名）应标为缺商品明细，不再误归入日用
    const pddBnpl = result.items.find((i) => i.amount === 68.9);
    expect(pddBnpl?.matchReason).toBe('missing_detail');
    expect(pddBnpl?.needsDetail).toBe(true);
    expect(pddBnpl?.categoryId).toBe('other_expense');

    // 微信单行「已全额退款」应保留并默认勾选，计入支出 ¥0 并标注退款！
    const refunded = result.items.find((i) => i.merchant?.includes('丝芙兰'));
    expect(refunded?.isRefunded).toBe(true);
    expect(refunded?.amount).toBe(0);
    expect(refunded?.originalAmount).toBe(142);
    expect(refunded?.selected).toBe(true);

    const neutral = result.items.find((i) => i.merchant?.includes('零钱通'));
    expect(neutral?.isNeutral).toBe(true);
    expect(neutral?.selected).toBe(false);

    // 精准分类验证
    const byMerchant = (kw: string) =>
      result.items.find((i) => i.merchant?.includes(kw) || i.product?.includes(kw));

    expect(byMerchant('优衣库')?.categoryId).toBe('fashion');
    expect(byMerchant('得物')?.categoryId).toBe('fashion');
    expect(byMerchant('瑞幸')?.categoryId).toBe('food');
    expect(byMerchant('海底捞')?.categoryId).toBe('food');
    expect(byMerchant('霸王茶姬')?.categoryId).toBe('food');
    expect(byMerchant('美团外卖')?.categoryId).toBe('food');
    // 关键边界：美团单车必须识别为交通，不能被泛词「美团」误归为饮食！
    expect(byMerchant('美团单车')?.categoryId).toBe('transport');
    expect(byMerchant('深圳地铁')?.categoryId).toBe('transport');
    expect(byMerchant('老百姓大药房')?.categoryId).toBe('health');
    expect(byMerchant('Apple服务')?.categoryId).toBe('digital');
    expect(byMerchant('猫眼电影')?.categoryId).toBe('entertainment');
    expect(byMerchant('妈妈')?.categoryId).toBe('red_packet');
    expect(byMerchant('妈妈')?.type).toBe('income');

    // 杂货铺现已能通过线下小店后缀模式自动识别为「日用」
    const cornerShop = byMerchant('小城街角杂货铺');
    expect(cornerShop?.categoryId).toBe('daily');
    expect(cornerShop?.matchReason).toBe('shop_pattern');
  });

  it('parses Alipay CSV accurately and overrides generic platform categories using product keywords', () => {
    const result = parseBillText(
      SAMPLE_ALIPAY_CSV,
      'alipay_sample.csv',
      [],
      [],
      DEFAULT_CATEGORIES
    );

    expect(result.platform).toBe('alipay');
    expect(result.items.length).toBe(15);

    // 购买支出 + 同金额同商户退款流水自动冲抵：购买支出变为 ¥0 且标注退款，独立退款流水自动取消勾选
    const scarfPurchase = result.items.find(
      (i) => i.type === 'expense' && i.product?.includes('冬季加厚羊绒围巾')
    );
    expect(scarfPurchase?.isRefunded).toBe(true);
    expect(scarfPurchase?.amount).toBe(0);
    expect(scarfPurchase?.originalAmount).toBe(50);
    expect(scarfPurchase?.selected).toBe(true);

    const scarfRefund = result.items.find(
      (i) => i.type === 'income' && i.product?.includes('退款-冬季加厚羊绒围巾')
    );
    expect(scarfRefund?.isPairedRefund).toBe(true);
    expect(scarfRefund?.selected).toBe(false);

    // 关键纠偏验证：支付宝原生把淘宝半身裙标为「日用百货」，商品说明自动纠偏为「穿搭」
    const taobaoSkirt = result.items.find((i) => i.product?.includes('百褶半身裙'));
    expect(taobaoSkirt?.categoryId).toBe('fashion');
    expect(taobaoSkirt?.title).toContain('百褶半身裙'); // 通用平台商户名自动替换为具体商品标题

    const zara = result.items.find((i) => i.merchant?.includes('ZARA'));
    expect(zara?.categoryId).toBe('fashion');

    const hema = result.items.find((i) => i.merchant?.includes('盒马'));
    expect(hema?.categoryId).toBe('food');

    const didi = result.items.find((i) => i.merchant?.includes('滴滴'));
    expect(didi?.categoryId).toBe('transport');

    const watsons = result.items.find((i) => i.merchant?.includes('屈臣氏'));
    expect(watsons?.categoryId).toBe('beauty');

    const power = result.items.find((i) => i.merchant?.includes('南方电网'));
    expect(power?.categoryId).toBe('housing');

    const charger = result.items.find((i) => i.product?.includes('氮化镓充电器'));
    expect(charger?.categoryId).toBe('digital');

    const catFood = result.items.find((i) => i.product?.includes('猫粮'));
    expect(catFood?.categoryId).toBe('pet');

    const salary = result.items.find((i) => i.product?.includes('代发工资'));
    expect(salary?.type).toBe('income');
    expect(salary?.categoryId).toBe('salary');

    // 余额宝不计收支 & 交易关闭均应自动取消勾选
    const yeb = result.items.find((i) => i.merchant?.includes('余额宝'));
    expect(yeb?.isNeutral).toBe(true);
    expect(yeb?.selected).toBe(false);

    const closed = result.items.find((i) => i.rawStatus === '交易关闭');
    expect(closed?.isRefundOrClosed).toBe(true);
    expect(closed?.selected).toBe(false);
  });

  it('parses real WeChat Pay XLSX binary spreadsheets (including Excel US short dates)', async () => {
    const rows = [
      ['微信支付账单明细'],
      ['微信昵称：[测试用户]'],
      ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
      ['2026-12-25 10:00:00', '商户消费', '星巴克咖啡', '焦糖玛奇朵', '支出', '¥38.00', '零钱', '支付成功', 'WX_XLSX_001', 'M1', '/'],
      ['12/25/26 11:30', '商户消费', 'Lululemon官方店', '女士运动瑜伽裤', '支出', '¥750.00', '零钱', '支付成功', 'WX_XLSX_002', 'M2', '/'],
    ];

    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const result = await parseBillArrayBuffer(
      out,
      '微信支付账单.xlsx',
      [],
      [],
      DEFAULT_CATEGORIES
    );

    expect(result.platform).toBe('wechat');
    expect(result.encoding).toBe('Excel (XLSX)');
    expect(result.items.length).toBe(2);
    expect(result.items.find((i) => i.merchant === '星巴克咖啡')?.categoryId).toBe('food');
    expect(result.items.find((i) => i.merchant === 'Lululemon官方店')?.categoryId).toBe('fashion');
    expect(result.items.find((i) => i.merchant === 'Lululemon官方店')?.date).toBe('2026-12-25');
  });

  it('prioritizes user custom rules over built-in rules and detects duplicate imports', () => {
    const customRules: CategoryRule[] = [
      {
        id: 'r1',
        keyword: '小城街角杂货铺',
        categoryId: 'food',
        type: 'expense',
        enabled: true,
        createdAt: new Date().toISOString(),
      },
    ];

    const catResult = categorizeTransaction(
      {
        type: 'expense',
        merchant: '小城街角杂货铺',
        product: '收款方扫码消费',
      },
      customRules,
      DEFAULT_CATEGORIES
    );
    expect(catResult.categoryId).toBe('food');
    expect(catResult.matchReason).toBe('custom_rule');

    // 验证重复导入去重
    const firstPass = parseBillText(
      SAMPLE_WECHAT_CSV,
      'wechat_1.csv',
      [],
      customRules,
      DEFAULT_CATEGORIES
    );
    const imported: Transaction[] = firstPass.items
      .filter((i) => i.selected)
      .map(({ selected: _s, isDuplicate: _d, isRefundOrClosed: _r, isNeutral: _n, rawStatus: _rs, rawFlow: _rf, confidence: _c, ...tx }) => tx);

    const secondPass = parseBillText(
      SAMPLE_WECHAT_CSV,
      'wechat_2.csv',
      imported,
      customRules,
      DEFAULT_CATEGORIES
    );

    expect(secondPass.stats.duplicateCount).toBe(imported.length);
    expect(secondPass.items.filter((i) => i.selected).length).toBe(0);
  });

  it('extracts Pinduoduo orders and backfills WeChat BNPL bills across delayed charge dates with auto-categorization', () => {
    const wechatParsed = parseBillText(
      SAMPLE_WECHAT_CSV,
      'wechat.csv',
      [],
      [],
      DEFAULT_CATEGORIES
    );
    const txs: Transaction[] = wechatParsed.items
      .filter((i) => i.selected)
      .map(({ selected: _s, isDuplicate: _d, isRefundOrClosed: _r, isNeutral: _n, rawStatus: _rs, rawFlow: _rf, confidence: _c, ...tx }) => tx);

    const unclear = txs.filter((t) => isUnclearBill(t));
    expect(unclear.length).toBe(2);

    const orders = extractOrdersFromText(SAMPLE_PDD_ORDERS_TEXT);
    expect(orders.length).toBe(2);
    expect(orders[0].amount).toBe(68.9);
    expect(orders[0].productName).toContain('打底袜');
    expect(orders[1].amount).toBe(29.9);
    expect(orders[1].productName).toContain('坚果');

    const matched = matchOrdersToTransactions(orders, txs, [], DEFAULT_CATEGORIES);
    expect(matched.length).toBe(2);
    // ¥68.90 打底袜 -> 自动对齐 12-24 拼多多先用后付并识别为「穿搭」
    expect(matched[0].matchedTransactionId).toBeTruthy();
    expect(matched[0].suggestedCategoryId).toBe('fashion');
    // ¥29.90 每日坚果 -> 自动对齐 12-23 上海寻梦先用后付并识别为「饮食」
    expect(matched[1].matchedTransactionId).toBeTruthy();
    expect(matched[1].suggestedCategoryId).toBe('food');
  });

  it('isolates API keys and preserves custom endpoints across Vision AI preset switches', () => {
    const zhipuInitial = {
      presetId: 'zhipu' as const,
      endpoint: VISION_AI_PRESETS[0].endpoint,
      model: 'glm-4v-flash',
      apiKey: 'zhipu-secret-key',
      presetKeys: { zhipu: 'zhipu-secret-key' },
    };

    // 切到通义千问：绝不能残留智谱 Key
    const qwenState = switchVisionPreset(zhipuInitial, 'qwen');
    expect(qwenState.presetId).toBe('qwen');
    expect(qwenState.apiKey).toBe('');

    // 切到自定义接口并填写自定义 URL，再切到 DeepSeek 再切回自定义：自定义 URL 应保留，Key 严格隔离
    const customState = {
      ...switchVisionPreset(qwenState, 'custom'),
      endpoint: 'https://my-proxy.example.com/v1/chat/completions',
      model: 'my-vision-model',
      apiKey: 'custom-key-123',
    };
    const deepseekState = switchVisionPreset(customState, 'deepseek');
    expect(deepseekState.apiKey).toBe('');
    expect(deepseekState.model).toBe('deepseek-flash');

    const backToCustom = switchVisionPreset(deepseekState, 'custom');
    expect(backToCustom.endpoint).toBe('https://my-proxy.example.com/v1/chat/completions');
    expect(backToCustom.apiKey).toBe('custom-key-123');

    const backToZhipu = switchVisionPreset(backToCustom, 'zhipu');
    expect(backToZhipu.apiKey).toBe('zhipu-secret-key');

    // 切换不同 AI 厂商时应保留「本地无法识别时自动授权调用 AI」偏好
    const authorized = switchVisionPreset({ ...backToZhipu, autoClassifyUnknown: true }, 'deepseek');
    expect(authorized.autoClassifyUnknown).toBe(true);
  });

  it('matches cross-import refund rows against previously imported expenses to offset them to 0', () => {
    const existingExpense: Transaction = {
      id: 'tx_prev_coat',
      type: 'expense',
      amount: 299,
      categoryId: 'fashion',
      title: '优衣库官方旗舰店',
      merchant: '优衣库官方旗舰店',
      product: '摇粒绒外套',
      date: '2026-12-10',
      time: '14:00',
      timestamp: new Date(2026, 11, 10, 14, 0).getTime(),
      source: 'wechat',
      externalId: '420000202612109999',
    };

    const laterRefundCsv = `微信支付账单明细
交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注
2026-12-15 09:20:00,商户消费退款,优衣库官方旗舰店,退款-摇粒绒外套,收入,¥299.00,零钱,已存入零钱,420000202612158888,M_RF_1,/
`;

    const parsed = parseBillText(
      laterRefundCsv,
      'wechat_later_refund.csv',
      [existingExpense],
      [],
      DEFAULT_CATEGORIES
    );

    expect(parsed.items.length).toBe(1);
    expect(parsed.items[0].isPairedRefund).toBe(true);
    expect(parsed.items[0].selected).toBe(false);
    expect(parsed.matchedExistingRefunds).toHaveLength(1);
    expect(parsed.matchedExistingRefunds?.[0].transactionId).toBe('tx_prev_coat');
    expect(parsed.matchedExistingRefunds?.[0].refundAmount).toBe(299);
  });

  it('handles color-modifier disambiguation, food/digital traps, unseen local shop patterns, and local history learning', () => {
    const classify = (merchant: string, product: string, history: Transaction[] = []) =>
      categorizeTransaction(
        { type: 'expense', merchant, product },
        [],
        DEFAULT_CATEGORIES,
        history.length > 0 ? buildLocalLearningIndex(history) : undefined
      );

    // 颜色修饰词绝不能把穿搭误判为饮食
    expect(classify('淘宝平台商户', '2026新款奶茶色显瘦阔腿裤女').categoryId).toBe('fashion');
    expect(classify('拼多多平台商户', '冬季咖啡色双面呢羊毛大衣').categoryId).toBe('fashion');
    expect(classify('淘宝平台商户', '夏季牛油果绿碎花连衣裙').categoryId).toBe('fashion');

    // 各类袜子与日常高频食物精准识别
    expect(classify('淘宝平台商户', '纯棉抗菌防臭男袜5双装').categoryId).toBe('fashion');
    expect(classify('拼多多平台商户', '秋冬加厚中筒运动袜').categoryId).toBe('fashion');
    expect(classify('淘宝平台商户', '卫龙魔芋爽香辣素毛肚零食').categoryId).toBe('food');
    expect(classify('美团', '爆浆可颂牛角包吐司').categoryId).toBe('food');
    expect(classify('鲜丰水果', '阳光玫瑰青提与草莓').categoryId).toBe('food');
    expect(classify('街边摊', '烤淀粉肠两根').categoryId).toBe('food');

    // 易误判消歧：苹果醋/小米粥->饮食，猫眼美甲->美妆，手机钢化膜->数码
    expect(classify('京东自营', '天地壹号苹果醋饮料整箱').categoryId).toBe('food');
    expect(classify('拼多多平台商户', '山西农家新米黄小米粥专用2斤').categoryId).toBe('food');
    expect(classify('淘宝平台商户', '纯手工猫眼美甲穿戴甲片短款').categoryId).toBe('beauty');
    expect(classify('淘宝平台商户', 'iPhone16 防窥钢化膜手机贴膜').categoryId).toBe('digital');

    // 词库未收录的线下小店名称通过正则后缀自动识别
    expect(classify('阿强秘制粉馆', '扫码付款').categoryId).toBe('food');
    expect(classify('雅丝时尚发艺', '扫码付款').categoryId).toBe('beauty');
    expect(classify('康宁社区诊所', '扫码付款').categoryId).toBe('health');

    // 纯个人人名扫码（无任何线索）应标记为待确认 fallback
    const personalQr = classify('王先生', '扫二维码付款');
    expect(personalQr.categoryId).toBe('other_expense');
    expect(personalQr.confidence).toBe('low');

    // 本地历史自学习：用户曾手动将「老王便民小摊」归入饮食后，下次无需规则直接学会
    const history: Transaction[] = [
      {
        id: 'hist_1',
        type: 'expense',
        amount: 12,
        categoryId: 'food',
        title: '老王便民小摊',
        merchant: '老王便民小摊',
        date: '2026-12-20',
        time: '08:15',
        timestamp: 1,
        source: 'wechat',
        matchReason: 'manual',
      },
    ];
    const learned = classify('老王便民小摊', '扫二维码付款', history);
    expect(learned.categoryId).toBe('food');
    expect(learned.matchReason).toBe('history_learned');

    // 本地 N-Gram 机器推断：词库未收录的新生词/长尾商品，借助历史同类特征自动泛化
    const mlHistory: Transaction[] = [
      {
        id: 'ml_1',
        type: 'expense',
        amount: 35,
        categoryId: 'food',
        title: '现烤椒盐脆皮锅盔',
        merchant: '街口阿婆',
        product: '现烤椒盐脆皮锅盔',
        date: '2026-12-20',
        time: '12:10',
        timestamp: 1,
        source: 'wechat',
        matchReason: 'manual',
      },
      {
        id: 'ml_2',
        type: 'expense',
        amount: 28,
        categoryId: 'food',
        title: '梅干菜脆皮锅盔',
        merchant: '街口阿婆',
        product: '梅干菜脆皮锅盔',
        date: '2026-12-21',
        time: '12:20',
        timestamp: 2,
        source: 'wechat',
        matchReason: 'manual',
      },
    ];
    const mlInferred = classify('未收录新档口', '鲜肉椒盐脆皮锅盔', mlHistory);
    expect(mlInferred.categoryId).toBe('food');
    expect(['ml_inferred', 'product_keyword']).toContain(mlInferred.matchReason);
  });

  it('computes yearly and multi-year statistics accurately and fast on 10,000+ transactions', () => {
    const bulkTxs: Transaction[] = [];
    const years = ['2024', '2025', '2026'];
    const cats = ['food', 'fashion', 'transport', 'daily'];

    for (let i = 0; i < 10_000; i++) {
      const yr = years[i % years.length];
      const month = String((Math.floor(i / years.length) % 12) + 1).padStart(2, '0');
      const day = String((Math.floor(i / 36) % 28) + 1).padStart(2, '0');
      const isIncome = i % 20 === 0;
      bulkTxs.push({
        id: `bulk_${i}`,
        type: isIncome ? 'income' : 'expense',
        amount: isIncome ? 500 : 25 + (i % 50),
        categoryId: isIncome ? 'salary' : cats[i % cats.length],
        title: `测试账单_${i}`,
        date: `${yr}-${month}-${day}`,
        time: '12:00',
        timestamp: 1700000000000 + i * 1000,
        source: i % 2 === 0 ? 'wechat' : 'alipay',
      });
    }

    const start = performance.now();
    const yearly = computePeriodStats(bulkTxs, DEFAULT_CATEGORIES, {
      scope: 'year',
      type: 'expense',
      selectedMonth: '2026-12',
      selectedYear: '2026',
    });
    const allYears = computePeriodStats(bulkTxs, DEFAULT_CATEGORIES, {
      scope: 'all',
      type: 'expense',
      selectedMonth: '2026-12',
      selectedYear: '2026',
    });
    const elapsedMs = performance.now() - start;

    expect(yearly.availableYears).toEqual(['2026', '2025', '2024']);
    expect(yearly.periodPoints).toHaveLength(12);
    expect(yearly.txCount).toBeGreaterThan(3000);
    expect(yearly.activeMonthsCount).toBe(12);
    expect(yearly.monthlyAverage).toBeGreaterThan(0);
    // 每个分类最多只保留 Top 5，防止万级数据内存膨胀
    for (const c of yearly.categoryRanking) {
      expect(c.topItems.length).toBeLessThanOrEqual(5);
    }
    expect(allYears.periodPoints.map((p) => p.key)).toEqual(['2024', '2025', '2026']);
    expect(elapsedMs).toBeLessThan(300);
  });

  it('recognizes WeChat/Alipay red packets and smart personal transfers as red_packet while excluding AA/loan/corporate transfers', () => {
    const classifyIncome = (params: {
      amount: number;
      merchant?: string;
      product?: string;
      note?: string;
      rawCategory?: string;
      transferRedPacketMax?: number;
    }) =>
      categorizeTransaction(
        {
          type: 'income',
          ...params,
        },
        [],
        DEFAULT_CATEGORIES
      );

    // 1. 真实微信群红包（交易对方和商品均为 /，仅交易类型为微信红包）
    expect(
      classifyIncome({
        amount: 16.42,
        rawCategory: '微信红包（群红包）',
      }).categoryId
    ).toBe('red_packet');

    // 2. 突破微信 200 元上限的吉利数字大额个人转账（520 / 888 / 1314 / 88.88）
    expect(
      classifyIncome({
        amount: 520,
        merchant: '张三',
        product: '转账备注:微信转账',
        rawCategory: '转账',
        transferRedPacketMax: 0, // 即使关闭普通小额转账，吉利金额依然识别为红包
      }).categoryId
    ).toBe('red_packet');

    expect(
      classifyIncome({
        amount: 1314,
        merchant: '李四',
        product: '转账备注:微信转账',
        rawCategory: '转账',
      }).categoryId
    ).toBe('red_packet');

    // 3. 带节日/生日祝福备注的大额转账（不限金额）
    expect(
      classifyIncome({
        amount: 2000,
        merchant: '王五',
        product: '转账备注:生日快乐天天开心',
        rawCategory: '转账',
      }).categoryId
    ).toBe('red_packet');

    // 4. 亲友长辈发来的大额转账（不限金额）
    expect(
      classifyIncome({
        amount: 3000,
        merchant: '老爸',
        product: '转账备注:微信转账',
        rawCategory: '转账',
      }).categoryId
    ).toBe('red_packet');

    // 5. 普通朋友常规小额转账（默认 <= 1000 自动视为红包）
    expect(
      classifyIncome({
        amount: 200,
        merchant: '陈同学',
        product: '转账备注:微信转账',
        rawCategory: '转账',
        transferRedPacketMax: 1000,
      }).categoryId
    ).toBe('red_packet');

    // 6. 排除项：AA 平摊、还钱、超过阈值的非吉利大额无备注转账、公司打款 -> 绝不误判为红包
    expect(
      classifyIncome({
        amount: 185,
        merchant: '陈同学',
        product: '转账备注:聚餐AA平摊',
        rawCategory: '转账',
        transferRedPacketMax: 1000,
      }).categoryId
    ).toBe('other_income');

    expect(
      classifyIncome({
        amount: 3500,
        merchant: '赵六',
        product: '转账备注:微信转账',
        rawCategory: '转账',
        transferRedPacketMax: 1000,
      }).categoryId
    ).toBe('other_income');

    expect(
      classifyIncome({
        amount: 600,
        merchant: '某某网络科技有限公司',
        product: '转账',
        rawCategory: '转账',
        transferRedPacketMax: 1000,
      }).categoryId
    ).not.toBe('red_packet');
  });

  it('clears pending review state immediately once user confirms any category including other_expense or other_income', () => {
    const pendingExpense: Transaction = {
      id: 'tx_pend_1',
      type: 'expense',
      amount: 28,
      categoryId: 'other_expense',
      title: '王先生',
      merchant: '王先生',
      date: '2026-12-25',
      time: '12:00',
      timestamp: 1,
      source: 'wechat',
      matchReason: 'fallback',
    };
    expect(isPendingReviewBill(pendingExpense)).toBe(true);

    // 用户在待确认里明确选择「其他」并保存后，必须立即退出待确认
    const confirmedAsOther: Transaction = {
      ...pendingExpense,
      categoryId: 'other_expense',
      matchReason: 'manual',
      needsDetail: false,
    };
    expect(isPendingReviewBill(confirmedAsOther)).toBe(false);
    expect(isUnclearBill(confirmedAsOther)).toBe(false);

    // 收入「其他收入」同理
    const confirmedIncome: Transaction = {
      ...pendingExpense,
      type: 'income',
      categoryId: 'other_income',
      matchReason: 'manual',
      needsDetail: false,
    };
    expect(isPendingReviewBill(confirmedIncome)).toBe(false);
  });

  it('auto-ignores refunded or closed orders in Vision AI JSON and pasted text while keeping valid orders with promo tags', () => {
    const aiJson = JSON.stringify([
      {
        productName: '秋冬加厚纯棉男袜5双装',
        shopName: '暖足旗舰店',
        amount: 29.9,
        orderDate: '2026-12-24',
        status: '交易成功',
        isRefunded: false,
      },
      {
        productName: '冬季羽绒服女长款',
        shopName: '某服饰店',
        amount: 399,
        orderDate: '2026-12-23',
        status: '退款成功',
        isRefunded: true,
      },
      {
        productName: '蓝牙耳机降噪款',
        shopName: '某数码店',
        amount: 129,
        orderDate: '2026-12-22',
        status: '已退款',
      },
      {
        productName: '未付款商品',
        shopName: '某店',
        amount: 55,
        status: '交易关闭',
      },
    ]);

    const parsed = parseJsonOrdersFromAIContent(aiJson, 'test.jpg');
    expect(parsed.orders).toHaveLength(1);
    expect(parsed.orders[0].productName).toBe('秋冬加厚纯棉男袜5双装');
    expect(parsed.ignoredRefundCount).toBe(3);

    // 粘贴文本 / 本地 OCR：应自动过滤「退款成功」，但绝不能误杀含「退货包运费 / 极速退款」商家标签的正常订单
    const pastedWithRefund = `某某鞋服店 >  退款成功
冬季保暖雪地靴加绒防滑
实付 ¥158.00
2026-12-22

三只松鼠官方旗舰店 >  已签收
每日坚果大礼包 750g
退货包运费 极速退款
先用后付 实付 ¥29.90
2026-12-24`;

    const extracted = extractOrdersFromText(pastedWithRefund);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].amount).toBe(29.9);
    expect(extracted[0].productName).toContain('每日坚果');
  });

  it('requires name + amount verification (or unclear e-commerce BNPL + date) and refuses to blindly match by amount alone', () => {
    const bills: Transaction[] = [
      {
        id: 'tx_luckin',
        type: 'expense',
        amount: 29.9,
        categoryId: 'food',
        title: '瑞幸咖啡',
        merchant: '瑞幸咖啡',
        product: '生椰拿铁',
        date: '2026-12-24',
        time: '09:00',
        timestamp: 1,
        source: 'wechat',
        matchReason: 'merchant_keyword',
      },
      {
        id: 'tx_person',
        type: 'expense',
        amount: 29.9,
        categoryId: 'other_expense',
        title: '王先生',
        merchant: '王先生',
        product: '扫二维码付款',
        date: '2026-12-24',
        time: '12:00',
        timestamp: 2,
        source: 'wechat',
        matchReason: 'fallback',
      },
      {
        id: 'tx_starbucks',
        type: 'expense',
        amount: 38.0,
        categoryId: 'other_expense',
        title: '星巴克门店',
        merchant: '星巴克门店',
        date: '2026-12-24',
        time: '15:00',
        timestamp: 3,
        source: 'wechat',
        matchReason: 'fallback',
      },
    ];

    const matches = matchOrdersToTransactions(
      [
        {
          id: 'o1',
          productName: '每日坚果零食大礼包',
          shopName: '三只松鼠官方旗舰店',
          amount: 29.9,
          orderDate: '2026-12-24',
        },
        {
          id: 'o2',
          productName: '太妃榛果拿铁大杯',
          shopName: '星巴克咖啡',
          amount: 38.0,
          orderDate: '2026-12-24',
        },
      ],
      bills,
      [],
      DEFAULT_CATEGORIES
    );

    // 29.9 的三只松鼠零食，绝不能仅因数字相同而误绑到 29.9 的瑞幸咖啡或王先生
    expect(matches[0].matchedTransactionId).toBeNull();
    expect(matches[0].selected).toBe(false);
    expect(matches[0].matchBasis).toBe('none');

    // 38.0 的星巴克咖啡，名称 + 金额双重命中，自动确认匹配
    expect(matches[1].matchedTransactionId).toBe('tx_starbucks');
    expect(matches[1].selected).toBe(true);
    expect(matches[1].matchBasis).toBe('name_and_amount');

    // 粘贴纯商品名称（不带价格）也应直接提取并自动归类，且优先绑定当前焦点账单
    const nameOnlyOrders = extractOrdersFromText('冬季纯棉抗菌中筒男袜5双装\n每日坚果混合干果大礼包');
    expect(nameOnlyOrders).toHaveLength(2);
    expect(nameOnlyOrders[0].amount).toBe(0);
    const nameMatched = matchOrdersToTransactions(
      [nameOnlyOrders[0]],
      bills,
      [],
      DEFAULT_CATEGORIES,
      { focusTransactionId: 'tx_person' }
    );
    expect(nameMatched[0].matchedTransactionId).toBe('tx_person');
    expect(nameMatched[0].suggestedCategoryId).toBe('fashion');
    expect(nameMatched[0].selected).toBe(true);
  });

  it('classifies expanded v3 built-in spending and income categories accurately without breaking existing rules', () => {
    const clsExp = (merchant: string, product: string) =>
      categorizeTransaction({ type: 'expense', merchant, product }, [], DEFAULT_CATEGORIES).categoryId;
    const clsInc = (merchant: string, product: string) =>
      categorizeTransaction({ type: 'income', merchant, product }, [], DEFAULT_CATEGORIES).categoryId;

    expect(clsExp('顺丰速运', '同城寄件运费')).toBe('shipping');
    expect(clsExp('得力官方旗舰店', 'A4打印纸订书机办公用品')).toBe('office');
    expect(clsExp('天鹅到家', '家庭深度保洁阿姨')).toBe('repair');
    expect(clsExp('泰洁干洗店', '羽绒服干洗护理')).toBe('laundry');
    expect(clsExp('酒仙网', '五粮液第八代白酒礼盒')).toBe('alcohol_tobacco');
    expect(clsExp('泡泡玛特', 'LABUBU 盲盒手办')).toBe('hobbies');
    expect(clsExp('周大福官方店', '足金黄金吊坠项链')).toBe('jewelry');
    expect(clsExp('腾讯公益', '爱心捐赠')).toBe('charity');
    expect(clsExp('国家税务总局', '个人所得税补税')).toBe('tax_fine');
    expect(clsExp('腾讯天游', '王者荣耀点券充值')).toBe('gaming');
    expect(clsExp('Steam', '黑神话悟空')).toBe('gaming');
    expect(clsExp('网鱼网咖', '包间上网费')).toBe('gaming');

    expect(clsInc('爸爸', '本月生活费')).toBe('allowance');
    expect(clsInc('招商证券', '股票分红派息')).toBe('dividend');
    expect(clsInc('学校财务处', '国家励志奖学金')).toBe('scholarship');
  });

  it('parses Chinese bank statements (CMB split cols & ICBC/CCB signed/compact date) with auto-categorization and proxy warning', () => {
    const cmbRes = parseBillText(
      SAMPLE_BANK_CSV,
      '招商银行交易流水_20261225.csv',
      [],
      [],
      DEFAULT_CATEGORIES
    );
    expect(cmbRes.platform).toBe('bank');
    expect(cmbRes.bankName).toBe('招商银行');
    expect(cmbRes.items.length).toBe(7);

    const byTitle = (kw: string) =>
      cmbRes.items.find((i) => i.title.includes(kw) || (i.product || '').includes(kw));

    expect(byTitle('工资')?.type).toBe('income');
    expect(byTitle('工资')?.categoryId).toBe('salary');
    expect(byTitle('瑞幸')?.type).toBe('expense');
    expect(byTitle('瑞幸')?.categoryId).toBe('food');
    expect(byTitle('中石化')?.categoryId).toBe('car');
    expect(byTitle('万科物业')?.categoryId).toBe('housing');
    expect(byTitle('朝朝宝')?.isNeutral).toBe(true);
    expect(byTitle('朝朝宝')?.selected).toBe(false);
    expect(byTitle('星巴克')?.type).toBe('income');
    // 提醒用户包含财付通/微信支付代扣流水避免重复计算
    expect(cmbRes.warnings.some((w) => w.includes('代扣'))).toBe(true);

    // 工商/建设银行常见「紧凑日期 YYYYMMDD + 正负号单列金额 + 摘要/对方户名」格式
    const icbcCsv = `中国工商银行借记卡账户历史明细
交易日期,摘要,交易金额,账户余额,对方户名
20261224,顺丰速运寄件,-23.00,15000.00,顺丰速运有限公司
20261223,股票分红派息,+520.00,15023.00,招商证券
`;
    const icbcRes = parseBillText(icbcCsv, 'icbc_202612.csv', [], [], DEFAULT_CATEGORIES);
    expect(icbcRes.platform).toBe('bank');
    expect(icbcRes.bankName).toBe('工商银行');
    expect(icbcRes.items).toHaveLength(2);
    const sf = icbcRes.items.find((i) => i.merchant?.includes('顺丰'));
    expect(sf?.date).toBe('2026-12-24');
    expect(sf?.type).toBe('expense');
    expect(sf?.amount).toBe(23);
    expect(sf?.categoryId).toBe('shipping');
    const div = icbcRes.items.find((i) => (i.product || '').includes('分红'));
    expect(div?.type).toBe('income');
    expect(div?.categoryId).toBe('dividend');

    // 银行卡「充值 / 转出 / 提现」默认过滤不计入；但加油卡/话费/游戏等真实消费充值应保留
    const bankTopupCsv = `招商银行交易流水
交易日期,交易时间,收入,支出,余额,交易类型,交易摘要,对手信息
2026-12-25,10:00:00,,500.00,10000.00,充值,微信零钱充值,财付通
2026-12-24,11:00:00,,2000.00,10500.00,转账转出,跨行转出,张三
2026-12-23,12:00:00,,100.00,12500.00,充值,手机话费充值,中国移动
2026-12-22,13:00:00,,300.00,12600.00,充值,加油卡充值,中石化
`;
    const topupRes = parseBillText(bankTopupCsv, 'cmb_topup.csv', [], [], DEFAULT_CATEGORIES);
    const findRow = (kw: string) => topupRes.items.find((i) => (i.product || '').includes(kw));
    expect(findRow('微信零钱充值')?.isNeutral).toBe(true);
    expect(findRow('微信零钱充值')?.selected).toBe(false);
    expect(findRow('跨行转出')?.isNeutral).toBe(true);
    expect(findRow('跨行转出')?.selected).toBe(false);
    expect(findRow('手机话费充值')?.isNeutral).toBe(false);
    expect(findRow('手机话费充值')?.selected).toBe(true);
    expect(findRow('手机话费充值')?.categoryId).toBe('telecom');
    expect(findRow('加油卡充值')?.isNeutral).toBe(false);
    expect(findRow('加油卡充值')?.selected).toBe(true);
    expect(findRow('加油卡充值')?.categoryId).toBe('car');
  });

  it('classifies phone bill recharges accurately into telecom without digital clashes', () => {
    const classify = (merchant: string, product: string) =>
      categorizeTransaction({ type: 'expense', merchant, product }, [], DEFAULT_CATEGORIES);

    expect(classify('淘宝平台商户', '手机话费快充100元').categoryId).toBe('telecom');
    expect(classify('联通网上营业厅', '话费充值50元').categoryId).toBe('telecom');
    expect(classify('中国移动', '10086话费慢充').categoryId).toBe('telecom');
    expect(classify('中国电信', '电信宽带费').categoryId).toBe('telecom');
    expect(classify('京东自营', '小米10000mAh移动电源快充充电宝').categoryId).toBe('digital');
  });

  it('reconstructs multi-page Chinese bank PDF tables (wrapped lines + repeated headers) and fixes bank edge cases', () => {
    // 模拟招商银行电子流水 PDF 坐标片段（含空格拆分表头、跨页重复表头、长对手名换行）
    const pages = [
      {
        pageIndex: 0,
        items: [
          { x: 40, y: 780, width: 140, str: '招商银行交易流水' },
          // 表头行
          { x: 40, y: 740, width: 55, str: '记 账 日 期' },
          { x: 110, y: 740, width: 28, str: '货币' },
          { x: 160, y: 740, width: 50, str: '交 易 金 额' },
          { x: 240, y: 740, width: 48, str: '联机余额' },
          { x: 320, y: 740, width: 48, str: '交易摘要' },
          { x: 410, y: 740, width: 50, str: '对手信息' },
          // 第 1 条（含换行续行）
          { x: 40, y: 715, width: 58, str: '2026-12-25' },
          { x: 110, y: 715, width: 24, str: 'CNY' },
          { x: 160, y: 715, width: 38, str: '-28.50' },
          { x: 240, y: 715, width: 48, str: '12,300.00' },
          { x: 320, y: 715, width: 40, str: '快捷支付' },
          { x: 410, y: 715, width: 52, str: '瑞幸咖啡' },
          { x: 410, y: 702, width: 64, str: '(上海)有限公司' },
          // 页脚噪声
          { x: 240, y: 40, width: 50, str: '第 1 页 共 2 页' },
        ],
      },
      {
        pageIndex: 1,
        items: [
          // 跨页重复表头
          { x: 40, y: 740, width: 55, str: '记账日期' },
          { x: 110, y: 740, width: 28, str: '货币' },
          { x: 160, y: 740, width: 50, str: '交易金额' },
          { x: 240, y: 740, width: 48, str: '联机余额' },
          { x: 320, y: 740, width: 48, str: '交易摘要' },
          { x: 410, y: 740, width: 50, str: '对手信息' },
          // 第 2 条（收入）
          { x: 40, y: 715, width: 58, str: '2026-12-20' },
          { x: 110, y: 715, width: 24, str: 'CNY' },
          { x: 160, y: 715, width: 48, str: '+15,000.00' },
          { x: 240, y: 715, width: 48, str: '12,328.50' },
          { x: 320, y: 715, width: 40, str: '代发工资' },
          { x: 410, y: 715, width: 56, str: '某科技公司' },
        ],
      },
    ];

    const recon = reconstructPdfTableRows(pages);
    expect(recon.usedFallback).toBe(false);
    const pdfParsed = parseBillRows(recon.rows, 'cmb_statement.pdf', 'PDF (2 页)', [], [], DEFAULT_CATEGORIES);
    expect(pdfParsed.platform).toBe('bank');
    expect(pdfParsed.bankName).toBe('招商银行');
    expect(pdfParsed.items).toHaveLength(2);
    const coffee = pdfParsed.items.find((i) => (i.merchant || '').includes('瑞幸咖啡'));
    expect(coffee?.type).toBe('expense');
    expect(coffee?.amount).toBe(28.5);
    expect(coffee?.merchant).toContain('上海');
    expect(coffee?.categoryId).toBe('food');
    const salary = pdfParsed.items.find((i) => (i.product || '').includes('工资'));
    expect(salary?.type).toBe('income');
    expect(salary?.amount).toBe(15000);

    // 银行 CSV 边界情况：全角括号「发生额（支出）/ 发生额（收入）」及带 DR/CR 后缀金额
    const edgeCsv = `中国建设银行个人活期账户交易明细
交易日期,摘要,发生额（支出）,发生额（收入）,账户余额,对方户名
2026-12-24,美团外卖,36.80,,8000.00,美团平台商户
2026-12-23,报销款,,200.00,8036.80,公司财务
`;
    const edgeRes = parseBillText(edgeCsv, 'ccb_edge.csv', [], [], DEFAULT_CATEGORIES);
    expect(edgeRes.platform).toBe('bank');
    expect(edgeRes.bankName).toBe('建设银行');
    expect(edgeRes.items).toHaveLength(2);
    expect(edgeRes.items.find((i) => (i.product || '').includes('美团'))?.type).toBe('expense');
    expect(edgeRes.items.find((i) => (i.product || '').includes('报销'))?.type).toBe('income');

    // 银行多工作表 Excel（Sheet1 是封面汇总，Sheet2 才是流水明细）
    const wb = XLSX.utils.book_new();
    const coverWs = XLSX.utils.aoa_to_sheet([['中国银行电子对账单封面'], ['户名', '张三'], ['起止日期', '2026-12']]);
    const detailWs = XLSX.utils.aoa_to_sheet([
      ['中国银行交易流水'],
      ['交易日期', '手续费', '余额', '交易金额', '借贷标志', '业务摘要', '对方账户名称'],
      ['2026-12-22', '0.00', '9000.00', '128.00', 'DR', '消费', '优衣库'],
      ['2026-12-21', '0.00', '9128.00', '500.00', 'CR', '退款', '淘宝退款'],
    ]);
    XLSX.utils.book_append_sheet(wb, coverWs, '封面汇总');
    XLSX.utils.book_append_sheet(wb, detailWs, '交易明细');
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return parseBillArrayBuffer(xlsxBuf, 'boc_multi_sheet.xlsx', [], [], DEFAULT_CATEGORIES).then((res) => {
      expect(res.platform).toBe('bank');
      expect(res.bankName).toBe('中国银行');
      expect(res.items).toHaveLength(2);
      const uniqlo = res.items.find((i) => (i.merchant || '').includes('优衣库'));
      expect(uniqlo?.amount).toBe(128);
      expect(uniqlo?.type).toBe('expense');
      expect(uniqlo?.categoryId).toBe('fashion');
    });
  });

  it('computes wallet net worth, liabilities, post-calibration balance deltas, and extracts latest bank balance', () => {
    const t0 = new Date(2026, 11, 10, 12, 0).getTime();
    const tBefore = new Date(2026, 11, 5, 10, 0).getTime();
    const tAfter1 = new Date(2026, 11, 12, 9, 0).getTime();
    const tAfter2 = new Date(2026, 11, 15, 18, 0).getTime();

    const accounts: WalletAccount[] = [
      {
        id: 'acc_cmb',
        name: '招商银行',
        kind: 'bank',
        bankName: '招商银行',
        themeId: 'cmb',
        baseBalance: 10000,
        balanceUpdatedAt: t0,
        includeInTotal: true,
        order: 0,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'acc_credit',
        name: '招行信用卡',
        kind: 'credit',
        themeId: 'obsidian',
        baseBalance: -1500,
        balanceUpdatedAt: t0,
        includeInTotal: true,
        order: 1,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'acc_hidden',
        name: '备用金',
        kind: 'cash',
        themeId: 'gold',
        baseBalance: 5000,
        balanceUpdatedAt: t0,
        includeInTotal: false,
        order: 2,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const txs: Transaction[] = [
      // 校准前的旧交易：不应重复扣除余额
      {
        id: 'tx_old',
        type: 'expense',
        amount: 200,
        categoryId: 'food',
        title: '旧消费',
        date: '2026-12-05',
        time: '10:00',
        timestamp: tBefore,
        source: 'bank',
        bankName: '招商银行',
      },
      // 校准后的新消费：应从 10000 扣除 300 -> 9700
      {
        id: 'tx_new_exp',
        type: 'expense',
        amount: 300,
        categoryId: 'food',
        title: '聚餐',
        date: '2026-12-12',
        time: '09:00',
        timestamp: tAfter1,
        source: 'bank',
        bankName: '招商银行',
      },
      // 校准后的新收入：9700 + 800 -> 10500
      {
        id: 'tx_new_inc',
        type: 'income',
        amount: 800,
        categoryId: 'bonus',
        title: '奖金',
        date: '2026-12-15',
        time: '18:00',
        timestamp: tAfter2,
        source: 'bank',
        bankName: '招商银行',
      },
    ];

    const snap = computeWalletSnapshot(accounts, txs, '2026-12');
    expect(snap.byAccountId.get('acc_cmb')?.currentBalance).toBe(10500);
    expect(snap.byAccountId.get('acc_cmb')?.monthExpense).toBe(500); // 200 + 300
    expect(snap.byAccountId.get('acc_cmb')?.monthIncome).toBe(800);
    expect(snap.totalAssets).toBe(10500); // 不计入 acc_hidden
    expect(snap.totalLiabilities).toBe(1500);
    expect(snap.netWorth).toBe(9000); // 10500 - 1500
    expect(snap.includedCount).toBe(2);

    // 验证银行账单自动提取最新余额
    const bankRes = parseBillText(SAMPLE_BANK_CSV, 'cmb.csv', [], [], DEFAULT_CATEGORIES);
    expect(bankRes.latestBankBalance?.bankName).toBe('招商银行');
    expect(bankRes.latestBankBalance?.balance).toBeGreaterThan(0);
  });

  it('parses QuickAdd screenshot Vision AI JSON with auto-category, source, date, and refund filtering', () => {
    const aiContent = `\`\`\`json
{
  "bills": [
    {
      "type": "expense",
      "amount": 18.5,
      "merchant": "瑞幸咖啡",
      "product": "生椰拿铁",
      "date": "2026-12-27",
      "time": "14:20",
      "source": "wechat",
      "categoryId": "food"
    },
    {
      "type": "expense",
      "amount": 99,
      "merchant": "拼多多",
      "product": "已取消订单",
      "status": "已全额退款",
      "source": "wechat",
      "categoryId": "daily"
    },
    {
      "type": "income",
      "amount": 200,
      "merchant": "微信红包",
      "product": "生日红包",
      "date": "2026-12-27",
      "source": "wechat",
      "categoryId": "red_packet"
    }
  ]
}
\`\`\``;
    const parsed = parseQuickAddBillsFromAIContent(aiContent, DEFAULT_CATEGORIES);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].amount).toBe(18.5);
    expect(parsed[0].categoryId).toBe('food');
    expect(parsed[0].source).toBe('wechat');
    expect(parsed[0].date).toBe('2026-12-27');
    expect(parsed[0].title).toContain('瑞幸咖啡');
    expect(parsed[1].type).toBe('income');
    expect(parsed[1].amount).toBe(200);
    expect(parsed[1].categoryId).toBe('red_packet');
  });

  it('summarizes food varieties and meal counts accurately (e.g. burgers, rice, milk tea)', () => {
    const foodTxs: Transaction[] = [
      { id: 'f1', type: 'expense', amount: 35, categoryId: 'food', title: '麦当劳双层吉士汉堡', date: '2026-12-02', time: '12:10', timestamp: 1, source: 'wechat' },
      { id: 'f2', type: 'expense', amount: 28, categoryId: 'food', title: '塔斯汀中国汉堡', date: '2026-12-05', time: '18:20', timestamp: 2, source: 'alipay' },
      { id: 'f3', type: 'expense', amount: 22, categoryId: 'food', title: '隆江猪脚饭米饭套餐', date: '2026-12-06', time: '12:00', timestamp: 3, source: 'wechat' },
      { id: 'f4', type: 'expense', amount: 25, categoryId: 'food', title: '黄焖鸡米饭', date: '2026-12-08', time: '12:30', timestamp: 4, source: 'wechat' },
      { id: 'f5', type: 'expense', amount: 24, categoryId: 'food', title: '老乡鸡盖饭', date: '2026-12-10', time: '19:00', timestamp: 5, source: 'alipay' },
      { id: 'f6', type: 'expense', amount: 18, categoryId: 'food', title: '霸王茶姬伯牙绝弦', date: '2026-12-11', time: '15:00', timestamp: 6, source: 'wechat' },
      { id: 'f7', type: 'expense', amount: 0, categoryId: 'food', title: '汉堡王退款', date: '2026-12-12', time: '12:00', timestamp: 7, source: 'wechat', isRefunded: true },
    ];

    const summary = computeFoodSummary(foodTxs, {
      scope: 'month',
      selectedMonth: '2026-12',
      selectedYear: '2026',
    });

    expect(summary.totalMeals).toBe(6);
    expect(summary.favorite?.id).toBe('rice');
    expect(summary.favorite?.count).toBe(3);
    const burger = summary.varieties.find((v) => v.id === 'burger');
    expect(burger?.count).toBe(2);
    expect(burger?.totalAmount).toBe(63);
    const tea = summary.varieties.find((v) => v.id === 'milktea');
    expect(tea?.count).toBe(1);
  });

  it('parses Android payment notifications locally and extracts bank balances while ignoring OTP/ads', () => {
    const wxPay = parsePaymentNotification({
      id: 'n1',
      packageName: 'com.tencent.mm',
      title: '微信支付',
      text: '微信支付：您向瑞幸咖啡支付了18.50元',
      timestamp: new Date(2026, 11, 27, 9, 30).getTime(),
    });
    expect(wxPay?.type).toBe('expense');
    expect(wxPay?.amount).toBe(18.5);
    expect(wxPay?.source).toBe('wechat');
    expect(wxPay?.merchant).toBe('瑞幸咖啡');

    const wxRecv = parsePaymentNotification({
      id: 'n2',
      packageName: 'com.tencent.mm',
      title: '微信支付',
      text: '微信支付收款200.00元',
      timestamp: new Date(2026, 11, 27, 10, 0).getTime(),
    });
    expect(wxRecv?.type).toBe('income');
    expect(wxRecv?.amount).toBe(200);

    const bankSms = parsePaymentNotification({
      id: 'n3',
      packageName: 'com.android.mms',
      title: '95555',
      text: '【招商银行】您尾号3321账户12月27日12:30消费人民币58.00元，商户：优衣库，余额12,340.50元',
      timestamp: new Date(2026, 11, 27, 12, 30).getTime(),
    });
    expect(bankSms?.type).toBe('expense');
    expect(bankSms?.amount).toBe(58);
    expect(bankSms?.source).toBe('bank');
    expect(bankSms?.bankName).toBe('招商银行');
    expect(bankSms?.merchant).toBe('优衣库');
    expect(bankSms?.latestBankBalance?.balance).toBe(12340.5);

    const otp = parsePaymentNotification({
      id: 'n4',
      packageName: 'com.android.mms',
      title: '95555',
      text: '【招商银行】验证码 839201，您正在支付100.00元，请勿泄露。',
      timestamp: Date.now(),
    });
    expect(otp).toBeNull();
  });

  it('collapses single takeaway/flash-buy order detail line items into one grand-total order instead of splitting per food item', () => {
    // 场景 1：AI 同时返回了 3 件单品 + 打包费 + 底部实付款 11.5
    const aiWithTotal = JSON.stringify([
      { productName: '芝士蜂蜜芥末鸡肉元气堡/个', shopName: '7-Eleven便利店(光明天安云谷7435店)', amount: 2.75 },
      { productName: '火腿扒元气堡/个', shopName: '7-Eleven便利店(光明天安云谷7435店)', amount: 2.75 },
      { productName: '山珍五菌卤肉饭/份', shopName: '7-Eleven便利店(光明天安云谷7435店)', amount: 5.2 },
      { productName: '打包费', shopName: '7-Eleven便利店(光明天安云谷7435店)', amount: 0.8 },
      { productName: '实付款', shopName: '7-Eleven便利店(光明天安云谷7435店)', amount: 11.5 },
    ]);
    const res1 = parseJsonOrdersFromAIContent(aiWithTotal, 'takeaway.jpg');
    expect(res1.orders).toHaveLength(1);
    expect(res1.orders[0].amount).toBe(11.5);
    expect(res1.orders[0].productName).toContain('芝士蜂蜜芥末鸡肉元气堡');
    expect(res1.orders[0].productName).toContain('山珍五菌卤肉饭');
    expect(res1.orders[0].productName).not.toContain('打包费');

    // 场景 2：AI 漏掉了底部的「实付款 11.5」，只输出了 3 件单品 + 打包费 0.8
    const aiWithoutTotal = JSON.stringify([
      { productName: '芝士蜂蜜芥末鸡肉元气堡/个', shopName: '7-Eleven便利店', amount: 2.75 },
      { productName: '火腿扒元气堡/个', shopName: '7-Eleven便利店', amount: 2.75 },
      { productName: '山珍五菌卤肉饭/份', shopName: '7-Eleven便利店', amount: 5.2 },
      { productName: '打包费', shopName: '7-Eleven便利店', amount: 0.8 },
    ]);
    const res2 = parseJsonOrdersFromAIContent(aiWithoutTotal, 'takeaway.jpg');
    expect(res2.orders).toHaveLength(1);
    expect(res2.orders[0].amount).toBe(11.5);

    // 场景 3：QuickAdd 识图同样自动把单笔外卖详情页合并为 1 笔 ¥11.5 饮食账单
    const quickAddRaw = JSON.stringify({
      bills: [
        { type: 'expense', amount: 2.75, merchant: '7-Eleven便利店', product: '芝士蜂蜜芥末鸡肉元气堡/个', categoryId: 'food' },
        { type: 'expense', amount: 2.75, merchant: '7-Eleven便利店', product: '火腿扒元气堡/个', categoryId: 'food' },
        { type: 'expense', amount: 5.2, merchant: '7-Eleven便利店', product: '山珍五菌卤肉饭/份', categoryId: 'food' },
        { type: 'expense', amount: 0.8, merchant: '7-Eleven便利店', product: '打包费', categoryId: 'food' },
      ],
    });
    const quickMerged = parseQuickAddBillsFromAIContent(quickAddRaw, DEFAULT_CATEGORIES);
    expect(quickMerged).toHaveLength(1);
    expect(quickMerged[0].amount).toBe(11.5);
    expect(quickMerged[0].categoryId).toBe('food');
    expect(quickMerged[0].title).toContain('元气堡');

    // 场景 4：多笔不同店铺的订单列表绝不能误合并
    const multiShopRaw = JSON.stringify([
      { productName: '生椰拿铁', shopName: '瑞幸咖啡', amount: 9.9 },
      { productName: '纯棉男袜', shopName: '优衣库', amount: 39.9 },
      { productName: '无线鼠标', shopName: '京东自营', amount: 49.8 },
    ]);
    const resMulti = parseJsonOrdersFromAIContent(multiShopRaw, 'list.jpg');
    expect(resMulti.orders).toHaveLength(3);
  });

  it('supports custom food rules, convenience/canteen fallback, multi-dish scoring, and merchant self-learning in foodSummary', () => {
    const txs: Transaction[] = [
      // 1. 多菜品合单：2 个元气堡 + 1 个卤肉饭 -> 优先按具体食物命中分归入汉堡炸鸡（不误判为便利店）
      {
        id: 'fl_1',
        type: 'expense',
        amount: 11.5,
        categoryId: 'food',
        title: '7-Eleven便利店 · 芝士蜂蜜芥末鸡肉元气堡+火腿扒元气堡+山珍五菌卤肉饭',
        merchant: '7-Eleven便利店',
        product: '芝士蜂蜜芥末鸡肉元气堡+火腿扒元气堡+山珍五菌卤肉饭',
        date: '2026-12-27',
        time: '22:58',
        timestamp: 1,
        source: 'wechat',
      },
      // 2. 历史店铺自学习：先有明确吃面记录，后续同店「扫码付款」自动学会归为面条拉面
      {
        id: 'fl_2',
        type: 'expense',
        amount: 18,
        categoryId: 'food',
        title: '阿强小吃 · 招牌牛肉拉面',
        merchant: '阿强小吃',
        product: '招牌牛肉拉面',
        date: '2026-11-10',
        time: '12:00',
        timestamp: 2,
        source: 'wechat',
      },
      {
        id: 'fl_3',
        type: 'expense',
        amount: 20,
        categoryId: 'food',
        title: '阿强小吃',
        merchant: '阿强小吃',
        product: '扫码付款',
        date: '2026-12-20',
        time: '12:15',
        timestamp: 3,
        source: 'wechat',
      },
      // 3. 用户自定义食物规则（最高优先级，支持新建品类）
      {
        id: 'fl_4',
        type: 'expense',
        amount: 15,
        categoryId: 'food',
        title: '校门口秘制臭豆腐',
        date: '2026-12-22',
        time: '21:30',
        timestamp: 4,
        source: 'alipay',
      },
      // 4. 无具体商品名时，便利店与食堂走通用兜底，不再全堆在「其他餐饮」
      {
        id: 'fl_5',
        type: 'expense',
        amount: 12,
        categoryId: 'food',
        title: '深圳理工大学第一食堂',
        date: '2026-12-23',
        time: '12:10',
        timestamp: 5,
        source: 'wechat',
      },
    ];

    const summary = computeFoodSummary(txs, {
      scope: 'month',
      selectedMonth: '2026-12',
      selectedYear: '2026',
      customFoodRules: [
        {
          id: 'fr_1',
          keyword: '臭豆腐|铁板鱿鱼',
          varietyId: 'custom_night_snack',
          varietyLabel: '校园夜宵',
          emoji: '🍢',
          enabled: true,
          createdAt: '2026-12-27T00:00:00Z',
        },
      ],
    });

    expect(summary.totalMeals).toBe(4);
    expect(summary.learnedCount).toBe(1);
    expect(summary.varieties.find((v) => v.id === 'burger')?.count).toBe(1);
    expect(summary.varieties.find((v) => v.id === 'noodles')?.count).toBe(1);
    expect(summary.varieties.find((v) => v.id === 'custom_night_snack')?.count).toBe(1);
    expect(summary.varieties.find((v) => v.id === 'canteen')?.count).toBe(1);
    expect(summary.varieties.find((v) => v.id === 'other_food')).toBeUndefined();
  });

  it('updates wallet balances immediately on uncalibrated cards, manual add/import with walletSyncAt, and prevents double-count after re-calibration', () => {
    const tHistorical = new Date(2026, 11, 27, 22, 58).getTime();
    const tCalibrate1 = new Date(2026, 11, 28, 23, 0, 0).getTime();
    const tManualImport = new Date(2026, 11, 28, 23, 5, 0).getTime();
    const tCalibrate2 = new Date(2026, 11, 28, 23, 10, 0).getTime();

    const accounts: WalletAccount[] = [
      {
        id: 'acc_wechat',
        name: '微信',
        kind: 'wechat',
        themeId: 'wechat',
        baseBalance: 1000,
        balanceUpdatedAt: tCalibrate1,
        includeInTotal: true,
        order: 0,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'acc_alipay',
        name: '支付宝',
        kind: 'alipay',
        themeId: 'alipay',
        baseBalance: 0,
        balanceUpdatedAt: 0, // 从未校准过的默认卡片
        includeInTotal: true,
        order: 1,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const txs: Transaction[] = [
      // 校准前已存在的历史微信消费（不应重复扣减）
      {
        id: 'w_old',
        type: 'expense',
        amount: 50,
        categoryId: 'food',
        title: '旧外卖',
        date: '2026-12-27',
        time: '12:00',
        timestamp: tHistorical,
        source: 'wechat',
      },
      // 校准后手动导入/补记的微信账单（账单发生时间早于校准点，但 walletSyncAt 晚于校准点 -> 必须立即扣减！）
      {
        id: 'w_imported_now',
        type: 'expense',
        amount: 11.5,
        categoryId: 'food',
        title: '7-Eleven 外卖',
        date: '2026-12-27',
        time: '22:58',
        timestamp: tHistorical,
        walletSyncAt: tManualImport,
        source: 'wechat',
      },
      // 未校准的支付宝卡片导入了一笔收入和一笔支出 -> 必须实时反映净余额，不再卡在 0
      {
        id: 'a_inc',
        type: 'income',
        amount: 200,
        categoryId: 'red_packet',
        title: '红包',
        date: '2026-12-28',
        time: '10:00',
        timestamp: tHistorical,
        source: 'alipay',
      },
      {
        id: 'a_exp',
        type: 'expense',
        amount: 35,
        categoryId: 'food',
        title: '午饭',
        date: '2026-12-28',
        time: '12:00',
        timestamp: tHistorical,
        source: 'alipay',
      },
    ];

    const snap1 = computeWalletSnapshot(accounts, txs, '2026-12');
    expect(snap1.byAccountId.get('acc_wechat')?.currentBalance).toBe(988.5); // 1000 - 11.5
    expect(snap1.byAccountId.get('acc_alipay')?.currentBalance).toBe(165); // 200 - 35

    // 重新校准微信余额后，此前已同步的 w_imported_now 不应被二次扣减
    const recalibrated: WalletAccount[] = [
      { ...accounts[0], baseBalance: 988.5, balanceUpdatedAt: tCalibrate2 },
      accounts[1],
    ];
    const snap2 = computeWalletSnapshot(recalibrated, txs, '2026-12');
    expect(snap2.byAccountId.get('acc_wechat')?.currentBalance).toBe(988.5);
  });

  it('computes per-card statement with base balance, delta, per-transaction before/after balances, and internal transfers', () => {
    const tCal = new Date(2026, 11, 20, 10, 0).getTime();
    const tOld = new Date(2026, 11, 15, 12, 0).getTime();
    const t1 = new Date(2026, 11, 22, 12, 0).getTime();
    const t2 = new Date(2026, 11, 25, 18, 0).getTime();

    const accounts: WalletAccount[] = [
      {
        id: 'acc_cmb',
        name: '招商银行',
        kind: 'bank',
        bankName: '招商银行',
        themeId: 'cmb',
        baseBalance: 5000,
        balanceUpdatedAt: tCal,
        includeInTotal: true,
        order: 0,
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'acc_wx',
        name: '微信',
        kind: 'wechat',
        themeId: 'wechat',
        baseBalance: 200,
        balanceUpdatedAt: tCal,
        includeInTotal: true,
        order: 1,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const txs: Transaction[] = [
      {
        id: 'cmb_old',
        type: 'expense',
        amount: 300,
        categoryId: 'food',
        title: '校准前旧消费',
        date: '2026-12-15',
        time: '12:00',
        timestamp: tOld,
        source: 'bank',
        bankName: '招商银行',
      },
      {
        id: 'cmb_1',
        type: 'expense',
        amount: 120,
        categoryId: 'food',
        title: '超市购物',
        date: '2026-12-22',
        time: '12:00',
        timestamp: t1,
        source: 'bank',
        bankName: '招商银行',
      },
      {
        id: 'cmb_2',
        type: 'income',
        amount: 500,
        categoryId: 'bonus',
        title: '绩效奖金',
        date: '2026-12-25',
        time: '18:00',
        timestamp: t2,
        source: 'bank',
        bankName: '招商银行',
      },
    ];

    const stmt = computeAccountStatement(accounts[0], accounts, txs, [
      {
        id: 'trf_1',
        fromAccountId: 'acc_cmb',
        toAccountId: 'acc_wx',
        amount: 200,
        date: '2026-12-21',
        note: '充值微信零钱',
        createdAt: '2026-12-21T09:00:00.000Z',
      },
    ]);

    expect(stmt.baseBalance).toBe(5000);
    expect(stmt.deltaSinceBase).toBe(380); // -120 + 500
    expect(stmt.currentBalance).toBe(5380);
    expect(stmt.totalCount).toBe(4); // 3 txs + 1 transfer

    const row2 = stmt.items.find((i) => i.id === 'cmb_2');
    const row1 = stmt.items.find((i) => i.id === 'cmb_1');
    const rowOld = stmt.items.find((i) => i.id === 'cmb_old');
    const rowTrf = stmt.items.find((i) => i.id === 'trf_1');

    expect(row2?.balanceBefore).toBe(4880);
    expect(row2?.balanceAfter).toBe(5380);
    expect(row1?.balanceBefore).toBe(5000);
    expect(row1?.balanceAfter).toBe(4880);
    expect(rowOld?.countedInBalance).toBe(false);
    expect(rowTrf?.entryType).toBe('transfer_out');
    expect(rowTrf?.title).toContain('微信');
  });

  it('prevents cross-channel, edited-title, screenshot-vs-CSV, and bank-PDF duplicates without false positives', () => {
    const existing: Transaction[] = [
      // 1. 原微信账单（被用户改了商品名并切换支付卡到了招商银行）
      {
        id: 'ex_1',
        type: 'expense',
        amount: 18.59,
        categoryId: 'entertainment',
        title: '法玛斯游戏皮肤',
        merchant: '拼多多平台商户',
        date: '2026-12-28',
        time: '23:07',
        timestamp: new Date(2026, 11, 28, 23, 7).getTime(),
        source: 'bank',
        bankName: '招商银行',
        externalId: 'WX2026122823070001',
      },
      // 2. 通过「+ 识图填单」记入的外卖账单
      {
        id: 'ex_2',
        type: 'expense',
        amount: 11.5,
        categoryId: 'food',
        title: '7-Eleven便利店 · 元气堡+卤肉饭',
        merchant: '7-Eleven便利店',
        product: '元气堡+卤肉饭',
        date: '2026-12-27',
        time: '22:58',
        timestamp: new Date(2026, 11, 27, 22, 58).getTime(),
        source: 'manual',
      },
      // 3. 微信消费（后续再导银行 PDF 时应拦截财付通同日同笔代付）
      {
        id: 'ex_3',
        type: 'expense',
        amount: 12.51,
        categoryId: 'daily',
        title: '清风原木有芯卷纸',
        merchant: '拼多多',
        date: '2026-12-27',
        time: '16:41',
        timestamp: new Date(2026, 11, 27, 16, 41).getTime(),
        source: 'wechat',
      },
      // 4. 早上 08:30 地铁通勤
      {
        id: 'ex_4',
        type: 'expense',
        amount: 3,
        categoryId: 'transport',
        title: '深圳地铁',
        merchant: '深圳地铁',
        date: '2026-12-28',
        time: '08:30',
        timestamp: new Date(2026, 11, 28, 8, 30).getTime(),
        source: 'wechat',
      },
    ];

    const idx = buildDedupIndex(existing);

    // 1) 同订单号跨渠道重导 -> 必须拦截
    const d1 = findDuplicateTransaction(
      {
        type: 'expense',
        amount: 18.59,
        date: '2026-12-28',
        time: '23:07',
        source: 'wechat',
        merchant: '穆勒004号',
        externalId: 'WX2026122823070001',
      },
      idx
    );
    expect(d1?.reason).toBe('同订单号');

    // 2) 截图记账 22:58 后再导微信账单 22:59（名称变美团平台商户）-> 必须拦截
    const d2 = findDuplicateTransaction(
      {
        type: 'expense',
        amount: 11.5,
        date: '2026-12-27',
        time: '22:59',
        source: 'wechat',
        merchant: '美团平台商户',
        product: '美团订单',
      },
      idx
    );
    expect(d2).not.toBeNull();

    // 3) 银行 PDF 无具体时刻(00:00) 财付通代付 12.51 -> 必须拦截
    const d3 = findDuplicateTransaction(
      {
        type: 'expense',
        amount: 12.51,
        date: '2026-12-27',
        time: '00:00',
        source: 'bank',
        merchant: '财付通-微信支付',
      },
      idx
    );
    expect(d3?.reason).toBe('跨账单同笔');

    // 4) 晚上 18:45 再次坐地铁 ¥3.00 -> 相隔 10 小时，绝不能误判重复！
    const d4 = findDuplicateTransaction(
      {
        type: 'expense',
        amount: 3,
        date: '2026-12-28',
        time: '18:45',
        source: 'wechat',
        merchant: '深圳地铁',
      },
      idx
    );
    expect(d4).toBeNull();

    // 5) 双方都有不同官方订单号 -> 即使同分钟同金额也不误判重复
    const d5 = findDuplicateTransaction(
      {
        type: 'expense',
        amount: 18.59,
        date: '2026-12-28',
        time: '23:07',
        source: 'wechat',
        merchant: '拼多多平台商户',
        externalId: 'WX2026122823079999',
      },
      idx
    );
    expect(d5).toBeNull();
  });
});
