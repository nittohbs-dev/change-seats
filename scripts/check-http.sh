#!/usr/bin/env bash
set -euo pipefail
base=${1:?Pass the base URL}
response=$(mktemp)
trap 'rm -f "$response"' EXIT
ready=false
for ((attempt=0; attempt<40; attempt++)); do
  if curl -fsS --max-time 5 -o "$response" "$base/api/ping" 2>/dev/null &&
    python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"] is True' < "$response" 2>/dev/null; then
    ready=true
    break
  fi
  sleep 3
done
if [ "$ready" != true ]; then
  echo "Application did not become ready: $base/api/ping" >&2
  exit 1
fi
for path in / /static/office-nav.js /static/office-seats.json; do
  curl -fsS --max-time 20 -o /dev/null "$base$path"
done
for path in /api/me /api/admin/data; do
  test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$base$path")" = 401
done
printf 'HTTP checks passed: %s\n' "$base"
