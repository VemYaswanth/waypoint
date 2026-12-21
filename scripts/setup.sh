#!/usr/bin/env bash
# First-time setup: creates the random keys and the first owner password. Never overwrites an existing file.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
umask 077
mkdir -p "$root/secrets" "$root/backups" "$root/files"
make() { [ -s "$root/secrets/$1" ] || printf '%s' "$2" > "$root/secrets/$1"; }
for r in admin web worker delivery backup; do make "db-$r" "$(openssl rand -hex 24)"; done
make codex-token "$(openssl rand -hex 24)"
make mail-key "$(openssl rand -hex 32)"
make owner-password "$(openssl rand -base64 18 | tr '+/' 'xy')"
# Placeholders so Docker mounts files, not folders. Fill these in when you connect each service.
for f in gemini-key google-client-secret oidc-client-secret; do [ -e "$root/secrets/$f" ] || : > "$root/secrets/$f"; done
[ -e "$root/.env" ] || cp "$root/.env.example" "$root/.env"
echo "Keys are in $root/secrets. Your first password: $root/secrets/owner-password"
