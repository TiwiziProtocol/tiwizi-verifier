#!/usr/bin/env bash
# Prepares the real tiwizi-server runtime used by the browser acceptance suite and the integrated web
# quickstart: verifies the vendored source snapshot (archive digest AND git tree of the pinned commit),
# extracts it to .server/ (or $1), verifies the server's own vendored SDK tarballs, installs from its
# committed lockfile and builds it. The web verifier itself never imports server code; only the tests
# run the real server processes.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
dest="${1:-$here/.server}"
node "$here/scripts/extract-snapshot.mjs" tiwizi-server "$dest"
cd "$dest"
node scripts/verify-vendor.mjs
npm ci --ignore-scripts --no-audit --no-fund
npm run build
echo "server runtime ready in $dest"
