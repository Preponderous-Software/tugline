#!/usr/bin/env bash
# Every check in one command. Exit status is the verdict.
#   tools/check.sh          unit tests, vendor check, headless smoke playtest
#   tools/check.sh --unit   unit tests and vendor check only (fast; used by the pre-commit hook)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
log=$(mktemp)
if ! npm test --silent >"$log" 2>&1; then cat "$log"; rm -f "$log"; exit 1; fi
# Node 22 prints "# pass N" when piped; newer versions print a different prefix.
{ grep -E '^(#|ℹ) (pass|fail)' "$log" || true; } | tr '\n' ' '; echo "(unit)"; rm -f "$log"
tools/check-vendor.sh
[ "${1:-}" = --unit ] && exit 0
export PW="${PW:-}"   # path to a playwright package; empty means require('playwright')
export LANE="tugline-check-$$"
# A server that was already up belongs to whoever started it: use it and leave it running.
running=$(tools/dev.sh status)
base=$(tools/dev.sh start)
if [ "$running" = down ]; then trap 'tools/dev.sh stop' EXIT; fi
BASE="$base" node tools/smoke.cjs "${OUT:-$root/shots}"
