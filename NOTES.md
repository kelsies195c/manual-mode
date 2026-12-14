# Notes: app v2 (real PDFs, first screen, OCR, come-back loop)

Decisions made without asking, with the reason for each. Branch `app-v2`, from `main` e4ac575.

## Real PDFs (`docs/REAL-PDFS.md`)

- **20 documents, chosen like a judge would drop them:** U.S. and UK forms, a lease, an insurance policy, three dishwasher manuals (one 160 pages / 23 MB in three languages), a scanned 1970s manual, CATAN, HOA rules, a gym agreement, two school forms.
- **Only licence-clear PDFs are in git** (`eval/pdfs/`: U.S. government works and OGL forms, about 2.5 MB). The other ten are fetched from their source URL into `eval/pdfs-cache/` (git-ignored) and checked by SHA-256, so a rerun scores the same bytes.
- **Some official sites block scripts** (USCIS, HUD, FEMA): the same documents were taken from public copies on other official sites (named in `eval/real-pdfs.json`). The I-9 is the 08/01/23 edition.
- **"Before" ran in-process** (`--direct`, the old route handler from a worktree of `main`) because the shared heavy lock had a long queue and a `next build` of the old code would have waited for it. It is the same route code and the same model; only the HTTP hop differs. "After" ran against local `next start`.
- **"First usable screen"** is a rule in code (`src/lib/first-screen.ts`): the first tab is written and its first tool has 3 items (or all it lists), or it is content (a table, a note). The build screen shows "ready to use" at the same moment.

## Fixes for the top failure modes

- **Quotes the model wrote instead of copying** (Asks and Outcomes of forms: "Part I: Choose SSN or EIN."): the server now replaces them with the form's own line that shares most of their words (at least 3 words and half the line), else drops an Ask's quote (it is optional) rather than showing a quote the PDF doesn't hold. Every repair is logged.
- **Long and multilingual manuals were refused** (over 15 MB or 60 pages): the size limit is now 40 MB (only text is sent, never the PDF), a manual printed in several languages is built from its English part (page language by common words, `src/lib/language.ts`), and a PDF up to 5× the page limit is built from its first 60 pages instead of being refused. The build stages say which pages.
- **Scanned PDFs got no app:** OCR in the browser (below).

## OCR

- **tesseract.js 7, English "best_int" data, self-hosted** under `/tesseract/` (copied by `scripts/prepare-assets.mjs`, git-ignored like the pdf.js worker) so it works without a third-party CDN. Loaded with a dynamic `import()` only when a page has no text layer.
- **At most 30 scanned pages** are read (`MAX_OCR_PAGES`), about 2–4 s a page; a longer scan is built from what was read.
- **The scanned test form** is the HMRC Starter checklist (OGL) drawn at 150 dpi, turned 0.4° and saved as images only (`scripts/make-scan.mts`), so its true text is known.

## Come-back loop

- **One calendar file, not a subscribe URL:** saved apps live only in the browser (IndexedDB) and the server keeps nothing, so a subscription URL would need server storage of people's deadlines. The desk's **Add all N due dates** downloads one `.ics`; UIDs are stable (`<app id>-<part>`), so importing it again updates events instead of doubling them.
- **"What changed":** a dropped PDF is compared with every saved app's pages; similarity ≥ 0.55 counts as a version of it. Identical text opens the saved app with no model call. Changes are ranked amounts first. The note is saved with the new app.

# Earlier notes: judge fixes (live link + live building on the hosted app)

Decisions made without asking, with the reason for each.

## Limits

- **Defaults:**
  - 3 new apps per visitor (IP) in any hour, a sliding hour;
  - 60 new apps per UTC day for the whole server;
  - 10 other model calls (Change it, the chatbot) per visitor per hour;
  - 200 other model calls per UTC day;
  - PDFs up to 15 MB and 60 pages.

  Every number can be set by env (`MM_*`, see README → Host a demo).
- **Edits and chatbot answers are counted apart from builds.** They are model calls too, so they can't be unlimited.
  Counting them as builds would make "Change it" use up the three builds a judge has.
- **One retry is free.** The browser retries once when a reply can't be used. That retry doesn't count if it comes
  within 5 minutes of a counted build or call; a second retry does count.
- **On in production, off in development** (`MM_LIMITS` overrides). `scripts/eval.mts` and `scripts/prebuild.mts` call
  the route handler directly, many times; a limit would break them.
- **Counts are in memory.** It is the zero-cost option: no database, and no AWS. A restart or cold start resets
  them, and a host running several instances keeps one count per instance. The daily cap is therefore "per instance".
  With a demo's traffic that is one instance most of the time. README says so.
- **The visitor's address:**
  - CloudFront's `CloudFront-Viewer-Address` if the host forwards it;
  - else the first `X-Forwarded-For` hop;
  - else `X-Real-IP`.

  The first XFF hop can be faked by a client. The global daily cap still bounds the total either way.
- **The page limit is checked twice:**
  - in the browser, before anything is sent (it opens the PDF and counts pages);
  - on the server (`pages.length`).

  The MB limit can only be checked in the browser, because the server never sees the PDF, only its text. The server
  also refuses any request body over 8 MB, always.
- **The ready-made apps never count.** They make no model call. Every limit message offers them.

## Parent session: Amplify (needs AWS, not done here)

Set these environment variables on the Amplify app `d3cz7mk5luw3ev`, branch `main`. Names only; take the values from
the local `application/.env`:

- `OPENUI_LLM_API_KEY`
- `OPENUI_LLM_API_BASE`
- `OPENUI_LLM_MODEL`

Optional (the defaults above apply without them): `MM_BUILDS_PER_IP_HOUR`, `MM_BUILDS_PER_DAY`,
`MM_CALLS_PER_IP_HOUR`, `MM_CALLS_PER_DAY`, `MM_MAX_PDF_MB`, `MM_MAX_PAGES`.

On Amplify's Next.js SSR hosting, console env vars are there at build time but don't reach the server at run time on
their own. Write them for the runtime. The repo has no `amplify.yml`, so edit the build settings in the console. In
the build phase, add `env | grep -e '^OPENUI_LLM_' -e '^MM_' >> .env.production` before `npm run build`. `.env.production` is git-ignored and
stays on the build machine. Then redeploy `main` (it auto-builds on push).

Check after deploy: `GET /api/status` answers `{"live":true,"limits":{…},"left":{…}}`, and the home screen shows
"Live building is on: 60 of 60 builds left today, 3 of 3 for you this hour".
