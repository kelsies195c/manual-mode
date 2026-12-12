#!/usr/bin/env bash
# Builds the sample PDFs in samples/ from their sources (see samples/SOURCES.md):
#   irs-form-w4-2026.pdf                   downloaded as published by the IRS (checked against its SHA-256)
#   common-paper-csa-v1.0.pdf              downloaded as published by Common Paper (checked against its SHA-256)
#   hmcts-te13-unpaid-penalty-charge.pdf   form TE13 as published on GOV.UK (checked against its SHA-256),
#                                          with one page added at the end: samples/src/te13/index.html,
#                                          the GOV.UK page's "How to challenge" text, printed with headless Chrome
#   roberts-rules-of-poker-holdem.pdf      samples/src/roberts-rules/index.html printed with headless Chrome
#                                          (written by: node samples/src/roberts-rules/build-html.mjs)
# Needs network, Google Chrome and qpdf.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHROME="${CHROME:-/opt/google/chrome/chrome}"
W4_SHA="92444d8856ce55d9e25dca8b6d1420634fc68b11e1ab1f760916ea29ddd312b2"
CSA_SHA="8e43ea4ac50463644cf9af7ad63b72a511db0b97e087ace8992864c4676f8f57"
TE13_SHA="f3dfcc80a41a813b6a363229c73e190368bc1a527cccc1142eed589e0c60992c"

if [[ ! -x "$CHROME" ]]; then
  echo "Google Chrome is required at $CHROME" >&2
  exit 1
fi

fetch() {
  local url="$1" out="$2" sha="$3"
  echo "Downloading $out"
  curl -fsSL -o "$out" "$url"
  if ! echo "$sha  $out" | sha256sum -c --quiet -; then
    echo "$url is not the file this sample was made from; check it before replacing the sample." >&2
    exit 1
  fi
}

print_pdf() {
  local source="$ROOT/samples/src/$1/index.html"
  local output="$2"
  echo "Printing $output"
  # one Chrome at a time (shared machine); it exits when the PDF is written
  nice -n 10 "$CHROME" --headless=new --mute-audio --disable-gpu --no-pdf-header-footer \
    --virtual-time-budget=20000 --print-to-pdf="$output" "file://$source" 2>/dev/null
}

fetch https://www.irs.gov/pub/irs-pdf/fw4.pdf "$ROOT/samples/irs-form-w4-2026.pdf" "$W4_SHA"
fetch https://commonpaper.com/standards/cloud-service-agreement/1.0/cover-page-and-standard-terms-pdf "$ROOT/samples/common-paper-csa-v1.0.pdf" "$CSA_SHA"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fetch https://assets.publishing.service.gov.uk/media/6acc97d5a57ddfe32196aaa1/TE13_1026_save.pdf "$tmp/te13.pdf" "$TE13_SHA"
print_pdf "te13" "$tmp/note.pdf"
# the form first (its fields and pages unchanged), the GOV.UK page after it
qpdf "$tmp/te13.pdf" --pages . "$tmp/note.pdf" -- "$ROOT/samples/hmcts-te13-unpaid-penalty-charge.pdf"

print_pdf "roberts-rules" "$ROOT/samples/roberts-rules-of-poker-holdem.pdf"

echo "Built all sample PDFs."
