#!/usr/bin/env bash
set -euo pipefail
node --test tools/test-login.mjs
compose=(docker compose -p virtual-office-ci -f infra/compose.ci.yml)
cleanup() {
  "${compose[@]}" logs --tail 60
  "${compose[@]}" down --volumes
}
trap cleanup EXIT
"${compose[@]}" up -d --wait --wait-timeout 120
bash scripts/check-http.sh http://127.0.0.1:18084
export SEAT_ADMIN_PASSWORD=isolated-ci-admin
node tools/test-server.mjs http://127.0.0.1:18084
node tools/test-concurrent.mjs http://127.0.0.1:18084
node tools/test-sync.mjs http://127.0.0.1:18084
