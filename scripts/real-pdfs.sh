#!/bin/sh
# Bundles scripts/real-pdfs.mts (the app's own page reader, quote matcher and form filling) and runs it
# against a running Manual Mode server. Start one first, with the model key and the limits off:
#   npm run build && MM_LIMITS=off PORT=3100 npx next start --hostname 127.0.0.1 --port 3100
# or pass --direct to run the same route handler in this process (no server).
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-realpdfs
npx esbuild scripts/real-pdfs.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/real-pdfs.mjs --log-level=warning
env_file=""
[ -f .env ] && env_file="--env-file=.env"
exec nice -n 10 node $env_file --disable-warning=ExperimentalWarning $out/real-pdfs.mjs "$@"
