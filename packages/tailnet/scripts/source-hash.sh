#!/usr/bin/env bash
# Prints a hash of the Go sources the native libs are built from. build-native.sh stamps it into
# ios/Tailnet.xcframework/source-hash, and apps/mobile/scripts/release-ios.sh refuses a framework
# whose stamp doesn't match the sources being released.
set -euo pipefail
cd "$(dirname "$0")/../go"
find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -d' ' -f1
