#!/usr/bin/env bash
# Builds the iPhone app and uploads it to App Store Connect: Stable from `main` (TestFlight, then the
# App Store), Nightly from `nightly` (TestFlight only). JS-only changes don't need this:
# `pnpm update:stable` / `update:nightly` send them over the air.
#
# Usage: release-ios.sh <stable|nightly> [--archive-only]
# --archive-only builds and checks the archive from any branch and uploads nothing.
#
# Needs: Xcode signed in to the Syntax Labs team, which signs automatically and registers the app ids,
# App Group and profiles on the first run; the built-in Tailscale libs
# (packages/tailnet/scripts/build-native.sh); and, to upload, the app's record in App Store Connect.
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "release-ios: $*" >&2; exit 1; }

TEAM=MGH5K382YN
USAGE="usage: release-ios.sh <stable|nightly> [--archive-only]"
variant="${1:-}"
# App Store Connect refuses a binary named "Vitals" (error 90129: another app has that name), so the
# Stable iPhone app is "Vitals Remote" on the home screen.
case "$variant" in
  stable) branch=main suffix="" channel=production name="Vitals Remote" ;;
  nightly) branch=nightly suffix=".nightly" channel=nightly name="Vitals Nightly" ;;
  *) fail "$USAGE" ;;
esac
# A mistyped flag must not fall through to an upload.
case "$#:${2:-}" in
  1:) upload=true ;;
  2:--archive-only) upload=false ;;
  *) fail "$USAGE" ;;
esac

framework=../../packages/tailnet/ios/Tailnet.xcframework
[ -d "$framework" ] || fail "build the Tailscale libs first: packages/tailnet/scripts/build-native.sh"
# build-native.sh stamps the hash of the Go sources it built from; file times can't be trusted.
[ "$(cat "$framework/source-hash" 2>/dev/null)" = "$(../../packages/tailnet/scripts/source-hash.sh)" ] \
  || fail "the Tailscale libs were not built from these Go sources; rebuild them with packages/tailnet/scripts/build-native.sh"
if $upload; then
  [ "$(git rev-parse --abbrev-ref HEAD)" = "$branch" ] || fail "run this from the $branch branch"
  # The whole repo, untracked files included: the build also reads the desktop icons and the root lockfile.
  [ -z "$(git status --porcelain)" ] || fail "commit or stash your changes first"
  git fetch -q origin "$branch"
  [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$branch")" ] || fail "local $branch does not match origin/$branch"
fi

# The same source app.config.ts reads, so the archive check below compares like with like.
build="${VITALS_COMMIT_COUNT-$(git rev-list --count HEAD)}"
# Plain digits with no leading zero, the form app.config.ts writes back after Number().
case "$build" in ''|0*|*[!0-9]*) fail "VITALS_COMMIT_COUNT must be a whole number above 0 with no leading zero, got '$build'" ;; esac
export APP_VARIANT="$variant"
SENTRY_AUTH_TOKEN="$(../../scripts/with-sentry.sh sh -c 'printf %s "${SENTRY_AUTH_TOKEN:-}"')"
if [ -n "$SENTRY_AUTH_TOKEN" ]; then export SENTRY_AUTH_TOKEN; else export SENTRY_DISABLE_AUTO_UPLOAD=true; fi

npx expo prebuild --clean --platform ios
workspace=$(find ios -maxdepth 1 -name '*.xcworkspace' | head -1)
[ -n "$workspace" ] || fail "prebuild made no .xcworkspace"
scheme=$(basename "$workspace" .xcworkspace)
archive="ios/build/$scheme.xcarchive"

# The name is set here rather than in app.config.ts because the Expo config feeds the Android
# fingerprint too: changing it there would cut installed Android apps off quick updates. The iOS
# fingerprint ignores the generated ios/ folder. The share sheet lists the share extension under its
# own name, which prebuild leaves as the target name "expo-sharing-extension", so it gets the app's.
share=ios/expo-sharing-extension
[ -f "$share/Info.plist" ] || fail "prebuild made no share extension"
for key in CFBundleDisplayName CFBundleName; do
  plutil -replace "$key" -string "$name" "ios/$scheme/Info.plist"
  plutil -replace "$key" -string "$name" "$share/Info.plist"
done

# The team goes on the command line, not in app.config.ts: a config change would move the runtime
# fingerprint and cut installed apps off quick updates.
xcodebuild -workspace "ios/$scheme.xcworkspace" -scheme "$scheme" -configuration Release \
  -destination generic/platform=iOS -archivePath "$archive" \
  -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" -quiet archive

# Check the archive is the app we meant to ship before it leaves the Mac.
app="$archive/Products/Applications/$scheme.app"
got_id=$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")
got_build=$(plutil -extract CFBundleVersion raw "$app/Info.plist")
got_name=$(plutil -extract CFBundleDisplayName raw "$app/Info.plist")
got_channel=$(plutil -extract updates.requestHeaders.expo-channel-name raw "$app/EXConstants.bundle/app.config")
[ "$got_id" = "com.syntaxlabtechnology.vitals.remote$suffix" ] || fail "archive has bundle id $got_id"
[ "$got_name" = "$name" ] || fail "archive is named $got_name, expected $name"
[ "$got_build" = "$build" ] || fail "archive has build $got_build, expected $build"
[ "$got_channel" = "$channel" ] || fail "archive reads updates from channel $got_channel, expected $channel"
appex="$app/PlugIns/expo-sharing-extension.appex"
[ -f "$appex/Info.plist" ] || fail "the archive has no share extension"
got_share=$(plutil -extract CFBundleDisplayName raw "$appex/Info.plist")
[ "$got_share" = "$name" ] || fail "the share extension is named $got_share, expected $name"
# The extension hands shared items to the app through this App Group, so both must be signed into it,
# or the share sheet shows Vitals and nothing arrives. Entitlements are read whole before matching, so
# grep can't cut codesign off mid-write and fail the pipeline.
group="group.com.syntaxlabtechnology.vitals.remote$suffix"
for bundle in "$app" "$appex"; do
  entitlements=$(codesign -d --entitlements - --xml "$bundle" 2>/dev/null) || fail "can't read the signature of $(basename "$bundle")"
  [ "$(plutil -convert json -o - - <<<"$entitlements" 2>/dev/null | head -c1)" = "{" ] || fail "$(basename "$bundle") has no readable entitlements"
  # Valid entitlements without the key mean the bundle isn't in any App Group.
  groups=$(plutil -extract 'com\.apple\.security\.application-groups' json -o - - <<<"$entitlements" 2>/dev/null) || groups="[]"
  grep -qF "\"$group\"" <<<"$groups" || fail "$(basename "$bundle") is not signed into $group"
done
echo "release-ios: archived $got_name ($got_id) build $build (channel $channel)"

$upload || { echo "release-ios: --archive-only, nothing uploaded ($archive)"; exit 0; }

options="$(mktemp -d)/ExportOptions.plist"
cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$TEAM</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
<key>uploadSymbols</key><true/>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" \
  -exportPath ios/build/export -allowProvisioningUpdates

echo "release-ios: uploaded build $build. It reaches TestFlight once Apple finishes processing it."
