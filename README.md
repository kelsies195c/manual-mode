# Manual Mode

**Stop reading manuals. Use them.**

Drop in a PDF (an appliance manual, a company procedure, a board-game rulebook) and Manual Mode streams the interactive app that document should have been: a troubleshooting tree, a step-by-step wizard, a checklist, a form with the document's limits, a turn tracker. Every item cites its page, and the app checks every citation against the PDF.

Built for the Burn The Chat buildathon (OpenUI / Thesys), Application track.

## Try it in 30 seconds

Requirements: Node 22+. No model key needed for this part.

```bash
npm install
npm run dev      # http://127.0.0.1:3000
```

On the home screen, pick a sample and click **Open the ready-made app**. It opens at once with no model call: Manual Mode built these three apps earlier, through the same route and the same checks as a live build, and the app bar says so ("Built earlier by Manual Mode · <model> · <date>"). Quotes are still checked against the PDF in your browser, and every page chip opens the page.

To build your own apps (and use **Build it live**, **Change it** and **Ask a chatbot instead**), add a model key: see [Run it](#run-it).

## How it works

1. **Read** (in the browser): pdf.js extracts each page's text, text boxes and a thumbnail. Pages without text are marked "scanned page, text not readable". The PDF never leaves the browser; only its text goes to the model.
2. **Build**: `/api/build` sends the text with `[[pN]]` page markers to an OpenAI-compatible model. The system prompt is `generateSystemPrompt(library)` from the component library plus a short app-builder guide. The model writes OpenUI Lang; the app renders each finished statement as it streams. Documents over ~60k characters are excerpted per page and get a `search_doc` / `get_page` Query tool that runs in the browser.
3. **Check**: every `PageChip` quote is matched against the extracted page text (case, accents, whitespace, punctuation and hyphenation are ignored; then a small edit budget; then sentence by sentence). Verified quotes get a solid chip; quotes that aren't in the document get a "not found in document" chip and their item is de-emphasized. Calculator constants and form limits must also appear on the cited page.
4. **Use**: click a chip to open the page with the quote highlighted. "Change it" sends an incremental edit: only changed statements come back and are merged, so ticks and inputs are kept. "Save app" stores the program, its state and the PDF in IndexedDB; saved apps reopen with no model call. "Ask a chatbot instead" answers the same question with the same model, in plain Markdown, for comparison.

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

### The ready-made sample apps

`public/prebuilt/<sample>.json` holds each sample's program with how it was built (model, date, build time, time to the first part, quote counts). `scripts/prebuild.sh` makes them: it builds each sample through the real `/api/build` handler and keeps a run only if it renders with no skipped part, has at most 5 tabs, at least 90% of its quotes are found in the PDF, it has the sample's story parts (Brewline: E1–E9 and the descale light in the code lookup, the descaling wizard, a hardness calculator that gives "… brews or … weeks"; Northwind: a claim form with the city tier, meals per day checked against the tier caps, and approval routing; Lantern: the coastal offer, market tiles and coins for each player count, a turn tracker that stops after round 6, a rule lookup), no calculator the app would flag, and a quote found on its page for every calculator choice. The program is kept as the route sent it (the shipped Lantern app is a live build passed again through the round-3 route with no model call; see docs/EVALS.md). Every attempt is logged in `eval/results/prebuild-*.json`; `scripts/prebuild.sh --from <logs>` re-checks them and writes the files again with no model call. `scripts/smoke-search.sh` checks the document search on the 100-page SideKick guide and its wiring, with no model call.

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
| `Table`, `Callout`, `Text`, `PageChip` | Reference and text |
| `DocReader`, `DocSearch` | Reader fallback for non-manuals; search for long documents |

Styles: the design system in `design/` (`tokens.css`, `components.css`, bundled OFL fonts) is imported as is; `src/styles/app.css` adds the live-app layer (workspace layout, interactive parts, phone step mode). Motion follows `design/motion.md` and stops under `prefers-reduced-motion`.

## Project layout

```
src/app/api/build     streaming app builder (new apps and incremental edits)
src/app/api/chat      plain chatbot answer, for comparison
src/lib/pdf.ts        pdf.js ingest and page rendering
src/lib/verify.ts     quote matching
src/lib/expr.ts       safe formula evaluator
src/lib/prompt.ts     system prompt
src/lib/library.tsx   OpenUI component library
src/components/       Home, Workspace (build + app view), SourceDrawer, PagesColumn, ChatPanel, blocks/
scripts/shots.mjs     drives the app in headless Chrome and saves screenshots (dev tool)
scripts/check-quotes.mts  re-checks a saved program's quotes against a PDF (dev tool)
scripts/prebuild.mts  builds and checks the ready-made sample apps in public/prebuilt/
```

Limits: text PDFs only (no OCR). Everything runs locally; there is no account or cloud sync.
