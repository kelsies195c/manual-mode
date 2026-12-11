#!/bin/sh
# Bundles scripts/eval.mts (it imports the real route handler, prompt and verifier) and runs it.
# The bundle goes under node_modules/.cache so packages resolve from the project.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-eval
npx esbuild scripts/eval.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/eval.mjs --log-level=warning
exec nice -n 10 node --env-file=.env --disable-warning=ExperimentalWarning $out/eval.mjs "$@"
