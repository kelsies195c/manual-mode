#!/bin/sh
# Bundles scripts/prebuild.mts (it imports the real route handler, prompt and verifier) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-prebuild
npx esbuild scripts/prebuild.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/prebuild.mjs --log-level=warning
env_file=""
[ -f .env ] && env_file="--env-file=.env"
exec nice -n 10 node $env_file --disable-warning=ExperimentalWarning $out/prebuild.mjs "$@"
