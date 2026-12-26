export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

export const APP_VERSION = '1.5.2';

/** 云端版本公告牌地址（安卓 APK 启动时自动检测此地址，发现新版即弹窗一键下载覆盖升级） */
export const REMOTE_VERSION_URL = 'https://qingzhang-share.pages.dev/version.json';

export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.5.2',
    date: '2026-12-26',
    title: '轻账 v1.5.2 更新通告',
    highlights: [
      '安卓应用内自动检测更新：启动或设置页点「检查更新」即可检测新版并一键下载 APK 直接覆盖安装，无需卸载、记录全保留',
      'AI 识别后台保活：识图或导账分类时关闭弹窗、切页面、切微信不再中断，顶部可随时查看进度并自动逐批保存',
      '红包与个人转账智能识别：自动识别微信群红包、节日祝福与 520/666/888/1314 等吉利金额转账，自动排除 AA/还钱',
      '新增 10 个统计分类 & 按年统计 + 双层本地自动备份（应用安全区 + 手机文档目录）',
    ],
  },
];

export const LATEST_RELEASE_NOTE = RELEASE_NOTES[0];
