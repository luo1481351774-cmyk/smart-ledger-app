export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const APP_VERSION = '1.5.9';

/** 云端版本公告牌地址（安卓 APK 启动时自动检测此地址，发现新版即弹窗一键下载覆盖升级） */
export const REMOTE_VERSION_URL = 'https://qingzhang-share.pages.dev/version.json';

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.5.9',
    date: '2026-12-26',
    title: '轻账 v1.5.9 多银行导入与全站极简布局升级',
    highlights: [
      '支持 20+ 家主流银行账单导入（招行/工行/建行/农行/中行/交行/邮储/浦发/兴业/中信等 CSV/XLSX/XLS），并内置各银行 App 导出教程',
      '自动过滤银行卡充值/转出/提现/理财等非消费划转，同时强化话费充值（快充/慢充/10086/营业厅）高优先级识别，避免误判到数码',
      '全站极简留白布局升级：设置页改为 4 分段吸顶切换、账单首页双栏概览与提醒条合一、导入页精简卡片层级',
      '记账与改分类弹窗新增「常用分类置顶 + 快捷搜索 + 折叠展开」，43 个分类一秒直达',
      '规则与分类支持原地编辑：点击自定义规则或编辑图标即可修改关键词、收支类型和目标分类，并自动同步同类账单',
    ],
  },
];

export const LATEST_RELEASE_NOTE = RELEASE_NOTES[0];
