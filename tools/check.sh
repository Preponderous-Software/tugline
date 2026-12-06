#!/usr/bin/env bash
# Every check in one command. Exit status is the verdict.
#   tools/check.sh          unit tests, vendor check, headless smoke playtest
#   tools/check.sh --unit   unit tests and vendor check only (fast; used by the pre-commit hook)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
npm test --silent
tools/check-vendor.sh
[ "${1:-}" = --unit ] && exit 0
export PW="${PW:-/root/casework/node_modules/playwright}"
export LANE="tugline-check-$$"
base=$(tools/dev.sh start)
trap 'tools/dev.sh stop' EXIT
BASE="$base" node tools/smoke.cjs "${OUT:-$root/shots}"
