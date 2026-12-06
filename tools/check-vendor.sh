#!/usr/bin/env bash
# Vendored code must match its recorded checksums and the three.js revision the README names.
set -euo pipefail
cd "$(dirname "$0")/../vendor/three"
sha256sum --quiet -c SHA256SUMS
grep -q 'const t="170"' three.module.min.js || { echo "vendor/three is not r170" >&2; exit 1; }
