#!/bin/sh
# Bundles scripts/check-live.mts (it imports the route's checks) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-check-live
npx esbuild scripts/check-live.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/check-live.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/check-live.mjs "$@"
