#!/usr/bin/env bash
# Inside a container started with `--network none --cap-add NET_ADMIN`: reproduce the namespace the
# CI uses (loopback-only, synthetic issuer addresses, no default route), then run the suite.
set -euo pipefail
ip link set lo up
ip addr add 11.0.0.1/32 dev lo
printf '127.0.0.1 localhost\n11.0.0.1 tiwizi.example.org\n11.0.0.3 offline.example.org\n' > /etc/hosts
if [ -n "$(ip route show default)" ]; then echo 'Unexpected default route' >&2; exit 1; fi
exec bash /repo/e2e/run-acceptance.sh "$@"
