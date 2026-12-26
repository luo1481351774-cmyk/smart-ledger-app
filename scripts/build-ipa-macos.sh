#!/usr/bin/env bash
set -euo pipefail

# 一键在 macOS 上编译未签名 iOS .ipa 安装包（可用爱思助手 / Sideloadly / AltStore 签名装入任意 iPhone）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$PROJECT_ROOT"

echo "[1/4] Installing dependencies & building web assets..."
npm ci || npm install
npm run build
npx cap sync ios

cd "$PROJECT_ROOT/ios/App"

# 兼容 CocoaPods 与 Capacitor 9 Swift Package Manager (SPM) 两种工程结构
if [ -f "Podfile" ]; then
  echo "[2/4] Installing CocoaPods..."
  pod install
  WORKSPACE_ARGS=(-workspace App.xcworkspace)
else
  echo "[2/4] Using Swift Package Manager (Capacitor 9 SPM)..."
  WORKSPACE_ARGS=(-project App.xcodeproj)
fi

BUILD_DIR="$PROJECT_ROOT/ios/build-ipa"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

echo "[3/4] Compiling Release iOS .app via xcodebuild (unsigned for sideload tools)..."
xcodebuild \
  "${WORKSPACE_ARGS[@]}" \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -derivedDataPath "$BUILD_DIR/DerivedData" \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGNING_ALLOWED=NO \
  AD_HOC_CODE_SIGNING_ALLOWED=YES \
  clean build

APP_PATH=$(find "$BUILD_DIR/DerivedData/Build/Products/Release-iphoneos" -maxdepth 1 -name "*.app" | head -n 1)
if [ -z "$APP_PATH" ]; then
  echo "Error: Compiled .app bundle not found!"
  exit 1
fi

echo "[4/4] Packaging .ipa archive..."
mkdir -p "$BUILD_DIR/Payload"
cp -R "$APP_PATH" "$BUILD_DIR/Payload/"
mkdir -p "$PROJECT_ROOT/release"
IPA_OUT="$PROJECT_ROOT/release/smart-ledger-ios-v1.4.ipa"
rm -f "$IPA_OUT"

(cd "$BUILD_DIR" && zip -qr "$IPA_OUT" Payload)
echo "Done! iOS IPA ready: $IPA_OUT"
