# Status

## App v2 (branch `app-v2`, 14 Dec 2026)

### What changed

- **Real PDFs** ([docs/REAL-PDFS.md](docs/REAL-PDFS.md)): 20 documents a judge might drop, swept with the real model by `scripts/real-pdfs.sh`. Before → after: accepted by the demo 17 → 20, quotes found 88% → 93%, fill-back 9 → 10 of 10 fillable forms, first usable screen median 4.4 s → 4.1 s (under 10 s: 15 of 17 → 19 of 20).
- **Top three failure modes fixed:** invented box quotes (repaired from the form's own line or label), tabs that listed items and rendered nothing (given their tool while streaming), long, multilingual and scanned manuals refused (English part, first 60 pages, 40 MB, OCR).
- **Named build stages:** "Read 5 pages → Planned → Fill it in · interview · ready to use → Rules → Check the quotes", from the model's plan, which the route now forwards as it is written.
- **OCR in the browser:** tesseract.js, self-hosted, loaded only for pages with no text layer.
- **Come-back loop:** one `.ics` with every due date on the desk; a newer version of a saved form opens with what changed; the same PDF again opens the saved app with no model call.
- **README on one screen**; the rest is in `docs/HOW-IT-WORKS.md`.

### Tests and evidence

| Check | Result |
|---|---|
| `scripts/real-pdfs.sh` (after, against `next start`) | 20 of 20 build, 19 complete; see REAL-PDFS.md |
| `scripts/real-pdfs.sh --from …before.json --repair` (no model) | the old programs through the new repairs: quotes 88% → 98%, no empty tab |
| `scripts/check-ocr.sh` | 5/5 ok: 99% and 100% of words read back, 43 of 43 sentences found as quotes |
| `scripts/check-versions.sh` | 9/9 ok |
| `scripts/v2-shots.mjs` at 1440 and 390 (headless, muted) | same PDF, new version, scanned form, desk calendar: 8/8 ok each; live TE13 build: stages at 0.0 s, plan at 1.8 s, first usable screen 4.6 s at 1440 and 390 |
| `check-limits.sh`, `check-live.sh`, `check-answers.sh`, `check-ask.sh`, `smoke-search.sh`, `prebuild.sh --replay --dry`, `tsc` | pass, no regressions (replays match `main`) |
| `npm run build` + `scripts/check-bundle.sh` | the key's value is in none of the 802 files under `.next` |

Screenshots: `docs/shots/v2/` (1440 and 390).

### Still to do

- Merge `app-v2` into `main` and push when the user says so; Amplify rebuilds `main`. No new env vars are needed: the hosted app needs `OPENUI_LLM_API_KEY`, `OPENUI_LLM_API_BASE`, `OPENUI_LLM_MODEL` for live building (optional `MM_*` limits; `MM_MAX_PDF_MB` now defaults to 40).
- The 1970s scan's quotes (3 of 47 found): OCR text is noisy and the model paraphrases.

## Judge fixes (branch `judge-fixes`, 14 Dec 2026)

### What changed

- **README** opens with the live link (https://main.d3cz7mk5luw3ev.amplifyapp.com) and three steps for judges.
  "Host a demo" lists the limit env vars.
- **Live building on a public host, with limits** (`src/lib/limits.ts`). It applies in production (`next start`), or
  with `MM_LIMITS=on`.
  - 3 new apps per visitor (IP) per sliding hour, and 60 per UTC day for the whole server.
  - Change it and the chatbot count apart: 10 per visitor per hour, 200 a day.
  - One retry is free for 5 minutes.
  - PDFs up to 15 MB and 60 pages. The page count is checked in the browser before anything is sent, and again on
    the server. Any request body over 8 MB is refused.
  - All of these are set by `MM_*` env vars (README, NOTES.md).
- **Home shows what is left:** "Live building is on: 60 of 60 builds left today, 3 of 3 for you this hour. PDFs up to
  15 MB and 60 pages." When the builds are used up, home:
  - says why and when they start again;
  - hides Build it live;
  - keeps Open the ready-made app.
- **Refusals:**
  - a refused build answers 429 with `Retry-After`;
  - a too-long document answers 413;
  - the build screen shows "Live building has a limit on this demo" with **Open a ready-made app**, and no Try again.
- **The key stays server-side.** `/api/status` returns only `live`, the limits, and what is left.

### Tests and evidence

| Check | What it covers | Result |
|---|---|---|
| `scripts/check-limits.sh` | per visitor, global cap, sliding-hour and UTC-day reset, free retry, calls apart, env config, IP headers, size guards, memory bound; no server or model | 39/39 ok |
| `npm run build` + `scripts/check-bundle.sh` | the build ran with the key in its env. The key's value is in none of the 794 files under `.next`. The server env names are in no browser file. A planted copy of the key is caught. | pass |
| `scripts/live-shots.mjs` | headless, muted Chrome against `next start` with `MM_BUILDS_PER_IP_HOUR=1`. One real live build (TE13, built in 37 s, 63 of 63 quotes found). A 100-page PDF is refused with nothing sent. Home shows used up. A real 429 with `Retry-After`. The build screen shows the limit note, at 1440 and 390. | 9/9 ok |
| `tsc --noEmit`, `check-ask.sh`, `check-live.sh`, `smoke-search.sh` | no regressions | pass |

Screenshots are in `docs/shots/live/`:

- `live-home-1440`
- `live-too-long-1440` and `live-too-long-390`
- `live-building-1440`
- `live-built-1440`
- `live-home-used-1440` and `live-home-used-390`
- `live-limit-1440` and `live-limit-390`

### Still to do (parent session)

- **Amplify env (needs AWS):** set `OPENUI_LLM_API_KEY`, `OPENUI_LLM_API_BASE` and `OPENUI_LLM_MODEL` on the app's
  `main` branch, and make sure they reach the SSR runtime. See NOTES.md for the steps. Until then the hosted app stays
  ready-made only, and README step 3 doesn't work there yet.
- Merge `judge-fixes` into `main` and push, once the user says yes; Amplify then rebuilds `main`.
