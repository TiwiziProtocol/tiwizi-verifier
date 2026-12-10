#!/usr/bin/env bash
# Synthetic TLS material for the acceptance run: a throwaway CA and a server certificate for the
# synthetic issuer hostnames. Nothing here is a real credential; it is created fresh per run.
set -euo pipefail
dir=${1:?usage: make-certs.sh <output-dir>}
mkdir -p "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$dir/ca-key.pem" -out "$dir/ca.pem" -days 1 -subj '/CN=Tiwizi Synthetic Test CA' -addext 'basicConstraints=critical,CA:TRUE' >/dev/null 2>&1
openssl req -new -newkey rsa:2048 -nodes -keyout "$dir/key.pem" -out "$dir/server.csr" -subj '/CN=tiwizi.example.org' >/dev/null 2>&1
printf 'subjectAltName=DNS:tiwizi.example.org\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n' > "$dir/extensions.cnf"
openssl x509 -req -in "$dir/server.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca-key.pem" -CAcreateserial -out "$dir/cert.pem" -days 1 -extfile "$dir/extensions.cnf" >/dev/null 2>&1
chmod 755 "$dir"
chmod 644 "$dir/cert.pem" "$dir/ca.pem"
