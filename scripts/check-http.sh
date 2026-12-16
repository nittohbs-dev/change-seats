#!/usr/bin/env bash
set -euo pipefail
base=${1:?Pass the base URL}
curl -fsS --retry 20 --retry-connrefused --retry-delay 3 --max-time 5 "$base/api/ping" |
  python3 -c 'import json,sys; assert json.load(sys.stdin)["ok"] is True'
for path in / /static/office-nav.js /static/office-seats.json; do
  curl -fsS --max-time 20 -o /dev/null "$base$path"
done
for path in /api/me /api/admin/data; do
  test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$base$path")" = 401
done
printf 'HTTP checks passed: %s\n' "$base"
