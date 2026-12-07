#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

CHANNEL="${VITALS_CHANNEL:-stable}"
case "$CHANNEL" in
  stable)
    APP_NAME="Vitals"
    VOLUME="Vitals"
    OUT_DMG="build/Vitals.dmg"
    ;;
  nightly)
    APP_NAME="Vitals Nightly"
    VOLUME="Vitals Nightly"
    OUT_DMG="build/Vitals-Nightly.dmg"
    ;;
  dev)
    echo "Dev is local-only and publishes no DMG — use ./dev.sh instead." >&2
    exit 1
    ;;
  *)
    echo "VITALS_CHANNEL must be 'stable' or 'nightly' (got '$CHANNEL')" >&2
    exit 1
    ;;
esac

APP="build/$APP_NAME.app"
[ -d "$APP" ] || VITALS_CHANNEL="$CHANNEL" ./build.sh

STAGE="build/dmg-stage"
RW_DMG="build/Vitals-rw.dmg"

echo "Rendering installer background…"
swift Scripts/MakeDMGBackground.swift build/dmg-background.png

rm -rf "$STAGE" "$RW_DMG" "$OUT_DMG"
mkdir -p "$STAGE/.background"
cp -R "$APP" "$STAGE/$APP_NAME.app"
cp build/dmg-background.png "$STAGE/.background/background.png"
cp "$APP/Contents/Resources/AppIcon.icns" "$STAGE/.VolumeIcon.icns"
ln -s /Applications "$STAGE/Applications"

echo "Creating writable image…"
hdiutil create -volname "$VOLUME" -srcfolder "$STAGE" -ov -fs HFS+ -format UDRW "$RW_DMG" >/dev/null

echo "Mounting for Finder layout…"
DEVICE=$(hdiutil attach "$RW_DMG" -noautoopen | awk '/\/Volumes\//{print $1; exit}')
trap 'hdiutil detach "$DEVICE" >/dev/null 2>&1 || true' EXIT

if command -v SetFile >/dev/null 2>&1; then
  SetFile -a C "/Volumes/$VOLUME" || true
fi

if ! osascript <<EOF
tell application "Finder"
	tell disk "$VOLUME"
		open
		set current view of container window to icon view
		set toolbar visible of container window to false
		set statusbar visible of container window to false
		set the bounds of container window to {200, 120, 860, 548}
		set viewOptions to the icon view options of container window
		set arrangement of viewOptions to not arranged
		set icon size of viewOptions to 104
		set text size of viewOptions to 13
		set background picture of viewOptions to file ".background:background.png"
		set position of item "$APP_NAME.app" of container window to {165, 205}
		set position of item "Applications" of container window to {495, 205}
		update without registering applications
		close
	end tell
end tell
EOF
then
  echo "warning: Finder layout step failed — the DMG will use Finder's default layout"
fi

sync
for attempt in 1 2 3 4 5; do
  hdiutil detach "$DEVICE" >/dev/null 2>&1 && break
  [ "$attempt" = 5 ] && hdiutil detach "$DEVICE" -force >/dev/null
  sleep 2
done
trap - EXIT

echo "Compressing…"
hdiutil convert "$RW_DMG" -format UDZO -imagekey zlib-level=9 -ov -o "$OUT_DMG" >/dev/null
rm -f "$RW_DMG" build/dmg-background.png
rm -rf "$STAGE"
if [ "${UNSIGNED:-0}" != 1 ]; then
  SIGN_IDENTITY="${CODESIGN_IDENTITY:-Developer ID Application: Syntax Labs (Private) Limited (MGH5K382YN)}"
  KEYCHAIN_ARGS=()
  [ -n "${CODESIGN_KEYCHAIN:-}" ] && KEYCHAIN_ARGS=(--keychain "$CODESIGN_KEYCHAIN")
  codesign --force --timestamp "${KEYCHAIN_ARGS[@]}" --sign "$SIGN_IDENTITY" "$OUT_DMG"
fi

if [ -n "${NOTARY_KEY_PATH:-}" ]; then
  echo "Notarizing $OUT_DMG…"
  NOTARY=(--key "$NOTARY_KEY_PATH" --key-id "${NOTARY_KEY_ID:?}" --issuer "${NOTARY_ISSUER:?}")
  SUBMISSION="$(xcrun notarytool submit "$OUT_DMG" "${NOTARY[@]}" --output-format json)"
  ID="$(plutil -extract id raw -o - - <<< "$SUBMISSION")"
  echo "Submission $ID"
  STATUS=""
  DEADLINE=$((SECONDS + 7200))
  for attempt in 1 2 3 4 5; do
    LEFT=$((DEADLINE - SECONDS))
    [ "$LEFT" -gt 0 ] || break
    RESULT="$(xcrun notarytool wait "$ID" "${NOTARY[@]}" --timeout "${LEFT}s" --output-format json || true)"
    STATUS="$(plutil -extract status raw -o - - <<< "$RESULT" 2>/dev/null || true)"
    [ -n "$STATUS" ] && break
    echo "Notary status check failed (attempt $attempt/5), retrying"
  done
  echo "Notarization status: ${STATUS:-unknown}"
  if [ "$STATUS" != "Accepted" ]; then
    xcrun notarytool log "$ID" "${NOTARY[@]}" || true
    echo "error: notarization was not accepted" >&2
    exit 1
  fi
  xcrun stapler staple "$OUT_DMG"
  xcrun stapler validate "$OUT_DMG"
fi

echo "Setting DMG file icon…"
swift Scripts/SetFileIcon.swift "$OUT_DMG" "$APP/Contents/Resources/AppIcon.icns" \
  || echo "warning: could not set the DMG file icon — using Finder's default"

echo "Done → $PWD/$OUT_DMG"
