#!/bin/sh
# Bundles scripts/check-answers.mts (it imports the route's answer checks) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-check-answers
npx esbuild scripts/check-answers.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/check-answers.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/check-answers.mjs "$@"
