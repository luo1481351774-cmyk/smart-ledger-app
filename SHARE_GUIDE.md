# 「轻账」分享给朋友全攻略（苹果 iPhone + 安卓双端）

所有用户的数据（账单、自定义规则、AI API Key）**100% 存储在各自手机本地（IndexedDB）**，服务器上不保存任何个人数据，分享给多少朋友都完全互不可见、绝对安全。

App 内已自带分享工具：**管理页 →「苹果 iPhone 桌面安装 & 分享好友」→「查看指引」**，可一键生成 **扫码海报**（含当前公网链接二维码，可保存图片发微信）、查看 **Safari 箭头动画引导**（3 步），微信内打开还会自动提示切到 Safari。注意：海报仅在部署到 `https://` 公网地址后生成，本地/内网地址不可用。

---

## 一、https 公网链接（已部署好，直接可用）

**当前正式分享链接（永久有效 · 免费 · 免备案）：https://qingzhang-share.pages.dev**

### 方式 A：Cloudflare Pages（已部署 · 推荐）

- 已部署 v1.5，实测页面与 PWA 资源（manifest / sw / 图标）均 200，`/api/ai-proxy/*` AI 转发可用（Cloudflare `_worker.js` 自动生效）。
- 以后更新版本，在项目目录执行：
  ```powershell
  npx.cmd wrangler login                      # 仅首次需要（设备码方式：npx.cmd wrangler login --device --browser false）
  npm.cmd run build
  Copy-Item -Recurse -Force edge-functions dist\edge-functions
  npx.cmd wrangler pages deploy dist --project-name qingzhang-share
  ```
- 也可在 [Cloudflare Dashboard](https://dash.cloudflare.com/) → Workers & Pages → `qingzhang-share` 查看部署记录。
- 备注：`smart-ledger.pages.dev`、`qingzhang-app.pages.dev` 等名称已被他人/旧版占用；`qingzhang-share` 属于当前账号。
- 如需给国内个别波动地区做备用，可结合方式 B（EdgeOne）。

### 方式 B：腾讯云 EdgeOne Makers（国内节点 · 免费，但默认域名仅 3 小时预览，长期需自定义域名）

已通过 CLI 部署成功（项目名 `smart-ledger`，加速区域：中国大陆）。**重要规则**（官方文档）：

- 加速区域为「中国大陆」或「全球（含中国大陆）」时，通过**项目域名 / 部署域名**在中国大陆网络访问，必须使用系统生成的**预览链接（带 `?eo_token=...&eo_time=...`）**，有效期 **3 小时**，过期返回 401；可在控制台「项目概览」右上角「预览」按钮刷新。非中国大陆网络可直接访问。
- 想长期稳定分享，需**绑定自定义域名**：中国大陆 / 全球（含中国大陆）加速区域要求域名完成 ICP 备案；选择「全球（不含中国大陆）」加速区域则自定义域名免备案。
- 控制台直接上传：同样使用 **`release/smart-ledger-web-share-v1.5.zip`**（根目录含静态文件 + `edge-functions/` 边缘函数）。

重新部署命令（PowerShell）：
```powershell
npx.cmd -y --registry=https://registry.npmmirror.com --package=edgeone edgeone login -s china
npm.cmd run build
Copy-Item -Recurse -Force edge-functions dist\edge-functions   # 边缘函数必须在 dist 内才会随包上传
npx.cmd -y --registry=https://registry.npmmirror.com --package=edgeone edgeone makers deploy ./dist -n smart-ledger -e production -a chinese-mainland
```

### 苹果朋友收到链接后怎么装？（App 内已自带自动弹窗引导）
1. 在微信点开链接 → 按顶部提示点右上角 `···` 选择 **「在默认浏览器 (Safari) 中打开」**；
2. 点击 Safari 底部中间的 **「分享」** 按钮 → 下滑点 **「添加到主屏幕」** → 点右上角 **「添加」**；
3. iPhone 桌面立刻生成独立的 **「轻账」App**，全屏无地址栏、永不掉签、断网可记账！

---

## 二、分享给【安卓手机】朋友（正式版 Release 签名安装包）

直接把 **`release/smart-ledger-v1.4.apk`** 发给安卓朋友即可（已升级为正式 `CN=SmartLedger` Release 签名，不再是测试版 Debug 签名）：

- **微信发送小提醒**：微信传输 `.apk` 时会自动把文件名改成 `smart-ledger-v1.4.apk.1`（导致手机点开提示“解压”）。提醒朋友在手机「文件管理」重命名删掉末尾的 `.1` 就能直接安装；或者用 **QQ / 网盘 / 面对面快传** 发送就不会变后缀。
- **你自己手机升级提醒**：如果你自己手机之前装过 `v1.0 ~ v1.3`（旧测试签名），安卓系统规定更换为正式签名时需**先在旧版「设置 → 备份 JSON」导出备份，卸载旧版后再安装 `v1.4` 正式版**，然后再点「从备份恢复」。从 `v1.4` 往后的所有正式版就都可以直接覆盖升级了！

---

## 三、常见问题

- **链接打开提示 401 / 无权访问**：EdgeOne 预览链接已过期（默认 3 小时），去控制台「项目概览」右上角「预览」刷新；长期分享请改用 Cloudflare Pages（方式 A）或绑定自定义域名。
- **生成海报时提示需要部署到 https 公网地址**：当前打开的是本地/局域网地址（如 `http://192.168.x.x`），先完成上述任一种部署再打开公网链接生成。
- **户外 5G 下 AI 功能报跨域/请求失败**：确认部署的是 `v1.5` 分享包（已内置 `_worker.js` 与 `edge-functions/`）；若托管在无云函数的纯静态平台，App 会自动回退为浏览器直连厂商接口。
