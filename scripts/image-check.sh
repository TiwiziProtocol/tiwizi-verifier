#!/usr/bin/env bash
# Checks the built web verifier image: non-root user, Node 24, no tokens, keys, credentials, issuer
# code or SQLite state baked in, and fail-closed startup without configuration.
set -euo pipefail
IMAGE="${1:-tiwizi-web-verifier:0.1.0-synthetic}"
fail() { echo "WEB_IMAGE_CHECK_FAILED: $*" >&2; exit 1; }
user=$(docker image inspect "$IMAGE" --format '{{.Config.User}}')
[ "$user" = "10002:10002" ] || fail "image user is '$user', expected 10002:10002"
node_version=$(docker run --rm --entrypoint node "$IMAGE" --version)
case "$node_version" in v24.*) ;; *) fail "node $node_version";; esac
found=$(docker run --rm --entrypoint sh "$IMAGE" -c \
  'find / -xdev \( -path /proc -o -path /sys -o -path /usr/share -o -path /usr/lib/ssl \) -prune -o -type f \( -name "*.pem" -o -name "*.key" -o -name "signing-key.json" -o -name "*.sqlite" -o -name "*.token" -o -name ".env*" -o -name "*.jsonld" \) -print' || true)
[ -z "$found" ] || fail "secret or state files in image: $found"
# The web verifier must contain no issuer or core cryptography packages.
if docker run --rm --entrypoint sh "$IMAGE" -c 'find / -xdev -type d \( -name "@volunteer-protocol" -o -name "@digitalbazaar" -o -name "tiwizi-api*" \) -print | grep .' >/dev/null 2>&1; then
  fail "workspace or cryptography packages present in the web image"
fi
# No credential, token or signing material in the image environment either.
env_dump=$(docker image inspect "$IMAGE" --format '{{json .Config.Env}}')
case "$env_dump" in *TOKEN*|*SECRET*|*PASSWORD*) fail "secret-like variable in image environment";; esac
# Without configuration the process may start, but readiness must fail closed.
cid=$(docker run -d "$IMAGE")
sleep 4
code=$(docker exec "$cid" node -e "fetch('http://127.0.0.1:3000/api/ready').then(r=>console.log(r.status),()=>console.log('down'))")
docker rm -f "$cid" >/dev/null
[ "$code" = "503" ] || fail "readiness without configuration returned '$code', expected 503"
echo "WEB_IMAGE_CHECK_PASSED user=$user node=$node_version"
