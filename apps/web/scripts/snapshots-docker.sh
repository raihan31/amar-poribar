#!/usr/bin/env bash
# Regenerates the visual baselines (e2e/__screenshots__) inside the official Playwright image, so fonts and
# anti-aliasing match CI (Linux) whatever machine you run this on (T-WEB-40).
#
# The app is built and served on the host (its native binaries are not for Linux); only the browser runs in the
# container and reaches the server through host.docker.internal. Run `pnpm --filter @amar-poribar/web build` first.
#
# Usage: scripts/snapshots-docker.sh            regenerate every baseline
#        scripts/snapshots-docker.sh --check    compare only (what CI does), still inside the image
set -euo pipefail

MODE="--update-snapshots"
if [ "${1:-}" = "--check" ]; then MODE=""; shift; fi

WEB_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$WEB_DIR/../.." && pwd)"
PORT="${AP_SNAPSHOT_PORT:-3199}"
# The image tag must match the installed @playwright/test, or the bundled browser does not match.
PW_VERSION="$(node -p "require('$WEB_DIR/node_modules/@playwright/test/package.json').version")"
IMAGE="mcr.microsoft.com/playwright:v${PW_VERSION}-noble"

[ -d "$WEB_DIR/.next" ] || { echo "run 'pnpm --filter @amar-poribar/web build' first" >&2; exit 1; }

cd "$WEB_DIR"
AP_MOCK=1 AP_MOCK_WS_PORT="${AP_SNAPSHOT_WS_PORT:-4199}" PORT="$PORT" pnpm exec next start -p "$PORT" >/tmp/ap-snapshots-server.log 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do
  curl -sf -o /dev/null "http://localhost:$PORT/login" && break
  sleep 1
done

# Browsers only treat `localhost` as a secure context (crypto.randomUUID, getUserMedia, service workers), so a tiny
# forwarder inside the container makes the host server answer on localhost there too.
FORWARD="require('net').createServer(c=>{const u=require('net').connect($PORT,'host.docker.internal');c.pipe(u).pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy())}).listen($PORT,'127.0.0.1')"

docker run --rm \
  --add-host=host.docker.internal:host-gateway \
  -v "$REPO_DIR":/work -w /work/apps/web \
  -e AP_MOCK=1 \
  -e AP_BASE_URL="http://localhost:$PORT" \
  "$IMAGE" \
  bash -c "node -e \"$FORWARD\" & exec node node_modules/@playwright/test/cli.js test -c e2e/playwright.config.ts --grep @visual $MODE --reporter=list \"\$@\"" -- "$@"
