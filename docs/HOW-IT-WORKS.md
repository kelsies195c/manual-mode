# How Manual Mode works

The [README](../README.md) is the one-screen version. This page has the rest: what each sample does, how a build works and is checked, the desk, running and hosting it, the component library and the project layout. Robustness on real PDFs a judge might drop: [REAL-PDFS.md](REAL-PDFS.md). Every eval round: [EVALS.md](EVALS.md).

Every document you drop in lands on your desk as an app you come back to. Your details, entered once, fill the next form; the deadlines a document sets go to your calendar and to **Next up**; and saved apps (a W-4, a contract, a court form, poker night) reopen instantly, with your answers, and with no model call.

The four samples: **IRS Form W-4**, a **Common Paper cloud contract**, the UK court form **TE13** for a parking fine, and **Robert’s Rules of Poker**. In each app, **Ask → the right screen**: type a question, or tap one of the app’s own ("Can I still challenge this?", "Does it renew automatically?", "Who shows first?"), and the app opens the screen that answers it (the tab, the rule, the interview step with the answering choice marked, the Deadline) with its page chip, not a chat bubble. When nothing in the app answers, it says so and offers a chatbot answer for comparison.

Drop in a PDF (an appliance manual, a tax form, a code you are tested on, a card-room rulebook) and Manual Mode streams the interactive app that document should have been: a form interview that fills in the lines, a practice quiz, a betting-round tracker, a troubleshooting tree, a step-by-step wizard, a calculator for the document's tables. Every item cites its page, and the app checks every citation against the PDF.

## The story: real paperwork, filled back, and the rules you play by

The samples are four real, freely licensed documents (sources, licences and how the PDFs were made: [samples/SOURCES.md](../samples/SOURCES.md)). Three of them are fillable PDFs: the app asks one question at a time and hands back **the real PDF with your answers in its own boxes**, ready to download.

| Document | Moment | The ready-made app |
|---|---|---|
| **IRS Form W-4 (2026)**, 5 pages, fillable, public domain (U.S. government work) | New job. Payroll wants a W-4 by Friday. | An interview: "Are you claiming exemption from withholding?" first (if yes, Steps 2–4 stay blank and are skipped, as the form says), filing status, the Step 2(c) box, children and other dependents, the only-one-form rule. The lines fill live (3, 4(a), 4(b), 4(c)), each citing its line, then the real W-4 comes back filled. |
| **Common Paper Cloud Service Agreement v1.0**, 9 pages, fillable Cover Page, CC BY 4.0 | You're buying (or selling) a SaaS subscription and the order form is blank. | An interview over the Cover Page (the parties, the cloud service, start date, subscription period, renewal, fees, payment and invoice period, the liability caps, the signers), filled back into the contract. Then "What the contract says": renewal, termination, what happens to your data, the liability cap, each answer quoting its clause and page. |
| **HMCTS form TE13**, Witness statement – unpaid penalty charge, 4 pages, fillable, plus the GOV.UK "How to challenge" text, OGL v3 | A court order for a parking fine you never got. | "Can I challenge this?": the details the court needs (PCN, registration, name and address), the form's grounds A–D as one choice, in the form's words, the statement of truth, then the court form filled back, PCN spread over its boxes and the date in its Day/Month/Year boxes. The due date is the date printed on the order ("by the date shown on the order", nothing added), with Add to calendar. |
| **Robert’s Rules of Poker v11**, hold’em extract (Sections 3, 4, 5, 14), 14 pages | Poker night. Someone says that was a string bet. | A hand tracker: seats, button, blinds, whose turn it is and who shows first, round by round. Then setup and an "Is this legal?" lookup (string raises, misdeals, the showdown, dealer errors). |

Credits: *Common Paper Cloud Service Agreement (Version 1.0)*, © Common Paper, Inc., [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), unmodified. Form TE13 contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/) (© Crown copyright, HM Courts & Tribunals Service, from GOV.UK). *Robert’s Rules of Poker* is by Robert Ciaffone; its licence lets anyone copy and distribute it at no charge provided it is not sold for profit and the name "Robert’s Rules of Poker" is credited. The W-4 is a work of the U.S. government (17 U.S.C. § 105). Manual Mode is affiliated with none of them, and nothing it builds is tax or legal advice. The examples in this repository use made-up details ("Jane Example", "Example Ltd").

Built for the Burn The Chat buildathon (OpenUI / Thesys), Application track.

## Try it in 30 seconds

Requirements: Node 22+. No model key needed for this part.

```bash
npm install
npm run dev      # http://127.0.0.1:3000
```

On the home screen, pick a sample and click **Open the ready-made app**. It opens at once with no model call: Manual Mode built these four apps earlier, through the same route and the same checks as a live build, and the app bar says so ("Built earlier by Manual Mode · <model> · <date>"). Quotes are still checked against the PDF in your browser, and every page chip opens the page.

**Ask** needs no key either: it matches the question to the app's own parts in the browser. To build your own apps (and use **Build it live**, **Change it** and **Compare with a chatbot**), add a model key: see [Run it](#run-it).

## How it works

1. **Read** (in the browser): pdf.js extracts each page's text, text boxes and a thumbnail. The PDF never leaves the browser; only its text goes to the model.
   - **Scanned pages** (no text layer) are read from their image by OCR in the browser: tesseract.js and its English data (about 6 MB, served by the app from `/tesseract/`) are only loaded when a page has no text, so text PDFs never fetch them. Each scanned page is drawn at about 200 dpi and read with word boxes, so quotes on it are checked and highlighted like any other page; its thumbnail says "Scan, read". Up to 30 scanned pages are read (`MAX_OCR_PAGES`, `src/lib/pdf.ts`). Test: `scripts/check-ocr.sh` reads a scanned copy of the HMRC Starter checklist (`scripts/fixtures/scanned-starter-checklist.pdf`) and checks the words and quotes come back.
   - **Long and multilingual PDFs**: a manual printed in English, French and Spanish one after another is built from its English part (each page's language is told by its common words, `src/lib/language.ts`), and a PDF longer than the demo's page limit is built from its first pages instead of being refused. The build stages say which pages ("building from the English pages 1–25").
2. **Build**: `/api/build` sends the text with `[[pN]]` page markers to an OpenAI-compatible model. The system prompt is `generateSystemPrompt(library)` from the component library plus a short app-builder guide. The model writes OpenUI Lang; the app renders each finished statement as it streams. Documents over ~60k characters are excerpted per page and get a `search_doc` / `get_page` Query tool that runs in the browser.
3. **Check**: every `PageChip` quote is matched against the extracted page text (case, accents, whitespace, punctuation and hyphenation are ignored; then a small edit budget; then sentence by sentence). Verified quotes get a solid chip; quotes that aren't in the document get a "not found in document" chip and their item is de-emphasized. Calculator constants and form limits must also appear on the cited page. A found quote only proves the words exist, so the server also checks that the answer drawn from it is right (`src/app/api/build/consistency.ts`, `calcs.ts`): a quiz answer must be a choice, its quote must be about what the question asks and print the answer's numbers, and must not state a wrong choice; a rule's answer must print its quote's numbers; an Interview box is asked with the condition the form prints; a sign is listed by its caption and says only what its page prints; every page argument is the page its quote is on. Calculators are run: one that gives the same value whatever the inputs, repeats an input, or shows a value its choice's row doesn't print is flagged, and on a worksheet page each printed line becomes an operation and the formula must move the result the way the worksheet does. What fails is repaired from the page where it can be (a better sentence, the rest of a rule's passage, the sign's caption), else asked again in the follow-up call, else left out and counted in the log.
4. **Use**: click a chip to open the page with the quote highlighted. "Change it" sends an incremental edit: only changed statements come back and are merged, so ticks and inputs are kept. "Save to desk" stores the program, its state and the PDF in IndexedDB (every change of state is also written at once to localStorage, so a reload right after the last answer keeps it); saved apps reopen with no model call. **Ask** routes a question to the part that answers it with no model call (`src/lib/ask.ts`): the app's rules, codes, problems, steps, checklist items, interview questions and deadlines are matched by their words (with a few everyday synonyms); the best one opens in its tab, marked "Answers your question" with its page chip. A question that is only asked after another answer opens the question that leads to it ("What if I paid already?" opens TE13's grounds on D), a question about time goes to the Deadline, and a question nothing answers well is said to be so. "Compare with a chatbot" answers the same question with the same model, in plain Markdown, next to the app.

5. **Hand back the document**: when the PDF is a fillable form (AcroForm), the end of the interview (and a form's review) gives back the real PDF with the answers in its own boxes: **Download your filled …**, **Open the PDF here**, a preview of the page drawn by pdf.js from the saved file, and what is left for the person in the form's words ("Add what only you can write in Step 1, then sign and date Step 5"). pdf.js fills a copy in the browser; nothing is uploaded. Field names in real forms are opaque (`f1_06`), so each line finds its box by what the page prints: its line number right before a box ("3(a) $"), else the field key the model picked from the field list it was given, else a field with the same printed label, else the box at the end of the line's cited quote. A PDF without fillable fields shows no button.

6. **Your desk**: with saved documents the home screen opens on the desk. Each document card shows its progress (questions answered, filled form downloaded, checklist n of m, quiz n of m, due dates) and its next step. **Next up** merges the open things of every document: dated items first (soonest first), then each document's next steps (unanswered questions, a filled form to download, what is left to write and sign, unticked checklist items, a quiz to finish). Each links into its part of the app and cites its page, with the quote checked against the saved PDF; checklist items and "left for you" lines can be ticked right there. A ready-made app goes on the desk by itself as soon as you start working in it (the toast can undo that). All of it is read from the saved program and state (`src/lib/desk.ts`); there is no model call.

7. **Fill once**: **Your details** (name, address, town, postcode, email, phone, date of birth, company) are kept in this browser only and can be deleted with one button. When a fillable PDF is filled, a box no answer took whose printed label asks for one of them ("First name and middle initial", "Last name(s)", "Building and street", "Town or city", "Name of company") is filled too (`src/lib/profile.ts`). Matching reads the label's words; boxes about someone else (an employer, a spouse, an office, "if applicable") are skipped, and a detail two boxes on one page ask for is left to you. The done screen lists the boxes that came from your details, dashes their outline on the page preview, and has **Edit your details**. An empty detail fills nothing.

8. **Dates and real actions**: a `Deadline` part shows a time limit the document sets as a date row ("Due Mon 11 Jan 2027 · 28 days from the notice date you entered"). The due date is the start date plus the document's days; the start date comes from a date the person entered in the app's form (`from`) or one they set on the row ("Set the start date"); nothing is guessed. **Add to calendar** saves an `.ics` file made in the browser (an all-day event with a reminder two days before), **Copy** puts the line on the clipboard (Interview lines and answers have Copy too), **Print** prints the app as a document (every tab, no buttons) or, from a filled form, the filled PDF's pages.

9. **The build, in named stages**: while it streams, the build screen lists what is happening, from the model's own plan: "Read 9 pages" → "Planned" → one stage per tab, named as the model planned it, with its tools ("interview", "rules", "checklist") → "Check the quotes". The plan lines the model writes first are forwarded by the server as `#manual-mode-plan` lines, so the tabs are named seconds before their parts arrive. Each finished statement renders at once, so the first tab can be used while the rest is written.

10. **A newer version of a saved form**: when a PDF you drop in is close to one already on your desk (same kind of lines, `src/lib/versions.ts`), the new app opens with **What changed since "…"**: the lines whose numbers or words moved, amounts first ("$16,100 → $16,600" between the 2026 W-4 and the IRS's 2027 draft), each with its page chip, and a button to open the saved one. The same PDF again opens **This PDF is already on your desk** and the saved app, with no model call. Test: `scripts/check-versions.sh`.

11. **All your due dates in one calendar file**: **Next up** on the desk has **Add all N due dates to your calendar**: one `.ics` with an event per dated item of every saved app (stable UIDs, so importing it again updates the events instead of doubling them). It is a download, not a subscription URL: the apps live in this browser, and the server keeps nothing.

If the finished program doesn't parse (no root, missing references, dropped components), the app retries once and tells the model what was wrong.

## Run it

Requirements: Node 22+.

```bash
npm install
```

Create `.env` in the project root:

```
OPENUI_LLM_API_BASE=https://your-openai-compatible-endpoint/v1
OPENUI_LLM_API_KEY=...
OPENUI_LLM_MODEL=...
```

Then:

```bash
npm run dev      # http://127.0.0.1:3000
```

`npm run dev` and `npm run build` first regenerate `src/generated/spec.json` from the component library and copy the pdf.js worker and `samples/*.pdf` into `public/`. Other scripts: `npm run build && npm start`, `npm run typecheck`.

Sample documents live in `samples/` (sources in `samples/src/`); the home screen lists them from `public/samples/manifest.json`.

Without a key, the server says so (`/api/status`): the home screen hides "Build it live" and the build, edit and chatbot routes answer "Live building needs a model key".

With a key and `next start` (production), the public demo's limits apply (`src/lib/limits.ts`): new apps per visitor per hour and per day for the whole server, other model calls (Change it, the chatbot) counted apart, the PDF's size and page count. The home screen shows what is left ("57 of 60 builds left today, 2 of 3 for you this hour"); a refused build says which limit it hit and when it starts again, and offers the ready-made apps, which never count. The browser's one automatic retry after a reply it couldn't use is free. Counts are kept in the server's memory, so a restart resets them. `scripts/check-limits.sh` tests the limiter, `scripts/check-bundle.sh` checks that the key is nowhere in the built app, and `scripts/live-shots.mjs` runs a live build to the limit in headless Chrome (screenshots in `docs/shots/live/`).

### Host a demo

Manual Mode is a plain Next.js app; any Node 22 host runs it:

```bash
npm ci
npm run build && npm start      # serves on 127.0.0.1:3000; for a public host use: npx next start --hostname 0.0.0.0 --port $PORT
```

Environment variables (all optional):

| Variable | What it does |
|---|---|
| `OPENUI_LLM_API_KEY` | The model key. Without it the demo is **ready-made only**: the sample apps open and work, and so do Your details, the desk, Next up, filled PDFs, Add to calendar, Copy and Print. Build it live, Change it and the chatbot show the calm "needs a model key" note, and dropping a new PDF says so. |
| `OPENUI_LLM_API_BASE` | An OpenAI-compatible endpoint (default: OpenAI). |
| `OPENUI_LLM_MODEL` | The model name (default `gpt-4o-mini`). |
| `MM_BUILDS_PER_IP_HOUR` | New apps one visitor (IP address) may build in any hour (default 3). |
| `MM_BUILDS_PER_DAY` | New apps the whole server builds per UTC day (default 60). |
| `MM_CALLS_PER_IP_HOUR` | Other model calls (Change it, the chatbot) per visitor per hour (default 10). |
| `MM_CALLS_PER_DAY` | Other model calls per UTC day (default 200). |
| `MM_MAX_PDF_MB` | The biggest PDF the page accepts for live building (default 40; only its text is sent). |
| `MM_MAX_PAGES` | The most pages a live build reads (default 60): a longer PDF, up to five times that, is built from its first pages (or its English part). |
| `MM_LIMITS` | `on` or `off`. Default: on in production (`next start`), off in development, so local evals aren't limited. |

The key stays on the server (`/api/status` only says whether there is one). Everything a visitor does is kept in their own browser: saved apps in IndexedDB, Your details and desk ticks in localStorage. Nothing they type or upload is stored on the server.

### The ready-made sample apps

`public/prebuilt/<sample>.json` holds each sample's program with how it was built (model, date, build time, time to the first part, quote counts). `scripts/prebuild.sh` makes them: it builds each sample through the real `/api/build` handler and keeps a run only if it renders with no skipped part, has at most 5 tabs, at least 90% of its quotes are found in the PDF, it has the sample's story parts (W-4: an Interview with a multiple-jobs question, the Step 2(c) box as a yes/no line, Step 3 from $2,200 per child and $500 per other dependent, the 4(a), 4(b) and 4(c) lines, filing status with the form's choices, the $200,000/$400,000 condition asked and cited, the only-one-form rule asked and cited, claiming exemption asked first with Steps 1(c)–4 skipped when it is yes, and example answers landing in the W-4's own boxes; contract: an Interview over the Cover Page in 8–16 steps, 3+ of them asking several boxes printed together, every step a plain question, example answers landing in PROVIDER and CUSTOMER, 2 of Subscription Period / Cloud Service Fees / Payment Period, Governing Law and Chosen Courts, and both signers' names, and 8+ rules on termination, the liability cap, data and renewal, each answer saying what its quote says (same yes/no, never a Cover Page option stated as a term, the quote a whole sentence of 8+ words); TE13: the grounds A–D asked as one choice in the form's words under a plain question (not the form's "declares that … tick only one" lead-in), at most 14 steps each a plain question, the time limit shown as a Deadline due by the date shown on the order (no days added) and read from a question that asks it, and example answers landing in the PCN's four box groups, the name, registration, address and postcode boxes and ground A's box with no other ground ticked; poker: a BettingTracker with 4 rounds, the first left of the blinds and the rest left of the button, who shows first cited, rules on string bets, misdeals and the showdown, a string-raise answer that says how to protect a raise, no rule for another game), the app opens on its main tool, no calculator the app would flag or that fails the run checks, a quote found on its page for every calculator choice, every answer passing the answer-quote check, every page argument a page of the PDF, and no one-step wizard. All four shipped apps pass every gate (`qualifies: true`). The program is kept as the route sent it. Every attempt is logged in `eval/results/prebuild-*.json`; `scripts/prebuild.sh --from <logs>` re-checks them and writes the files again with no model call, and `--from <logs> --replay` sends each saved program through the current route again (a local stand-in replies with the saved program, so no model call) and prefers that result. The shipped apps are live builds passed through the final route this way (see docs/EVALS.md, Rounds 7 and 8); `--replay-live` does the same but sends the route's one follow-up call to the real model. `scripts/check-answers.sh` lists every answer-quote problem of the shipped apps, and `scripts/check-live.sh` replays two saved live builds (W-4, TE13) through the route's structure repairs; neither calls the model. `scripts/smoke-search.sh` checks the document search on the 100-page SideKick guide and its wiring, with no model call.

## Component library

Defined in `src/lib/library.tsx` (each prop documented there, which is what the prompt teaches):

| Component | What it does |
|---|---|
| `ManualApp(title, subtitle, docKind, sections)` | The app: sections become tabs (stacked while streaming) |
| `Section(title, children, intro?)` | One tab |
| `TroubleshootTree(title, problems, fallback?, …)` + `Problem`, `Cause` | Pick a symptom, walk its causes until one fixes it |
| `StepWizard(title, steps, doneText?)` + `Step` | One step at a time, progress, arrow keys |
| `Checklist(title, items, done?)` + `CheckItem` | Ticks persist with the saved app |
| `CodeLookup(title, codes)` + `Code` | Searchable error codes / status lights |
| `RuleLookup(title, rules)` + `Rule` | Searchable rules Q&A |
| `Calculator(title, inputs, formula, resultLabel, unit?, page, quote)` + `NumberInput`, `SelectInput`, `Option` | A document rule computed by a small safe expression evaluator (no `eval`) |
| `FormWizard(title, fields, rules?)` + `Field`, `FormRule` | Fill in, then review a summary with limits and the rules that apply |
| `TurnTracker(title, phases, minPlayers?, maxPlayers?, endCondition?, …)` + `Phase` | Players, rounds, turn phases |
| `Interview(title, questions, results, doneText?)` + `Ask`, `Outcome` | A form asked step by step in plain words; each answer fills the form's lines (boxes and amounts) live, with the form's own arithmetic. Asks that share a `group` (a plain question such as "Who are the two parties?") are one step of several boxes, each with the printed label underneath; `example` fills the placeholder; dates are typed in the document's order (Day/Month/Year on a UK form, Month/Day/Year on a US one) and read back in words |
| `Quiz(title, questions, intro?)` + `Question` | Practice questions from the document: keyboard A–H, each answer shows the cited passage, mistakes go on a revise list |
| `BettingTracker(title, rounds, minPlayers?, maxPlayers?, showdown?, …)` + `BetRound` | Card games with a button and blinds: seats, whose turn, fold/check/call/bet/raise, round closing, who shows first |
| `Table`, `Callout`, `Text`, `PageChip` | Reference and text |
| `DocReader`, `DocSearch` | Reader fallback for non-manuals; search for long documents |
| `Deadline(label, rule, days?, from?, page, quote)` | A time limit the document sets, as a due date with Add to calendar; `from` names a date Field whose answer starts the count |

Styles: the design system in `design/` (`tokens.css`, `components.css`, bundled OFL fonts) is imported as is; `src/styles/app.css` adds the live-app layer (workspace layout, interactive parts, phone step mode). Motion follows `design/motion.md` and stops under `prefers-reduced-motion`.

## Project layout

```
src/app/api/build     streaming app builder (new apps and incremental edits)
src/app/api/chat      plain chatbot answer, for comparison
src/lib/pdf.ts        pdf.js ingest, page rendering, filling a form copy
src/lib/form-fields.ts  a fillable PDF's fields with the words printed next to each
src/lib/fill.ts       which answer goes into which field, and what is left to fill by hand
src/lib/profile.ts    Your details (localStorage) and which boxes they fill
src/lib/desk.ts       each saved app's progress and the Next up list
src/lib/ask.ts        Ask: which part of the app answers a question, and the example questions
src/lib/deadline.ts   due dates and the .ics file (one app's, or the whole desk's)
src/lib/ocr.ts        OCR of scanned pages in the browser (tesseract.js, loaded only when needed); ocr-text.ts turns its words into page text
src/lib/language.ts   which pages to build from (one language of a multilingual manual, the page limit)
src/lib/versions.ts   a newer version of a saved form: what changed
src/lib/first-screen.ts  when a streaming build's first tab can be used
src/lib/verify.ts     quote matching
src/lib/expr.ts       safe formula evaluator
src/lib/prompt.ts     system prompt
src/lib/library.tsx   OpenUI component library
src/components/       Home, Workspace (build + app view), SourceDrawer, PagesColumn, ChatPanel, blocks/
scripts/shots.mjs     drives the app in headless Chrome and saves screenshots (dev tool)
scripts/desk-shots.mjs  the desk end to end (details, W-4, contract, a TE13 app from scripts/fixtures through a mocked build), no model call
scripts/check-ask.sh  Ask's example questions and where they land, on the four sample apps (no model call)
scripts/ask-shots.mjs Ask in headless Chrome: the Ask box and an answered question per sample
scripts/persist-check.mjs  reload / Back 200 ms after the last W-4 and TE13 answer keeps every answer (Chrome, Thorium)
scripts/check-quotes.mts  re-checks a saved program's quotes against a PDF (dev tool)
scripts/fill-check.sh     lists a PDF's fields, fills it from a program's Interview, reads a filled PDF's values (dev tool)
scripts/prebuild.mts  builds and checks the ready-made sample apps in public/prebuilt/
scripts/real-pdfs.sh  the 20-PDF robustness sweep (docs/REAL-PDFS.md)
scripts/check-ocr.sh  OCR of a scanned form (scripts/fixtures/scanned-starter-checklist.pdf)
scripts/check-versions.sh  "what changed" between two versions of a form
scripts/v2-shots.mjs  same PDF again, a newer version, a scanned form, the desk's calendar file, and (LIVE=1) a live build's stages, in headless Chrome
```

Limits: OCR reads English only and at most 30 scanned pages; a PDF over the page limit is built from its first pages. Filling covers text fields, checkboxes and radio buttons of AcroForm PDFs (not XFA-only forms); a zero amount or an unticked box is left blank. Everything runs locally; there is no account or cloud sync, so the desk and Your details live in one browser.
