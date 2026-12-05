#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

DEVELOPER_DIR_PATH="${DEVELOPER_DIR:-$(xcode-select -p 2>/dev/null || true)}"
if [[ -z "$DEVELOPER_DIR_PATH" || ! -x "$DEVELOPER_DIR_PATH/usr/bin/xcodebuild" ]]; then
  echo "Vitals requires full Xcode to build SwiftUI." >&2
  echo "Active developer directory: ${DEVELOPER_DIR_PATH:-<none>}" >&2
  echo "Install Xcode 26 or newer (the app icon is an Icon Composer file), then select it with:" >&2
  echo "  sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer" >&2
  exit 1
fi

CHANNEL="${VITALS_CHANNEL:-stable}"
case "$CHANNEL" in
  stable)
    APP_NAME="Vitals"
    BUNDLE_ID="com.syntaxlabtechnology.vitals"
    ;;
  nightly)
    APP_NAME="Vitals Nightly"
    BUNDLE_ID="com.syntaxlabtechnology.vitals.nightly"
    ;;
  dev)
    APP_NAME="Vitals Dev"
    BUNDLE_ID="com.syntaxlabtechnology.vitals.dev"
    ;;
  *)
    echo "VITALS_CHANNEL must be 'stable', 'nightly', or 'dev' (got '$CHANNEL')" >&2
    exit 1
    ;;
esac

echo "Compiling arm64 (Apple Silicon)…  [channel: $CHANNEL]"
swift build -c release --arch arm64
BINARY="$(swift build --show-bin-path -c release --arch arm64)/Vitals"
if [[ ! -x "$BINARY" ]]; then
  echo "error: SwiftPM did not produce the expected executable: $BINARY" >&2
  exit 1
fi
ARCH_INFO="$(lipo -info "$BINARY")"
echo "Binary architecture: $ARCH_INFO"
if [[ "$ARCH_INFO" != *"arm64"* || "$ARCH_INFO" == *"x86_64"* ]]; then
  echo "error: expected an arm64-only Vitals binary" >&2
  exit 1
fi

rm -rf "build/$APP_NAME.dSYM"
mkdir -p build
dsymutil "$BINARY" -o "build/$APP_NAME.dSYM" 2>/dev/null || echo "warning: dsymutil failed; no dSYM for Sentry" >&2

APP="build/$APP_NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BINARY" "$APP/Contents/MacOS/Vitals"
cp Resources/Info.plist "$APP/Contents/Info.plist"

PB=/usr/libexec/PlistBuddy
COMMIT_COUNT=$(git rev-list --count HEAD 2>/dev/null || echo 0)
VERSION="${VITALS_VERSION:-0.$COMMIT_COUNT}"
if [[ "$CHANNEL" != "stable" ]]; then
  BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "?")
  SHA=$(git rev-parse --short HEAD 2>/dev/null || echo "?")
  VERSION="$VERSION-$CHANNEL"
  "$PB" -c "Add :VitalsBuildInfo string $BRANCH@$SHA" "$APP/Contents/Info.plist" 2>/dev/null \
    || "$PB" -c "Set :VitalsBuildInfo $BRANCH@$SHA" "$APP/Contents/Info.plist"
fi
"$PB" -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
"$PB" -c "Set :CFBundleVersion $VERSION" "$APP/Contents/Info.plist"
"$PB" -c "Set :CFBundleIdentifier $BUNDLE_ID" "$APP/Contents/Info.plist"
"$PB" -c "Set :CFBundleName $APP_NAME" "$APP/Contents/Info.plist"
"$PB" -c "Add :CFBundleDisplayName string $APP_NAME" "$APP/Contents/Info.plist" 2>/dev/null \
  || "$PB" -c "Set :CFBundleDisplayName $APP_NAME" "$APP/Contents/Info.plist"
"$PB" -c "Set :VitalsChannel $CHANNEL" "$APP/Contents/Info.plist"
"$PB" -c "Set :NSServices:0:NSMenuItem:default Send to Phone with $APP_NAME" "$APP/Contents/Info.plist"
if [ -n "${VITALS_BUILD:-}" ]; then
  "$PB" -c "Add :VitalsBuildNumber string $VITALS_BUILD" "$APP/Contents/Info.plist" 2>/dev/null \
    || "$PB" -c "Set :VitalsBuildNumber $VITALS_BUILD" "$APP/Contents/Info.plist"
fi
echo "Version $VERSION  ($APP_NAME · $BUNDLE_ID)"

TEAM_ID="MGH5K382YN"
APP_GROUP="$TEAM_ID.$BUNDLE_ID"
"$PB" -c "Add :VitalsAppGroup string $APP_GROUP" "$APP/Contents/Info.plist" 2>/dev/null \
  || "$PB" -c "Set :VitalsAppGroup $APP_GROUP" "$APP/Contents/Info.plist"

WIDGETS_BINARY="$(dirname "$BINARY")/VitalsWidgets"
APPEX="$APP/Contents/PlugIns/VitalsWidgets.appex"
mkdir -p "$APPEX/Contents/MacOS"
cp "$WIDGETS_BINARY" "$APPEX/Contents/MacOS/VitalsWidgets"
cp Resources/Widgets/Info.plist "$APPEX/Contents/Info.plist"
"$PB" -c "Set :CFBundleIdentifier $BUNDLE_ID.widgets" -c "Set :CFBundleDisplayName $APP_NAME" \
  -c "Set :CFBundleShortVersionString $VERSION" -c "Set :CFBundleVersion $VERSION" \
  -c "Set :VitalsAppGroup $APP_GROUP" -c "Set :VitalsChannel $CHANNEL" "$APPEX/Contents/Info.plist"

REPO_ROOT="$(cd ../.. && pwd)"
if [ "${VITALS_SKIP_REMOTE:-0}" != "1" ]; then
  if ! command -v bun >/dev/null 2>&1; then
    echo "error: bun is required to build the remote gateway (or set VITALS_SKIP_REMOTE=1)" >&2
    exit 1
  fi
  if [ "${VITALS_BUILD_WEB:-1}" = "1" ] && ! command -v pnpm >/dev/null 2>&1; then
    echo "error: pnpm is required to export the web client (corepack enable, or set VITALS_BUILD_WEB=0)" >&2
    exit 1
  fi
  echo "Compiling remote gateway…"
  (cd "$REPO_ROOT/apps/gateway" && bun run build)
  mkdir -p "$APP/Contents/Helpers"
  cp "$REPO_ROOT/apps/gateway/dist/vitals-gateway" "$APP/Contents/Helpers/vitals-gateway"
  if [ "${VITALS_BUILD_WEB:-1}" = "1" ]; then
    echo "Exporting web client…"
    (cd "$REPO_ROOT" && pnpm --filter @vitals/web export)
  fi
  if [ -f "$REPO_ROOT/apps/web/dist/index.html" ]; then
    rm -rf "$APP/Contents/Resources/web"
    cp -R "$REPO_ROOT/apps/web/dist" "$APP/Contents/Resources/web"
  else
    echo "note: no web export found; phones still work, browsers get no UI"
  fi
fi

rm -rf "$APP/Contents/Resources/Mole"
ditto Resources/Mole "$APP/Contents/Resources/Mole"

echo "Compiling $CHANNEL icon…"
ICON_OUT="$(mktemp -d)"
xcrun actool --compile "$ICON_OUT" --platform macosx --minimum-deployment-target 15.0 \
  --app-icon AppIcon --output-partial-info-plist "$ICON_OUT/partial.plist" \
  "Resources/Icons/$CHANNEL/AppIcon.icon" >/dev/null
cp "$ICON_OUT/Assets.car" "$ICON_OUT/AppIcon.icns" "$APP/Contents/Resources/"
"$PB" -c "Add :CFBundleIconName string AppIcon" "$APP/Contents/Info.plist" 2>/dev/null \
  || "$PB" -c "Set :CFBundleIconName AppIcon" "$APP/Contents/Info.plist"
rm -rf "$ICON_OUT"

GATEWAY="$APP/Contents/Helpers/vitals-gateway"
if [ "${UNSIGNED:-0}" = 1 ]; then
  echo "UNSIGNED=1: not signing (PR packaging check only, never published)"
else
  SIGN_IDENTITY="${CODESIGN_IDENTITY:-Developer ID Application: Syntax Labs (Private) Limited (MGH5K382YN)}"
  IDENTITIES="$(security find-identity -p codesigning ${CODESIGN_KEYCHAIN:+"$CODESIGN_KEYCHAIN"})"
  if ! grep -qF "\"$SIGN_IDENTITY\"" <<< "$IDENTITIES"; then
    echo "error: \"$SIGN_IDENTITY\" is not in the keychain. Use ./sign.sh, or import ~/.vitals-signing/developer-id.p12." >&2
    exit 1
  fi
  echo "Signing with $SIGN_IDENTITY (hardened runtime)"
  KEYCHAIN_ARGS=()
  [ -n "${CODESIGN_KEYCHAIN:-}" ] && KEYCHAIN_ARGS=(--keychain "$CODESIGN_KEYCHAIN")
  if [ -f "$GATEWAY" ]; then
    codesign --force --options runtime --timestamp "${KEYCHAIN_ARGS[@]}" \
      --entitlements Resources/Gateway.entitlements --sign "$SIGN_IDENTITY" "$GATEWAY"
  fi
  ENTITLEMENTS="$(mktemp -d)"
  cp Resources/Vitals.entitlements Resources/Widgets/VitalsWidgets.entitlements "$ENTITLEMENTS/"
  for f in "$ENTITLEMENTS"/*.entitlements; do
    "$PB" -c "Set :com.apple.security.application-groups:0 $APP_GROUP" "$f"
  done
  codesign --force --options runtime --timestamp "${KEYCHAIN_ARGS[@]}" \
    --entitlements "$ENTITLEMENTS/VitalsWidgets.entitlements" --sign "$SIGN_IDENTITY" "$APPEX"
  codesign --force --options runtime --timestamp "${KEYCHAIN_ARGS[@]}" \
    --entitlements "$ENTITLEMENTS/Vitals.entitlements" --sign "$SIGN_IDENTITY" "$APP"
  rm -rf "$ENTITLEMENTS"
  codesign --verify --strict --deep "$APP"
fi
echo "Done → $PWD/$APP"
