#!/bin/sh
# Bundles scripts/check-ask.mts (Ask → the right screen on the four sample apps, no model call) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-check-ask
npx esbuild scripts/check-ask.mts --bundle --platform=node --format=esm --packages=external --loader:.json=json --outfile=$out/check-ask.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/check-ask.mjs "$@"
