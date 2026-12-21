#!/usr/bin/env bash
# Runs the integration tests on the one running emulator, with the permissions they need already granted.
# call_loopback_test opens the camera and microphone; without the grants the system dialog blocks it forever.
# Usage: tool/run_integration.sh [device-id]   (default: the only running emulator)
set -euo pipefail
cd "$(dirname "$0")/.."

ADB=$(command -v adb || echo "${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb")
APP_ID=com.raihan.amar_poribar

flutter build apk --debug

# `flutter test` uninstalls the app after every test file, which drops the grants, so install and grant again
# before each file. (The grants survive `flutter test`'s own install when the app is already present.)
prepare() {
  "$ADB" -e install -r build/app/outputs/flutter-apk/app-debug.apk
  for p in CAMERA RECORD_AUDIO POST_NOTIFICATIONS; do
    "$ADB" -e shell pm grant "$APP_ID" "android.permission.$p" || true
  done
}

for f in integration_test/*_test.dart; do
  prepare
  if [ -n "${1:-}" ]; then
    flutter test "$f" -d "$1"
  else
    flutter test "$f"
  fi
done
