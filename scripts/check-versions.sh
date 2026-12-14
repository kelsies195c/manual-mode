#!/bin/sh
# "What changed" between versions of a document, on real PDFs (no model call).
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-versions
npx esbuild scripts/check-versions.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/check-versions.mjs --log-level=warning
exec node --disable-warning=ExperimentalWarning $out/check-versions.mjs "$@"
