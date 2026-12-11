# Evals: how reliably Manual Mode builds good apps

All numbers below come from `scripts/eval.mts` and the JSON files in `eval/results/`, with the free model the app uses (`qwen3-next-80b-instruct`, temperature 0.2). Round 1: 90 live model calls. Round 2: 76.

## Summary

| Metric (the three sample documents) | Before (baseline, 9 runs) | Round 1 (v6, 3 runs) | Round 2 (9 runs) | Target |
|---|---|---|---|---|
| Program parses | 9/9 | 3/3 | 9/9 | 100% |
| Renders with no dropped component or missing name | 4/9 | **3/3** | 8/9 (the miss is repaired since, see Round 2) | 100% |
| Tabs: runs over 5 / most tabs | 3 / 8 | **0 / 5** | **0 / 4** | ≤ 5 |
| Quotes found in the PDF (same matcher as the app) | 85.0% (625 quotes) | 92.1% (177) | **95.2%** (461) | ≥ 95% |
| Citations on plain fields (name, date, free text) | 1 (W-4: 3) | **0** | **0** (3 removed by the server) | 0 |
| List items written as their own statement (streaming) | 65.4% (Lantern: 0%) | **100%** | **100%** | |
| Biggest single statement | 5,391 chars | 1,765 chars | 432 chars | |
| Numbers not on the cited page (Field max, Calculator constants) | 14 | **0** | **0** | 0 |
| Prompt placeholders leaked | 0 | 0 | 0 | 0 |
| First statement on screen, mean / worst | 1.08 s / 2.72 s | 1.21 s / 1.80 s | 1.61 s / 2.33 s | < 3 s |
| Whole app, mean | 22.5 s | 23.3 s | 19.2 s | |
| Component mix as the story needs it (round-1 checks) | 6/9 | 1/3 | – | 3/3 |
| Component mix, stricter round-2 checks | – | 0/3 | **9/9** | all |
| Edits that land only in the right tab and keep state | 4/9 | **7/9** | 7/9 (state kept 9/9) | ≥ 90% |

The tabs limit, statement-per-item streaming and plain-field citations are fixed. The program renders more often, and fewer quotes and numbers fail the check. The component mix target is still missed (details below), the quote target is close but not met (92%, with single runs reaching 96–98%), and edits went from 44% to 78%.

Versions: v1 is the original prompt (baseline), v2–v4 are iterations 1–3, v5 is `final.json` and v6 is the committed prompt (`final-fix*.json`). "After" is v6. It got 1 run per sample plus 3 Lantern edits because the 90-call budget was used up. v5 had the full run (3 runs per sample, robustness docs, 9 edits) and differs from v6 in a few prompt lines: the rulebook wording, a name-uniqueness rule with a 40-item list cap, and one recipe example. In v5 the rulebook wording made the Lantern app loop (see "Failures the eval caught"). v5's numbers are listed below so nothing is hidden. The edit rules are the same in v5 and v6, so the "After" edit score combines v5's Brewline and Northwind edits with v6's Lantern edits.

## Round 2: a plan step and server-side repairs

Round 2 (`round2-final.json`: 3 runs per sample, 1 run per robustness document, 9 edits, 21 calls) reaches the quote target and the stricter component mix. Renders are 8/9 and edits 7/9. Every new app reached its first statement in under 3 s (worst 2.33 s of 12).

**Stricter mix checks.** The round-1 checks only asked for tool types. Round 2 also checks what the tools do. Brewline needs a CodeLookup that includes the status-light states and a Calculator from water hardness to a brew or week interval. Northwind needs one FormWizard with FormRules for approval, for the city-tier limits (a computable rule per tier) and for meals by tier. Lantern needs the player-count setup as a grouped Checklist or a Calculator, plus a TurnTracker and a RuleLookup. Under these checks round 1 scores 0/3 (v6) and 0/9 (v5): `r1-rescored-final*.json`, re-scored with no model call.

**How the component mix is planned.** Two parts:

1. **In-band plan.** The model starts its reply with one comment line per tab, e.g. `# Care: Checklist (p10 cleaning schedule), Calculator (p12 descale interval)`, with 3 to 5 lines. A "cues → tools" map in the prompt says which document cue becomes which tool: a table of numbers becomes a Calculator with its own SelectInput; a two-limit row ("600 brews or 16 weeks") becomes Option values 1..n with a formula that returns the row's text; a claim with caps becomes one FormWizard with a category select and one FormRule per category; error codes and status lights become one CodeLookup; variant setup becomes a "Setup for your player count" Checklist with a group per variant; rules become a RuleLookup with question-and-answer wording. The route strips the plan lines before streaming and logs them. All 12 final builds wrote a plan. With the plan, the mean first statement went from 1.21 s to 1.61 s, and the mix was fixed: Brewline got its hardness Calculator and Lantern its grouped setup in every run.
2. **Deterministic repairs in the route.** The route logs each repair and the eval counts them:
   - **NameGuard** renames a name the model reuses for a different item (`c1` CheckItems over `c1` Causes): 16 renames in 9 runs. It merges repeated Checklists and wires a lookup Calculator's formula to its SelectInput (1 rewire).
   - **Adoption** lists a new FormRule, Rule, Code, CheckItem or Problem that was written but not listed. The item goes to the list of the same kind with the most similar items.
   - **Dangling refs** removes names that were listed but never written (2), and only when the reply finished normally.
   - **Structure** (`structure.ts`): the root holds Sections only. A tool shown twice is kept once. Same-titled tabs merge and empty tabs go. Tabs past the fifth merge into the fifth. A DocSearch is dropped for a document the model reads in full, and so is any part that reads an undefined name.
   - **Runaway lists**: an open list with 80 or more names fails fast with a stream error. Without this, `fr1…fr1600` runs to the token limit (seen in iteration 7).
   - **Edits** put back any existing tool, tab or stateful title that the patch dropped or renamed, unless the request asks for a removal or a rename.

**Quotes.** Quotes must start at the first word of a sentence or table row, run 6–12 words, never cross a line break and never quote a header row. Long documents now go to the model as excerpts cut at sentence ends, with page and sidebar numbers removed (`doc-text.ts`). Quotes found: Brewline 93.1%, Northwind 99.1%, Lantern 94.9%, 95.2% overall (exact page 93.1%). No quote is rewritten; the matcher is unchanged (exact, then 12% fuzzy).

### Round 2 per document

| Document | Renders | Tabs | Mix (round-2 checks) | Quotes found | Notes |
|---|---|---|---|---|---|
| Brewline | 2/3 | 4, 4, 4 | 3/3 | 93.1% (189) | run 2 wrote `CheckItem(label, page, detail, page, quote)` for several items |
| Northwind | 3/3 | 4, 4, 4 | 3/3 | 99.1% (115) | 7 FormRule thresholds not inside their own quote (header-row quotes) |
| Lantern | 3/3 | 3, 3, 3 | 3/3 | 94.9% (157) | 18 quotes under 5 words (short rule cells); run 1 wrote `diff` twice |
| IRS W-4 | 0/1 | 1 | ok | 100% (2) | the stream ended after 12 statements at 48 s; the app would retry |
| LulzBot SideKick (long) | 1/1 | 6 | ok | 52.5% (40) | not capped at 5 tabs (fixed since, see below); a layer-height Calculator with numbers not on its page |
| Gift of the Magi (story) | 1/1 | 2 | ok | – | DocReader and a note, no tools |

**Fixed after the final run and checked by replay, with no model call.** A mock provider streams the saved program through the real route.
- **Brewline run 2.** `tidy.ts` now rewrites a `CheckItem` with the page written twice to `(label, page, quote)`. The replayed run renders with 68/71 quotes found.
- **SideKick tabs.** The SideKick app kept 6 tabs, though `enforceStructure` caps the saved program at 5 on replay. The likely cause is the provider reporting `finish_reason: "length"`, which skipped the structure pass. The pass now runs after a token-limit stop too, and the route logs any finish reason other than `stop`. A live re-run (`r2-lulzbot-check.json`, 1 call) gave 5 tabs but did not render: 6 Option values were strings where numbers were expected. Its quotes were 16/30.

### Round 2 edits

| Request | Round 1 | Round 2 |
|---|---|---|
| Brewline: reminder for the next descale | pass | pass (Care tab) |
| Brewline: shorter error-code actions | pass | pass (only `e1…e9`) |
| Brewline: sour espresso in troubleshooting | pass | pass (new Problem + Cause in the tree) |
| Northwind: mileage line for my own car | fail (no change) | fail: added the mileage Field to the claim form, but also rewrote the checklist in another tab |
| Northwind: warn above the lodging cap | pass | fail: added the right FormRule (`nights > 0 && region == "Tier 1" && total > 180 * nights`), plus an extra Calculator in the costs tab |
| Northwind: tips question in the FAQ | pass | pass |
| Lantern: make it for 3 players | pass | pass (setup Checklist only) |
| Lantern: rule for an empty supply | fail (unlisted) | pass |
| Lantern: shorter phase descriptions | pass | pass |
| **Total** | **7/9** | **7/9**, all 9 render and keep state |

Edits run before the final run: `r2-edits1.json` 7/9 and `r2-edits2.json` 6/9. Their failures (the descale reminder adopted into the wrong tab, a nested Section in a base app) led to the similarity-based adoption and the "never remove tools" edit rule.

### Remaining issues after round 2

- **Northwind header-row quotes.** A tier FormRule sometimes quotes the table header plus the first row (`CITY TIER NIGHTLY ROOM CAP ... Tier 1 $180`). The quote is found, but the threshold sits in the header-led text, and the threshold check (`numbersNotInQuote`: 7) catches it. The prompt forbids header rows, but the model still does it in about 1 run in 3.
- **Edits touch a second tab.** Both Northwind failures made the right change and then also rewrote something in another tab. The extra statement is not destructive (state is kept), but the eval counts it as a failure.
- **Long document.** SideKick quotes stay low (52–53%), and its Calculators use numbers from outside their quoted page.
- **Robustness renders.** The W-4 stream stopped early once; the app's retry would cover it. The SideKick re-run had string Option values.
- **Variance.** Single runs still swing: in iteration 12, Brewline compressed its Step quotes and only 52.9% were found. The 9-run average is the number to use.
- **Not done here (renderer lane).** The grouped "Setup for your player count" Checklist shows every group. A player-count filter in the Checklist view would make it read as a selector.

## Ready-made sample apps (13 live calls)

`scripts/prebuild.sh` builds each sample through the real route and keeps the first run that renders with no skipped part, has at most 5 tabs, finds at least 90% of its quotes, has the sample's story parts and has no Calculator the app would flag (a name no input defines, a constant not on its page, or a lookup that only repeats the choice). The chosen programs are in `public/prebuilt/`, every attempt in `eval/results/prebuild-*.json`.

| Sample | Tries | Chosen run | Tabs | Quotes found (word for word + close) | Build / first part |
|---|---|---|---|---|---|
| Brewline | 1 | try 1 | 4 | 67/67 (40 + 27) | 23.2 s / 2.0 s |
| Northwind | 10 | try 10 | 3 | 31/31 (30 + 1) | 13.5 s / 1.6 s |
| Lantern | 2 | try 2 | 3 | 52/52 (51 + 1) | 20.4 s / 2.8 s |

What the checks caught, and the prompt fixes they led to (the shipped Northwind and Lantern apps come from the fixed prompt, Brewline from the round-2 prompt):
- **Northwind never had meals per day against the tier caps** in 4 runs on the round-2 prompt: the claim form copied the example's one capped field (a room rate), and 2 of the 4 runs wrote `Option("Tier 1", "Tier 1")`, which the schema rejected (the app dropped those calculators). Fixes: an `Option` value may be a string (the calculator already compared names), and the form example now has a per-night and a per-day field, labelled "per night" / "per day", each with a FormRule per category. Runs 5-9 still missed: no meal rules, or a meal field not labelled per day (e.g. "Total meal and incidental spend" checked against the daily cap); run 10 has meals per day and lodging per night checked for all three tiers plus approval routing.
- **Lookup calculators that only repeat the choice**: "Starting coins" with `Option("3 players", 3)` and formula `players` shows "3 coins" (the rulebook says 5), and the Northwind daily-max calculator showed "$1" for Tier 1. The cue now says the Option value is the row's result, not the number in its label, and the game example says so too.
- **Still in the shipped Northwind app**: the approval FormRules quote the table header ("TOTAL CLAIM AMOUNT REQUIRED APPROVAL ROUTE ..."), so their chips are found but don't show the threshold. The Lantern app files a scoring calculator ("Coins Renown") under Setup; its rule is right.

## Method

`scripts/eval.sh` bundles `scripts/eval.mts` with esbuild and runs it in Node. No browser is involved.

1. **Document text.** `scripts/eval-pdf.mts` extracts each page with pdf.js in Node, using the same item joining as `src/lib/pdf.ts`. The story (`.txt`) is cut into ~2,500-character pages.
2. **Build.** The eval calls the real `POST` handler of `src/app/api/build/route.ts`, so it uses the same system prompt, user message, streaming, statement tidying and edit patching as the app. Every run is a fresh call with no retry.
3. **Score.** The program is parsed with `createParser` from `@openuidev/lang-core` against the generated library schema (`src/generated/spec.json`). Quotes are checked with `createMatcher` from `src/lib/verify.ts`, the code the app uses for its page chips.

| Metric | Definition |
|---|---|
| parses | `root = ManualApp(...)` exists and has at least one Section |
| renders | parses, and the parser reports no dropped component (prop/type error) and no undefined name |
| would retry | the app's own `checkProgram` rule would spend a second model call |
| tabs | root entries that are Sections (other entries are dropped by the app) |
| mix | Brewline: CodeLookup + StepWizard + a Calculator about water hardness. Northwind: FormWizard + a Field with a limit + a FormRule about approval. Lantern: Checklist with a player-count group + TurnTracker + RuleLookup. W-4: a FormWizard or Calculator. SideKick: DocSearch + a wizard or tree. Story: DocReader and no tools. |
| quotes found | `verified` (cited page) or `moved` (another page), as the app counts them. Exact-page rate is in the JSON as `citesExactPagePct`. |
| plain-field citations | a text/date Field, or a number Field without a max, that carries page/quote. `plainFieldCitesTidied` counts those the server removed (see below). |
| unbacked numbers | a Calculator constant that is not an option value, or a Field max, missing from the page where its quote was found (the app's own rule) |
| bad formulas | a Calculator formula or FormRule condition that uses names the tool doesn't have, or functions the evaluator lacks (e.g. `today()`) |
| own-statement items | Step, Cause, Rule, CheckItem, Field and other list items written as `x = Item(...)` rather than inside another call. Inline items arrive in one big chunk while streaming. |
| duplicate names | a name defined twice (the second silently replaces the first) |
| leaks | `<placeholder>` text or example instructions copied from the prompt |
| first statement | time from request to the first complete statement out of the route |
| edits | Three requests per sample are run on a rendered app from the same run set. A request passes when it changes something, every changed statement belongs to the intended tab, root is untouched unless no tab fits, nothing new breaks, and every stateful tool (Checklist, StepWizard, Calculator, FormWizard, TurnTracker, TroubleshootTree) keeps its statement name and title. Saved ticks and inputs are keyed by title. As in the app, the request carries `(The user is looking at the "<first tab>" tab.)`. |

Edit requests: Brewline "add a reminder for the next descale", "make the error code actions shorter", "in troubleshooting, add what to do if the espresso tastes sour". Northwind "add a mileage line for my own car", "warn me when a hotel night is over the lodging cap", "add a question about tips and gratuities to the FAQ". Lantern "make it for 3 players", "add the rule about what happens when a supply runs out", "make the phase descriptions in the turn tracker shorter".

Robustness documents (`eval/docs/SOURCES.md`): IRS Form W-4 2026 (public domain), the LulzBot TAZ SideKick user guide (CC BY-SA 4.0, 100 pages, so it takes the long-document path with excerpts and search), and "The Gift of the Magi" (public domain, checks the "not a manual" fallback).

### Runs and model calls

| File | What | Calls |
|---|---|---|
| `baseline.json` | original prompt: 3 runs × 3 samples, 1 × 3 robustness docs, 6 edits without the tab hint | 18 |
| `baseline-edits.json` | original prompt: 9 edits with the tab hint, on the baseline apps | 9 |
| `iter1.json`, `iter2.json`, `iter3.json` | prompts v2, v3, v4: 1 run × 3 samples + 9 edits each | 36 |
| `final.json` | v5: 3 runs × 3 samples, 1 × 3 robustness docs, 9 edits | 21 |
| `final-fix.json`, `final-fix-edits.json` | v6 (committed): 1 run × 3 samples, 3 Lantern edits | 6 |
| | **round 1 total** | **90** |
| `r1-rescored-final.json`, `r1-rescored-final-fix.json` | round 1 programs re-scored with the round-2 checks | 0 |
| `r2-iter1.json` … `r2-iter11.json` | round-2 prompt iterations: 1 run × 3 samples each (quotes 89–99%, mix 1/3 to 3/3) | 33 |
| `r2-iter12.json` | Brewline only, after the status-light and two-limit examples | 1 |
| `r2-edits1.json`, `r2-edits2.json` | 9 edits each, during iterations | 18 |
| (no file) | first final run, stopped after 2 calls to add the judge items | 2 |
| `round2-final.json` | final: 3 runs × 3 samples, 1 × 3 robustness docs, 9 edits | 21 |
| `r2-lulzbot-check.json` | SideKick re-run to check the tab cap | 1 |
| | **round 2 total** | **76** |

Result files hold each run's program, timings and scores. They contain no key and no prompts. Re-score any file without a model call: `scripts/eval.sh --tag <name> --from eval/results/<name>.json`.

## What changed

**Prompt (`src/lib/prompt.ts`, prop descriptions in `src/lib/library.tsx`)**

- **Tab budget stated as a plan.** The prompt asks for "3-5 Sections, never more than 5", tells the model to group related tools in one tab ("several procedures share one tab"), and says root lists only Sections. Runs with more than 5 tabs went from 3 of 9 to 0 of the 21 sample runs since. Brewline went from 7–8 tabs to 4.
- **One statement per item.** The prompt says items are always their own statement, lists hold names, and the order is root, then tab by tab. The library's generic line "Sub-components can be inline or referenced" is overridden. Lantern used to put 40–60 Rules inside one 5,000-character statement. Every version after the baseline writes 100% of items as their own statement, so the app fills in item by item.
- **Quotes.** Quotes went from "5-25 words" to "6-15 consecutive words, as printed". The prompt now says to keep the small words, that a label may be telegraphic but a quote never is, to copy the first 6–15 words of a long sentence rather than shorten it, and to copy a table row cell by cell. One neutral good/bad example is included. Brewline quotes are the hardest: the model drops "the" from step text, so 84–85% of them are found, against 96–98% for the other documents.
- **Recipes per document type** say which tool does which job: codes are Code items, not Causes; a level→number table is a Calculator with a SelectInput; one FormRule per approval threshold; the rulebook gets a setup Checklist, TurnTracker and RuleLookup. The recipes use generic examples, never sample content.
- **Numbers and formulas.** A Field max, Calculator constant or FormRule threshold must be in that item's quote. Formulas use only the tool's own names and the evaluator's functions (no `today()`). Unbacked numbers went from 14 to 0 in v6 (7 in v5). Bad formulas are rarer but not gone.
- **Types and names.** Table cells are strings, a Callout has at most 5 arguments, and each kind of item gets its own name prefix (`fr1` FormRules, `k1` CheckItems, ...). The last rule came from a Northwind run where CheckItems `r1…r9` replaced the FormRules `r1…r6`.
- **Edit rules.** Find the tab from the request's subject first, and treat the open tab as a hint only for "here"/"this". Change existing items in place under their names, and give new ones fresh names. Write the parent list with every new name. Every request must produce a visible change; if the document is silent, add a note.

**Route (`src/app/api/build/`)**

- **Statements are forwarded, not raw tokens.** New apps now stream one finished statement at a time, as edits already did. First-statement time is unchanged (about 1.1 s).
- **`tidy.ts` removes a citation from a plain input field** (a text or date Field, or a number Field without a limit). The prompt asks for this, but the model ignored it in v2 and v3. The route logs every removal and the eval reports it as `plainFieldCitesTidied` (2 in the v5 runs, 0 in v6).
- **`tidy.ts` adopts an unlisted new edit item.** If exactly one list holds items of the same kind, the item is appended to that list. This rescued 1 of the 12 edits run since it was added; the eval reports it as `adoptedItems`.
- **New-name prefix for edits.** The edit message gives a prefix no current statement uses (`e1_`). Before this, edits overwrote existing statements, e.g. a new FormRule named `r6` replaced the Rule `r6` in another tab.
- **The open-tab hint is passed on only when the request says "here", "this", "tab" and similar.** With the hint always present, "add a reminder for the next descale" and "add the rule about ... supply" landed in the first tab, because the hint named that tab.

## Results in detail

### Per document

| Document | Version | Renders | Tabs | Mix | Quotes found | Plain-field cites | Unbacked numbers |
|---|---|---|---|---|---|---|---|
| Brewline | baseline | 3/3 | 7, 8, 8 | 2/3 | 82.8% | 0 | 5 |
| | v5 | 2/3 | 4, 4, 4 | 0/3 (no hardness Calculator) | 85.1% | 0 | 0 |
| | v6 | 1/1 | 4 | 0/1 (no hardness Calculator) | 84.4% | 0 | 0 |
| Northwind | baseline | 1/3 | 4, 6, 4 | 3/3 | 87.8% | 1 | 9 |
| | v5 | 2/3 | 5, 3, 4 | 1/3 (name clashes wiped the FormRules) | 96.0% | 0 (2 tidied) | 7 |
| | v6 | 1/1 | 5 | 1/1 | 97.3% | 0 | 0 |
| Lantern | baseline | 0/3 | 4, 4, 4 | 1/3 | 85.8% | 0 | 0 |
| | v5 | 0/3 (runaway list) | 1 | 0/3 | n/a | 0 | 0 |
| | v6 | 1/1 | 3 | 0/1 (no player-count groups) | 98.4% | 0 | 0 |
| IRS W-4 | baseline | 1/1 | 6 | ok | 84.4% | 3 | 0 |
| | v5 | 1/1 | 4 | ok | 95.0% | 0 | 3 |
| LulzBot SideKick (long) | baseline | 1/1 | 4 | ok | 79.4% (34) | 0 | 0 |
| | v5 | 1/1 | 5 | ok | 66.7% (66) | 0 | 1 |
| Gift of the Magi (story) | baseline | 1/1 | 3 | ok (DocReader, no tools) | – | – | – |
| | v5 | 1/1 | 1 | ok (one reader tab, as specified) | – | – | – |

Quotes found per version on the samples: v1 85.0%, v2 79.1%, v3 95.9%, v4 97.7%, v5 89.5% (Lantern runs had no quotes), v6 92.1%. Single runs vary a lot, mostly on Brewline (47% to 100% across single runs).

### Edits

| Request | Baseline (with tab hint) | Final |
|---|---|---|
| Brewline: reminder for the next descale | wrong tab (the open "Fix It" tab) | pass (Care tab, adds a Callout and its state) |
| Brewline: shorter error-code actions | rewrote troubleshooting Causes `c1…c14` and steps in 3 tabs | pass (only `e1…e9` Codes) |
| Brewline: sour espresso in troubleshooting | touched 3 tabs | pass (new Problem + Cause; the tree list was fixed by adoption) |
| Northwind: mileage line for my own car | pass | fail: no change (the app already had a mileage Calculator, so the model judged the request done) |
| Northwind: warn above the lodging cap | new FormRule `r6` overwrote Rule `r6` in another tab | pass |
| Northwind: tips question in the FAQ | pass | pass |
| Lantern: make it for 3 players | pass | pass (setup rewritten for 3 players) |
| Lantern: rule for an empty supply | put in the open "Set Up" tab | fail: the new Rule was not listed in any RuleLookup, and adoption skipped it because there were several |
| Lantern: shorter phase descriptions | pass | pass |
| **Total** | **4/9** | **7/9** |

Without the tab hint, the baseline passed 3/6. Edits stream their first changed statement in about 1 s and finish in 1–6 s.

## Failures the eval caught (examples)

- **Paraphrased quotes.** Page 8 of the Brewline manual reads "Press Steam. Wait until the Steam light is solid green." The model quoted "Press Steam. Wait for solid green." The page reads "Insert the portafilter at the open-padlock mark and rotate right until the handle points forward", and the quote was "Insert at open-padlock mark and rotate right until handle points forward." These quotes are compressed into step style; they are not invented.
- **Joined table rows with ellipses**, e.g. Northwind `"Tier 1 ... $83 | Tier 2 ... $100 | Tier 3 ... $124"`.
- **Too many tabs.** Brewline baseline: `Fix It | Daily Care | Brew Espresso | Froth Milk | Descaling | Error Codes | Monthly Care | Setup`.
- **Inline items.** Lantern baseline wrote `RuleLookup("...", [Rule(...), Rule(...), ...])` with 60 Rules in one 5,391-character statement, and Table cells as numbers, which dropped the Table.
- **Runaway list (v5).** For Lantern, a stronger "one grouped CheckItem for every player-count difference" rule made the model write `prep = Checklist("Set up the game", [k1, k2, …, k1674` until the token limit, in all 3 runs. That rule was reverted in v6, and the prompt now caps lists at 40 names.
- **Name clash in a new app.** Northwind v5 run 3 named CheckItems `r1…r9` after FormRules `r1…r6`, silently replacing the approval rules.
- **Plain-field citations.** The baseline W-4 app cited "Enter First name and middle initial" on a name field. Northwind cited "Correct cost center and project code" on a Cost Center text field.
- **Invented caps.** "Business Miles" got max 1000 and "Trip Duration" max 30; neither cap is in the document.
- **Wrong-tab edits** from the open-tab hint, and **overwrites** from reused short names (see the edits table).

## Remaining issues (round 1)

Round 2 addressed most of these; see "Remaining issues after round 2" above.


- **Quotes are at 92%, not 95%.** Most misses are Brewline step text with dropped articles, and the long document (SideKick 67%, where the model sees only per-page excerpts). These items are already shown as "not found in document" in the app. A deterministic snap of a near-verbatim quote to the exact page text would close most of the gap. It is not done here, because it would change what the trust check measures.
- **Component mix.** The final Brewline apps did not include a water-hardness interval Calculator: they use a StepWizard for the hardness setting and a filter Calculator. No Lantern run put the player-count setup into Checklist groups: it goes to a Table, and pushing harder caused the runaway list. Northwind is fine when names don't clash.
- **Edits at 7/9.** An item added to one of several lists can still end up unlisted, and an already-covered request can produce no change.
- **`today()` and other unknown names** still appear now and then in FormRule conditions (1 in v6). The app then shows the rule as not computable.
- **Sample size.** The committed prompt has 1 run per sample. Variance between runs is large (Brewline quotes 47–100% across single runs), so treat single-run numbers as indicative.
