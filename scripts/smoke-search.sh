#!/bin/sh
# Bundles scripts/smoke-search.mts (search_doc and the search tab's wiring, no model call) and runs it.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-smoke
npx esbuild scripts/smoke-search.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/smoke-search.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/smoke-search.mjs "$@"
