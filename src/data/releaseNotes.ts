export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const APP_VERSION = '1.5.8';

/** 云端版本公告牌地址（安卓 APK 启动时自动检测此地址，发现新版即弹窗一键下载覆盖升级） */
export const REMOTE_VERSION_URL = 'https://qingzhang-share.pages.dev/version.json';

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.5.8',
    date: '2026-12-26',
    title: '轻账 v1.5.8 粘贴商品极简升级',
    highlights: [
      '消费与收入分类扩充至 43 个：新增独立「游戏」分类及快递物流、办公文具、维修家政、洗护干洗、烟酒茶礼、潮玩手办、珠宝配饰、公益慈善、税费罚单，以及生活费、分红股息、奖学金（覆盖升级自动合并）',
      '「粘贴文字」不再强制填写价格：直接粘贴或输入商品名字（每行一个）即可自动识别分类，从单笔账单点进还会自动绑定当前账单',
      '新增《隐私保护与免责声明》（首次使用轻量确认，设置页随时可查）',
      '视觉 AI 升级「店名 + 金额」双重验证并自动忽略已退款/关闭订单',
    ],
  },
];

export const LATEST_RELEASE_NOTE = RELEASE_NOTES[0];
