#!/bin/bash
# Builds OVERTONE.app and installs it in /Applications.
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules/electron ] || npm install --no-audit --no-fund
rm -rf app dist

node stage.mjs
npx @electron/packager . OVERTONE --platform=darwin --arch=arm64 --icon=icon.icns --out=dist --overwrite \
  --app-bundle-id=dev.overtone.app --extend-info=mic.plist --ignore='^/dist' --ignore='^/build\.sh' --ignore='^/icon\.icns' --ignore='^/mic\.plist' --ignore='^/build$' --ignore='^/stage\.mjs' >/dev/null
rm -rf app
APP=dist/OVERTONE-darwin-arm64/OVERTONE.app
codesign --force --deep --sign - "$APP" 2>/dev/null
if [ "${1:-}" != "--no-install" ]; then
  rm -rf /Applications/OVERTONE.app
  cp -R "$APP" /Applications/OVERTONE.app
  echo "Installed /Applications/OVERTONE.app"
else
  echo "Built $APP"
fi
