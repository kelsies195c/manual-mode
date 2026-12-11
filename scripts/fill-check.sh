#!/bin/sh
# Bundles scripts/fill-check.mts (it imports the app's own field reader, line placement and matcher) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-fill-check
npx esbuild scripts/fill-check.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/fill-check.mjs --log-level=warning
exec nice -n 10 node $out/fill-check.mjs "$@"
