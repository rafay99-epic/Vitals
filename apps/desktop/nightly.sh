#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

VITALS_CHANNEL=nightly ./build.sh

APP="build/Vitals Nightly.app"
DEST="/Applications/Vitals Nightly.app"

echo "Installing → $DEST"
osascript -e 'tell application "Vitals Nightly" to quit' 2>/dev/null || true
sleep 1
rm -rf "$DEST"
ditto "$APP" "$DEST"
open "$DEST"
echo "Launched Vitals Nightly — branch $(git rev-parse --abbrev-ref HEAD 2>/dev/null) @ $(git rev-parse --short HEAD 2>/dev/null)"
