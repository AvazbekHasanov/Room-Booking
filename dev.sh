#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"

cleanup() {
  trap - INT TERM EXIT
  kill 0 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "API  http://localhost:7001"
echo "Web  http://localhost:5173"

(cd "$root/backend" && npm run dev) &
(cd "$root/frontend" && npm run dev) &
wait
