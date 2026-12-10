#!/usr/bin/env bash
# Runs the browser acceptance suite. Must already be inside an isolated network where
# tiwizi.example.org resolves to 11.0.0.1 and offline.example.org is unreachable, as root.
# CI: `sudo ip netns exec <ns> ... bash e2e/run-acceptance.sh`
# Local: e2e/run-in-docker.sh
# Needs the built server runtime (bash scripts/prepare-server.sh, or TIWIZI_SERVER_ROOT).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
certs=$(mktemp -d)
trap 'rm -rf "$certs"' EXIT
bash "$here/make-certs.sh" "$certs"
export TIWIZI_TLS_CERT="$certs/cert.pem" TIWIZI_TLS_KEY="$certs/key.pem" TIWIZI_CA_CERT="$certs/ca.pem"
cd "$here/.."
node e2e/run.mjs "$@"
