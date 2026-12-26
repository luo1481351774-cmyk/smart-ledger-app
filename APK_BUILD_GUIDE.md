# 轻账 · 安卓 APK 编译与安装指南

## 方式一：GitHub Actions 云端自动编译（推荐，电脑零安装）

电脑无需安装 Android Studio、Java 21 或 Android SDK，几分钟免费编译出 `.apk`：

### 1. 在 GitHub 新建仓库
1. 打开 https://github.com/new 登录你的 GitHub 账号；
2. 仓库名填 `smart-ledger-app`（建议选 **Private 私有仓库**）；
3. **不要**勾选 "Add a README file"，直接点 **Create repository**。

### 2. 上传项目文件（任选其一）
- **网页直接拖拽（最简单，无需装 Git）**：
  1. 在新仓库页面点 **`uploading an existing file`**；
  2. 打开已帮你整理好的纯净上传目录：`C:\Users\luo14\.gemini\antigravity\scratch\smart-ledger-github-upload`（仅约 35 个核心文件，已排除体积庞大的 `node_modules` 和 `dist`，云端会自动重新安装并生成 `android/`）；
  3. 按 **`Ctrl + A`** 全选该文件夹内的所有文件与子文件夹（包含 `.github`、`public`、`src`），拖进 GitHub 网页上传框；
  4. 等所有文件上传完成，点击底部绿色按钮 **`Commit changes`**。
- **或用 Git 命令行推送**（若已安装 Git）：
  ```powershell
  cd C:\Users\luo14\.gemini\antigravity\scratch\smart-ledger-app
  git init
  git add .
  git commit -m "Initial commit: 轻账 App"
  git branch -M main
  git remote add origin https://github.com/<你的用户名>/smart-ledger-app.git
  git push -u origin main
  ```

### 3. 下载编译好的 `.apk` 并安装到手机
1. 代码提交后，点击仓库顶部的 **`Actions`** 标签页；
2. 点击正在运行的 **`Build Android APK`** 任务（大约等待 3–5 分钟，变绿打勾即完成）；
3. 滑到页面底部的 **`Artifacts`** 区域，点击下载 **`smart-ledger-android-apk`**；
4. 解压出里面的 **`smart-ledger-debug.apk`**，发送到安卓手机点击安装即可！

*(注：若 GitHub 网页拖拽上传未自动触发 Actions，只需点 `Actions` → 左侧 `Build Android APK` → 右侧 `Run workflow` 手动点一下即可开始编译。)*

---

## 方式二：本地 Android Studio 编译

1. 安装 Android Studio：https://developer.android.com/studio
2. 运行 `npm.cmd run android:sync`
3. 用 Android Studio 打开 `android/` 目录，点击 **`Build → Build Bundle(s) / APK(s) → Build APK(s)`**。
