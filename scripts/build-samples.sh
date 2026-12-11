#!/usr/bin/env bash
# Builds the sample PDFs in samples/ from their sources (see samples/SOURCES.md):
#   irs-form-w4-2026.pdf             downloaded as published by the IRS (checked against its SHA-256)
#   highway-code-extract.pdf         samples/src/highway-code/index.html printed with headless Chrome
#                                    (refresh the HTML from GOV.UK with: node samples/src/highway-code/fetch.mjs)
#   roberts-rules-of-poker-holdem.pdf  samples/src/roberts-rules/index.html printed with headless Chrome
#                                    (written by: node samples/src/roberts-rules/build-html.mjs)
# Needs network (the IRS PDF, and the GOV.UK images the Highway Code page shows), Google Chrome and Ghostscript.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHROME="${CHROME:-/opt/google/chrome/chrome}"
W4_SHA="92444d8856ce55d9e25dca8b6d1420634fc68b11e1ab1f760916ea29ddd312b2"

if [[ ! -x "$CHROME" ]]; then
  echo "Google Chrome is required at $CHROME" >&2
  exit 1
fi

echo "Downloading samples/irs-form-w4-2026.pdf"
curl -fsSL -o "$ROOT/samples/irs-form-w4-2026.pdf" https://www.irs.gov/pub/irs-pdf/fw4.pdf
if ! echo "$W4_SHA  $ROOT/samples/irs-form-w4-2026.pdf" | sha256sum -c --quiet -; then
  echo "The IRS has published a different fw4.pdf; check it before replacing the sample." >&2
  exit 1
fi

print_pdf() {
  local source="$ROOT/samples/src/$1/index.html"
  local output="$ROOT/samples/$2"
  echo "Printing samples/$2"
  # one Chrome at a time (shared machine); it exits when the PDF is written
  nice -n 10 "$CHROME" --headless=new --mute-audio --disable-gpu --no-pdf-header-footer \
    --virtual-time-budget=20000 --print-to-pdf="$output" "file://$source" 2>/dev/null
}

print_pdf "highway-code" "highway-code-extract.pdf"
# The GOV.UK sign images are print resolution (13 MB as printed): bring them down to 150 dpi.
# The text is untouched (Ghostscript only re-encodes images).
nice -n 10 gs -q -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -dCompatibilityLevel=1.6 -dAutoRotatePages=/None \
  -dDownsampleColorImages=true -dColorImageResolution=150 -dColorImageDownsampleType=/Bicubic \
  -dDownsampleGrayImages=true -dGrayImageResolution=150 \
  -sOutputFile="$ROOT/samples/.hc.pdf" "$ROOT/samples/highway-code-extract.pdf"
mv "$ROOT/samples/.hc.pdf" "$ROOT/samples/highway-code-extract.pdf"
print_pdf "roberts-rules" "roberts-rules-of-poker-holdem.pdf"

echo "Built all sample PDFs."
