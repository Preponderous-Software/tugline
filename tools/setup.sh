#!/usr/bin/env bash
# One-time setup for a fresh clone: enable the repo's git hooks.
set -euo pipefail
cd "$(dirname "$0")/.."
git config core.hooksPath tools/hooks
echo "hooks enabled (tools/hooks)"
