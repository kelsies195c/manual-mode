#!/usr/bin/env bash
# After `npm run build`: the model key must not be in the built app. Greps the whole .next output for
# the key's value (read from OPENUI_LLM_API_KEY in the environment, never printed) and the browser
# bundle (.next/static) for the server-only variable names. Exit code 1 on any hit.
# Run: OPENUI_LLM_API_KEY=… npm run build && OPENUI_LLM_API_KEY=… scripts/check-bundle.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d .next/static ] || { echo "FAIL no .next/static: run npm run build first"; exit 1; }
fail=0
if [ -n "${OPENUI_LLM_API_KEY:-}" ]; then
  hits=$(grep -rlF -f <(printf '%s\n' "$OPENUI_LLM_API_KEY") .next 2>/dev/null | wc -l || true)
  files=$(find .next -type f | wc -l)
  if [ "$hits" -eq 0 ]; then echo "ok   the key's value is in none of the $files files under .next"; else echo "FAIL the key's value is in $hits files under .next"; fail=1; fi
else
  echo "skip OPENUI_LLM_API_KEY is not set, so its value can't be searched for"
fi
for name in OPENUI_LLM_API_KEY OPENUI_LLM_API_BASE OPENUI_LLM_MODEL MM_BUILDS_PER_DAY; do
  n=$(grep -rlF "$name" .next/static 2>/dev/null | wc -l || true)
  if [ "$n" -eq 0 ]; then echo "ok   $name is in no browser file (.next/static)"; else echo "FAIL $name is in $n browser files"; fail=1; fi
done
exit $fail
