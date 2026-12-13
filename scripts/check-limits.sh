#!/bin/sh
# Bundles scripts/check-limits.mts (the public demo's limits, no server or model call) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-check-limits
npx esbuild scripts/check-limits.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/check-limits.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/check-limits.mjs "$@"
