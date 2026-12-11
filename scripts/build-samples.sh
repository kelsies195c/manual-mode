#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHROME="/opt/google/chrome/chrome"

if [[ ! -x "$CHROME" ]]; then
  echo "Google Chrome is required at $CHROME" >&2
  exit 1
fi

build_pdf() {
  local source_dir="$1"
  local output_name="$2"
  local source="$ROOT/samples/src/$source_dir/index.html"
  local output="$ROOT/samples/$output_name"

  if [[ ! -f "$source" ]]; then
    echo "Missing source: $source" >&2
    exit 1
  fi

  echo "Building samples/$output_name"
  "$CHROME" \
    --headless=new \
    --mute-audio \
    --no-pdf-header-footer \
    --print-to-pdf="$output" \
    "file://$source"
}

# Keep these sequential: each Chrome process exits before the next starts.
build_pdf "brewline-c3" "brewline-c3-manual.pdf"
build_pdf "northwind-expense" "northwind-expense-procedure.pdf"
build_pdf "lantern-harbor" "lantern-harbor-rules.pdf"

echo "Built all sample PDFs."
