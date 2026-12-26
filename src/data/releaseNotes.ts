export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const APP_VERSION = '1.5.1';

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.5.1',
    date: '2026-12-26',
    title: '轻账 v1.5 更新通告',
    highlights: [
      'AI 识别后台保活：识图或导账分类时关闭弹窗、切页面、切微信不再中断，顶部可随时查看进度并自动逐批保存',
      '红包与个人转账智能识别：自动识别微信群红包、节日祝福与 520/666/888/1314 等吉利金额转账，并自动排除 AA/还钱',
      '新增 10 个统计分类 & 按年统计：支持全年 12 个月趋势下钻与历年对比，万级账单依然流畅不卡顿',
      '数据安全与备份升级：支持一键导出/恢复含 AI 配置与规则的完整 JSON 备份，后续更新自动保留全部记录',
    ],
  },
];

export const LATEST_RELEASE_NOTE = RELEASE_NOTES[0];
