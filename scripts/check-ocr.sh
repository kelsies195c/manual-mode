#!/bin/sh
# OCR of a scanned form with the app's engine and page assembly (no model call). --make: make the fixture again.
set -e
cd "$(dirname "$0")/.."
out=node_modules/.cache/mm-ocr
npx esbuild scripts/check-ocr.mts --bundle --platform=node --format=esm --packages=external --outfile=$out/check-ocr.mjs --log-level=warning
exec nice -n 10 node --disable-warning=ExperimentalWarning $out/check-ocr.mjs "$@"
