# Real PDFs: 20 documents a judge might drop

The four samples were tuned while Manual Mode was built. These 20 were not: tax and immigration forms, a model lease, a flood insurance policy, UK court and payroll forms, a DMV form, three dishwasher manuals (one of them 160 pages and 23 MB in three languages), a 1970s sewing machine manual that is only a scan, the CATAN rules, an HOA rulebook, a gym membership agreement and two school field trip forms. Each was built once with the same model the demo uses, through the same route, and scored by a script.

**Rerun:** `scripts/real-pdfs.sh --md` against a local `next start` with a model key and `MM_LIMITS=off` (the script applies the hosted demo's limits itself). `--only i9,w9` picks documents, `--samples` adds the four sample PDFs, `--from eval/results/real-pdfs-<tag>.json --md` re-scores a saved run with no model call.

## What is measured

- **Hosted demo:** whether the live demo's limits accept the PDF (`MM_MAX_PDF_MB`, `MM_MAX_PAGES`, a text layer), and which pages a build reads.
- **First screen:** seconds from the request to the first usable screen: the first tab is written and its first tool can be used (an interview with its first 3 questions, a lookup with 3 rules, a table, a note). The rule is `src/lib/first-screen.ts`, the same one the build screen uses.
- **Total:** seconds until the app is complete, including the server's checks and its one follow-up call, and one retry when the reply can't be used (as the browser does).
- **Quotes found:** the share of the app's page quotes that the app's own matcher finds on the cited page (or another page) of the PDF.
- **Fill-back:** for a fillable PDF, the interview is answered with made-up answers, the answers are written into a copy of the PDF with the app's own code (`placeLines`), and the copy is read back with pdf.js: the number of boxes that hold an answer.
- **Failure mode:** what a judge would hit: the demo refuses the PDF, the build fails, the first screen takes over 10 s, under 90% of quotes found, a fillable form with no interview, or answers that don't reach the PDF.

Scanned pages are read by OCR as the browser does it (the same tesseract.js engine, data and page assembly, `scripts/ocr-node.mts`), and the OCR time is shown.

## The PDFs

Ten are in `eval/pdfs/` because their licences allow it (U.S. government works and Open Government Licence forms). The other ten are downloaded by the script from their source URL into `eval/pdfs-cache/` (not in git) and checked against the SHA-256 in `eval/real-pdfs.json`, which lists every source and licence.

## Before

The app as it was before this round (`main` at e4ac575), run through its route handler in-process (`--direct`) with the same model.

<!-- before:start -->
Run `before` (eval/results/real-pdfs-before.json):

- **20 PDFs**, 17 accepted by the hosted demo's limits; 17 built a complete app, 0 partial or failed.
- **First usable screen:** median 4.4 s, 15 of 17 under 10 s. **Total:** median 38.9 s.
- **Quotes found in the PDF:** 88% (772 of 879).
- **Fill-back:** 9 of 10 fillable forms got answers back into their own boxes.
- **Failure modes:** quotes under 90% (4), a tab shows nothing (3), refused (3), first screen over 10 s (2), fillable form without an interview (1).

| Document | Kind | Pages | Hosted demo | First screen | Total | Quotes found | Fill-back | Failure mode |
|---|---|---|---|---|---|---|---|---|
| USCIS Form I-9 (edition 08/01/23) | federal form | 4 | builds | 5.3 s (Interview) | 38.9 s | 42% (30/71) | 27 boxes ✓ | quotes under 90% |
| IRS 1040 Schedule C (2026) | tax form | 2 | builds | 3.9 s (Interview) | 67.1 s | 100% (119/119) | 49 boxes ✓ | a tab shows nothing: Rules |
| IRS Form W-9 (Rev. March 2024) | tax form | 6 | builds | 5.7 s (Interview) | 46.7 s | 98% (39/40) | 12 boxes ✓ | none |
| IRS 1040-ES estimated tax package (2026) | tax form | 16 | builds | 6.6 s (Interview) | 50.4 s | 100% (84/84) | 24 boxes ✓ | none |
| IRS Form 8822, change of address | federal form | 2 | builds | 6.3 s (Interview) | 55.9 s | 100% (49/49) | 15 boxes ✓ | none |
| HUD-90105a Model Lease for Subsidized Programs | rental lease | 15 | builds | 4.2 s (Interview) | 32.0 s | 90% (72/80) | not fillable | none |
| FEMA NFIP Dwelling Form, Standard Flood Insurance Policy (Oct 2021) | insurance policy | 32 (1 scanned) | builds | 4.9 s (Interview) | 34.0 s | 98% (44/45) | not fillable | none |
| IRS Form W-4 (2027), early draft | tax form | 9 | builds | 5.6 s (Interview) | 59.5 s | 100% (13/13) | 2 boxes ✓ | none |
| HMRC Starter checklist (12/25) | UK tax form | 4 | builds | 2.6 s (Interview) | 9.7 s | 100% (30/30) | not fillable | none |
| HMCTS N244 Application notice (06.22) | UK court form | 5 | builds | – | 46.7 s | 100% (3/3) | no interview | first screen over 10 s; a tab shows nothing: Fill it in; fillable form without an interview |
| California DMV REG 156, replacement plates, stickers, documents | DMV form | 2 | builds | 4.1 s (Interview) | 30.6 s | 51% (43/85) | 27 boxes ✓ | quotes under 90% |
| Electrolux EDSH4944BS dishwasher Use & Care Manual (28 pages) | appliance manual | 28 | builds | 4.4 s (TroubleshootTree) | 32.2 s | 93% (56/60) | not fillable | none |
| Bosch/BSH dishwasher Use and Care Manual (EN/ES/FR, 72 pages) | appliance manual | 72 (6 scanned) | refused: too many pages | – | – | – | – | refused: too many pages |
| Midea MDT24P3 dishwasher User Manual (160 pages, 23 MB) | appliance manual | 160 (2 scanned) | refused: too big | – | – | – | – | refused: too big |
| Sears Kenmore 1803 sewing machine instructions (1970s scan, no text layer) | appliance manual (scanned) | 39 (39 scanned) | refused: no text | – | – | – | – | refused: no text |
| CATAN base game rules | board-game rulebook | 32 | builds | 3.7 s (BettingTracker) | 45.6 s | 94% (60/64) | not fillable | none |
| Westbrook HOA Rules and Regulations (amended 4/2026) | HOA rulebook | 17 | builds | – | 49.5 s | 100% (48/48) | not fillable | first screen over 10 s; a tab shows nothing: Rules, Practice |
| City of Brampton recreation membership agreement (01/2026) | gym contract | 2 | builds | 3.2 s (Interview) | 14.7 s | 87% (26/30) | not fillable | quotes under 90% |
| Field trip permission form (Virginia Tech Governor's School 2024) | school permission form | 1 | builds | 2.1 s (Interview) | 10.0 s | 82% (9/11) | 3 boxes ✓ | quotes under 90% |
| DC Public Schools field trip permission form (J.15) | school permission form | 4 | builds | 4.7 s (Interview) | 21.7 s | 100% (47/47) | 12 boxes ✓ | none |
<!-- before:end -->

## The top three failure modes, and what changed

1. **Quotes under 90%** (I-9 42%, DMV REG 156 51%, the gym agreement, a field trip form). Nearly all misses were form boxes whose quote the model wrote instead of copying ("Part I: Choose SSN or EIN.", "Enter make"). The route now replaces such an Ask or Outcome quote with the form's own printed line or label that shares most of its words, and drops an Ask's quote (it is optional) when no line fits, so the app never shows a quote the PDF doesn't hold (`src/app/api/build/quotes.ts`). The saved "before" programs passed through the new repairs (`scripts/real-pdfs.sh --from eval/results/real-pdfs-before.json --repair`, no model call): quotes found 88% → 98% overall, I-9 42% → 97%, DMV REG 156 51% → 92%, and no tab left empty.
2. **A tab that shows nothing** (Schedule C's rules, the HOA's rules and quiz, N244's whole interview). The model listed the items themselves in the tab (`rules = Section("Rules", [r1, …, r18])`), which renders nothing and also left N244 with no interview and no first screen. The route now gives such items their tool while the app streams (`r1 … r18` become a `RuleLookup`, Asks an `Interview`), so the tab works as soon as its first items arrive (`LooseItems` in `src/app/api/build/tidy.ts`).
3. **Refused by the hosted demo** (the 72-page and 160-page/23 MB manuals, the scanned manual). A manual printed in several languages is now built from its English part, a longer PDF from its first 60 pages, the size limit is 40 MB since only text is sent, and scanned pages are read by OCR in the browser.

What is still weak: the 1970s sewing-machine scan builds, but its OCR text is noisy and the model paraphrased most steps instead of quoting, so only 3 of 47 quotes are found (the app marks the rest "not found in document"). The I-9 run in the table stopped early: the model wrote every box of a step under the step's name (`personal = Ask(…)` again and again). Two reruns: `eval/results/real-pdfs-after-i9-rerun.json` built completely but its first screen came at 20.7 s (the first reply was cut off and retried); after a fix that gives each repeated name its own (`personal_2`, `personal_3`, … in `LooseItems`), `real-pdfs-after-i9-rerun2.json` reached its first screen in 3.2 s with 93% of quotes found and 23 boxes filled back.

## After

The same 20 PDFs on this branch, against local `next start` with the same model.

<!-- table:start -->
Run `after` (eval/results/real-pdfs-after.json):

- **20 PDFs**, 20 accepted by the hosted demo's limits; 19 built a complete app, 1 partial or failed.
- **First usable screen:** median 4.1 s, 19 of 20 under 10 s. **Total:** median 33.8 s.
- **Quotes found in the PDF:** 93% (985 of 1064).
- **Fill-back:** 10 of 10 fillable forms got answers back into their own boxes.
- **Failure modes:** quotes under 90% (3), partial (1), first screen over 10 s (1).

| Document | Kind | Pages | Hosted demo | First screen | Total | Quotes found | Fill-back | Failure mode |
|---|---|---|---|---|---|---|---|---|
| USCIS Form I-9 (edition 08/01/23) | federal form | 4 | builds | – | 11.1 s | – | 5 boxes ✓ | partial: 17 part(s) missing; first screen over 10 s |
| IRS 1040 Schedule C (2026) | tax form | 2 | builds | 3.4 s (Interview) | 40.8 s | 100% (75/75) | 34 boxes ✓ | none |
| IRS Form W-9 (Rev. March 2024) | tax form | 6 | builds | 8.0 s (Interview) | 37.7 s | 100% (52/52) | 14 boxes ✓ | none |
| IRS 1040-ES estimated tax package (2026) | tax form | 16 | builds | 6.8 s (Interview) | 71.6 s | 100% (84/84) | 20 boxes ✓ | none |
| IRS Form 8822, change of address | federal form | 2 | builds | 5.5 s (Interview) | 26.5 s | 100% (67/67) | 6 boxes ✓ | none |
| HUD-90105a Model Lease for Subsidized Programs | rental lease | 15 | builds | 7.7 s (Interview) | 34.3 s | 100% (68/68) | not fillable | none |
| FEMA NFIP Dwelling Form, Standard Flood Insurance Policy (Oct 2021) | insurance policy | 32 (1 scanned) | builds | 5.8 s (Interview) | 44.4 s | 92% (47/51) | not fillable | none |
| IRS Form W-4 (2027), early draft | tax form | 9 | builds | 3.9 s (Interview) | 54.0 s | 100% (17/17) | 3 boxes ✓ | none |
| HMRC Starter checklist (12/25) | UK tax form | 4 | builds | 2.2 s (Interview) | 10.6 s | 100% (21/21) | not fillable | none |
| HMCTS N244 Application notice (06.22) | UK court form | 5 | builds | 6.6 s (Interview) | 48.4 s | 89% (56/63) | 21 boxes ✓ | quotes under 90% |
| California DMV REG 156, replacement plates, stickers, documents | DMV form | 2 | builds | 3.6 s (Interview) | 24.5 s | 90% (55/61) | 16 boxes ✓ | none |
| Electrolux EDSH4944BS dishwasher Use & Care Manual (28 pages) | appliance manual | 28 | builds | 4.1 s (TroubleshootTree) | 27.1 s | 85% (45/53) | not fillable | quotes under 90% |
| Bosch/BSH dishwasher Use and Care Manual (EN/ES/FR, 72 pages) | appliance manual | 72 (5 scanned, read by OCR in 8 s) | builds (from en pp. 1–25) | 5.6 s (TroubleshootTree) | 56.6 s | 99% (109/110) | not fillable | none |
| Midea MDT24P3 dishwasher User Manual (160 pages, 23 MB) | appliance manual | 160 (1 scanned, read by OCR in 1 s) | builds (from en pp. 1–51) | 4.6 s (TroubleshootTree) | 33.8 s | 91% (69/76) | not fillable | none |
| Sears Kenmore 1803 sewing machine instructions (1970s scan, no text layer) | appliance manual (scanned) | 39 (28 scanned, read by OCR in 28 s) | builds | 3.9 s (StepWizard) | 43.9 s | 6% (3/47) | not fillable | quotes under 90% |
| CATAN base game rules | board-game rulebook | 32 | builds | 3.3 s (BettingTracker) | 47.9 s | 100% (73/73) | not fillable | none |
| Westbrook HOA Rules and Regulations (amended 4/2026) | HOA rulebook | 17 | builds | 3.1 s (RuleLookup) | 32.4 s | 98% (46/47) | not fillable | none |
| City of Brampton recreation membership agreement (01/2026) | gym contract | 2 | builds | 2.8 s (Interview) | 12.1 s | 100% (25/25) | not fillable | none |
| Field trip permission form (Virginia Tech Governor's School 2024) | school permission form | 1 | builds | 2.4 s (Interview) | 17.2 s | 97% (28/29) | 3 boxes ✓ | none |
| DC Public Schools field trip permission form (J.15) | school permission form | 4 | builds | 5.5 s (Interview) | 30.8 s | 100% (45/45) | 11 boxes ✓ | none |
<!-- table:end -->

## First usable screen on the samples, before and after

The four sample PDFs (TE13 among them), built live through the route; the first usable screen is timed by the same rule. The "37 s" for TE13 in the earlier live-build check was the whole build; its first usable screen was already about 5 s at the route. In the browser, `scripts/v2-shots.mjs LIVE=1` times a live TE13 build by the build screen's own "ready to use" mark: the named stages show at 0.0 s, the plan at 1.8 s, the first usable screen at 4.6 s (at 1440 and at 390), the whole app at 25–33 s.

<!-- samples-before:start -->
Run `before-samples` (eval/results/real-pdfs-before-samples.json):

- **4 PDFs**, 4 accepted by the hosted demo's limits; 4 built a complete app, 0 partial or failed.
- **First usable screen:** median 4.7 s, 4 of 4 under 10 s. **Total:** median 33.7 s.
- **Quotes found in the PDF:** 99% (211 of 213).
- **Fill-back:** 3 of 3 fillable forms got answers back into their own boxes.
- **Failure modes:** none.

| Document | Kind | Pages | Hosted demo | First screen | Total | Quotes found | Fill-back | Failure mode |
|---|---|---|---|---|---|---|---|---|
| HMCTS TE13 witness statement (sample) | form | 5 | builds | 4.7 s (Interview) | 30.7 s | 97% (63/65) | 18 boxes ✓ | none |
| IRS Form W-4 2026 (sample) | form | 5 | builds | 5.3 s (Interview) | 73.4 s | 100% (19/19) | 4 boxes ✓ | none |
| Common Paper Cloud Service Agreement (sample) | contract | 9 | builds | 4.7 s (Interview) | 33.7 s | 100% (78/78) | 41 boxes ✓ | none |
| Robert's Rules of Poker, hold'em extract (sample) | rulebook | 14 | builds | 3.1 s (BettingTracker) | 72.8 s | 100% (51/51) | not fillable | none |
<!-- samples-before:end -->

<!-- samples-after:start -->
Run `after` (eval/results/real-pdfs-after.json):

- **4 PDFs**, 4 accepted by the hosted demo's limits; 4 built a complete app, 0 partial or failed.
- **First usable screen:** median 4.0 s, 4 of 4 under 10 s. **Total:** median 40.2 s.
- **Quotes found in the PDF:** 100% (206 of 207).
- **Fill-back:** 3 of 3 fillable forms got answers back into their own boxes.
- **Failure modes:** none.

| Document | Kind | Pages | Hosted demo | First screen | Total | Quotes found | Fill-back | Failure mode |
|---|---|---|---|---|---|---|---|---|
| HMCTS TE13 witness statement (sample) | form | 5 | builds | 4.0 s (Interview) | 40.2 s | 100% (69/69) | 18 boxes ✓ | none |
| IRS Form W-4 2026 (sample) | form | 5 | builds | 4.7 s (Interview) | 76.0 s | 100% (20/20) | 4 boxes ✓ | none |
| Common Paper Cloud Service Agreement (sample) | contract | 9 | builds | 4.6 s (Interview) | 39.7 s | 99% (76/77) | 41 boxes ✓ | none |
| Robert's Rules of Poker, hold'em extract (sample) | rulebook | 14 | builds | 3.4 s (BettingTracker) | 63.9 s | 100% (41/41) | not fillable | none |
<!-- samples-after:end -->
