#!/usr/bin/env bash
# Local convenience: run the real-browser acceptance suite inside an isolated, network-less
# container (macOS/Windows/Linux with Docker). Pass Playwright arguments through, e.g. `--project=desktop`.
# Set E2E_SCREENSHOT_DIR (container path, e.g. /repo/docs/screenshots) to capture screenshots.
# Run `bash scripts/prepare-server.sh` first: it extracts and builds the vendored tiwizi-server snapshot.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/.." && pwd)
docker build -q -t tiwizi-web-e2e -f "$here/Dockerfile.e2e" "$here" >/dev/null
docker run --rm --network none --cap-add NET_ADMIN \
  -v "$repo":/repo \
  -e E2E_SCREENSHOT_DIR="${E2E_SCREENSHOT_DIR:-}" \
  tiwizi-web-e2e bash /repo/e2e/in-container.sh "$@"
