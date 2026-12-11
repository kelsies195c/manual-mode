# Manual Mode — plan

Burn The Chat buildathon (OpenUI / Thesys), **Application track**. Deadline Dec 21 10:59 TR.
Judged equally on **Usefulness**, **Interface fit**, **UX polish**. Local repo only for now (no remote, no deploy).

## Pitch
**Stop reading manuals. Use them.**
Drop in a PDF (an appliance manual, a company procedure, a board-game rulebook) and Manual Mode streams the app that document should have been: a troubleshooting tree, a step-by-step wizard, a checklist, a form, a turn tracker. Every step cites its page. You can save the app and come back to it.

Why generative UI is essential, not decoration: each document needs a *different* interface. A fixed dashboard can't know that an espresso manual needs an error-code lookup plus a descaling wizard while an expense policy needs a claim form with limits. A chatbot answers with a paragraph you still have to read and follow by hand.

## Story (video + README + submission all tell this)
"One day, three documents": an ordinary person, three ordinary moments.
1. **Morning:** new espresso machine shows a blinking descale light → its manual becomes an error-code lookup + descaling wizard (water hardness → interval calculator).
2. **Noon:** company expense procedure → a claim form wizard that applies the per-diem limits and shows who approves what.
3. **Evening:** board-game night, nobody reads the 16-page rulebook → setup checklist by player count, turn tracker, "is this move legal?" rule lookup with page cites.
Close: "Three documents. Three apps. Zero pages read."
Opening contrast: the same question answered by a plain chat (a paragraph) vs. the generated app.

## Product surface
- **Home:** big drop zone ("Drop a manual, procedure or rulebook"), the three sample documents as cards, a "Your apps" shelf (saved apps reopen instantly without a model call).
- **Build view:** left, the PDF pages (thumbnails; the page being cited lights up); right, the app streaming in statement by statement. A thin status line ("Reading 18 pages… Building your app…").
- **App view:** the generated app, full width, with a source drawer: clicking any page chip opens that page with the quoted passage highlighted.
- **Change it:** one input under the app ("add a reminder for the next descale", "make it for 3 players") → incremental edit (only changed statements); the app keeps its state.
- **Save:** saved app = merged OpenUI program + document + `$state`, stored in IndexedDB. Reopening runs with no model call.
- **Compare (for the story):** a small "Ask a chatbot instead" toggle that shows the same model answering in plain markdown, so the contrast is real, not mocked.

## Trust rules (core of the product, must be visible)
- The model only uses the document. Every actionable item carries `page` and a short verbatim `quote`.
- The app verifies each quote against the extracted page text (normalized fuzzy match). Verified → solid page chip. Not found → chip marked "not found in document" and the item is de-emphasized. Never trust silently.
- Numbers (limits, intervals, quantities) come from the document text; calculators use values quoted from it.
- If the document is not a manual/procedure/rulebook (e.g., a novel), say so honestly and fall back to a minimal reader app.

## Architecture
- Next.js (App Router, TS), React 19, `@openuidev/react-lang` 1.3.0 + `@openuidev/lang-core` 1.3.0 (same versions as ../application, a working OpenUI app on this machine: read its `src/` for renderer/library/toolProvider/streaming patterns).
- PDF: `pdfjs-dist` in the browser → per-page text and page images (thumbnails, crops). No server-side PDF parsing.
- Model: OpenAI-compatible endpoint from `.env` (`OPENUI_LLM_API_BASE`, `OPENUI_LLM_API_KEY`, `OPENUI_LLM_MODEL`), streamed through a Next API route; the key stays server-side. Free key, zero cost. Never print or commit `.env`.
- Context: documents ≤ ~60k chars go in whole with `[[p12]]` page markers; larger ones use a `search_doc` Query tool (page-scored keyword search) and `get_page`.
- Prompt: generated from the component library (`generateSystemPrompt`) + a short app-builder guide (pick the app shape from the document type, one screen with sections/tabs, cite everything).
- Validation: output must parse and render; repair/retry once if not; count unverified quotes.

## Component library (custom; the polish lives here)
App-level: `ManualApp(title, subtitle, docKind, sections)`, `Section(title, children)`.
Domain: `TroubleshootTree` (question nodes → options → fix steps/outcome), `StepWizard` (numbered steps, one at a time, progress, optional page-crop image), `Checklist` (persistent ticks, groups), `CodeLookup` (searchable error/status codes), `Calculator` (inputs + rule quoted from the doc), `FormWizard` (fields, limits, generated summary), `RuleLookup` (searchable rules Q&A), `TurnTracker` (players, round, phase steps), `Callout` (warning/tip/note), `PageChip(page, quote)`.
Standard OpenUI components fill layout gaps.
Visual direction: a crisp "field manual" look — warm off-white paper, ink-black type, one strong accent, numbered steps, clear hierarchy, calm motion as parts stream in. Mobile-friendly (people use manuals standing next to the machine).

## Sample documents (authored by us, labelled as samples, safe to ship)
Realistic, 10–24 pages each, PDFs printed from HTML with real layout (headers, tables, simple SVG diagrams), sources in `samples/src/`:
1. `samples/brewline-c3-manual.pdf` — Brewline C3 espresso machine user manual (setup, daily use, error codes E1–E9, descaling by water hardness, cleaning schedule, warranty).
2. `samples/northwind-expense-procedure.pdf` — Northwind Traders travel & expense procedure (per-diem table by city tier, receipt rules, approval thresholds, deadlines, mileage rate).
3. `samples/lantern-harbor-rules.pdf` — Lantern Harbor, a 2–5 player board-game rulebook (components, setup by player count, turn phases, scoring, edge-case FAQ).
Plus a robustness set of real public-domain/openly licensed PDFs for evaluation only (bundled only if the license allows).

## Evaluation
`scripts/eval.ts`: run each sample (×3) + robustness docs through the model; record parse success, render success, time to first component, component mix, number of cites, % verified quotes, copies of prompt examples. Report in `docs/EVALS.md`. Targets: 100% render, ≥ 90% verified quotes, first component < 3 s.

## Non-goals (tonight)
Accounts, cloud sync, OCR of scanned PDFs (say "text PDFs only" honestly), deploy, public repo.

## Overnight schedule (Dec 11, TR time)
| Time | Work |
|---|---|
| 03:50–06:30 | Core pipeline end to end (Claude) · sample documents (Cursor) |
| 06:30–08:30 | Component library + visual design (Claude) · eval harness + prompt tuning (Cursor) |
| 08:30–10:00 | Harsh judge review → fixes · screenshot contact sheet · README |

## Shared rules for every agent
- Commit with the project git identity, no Co-Authored-By/trailers. All code, docs, UI and commits in English.
- Local repo only: never add a remote, push, deploy, or publish anything.
- Never print or commit `.env`. No paid APIs; the free model key only; respect the live-call cap stated in your task.
- Shared 14 GB machine with other sessions (Rust builds, Godot, Chrome): at most one `next dev`/`next build` and one headless Chrome of your own at a time; `nice -n 10` for installs/builds; browsers with `--mute-audio`; kill only literal PIDs you started (never pkill/pgrep patterns).
- Look at your UI: take screenshots (headless Chrome/Playwright at 1440×900 and 390×844) and actually view them before claiming done.
- Delete your /tmp scratch dirs when done. Work only in your assigned worktree/branch.
