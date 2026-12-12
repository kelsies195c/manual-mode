# Evals: how reliably Manual Mode builds good apps

All numbers below come from `scripts/eval.mts` and the JSON files in `eval/results/`, with the free model the app uses (`qwen3-next-80b-instruct`, temperature 0.2). Round 1: 90 live model calls. Round 2: 76. Round 3: 59. Round 4 (the real samples): 58. Round 5 (answers checked against their quotes): 38. Round 6 (paperwork filled back): 38. Round 7 (interviews in plain steps): 34. Round 8 (fixes before the demo): 22.

## Round 8: fixes before the demo (22 live calls)

Fixes from the fourth judge pass, in its order. Screenshots before/after: `docs/shots/f7-*.png` (1440 and 390 wide).

1. **Saved filled forms stuck on "Filling in the PDF…".** A saved app gets its PDF after the done screen mounts; the fill now runs again when the PDF arrives. Reload → desk → Next up "Download your filled …" downloads the filled PDF (checked for all three forms, below).
2. **TE13 deadline.** "By the date shown on the order" is a due date: no days are added. The prompt and component description say so; the route repairs a Deadline that adds days to a date the document says to send it by (days → none, quoting the "by the date shown" sentence) and reports a count no sentence prints. The ready-made TE13 was replayed (0 calls, `prebuild-replay-2026-12-12-09-55-35-parking.json`, 59/59 quotes): "Due Sunday 20 December 2026 · the date you entered in the form". The `.ics` no longer has "..".
3. **Contract rules.** New generic answer checks: the answer keeps its quote's yes/no ("may" / "will not"), a Cover Page option is never stated as a term, and the quote is a whole sentence of 8+ words (not a label or heading). The ready-made contract was replayed with the follow-up sent to the model (`--replay-live`, 4 tries, 1 call each; files `prebuild-replay-2026-12-12-10-0*-contract.json`); try 4 qualified. One rule (the logo licence, quoted from inside a Cover Page option) was left out. Every shipped answer was read against its page of the PDF:

   | Rule | Page | The answer says | Checked against the PDF |
   |---|---|---|---|
   | What is the liability cap for increased claims? | 6 | Increased Claims are capped at the Increased Cap Amount | §9.1, word for word |
   | What claims are excluded from liability caps? | 6 | the caps and the damages waiver don't apply to Unlimited Claims | §9.3, word for word |
   | What must the Protected Party do to receive indemnification? | 7 | notify promptly, give control, cooperate | §10.3, word for word |
   | What data is prohibited from submission? | 5 | Customer won't submit Prohibited Data unless the Cover Page allows it | §4.2; true, but it doesn't list the data categories |
   | What insurance must Provider carry? | 7 | insurance meeting the Insurance Minimums, during the term and 6 months after | §11, word for word |
   | How can either party terminate the Agreement? | 6 | for an uncured material breach after 30 days' notice, or insolvency | §6.3, word for word |
   | What happens to Customer Content after termination? | 6 | deleted within 60 days on Customer's request | §6.4(b), word for word |
   | What law governs disputes under this Agreement? | 7 | the Governing Law, without its conflict-of-laws rules | §14.3, word for word |
   | When must notice of non-renewal be given? | 6 | it renews unless notice is given before the Non-Renewal Notice Date | §6.1, word for word |

   `scripts/check-answers.sh`: all four shipped apps pass every answer check.
4. **Your details → interview.** A text box whose printed label asks for a name, address, town, postcode or email starts with the saved value, marked "From your details" and editable, so it reaches the PDF (pdf.js read-back below). "Left for you" lists first any empty box the form says it won't be accepted without, in its words (TE13: "Write in “First line of address” and “Postcode”: the form says “Your form will not be accepted without a full address and postcode.”"). It no longer says only the signature is left while those are empty.
5. **Phone done screen.** Finishing scrolls to the filled-document card. Toasts in an app sit in the left gutter on wide screens and at the top on narrow ones, never over the card.
6. **Print.** One column, words break only between words, and the filled page prints as an image drawn at print resolution (it was a canvas that could print blank).
7. **Small text.** App titles drop a trailing "Helper"/"Assistant" ("IRS Form W-4 2026"). Copy answers writes "Question: answer". With a filled PDF the answers list is headed "Your answers". It says "1 answer", not "1 answers". On the W-4 exempt path, "Left for you" leaves out the boxes of steps the form says not to complete (filing status, 2(c)); a box whose label was read mid-sentence is "Tick the box". Opening a ready-made app that is already on the desk opens that entry with its answers, not a second "(2)" copy.
8. **Live builds.** These route repairs are generic; none names a sample, and none changes the four shipped programs:
   - a question that the interview's lines use, but that its list left out, is asked;
   - the case question of a "complete only Steps … Do not complete any other steps" rule is found by the case its sentence names ("To claim exemption from withholding"). It is asked first, even when unlisted, and ticks the box printed with its sentence;
   - a question that names no step gets the step where its words are printed, so filing status (Step 1(c)) is skipped when exempt while name and address stay;
   - a choice the form prints as one field with a box per option is asked when nothing asks it;
   - a Deadline in no tab is shown beside the Interview;
   - a "by the date shown on the order" due date reads a question that asks that date, not the signing date;
   - the card no longer says a value "has no box of its own" when the same value went into a box.

   `scripts/check-live.sh` replays the two failing live builds (saved in `scripts/fixtures/`) through these checks, with no model call. It passes 7/7 now and 1/7 on the previous route.

   Live builds after the fix:
   - W-4 claiming exemption: asked first, the exempt box ticked, Steps 1(c)–4 blank, name and address from Your details.
   - W-4 not exempt: filing status asked and ticked.
   - TE13: a Deadline beside the Interview, due by the order's date; the PCN went into its boxes once, with no "no box" message.

Fill-backs, checked in headless Chrome and in Thorium 138. Each run: answer with Your details saved, reload, open the desk, then use Next up "Download your filled …". The download was read back with `scripts/fill-check.sh values` and pages 1–4 were rendered with pdftoppm and looked at. Chrome and Thorium give identical values:

- **W-4** (not exempt): name "Zed Q" / "Testperson", address, "Nowhereville, ZZ9 9ZZ" (from Your details), Married filing jointly, 2(c) ticked, 3(a) 4,400, 3(b) 500, 3 4,900, 4(a) 1,200, 4(c) 50. Exempt path: the same details plus the exempt box only.
- **TE13**: PCN in its box groups, respondent name, registration, title, names, address, town, postcode and email (from Your details), ground A, "I believe", Respondent, date, full name. Left for you: "All that's left: sign on page 4."
- **Contract**: Cloud Service, PROVIDER / CUSTOMER, dates "November 20, 2026", 12 months, payment 30 days, invoices Annually, Delaware / Wilmington, both signers' names, titles, notice addresses and dates; signatures empty.

Live calls:
- 4 contract `--replay-live` follow-ups.
- 8 live builds in the app: W-4 ×4, TE13 ×3 and one more W-4. Each build is one call plus one follow-up, which makes 16 calls.
- 2 calls for the last W-4 build and its follow-up.

Total: 22.

Remaining issues:

- Live builds still vary run to run (one W-4 build listed only 8 of its 18 questions; one TE13 build asked "Are you still within 21 days?" as a yes/no beside the Deadline). The route now repairs what these runs showed, but a live build is still rougher than the ready-made.
- The contract rule on prohibited data is true but does not list the data categories.
- The added choice question is generic ("Step 1(c): Which of these applies to you?"), not "What is your filing status?".

## Round 7: interviews in plain steps (34 live calls)

Round 6 filled the real PDFs back, but the interviews read like the form re-skinned: the contract asked 44 one-box questions by their printed labels, and TE13 asked its grounds as "The respondent, declares that: (tick only one option)". This round groups boxes into steps asked in plain words, and the gates check it.

| Sample | Before (Round 6) | After |
|---|---|---|
| Contract (CSA) | 44 questions, one box each, first three "Cloud Service", "Affiliates are authorized to access Customer’s account.", "Subscription Start Date" | 11 steps (22 boxes, 8 steps of 2–3 boxes): What service is being provided? · Who are the two parties? · When does it start and how long does it run? · Does it auto-renew? · What services are covered, and what support is included? · When must invoices be paid, and how often are invoices sent? · What are the liability caps? · Which state's law governs, and where are disputes heard? · Is there a Data Processing Agreement? · Who signs for the provider? · Who signs for the customer? |
| TE13 | 31 questions; grounds asked as "The respondent, declares that: (tick only one option)" | 7 steps (26 boxes): Who is the respondent? · What is the respondent’s address? · PCN and registration · Which ground applies? (A–D in the form's words, the printed lead-in shown small underneath, p. 3) · the payment details of ground D · Who is signing? · the order date for the 21-day Deadline |
| W-4 | 10 questions | unchanged (the shipped program still passes every gate with the new code; not rebuilt) |
| Poker | – | unchanged, passes |

Quotes: contract 56/56, TE13 59/59 (all word for word). Both shipped programs are live builds of this round sent through the final route (`--replay`, 0 calls): contract try 1 of `eval/results/prebuild-2026-12-12-02-20-18-contract.json`, TE13 try 1 of `prebuild-2026-12-12-02-27-06-parking.json`. Replays: `eval/results/prebuild-replay-2026-12-12-02-45-41-w4-contract-parking-poker.json`. Live runs: contract 15 builds (30 calls), TE13 2 builds (4 calls). As built live, 1 contract build passed every gate; the first four stopped early because the model listed one question per box (a1 … a80) in the Interview, which the route now stops and asks again once (see below).

What changed (generic; nothing names a sample):

- **Steps.** `Ask` takes `group` (a plain question; asks that share it are one step, at the place of the first) and `example` (the placeholder). The Interview shows "Step N of M", each box with its printed label underneath ("On the form: “PROVIDER”") and its page chip; a step is sent with Next / Skip / See my form. Without groups it behaves as before.
- **Dates** are typed as Day/Month/Year on a UK document and Month/Day/Year on a US one (decided from the document: £, postcodes, HMCTS, GOV.UK, "colour" against $, ZIP, IRS, "color"), with a calendar button and the date read back in words ("Friday, November 20, 2026"). A filled US text box gets "November 20, 2026", numbers on an English document are grouped with commas. The Deadline shows "Due Tuesday 22 December 2026" in the document's style.
- **Prompt.** The interview recipe asks for 6–15 steps of boxes printed together, each a short question; the plan names its steps; the Interview line is written last; a document with 40+ boxes gets "ask at most 30 of them, name the asks by what they ask". A contract gets its step order (parties, what is bought, dates, renewal, cost, caps, law and courts, each signer).
- **Route repairs:** an Interview listing 36+ counted names stops early and is asked again once; a box printed next to a step's boxes joins it; questions the follow-up adds are asked where their box is printed (or before the question they open); a step asking the same boxes for two parties becomes one step per party; two one-box steps whose boxes are printed together share a card ("When must invoices be paid, and how often are invoices sent?"); an address of 3+ boxes inside a bigger step gets its own card; the same box asked twice is asked once; a yes/no that only repeats a choice just made goes (its box follows the choice); a yes/no that is a label and only opens other questions goes; a number no box takes and nothing reads goes; a "choice" made of a sentence's pieces ("x the fees …", "The greater of", "or") is taken out; a one-question step under a heading that is not a question is asked under its own question; a question that is the printed label is rewritten ("How many other dependents?", "What are the deductions?").
- **Filling:** a chosen option ticks its printed box rather than a text box the model named; the same words printed on two pages tick the one on the line's page; an amount over 100 is not put in a box printed before "x the fees …" (it goes to "write in by hand").
- **Done screen:** the title is the document's ("Your TE13 witness statement, filled in", "Your Cloud Service Agreement, filled in", "Your Form W-4, filled in"), from the PDF title or its first heading. "Left for you" is at most four plain actions grouped by the form's blocks, with where they are ("Write in “Last name”, “Address” and 3 more · Step 1: Enter Personal Information, page 1"; "Both parties sign the Cover Page · page 4"); an answer with no box is "Write it in by hand: General Cap Amount “$100,000” next to its label on page 2". A signature is never listed as something to type.
- **Home:** "Don’t read the paperwork. Answer it." with a lead naming tax forms, contracts, court forms and rulebooks.

New gates (`scripts/prebuild.mts`): contract 8–16 steps with 3+ multi-box steps, every step a plain question, both parties, 2 of period/fees/payment period, governing law and chosen courts, both signers' names; TE13 grounds under a plain question (no "declares"/"tick"), every step plain, at most 14 steps; the 21-day limit counts as asked when a cited 21-day Deadline counts from a date the Interview asks.

Checked by hand (`scripts/shots.mjs fill` with an answer plan in headless Chrome and Thorium 138, download read back with `scripts/fill-check.sh values`, pages rendered with pdftoppm and looked at). Chrome and Thorium give the same field values for all three forms:

- **Contract**: Cloud Service, PROVIDER "Example Cloud Ltd", CUSTOMER "Example Customer Inc.", Effective Date and Subscription Start Date "November 20, 2026", Subscription Period "12 months", the non-renewal option ticked, SLA, Technical Support, Payment Period, Invoice Period "Annually", Governing Law "Delaware", Chosen Courts "Wilmington, Delaware", both signers' names, titles and dates; signatures empty.
- **TE13**, ground D: PCN in its box groups, name, registration, title, names, address, postcode, email, ground D ticked and A–C blank, paid date "02 10 2026" in its Day/Month/Year boxes, Debit card ticked, paid to, receipt, "I believe" and Respondent ticked, date, full name; signature empty. Deadline: order date 1 December 2026 → "Due Tuesday 22 December 2026".
- **W-4**: as Round 6 (c1_1 MFJ, 3(a) 4,400, 3(b) 500, 3 4,900, 4(a) 1,200, 4(c) 50).

Screenshots: `docs/shots/p6-*.png` (home, the first steps of each interview, TE13's grounds and order-date steps, each done screen, TE13's Deadline; 1440 and 390 wide).

Remaining issues:

- The contract's liability caps: the PDF's cap boxes are a sentence with three alternatives (a multiple of fees, a dollar amount, or the greater of both) and their field names don't say which is which; the interview asks one dollar amount per cap, which the app now leaves to write in by hand instead of putting it in the multiplier box.
- TE13's grounds read "Which ground applies?" (plain, but not the warmer "Why are you challenging it?"), and the follow-up step for ground C/D is headed "What ground are you appealing on?".
- The contract asks no fees box ("What does it cost?" became payment and invoice timing); "Left for you" lists the Security Policy block on page 4 as ticks and two write-ins.
- Live contract builds still rarely pass alone (1 of 15 this round); the shipped app relies on the route's repairs.

## Round 6: real paperwork, filled back (38 live calls)

The Highway Code sample was replaced by two fillable documents: the Common Paper Cloud Service Agreement v1.0 (CC BY 4.0) and HMCTS form TE13 (OGL v3). Every paperwork sample now ends in its own PDF, filled. The prebuild gates fill example answers ("Jane Example", "Example Cloud Ltd", PCN "ABC 1234567 D E") through the same placing code the app uses, and check which boxes they land in.

| Sample | Opens on | Tabs | Quotes found | Answers (final pass) | Build | First part |
|---|---|---|---|---|---|---|
| W-4 | Interview: exemption first, then filing status, 2(c), income condition, only-one-form, … | 2 | 26/26 (25 word for word) | 12 repaired, 0 left out | 65.5 s | 2.5 s |
| Contract (CSA) | Interview over the Cover Page (44 questions) | 2 | 105/105 (97 word for word) | 12 repaired, 0 left out | 48.3 s | 1.1 s |
| TE13 | Interview: the 21-day limit first, then PCN, name, address, grounds A–D, statement of truth; a 21-day Deadline | 2 | 66/66 (65 word for word) | 15 repaired, 0 left out | 41.0 s | 2.5 s |
| Poker | BettingTracker | 4 | 44/44 (42 word for word) | 0 repaired, 1 left out | 24.7 s | 2.0 s |

All four pass every gate (`qualifies: true`). W-4 and poker are Round 5 live builds sent through the final route again (0 calls); the contract and TE13 are live builds of this round, sent through the final route the same way. Replays: `eval/results/prebuild-replay-2026-12-12-01-44-05-w4-contract-parking-poker.json`. Two contract builds qualify; the shipped one is try 3 of `prebuild-2026-12-12-01-18-54-contract.json` (`PICK_contract=3`), which asks 44 questions where try 2 asks 56.

Live runs: TE13 3 builds (6 calls), contract 16 builds (32 calls). As built live, no contract or TE13 build passed every gate; replayed through the final route, 1 of 3 TE13 builds and 2 of 16 contract builds do. Of the 14 contract builds that fail, replayed: 7 stopped early on runaway output after 2-3 statements (the last 4 in a row after one prompt change, which was reverted), 4 leave the PROVIDER and CUSTOMER boxes empty, and 3 have no rule on renewal. Early builds also added Numbers and Setup tabs of calculators and checklists, which the guards left out; the prompt now gives a contract exactly two tabs. Attempts: `eval/results/prebuild-2026-12-12-01-{02,05}-*-parking.json`, `prebuild-2026-12-12-01-{09,12,15,18,20,22}-*-contract.json`.

What changed in the route (all generic, none names a sample):

- **Header and footer lines** repeated in the top or bottom band of most pages are cut from the page text before quoting, so no quote starts with "Form W-4 (2026) Page 2" or a licence footer.
- **Text and date questions.** `Ask` takes `kind: text | date`; a detail line copies the answer into its box. Dates go into Day/Month/Year comb boxes as DDMMYYYY; a value is spread over adjacent comb boxes (the PCN over its four groups).
- **Field labels** fall back to the printed words when the tooltip shares none with them (TE13's "County" tooltip on the Country box), and wrapped tick-box labels are read in full (grounds A–D).
- **Form rules repaired on the server:** "Complete Steps 1(a), 1(b), and 5. Do not complete any other steps" gates every other step on the exemption answer and asks it first; a choice whose options are printed boxes ticks its own box, and a separate yes/no line for the same box is removed and only asked for that option; a detail asked but copied by no line goes into the box printed with its words; the form's printed time limit is asked first and gets a `Deadline` (21 days, cited); two details printed alike ("Title") say whose they are; first-person statements become questions ("Are you authorised by the respondent to sign this statement?"); a signature box is never filled.
- **Coverage asks for** a printed time limit no question asks, and the boxes a detail interview leaves empty (16 at most, short labels first).

Checked by hand (`scripts/shots.mjs fill` in headless Chrome and in Thorium 138, the download read back with pdf.js, `scripts/fill-check.sh values`, rendered with pdftoppm and looked at):

- **W-4**, married filing jointly, 2 children, 1 other dependent, $1,200 other income, $50 extra: c1_1 (MFJ), 3(a) 4,400, 3(b) 500, 3 4,900, 4(a) 1,200, 4(c) 50; 2(c) blank. Claiming exemption: only the exempt box is ticked; every other line on page 1 is blank.
- **TE13**, ground A: PCN "A B C | 1 2 3 4 5 6 7 | D | E" in its boxes, name, registration "EX12 ABC", title, names, address, postcode "EX1 2PL" in its comb, email, ground A ticked and B–D blank, "I believe" and "I am authorised" ticked, Respondent ticked, date "20 11 2026" in its Day/Month/Year boxes, full name; the signature box empty.
- **Contract**: Cloud Service, Subscription Start Date and Effective Date "20 November 2026", Subscription Period "12 months", auto-renewal option ticked, Cloud Service Fees "$12,000 per year", Payment Period, Invoice Period "Annually", PROVIDER "Example Cloud Ltd", CUSTOMER "Example Customer Inc.", the provider signer's name, both titles and both dates; signatures empty.
- Chrome and Thorium 138 downloads give the same field values for all three forms.

Remaining issues:

- The contract interview asks 44 questions, many of them the Cover Page's checkbox labels as printed ("Fee may increase"), instead of the 14–22 the prompt asks for; it asks neither governing law nor the chosen courts, and only the provider's signer name (the customer's is left for the person). The gate passes with 5 of its 6 boxes.
- The TE13 select question reads as printed ("The respondent, declares that: (tick only one option)").
- On the filled contract, "Left for you" places the signatures under the Cover Page's last section heading ("sign Changes to Standard Terms") rather than the signature block.
- Live builds of the contract rarely pass on their own: the shipped one is a live build repaired by the final route.

## Round 5: the answer must be what its quote says (38 live calls)

A judge found that the quote check proves a quote exists, not that the answer drawn from it is right: Highway Q1 answered "when must you use headlights?" with the sidelights sentence, the horn question had the times wrong, the live W-4 asked 2(c) as "more than one job", a W-4 Deductions calculator added income into deductions ($156,200 on $90k), the poker app had a "Big blind multiplier 1" calculator and a stud rule, signs were described by colours and shapes the PDF never prints, and section page ranges showed "124" in a 27-page PDF. Round 5 adds server checks for these, all generic (nothing names a sample):

- **Answer against quote** (`src/app/api/build/consistency.ts`, after the early guards and again at the end).
  - A quiz answer must be one of its choices. Its quote must be about what the question asks, print the answer's numbers (or most of its words; a Yes/No answer is checked against whether the quote says something is or isn't so), and not state a wrong choice.
  - A rule's answer must print its quote's numbers, or be copied from the passage the quote starts.
  - An Interview box is asked with the condition the form prints next to it.
  - Repairs come from the page: a better sentence, the rest of a one-line rule's passage, an answer written with other punctuation set to its choice, a sign asked by its caption. Otherwise the follow-up call is asked to rewrite it, and what still fails is left out and counted in the log (`answers: R repaired, D left out`).
- **Form conditions.** The conditions and only-one-form rules a form prints next to the lines it fills are asked as yes/no questions in the form's words. The lines they govern are filled only when they hold. On the W-4, Steps 3–4(b) go on only the one form when there are two jobs, and 4(c) goes on every form. When no question asks the only-one-form rule, the server asks it after the box question printed just before it. A choice the form prints as boxes (filing status) is a coverage gap until a select Ask has those choices.
- **Calculators run** (`calcs.ts`, in the follow-up gaps and the final guard, so in live builds too).
  - These are flagged: the same value whatever the inputs, an input repeated, the choices renumbered, or a value its choice's row quote doesn't print.
  - On a worksheet page each printed line becomes an operation ("Add lines 2, 4, 5, and 14", "Subtract line 4 from line 8a. If zero or less, enter -0-", "If line 9 is more than line 8b, enter line 7. Otherwise …"). The formula must move the result the same way as the worksheet: an input the worksheet only compares or subtracts may not raise the result, and an input for the result line itself is a fault.
- **Guards.** A one-step StepWizard becomes a Callout. A rulebook leaves out rules for another game it names only in passing ("In stud, …"), including an answer about one ("(such as lowball or draw)"), and cuts another game's list item from an answer. A lookup or quiz left with nothing in it is not shown.
- **Pages.** Every page argument is set to the page its quote is on. When the cited page doesn't exist (a rule number), it becomes the page with most of the quote's words. A statement that left out an optional argument before its page gets a null there. The task states the page count, and the prompt says a rule or section number is never a page.
- **Prompt.** Quiz quotes are the sentence that states the answer, and the answer is the right choice copied exactly. Signs are listed by their printed caption. Rule answers give the passage's explanation. Forms include the conditions and only-one-form rules printed next to the lines they fill. There are no one-step wizards, no calculators that work nothing out, and no rules for another game.
- **Build phases.** `/api/build` streams `#manual-mode-phase checking`, `adding <gaps>` and `finishing` lines between statements. The client and prebuild strip them.
- **Prebuild.** New gates: every answer passes the same check, every page is in 1..N, no one-step wizard, and no calculator fails the run checks. New story parts:
  - W-4: filing status, the $200,000/$400,000 condition, and the only-one-form rule (asked, cited, gating 3(a)–4(b), not 4(c)).
  - Poker: the string-raise answer says how to protect a raise, and there is no other-game rule.
  - Highway: signs by caption, and 10+ questions whose answer is a choice.

  `--replay` sends saved programs through the current route with a local stand-in model (0 calls).

What the checks caught:

- **On the shipped apps of round 4**, replayed through the new route with no model call:
  - Highway: Q1 (headlights, quoting the sidelights sentence), the horn question (its quote prints the right times, so it states the wrong choice "Only between 7 am and 11:30 pm"), 4 questions whose answer was not a choice, and 1 sign picture question were left out.
  - Highway: 20 sign rules described by colour and shape were re-asked by caption ("“No motor vehicles”", "Signs giving orders").
  - Highway: 88 page arguments moved to their quote's page (qz1 113 → 3, qz2 124 → 6, …).
  - Highway: 3 speed-table choices quoted a summary and now quote their printed heading ("Single carriageways").
  - Poker: the blinds calculator was flagged ("only renumbers its own choices"; shows 1 for "2 players", which its row doesn't print). The stud rule was left out, and the string-raise answer gained the p. 5 passage ("declare your intention verbally or place the proper amount of chips …").
  - W-4: the shipped app lacked filing status, the income condition and the only-one-form rule.
- **In this round's 19 live builds** (W-4 8, Highway 8, poker 3):
  - The W-4 Deductions Worksheet written as the sum of all 15 inputs, total income and the standard deduction included, was left out. It got through once, before the result line was read from the quote's leading line number, and that run is not shipped.
  - Speed-limit calculators that gave the Scotland row's 40 mph for England-and-Wales lorries were left out, and so was a poker "Starting chips = players × 100".
  - The headlights/sidelights question came back in 5 Highway builds and the horn question in 4. Both were left out each time.
  - Asks written with an argument missing before the page were repaired.

Ready-made apps. Every app below passes every gate (`qualifies: true`). Each is a live build of this round, sent again through the final route with `--replay` (0 calls). Build times are the live build's:

| Sample | Opens on | Tabs | Quotes found | Answers (final pass) | Build | First part |
|---|---|---|---|---|---|---|
| W-4 | Interview: filing status, 2(c), income condition, only-one-form, … | 2 | 26/26 (25 word for word) | 11 repaired, 0 left out | 65.5 s | 2.5 s |
| Highway Code | Quiz (10 questions) | 5 | 141/141 (133 word for word) | 86 repaired (signs by caption), 6 left out | 56.4 s | 1.9 s |
| Poker | BettingTracker | 4 | 44/44 (42 word for word) | 0 repaired, 1 left out | 24.7 s | 2.0 s |

Live runs: W-4 8 builds (16 calls), Highway 8 builds (16 calls), poker 3 builds (6 calls). As built live (each with the route of its time), 2 poker builds passed every gate. Replayed through the final route, 6 of 8 W-4 builds, 1 of 8 Highway builds and the last poker build pass every gate. Highway builds still miss whole parts the model leaves out (the speed table, the stopping distances, a quiz cut short by runaway output). Attempts: `eval/results/prebuild-2026-12-11-23-{25,29,34,42,47,48,51,53}-*.json`, replays in `prebuild-replay-2026-12-11-23-58-24-w4-highway-poker.json`.

Checked by hand:

- **Highway quiz.** All 10 answers checked against the PDF pages:

  | Question | Answer | Where |
  |---|---|---|
  | Built-up speed limit, Wales | 20 mph | table, p. 6 |
  | Hazard lights while driving | only on motorways or unrestricted dual carriageways to warn of a hazard ahead | rule 116, p. 4 |
  | Car towing a caravan, dual carriageway | 60 mph | p. 6 |
  | Amber studs | the central reservation | p. 9 |
  | Red light | Stop | p. 18 |
  | Horn | not between 11.30 pm and 7.00 am | rule 112, p. 3 |
  | Fog | check mirrors then slow down | p. 16 |
  | Skid | steer into it | p. 5 |
  | Hand-held phone | prohibited for any purpose | p. 12 |
  | Dazzled | slow down and if necessary stop | p. 4 |
- **W-4.** Three examples answered in the shipped program, then filled and read back with `scripts/fill-check.sh fill`:

  | Example | Answers | Filled lines |
  |---|---|---|
  | 1 | two jobs, this is the one form, under the income limit, 2 children, 1 other dependent, $1,200 other income, $50 extra | 2(c) checked, 3(a) 4,400, 3(b) 500, 3 4,900, 4(a) 1,200, 4(c) 50 |
  | 2 | not two jobs, 3 other dependents, $18,000 deductions | 3(b) 1,500, 3 1,500, 4(b) 18,000 |
  | 3 | two jobs, *not* the one form | only 2(c) and 4(c) |

Remaining issues:
- Live builds alone seldom pass: the shipped apps are live builds replayed through the final route. The model often leaves out the only-one-form question (the server adds it) and sometimes whole Highway parts.
- Some quotes are close, not word for word:
  - Highway qz8's quote starts with the page header ("UK, last updated 2021-09-14 Traffic light signals RED means ‘Stop’.").
  - qz2 and qz6 join a table row and column.
- Some answers are near misses:
  - The phone question's "Prohibited for any purpose" leaves out the 999/112 and contactless exceptions, which the Rules tab states.
  - Poker's "Last player to act" stands for "the last player to take aggressive action".
- Thin content:
  - Most signs' meanings are their group heading only ("Signs giving orders"), since the page prints nothing else about them.
  - The poker "Buy-in minimum" table repeats one value per player count.
  - The W-4 rules tab puts the exemption rule under "Income and deduction limits".
- A Multiple Jobs table lookup labelled "per pay period" that gives the annual table value isn't caught by the route; the prebuild's 2480/26 gate catches it.

## Round 4: the real sample documents (58 live calls)

The fictional samples (Brewline C3 manual, Northwind expense procedure, Lantern Harbor rulebook) were replaced by three real documents: IRS Form W-4 (2026), a Highway Code extract and Robert’s Rules of Poker (hold’em sections); see samples/SOURCES.md. Rounds 1–3 below measured the fictional samples and stay as history: those PDFs and their apps are no longer in the tree (they are in git history), and `scripts/eval.mts` now runs on the new samples.

New parts for the new jobs: `Interview` (a form asked one question at a time, its lines filled live), `Quiz` (practice questions, each answer cited) and `BettingTracker` (button, blinds, whose turn, round closing, who shows first). New server checks, all generic: the lines a form prints to fill ("3(a) $", "you may check this box" under a step) are found in the text and passed to the model, and any line without an Outcome is a follow-up gap; an Interview answer that no line reads, or a line that reads an undefined name, is a gap; a calculator whose formula reads names no input defines, never does the arithmetic its quote prints ("Divide …") or ignores an input is rewritten by the follow-up; a table of numbers by two things (a speed limit per vehicle and per road) with no two-choice calculator is a gap. New guards: the main tool's tab comes first and opens on the tool; an Interview drops a FormWizard copy, a BettingTracker drops a TurnTracker copy, a form or manual drops a Quiz, a rulebook drops a FormWizard; Asks of a kind the Interview can't compute with (names, addresses) are dropped; a calculator that only repeats its choice is dropped; a tool written but listed in no tab goes to the tab its plan named. The quote matcher also accepts a table quote whose short cells ("60 (96)") are on the same page as its row words, and searches any page holding the longest part (the model sometimes cites a rule number as the page), always as a "close" match. A constant written as a word on the page ("double", "ten times") counts as printed.

Ready-made apps (`scripts/prebuild.sh`, gates: renders with no skipped part, ≤ 5 tabs, ≥ 90% quotes found, the story parts, opens on the main tool, no calculator the app would flag, every Question's quote found, a quote for every calculator choice):

| Sample | Opens on | Tabs | Quotes found | Build | First part | Gates |
|---|---|---|---|---|---|---|
| W-4 | Interview, question 1 | 2 | 14/14 (14 word for word) | 30.0 s | 2.1 s | all pass (no worksheet calculator: see below) |
| Highway Code | Quiz, question 1 | 5 | 87/90 (80 word for word, 7 close) | 51.3 s | 2.6 s | misses one: 3 of 19 calculator choices (the road-type columns of the speed table) have paraphrased quotes |
| Poker | BettingTracker | 3 | 39/39 (37 word for word) | 12.7 s | 1.3 s | all pass |

Runs (each build is 1 call plus at most 1 follow-up): W-4 13 builds, 24 calls; Highway Code 5 builds, 9 calls; poker 5 builds, 7 calls. Most builds came between prompt or check changes, so they are not repeats of one setup. Total: 40 live calls. Every attempt is in `eval/results/prebuild-2026-12-11-*-{w4,highway,poker}.json`. What failed along the way and what fixed it:

- W-4: the model first wrote a FormWizard and a Quiz next to the Interview, skipped the Step 2(c) box and the 4(a)/4(b) lines, asked for names and SSNs as "text" questions, and wrote formulas over names no question defined. The printed-lines hint, the line coverage gap and the guards fixed the Interview; 1 of the last 4 runs passes every gate.
- Highway Code: questions quoted a row and a column joined ("Cars towing caravans … Dual carriageways: 60 (96)") and cited rule numbers as pages; the speed table came out as a RuleLookup until the two-way-table gap asked for a two-choice calculator.
- Poker: the model wrote the BettingTracker with the TurnTracker's argument order; the BettingTracker now takes its arguments in that same order (title, rounds, min, max, showdown, page, quote, then the blinds' page and quote).

Second pass (18 more live calls, 58 in all), on worksheet math and the speed-table quotes:

- W-4 worksheets. The first shipped W-4 app had wrong worksheet math: its Multiple Jobs calculator never divided by the pay periods, and its Deductions calculator added only 4 of its 12 inputs. New checks:
  - In the route, a calculator that reads names no input defines, ignores an input, skips the arithmetic its quote prints ("Divide …") or types a table into its formula (more than 3 numbers not on its page) gets a follow-up rewrite.
  - In the last guard, after that follow-up, such a calculator is left out.
  - In prebuild, the same faults fail the run, and any Multiple Jobs calculator must give 2480/26 = 95.38 and 1850/12 = 154.17.
  - The prompt now shows a worksheet calculator as NumberInputs and the printed arithmetic.
- W-4 result. In 7 builds (14 calls) the model still wrote every Multiple Jobs and Deductions worksheet as a table lookup or a partial sum, so the guard left them out every time. The shipped W-4 app has the Interview and the exemption rule; the person types each worksheet's result into the Interview (lines 4(b) and 4(c)). One run had questions hidden by a wrong showIf (the children questions only for married or one-job filers), so a new gate asks that the Step 3 questions show whatever the other answers are, and the prompt says a question the form asks of everyone has no showIf.
- W-4 checked by hand against page 1:
  - Example 1: two jobs, 2 children, 1 other dependent, $1,200 other income, $50 extra gives 2(c) checked, 3(a) $4,400, 3(b) $500, 3 $4,900, 4(a) $1,200, 4(b) $0, 4(c) $50.
  - Example 2: no, 0 children, 3 other dependents, $18,000 deductions gives 2(c) blank, 3(a) $0, 3(b) $1,500, 3 $1,500, 4(b) $18,000.
  - Step 3 leaves out "plus the amount for other credits" (no question for it).
- Highway Code. 3 more builds (6 calls) after asking for each Option's quote to be its own heading copied exactly. None beat the shipped run: the new runs missed the speed-limit calculator or a quiz quote. The matcher also takes a trailing table cell ("Dual carriageways 70 (112)") as a separate piece that only has to be on the same page. The shipped Highway Code app still misses one gate: 3 of its 19 speed-table choices (Single carriageway, Dual carriageway, Motorway) quote a summary ("60 (96) for cars, 50 (80) for others") instead of the heading.
- Client. The app no longer adopts an empty tab the server left behind, and prebuild checks the program as the app opens it.

Remaining issues: The poker app's "Blinds per player count" calculator gives a number the rulebook doesn't state. 3 Highway Code quiz questions are not asked because their answer is not among their choices.

## The filled W-4 (no model call for the checks, 2 live calls for the field list)

The Interview's done screen now hands back the W-4 itself, filled in. The two examples above, answered in the ready-made app in headless Chrome and in Thorium 138, then downloaded; the downloaded file's fields read back with pdf.js in Node (`scripts/fill-check.sh values`) and page 1 rendered with pdftoppm (`docs/shots/fill-page1-example1.png`, `-example2.png`):

| | Fields in the downloaded PDF | On the rendered page |
|---|---|---|
| Example 1 | c1_2 = on, f1_06 = 4,400, f1_07 = 500, f1_08 = 4,900, f1_09 = 1,200, f1_11 = 50 | 2(c) ticked, 3(a) $4,400, 3(b) $500, 3 $4,900, 4(a) $1,200, 4(c) $50; 4(b) blank ($0) |
| Example 2 | f1_07 = 1,500, f1_08 = 1,500, f1_10 = 18,000 | 2(c) blank, 3(b) $1,500, 3 $1,500, 4(b) $18,000; 3(a), 4(a), 4(c) blank ($0) |

How each line found its box, for the shipped program (no field keys in it): 6 of 7 by the line number printed before the box, 2(c) by the box at the end of its quote. With line numbers turned off (`NOTAG=1`), quote positions alone put 6 of 7 right and send 4(b) to the Deductions Worksheet's line 15 on page 4, because the shipped line cites that page. One live build with the field list (1 build + 1 follow-up): the model gave all 7 Outcomes the right key (c1_2, f1_06 to f1_11), the same boxes the other two ways pick. The ready-made W-4 app was not rebuilt: its lines already land in the right boxes. A printed copy of the W-4 with no fillable fields (`pdftocairo -pdf`) shows no download button (`docs/shots/fill-done-not-fillable-1440.png`).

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

## Round 3: complete lookups, guarded tool choices, quotes that point at the row

Round 3 answers the second judge review: lookups missing rows (Brewline E1–E9, Lantern's per-player-count numbers), tools in the wrong place (a turn tracker in a manual, a checklist of caps, a scoring calculator in Setup), header-row and question quotes, an empty search on the 100-page SideKick guide and a W-4 build that failed after 102 s. Final run: `round3-final.json`, 2 runs per sample and 1 per robustness document, 13 calls (9 builds + 4 follow-ups). "Before" re-scores the shipped ready-made apps (`r3-before-prebuilt.json`) and the round-2 final programs (`r3-before-round2.json`) with the round-3 checks and no model call.

| Metric (three samples) | Shipped apps before (3) | Round 2 final (9 runs) | Round 3 final (6 runs) |
|---|---|---|---|
| Coverage of the facts a judge looks for | 45.7% (37/81) | 51.0% (124/243) | **82.7%** (134/162) |
| Brewline (9 codes, 8 lights, 10 symptoms with their causes) | 44.6% | 54.2% | **92.9%** |
| Northwind (meal and lodging caps per tier, approvals, deadline) | 88.9% | 66.7% | 72.2% |
| Lantern (coastal offer, market tiles, coins, special setup per player count) | 25.0% | 31.3% | **53.1%** |
| Guard violations (wrong tool or quote kind) / runs with any | 23 / 3 of 3 | 42 / 6 of 9 | **5 / 4 of 6** |
| Quotes found | 100% (150) | 98.5% (461) | 97.3% (402) |
| Calculator choices with their own verified row quote | – | – | **50/50** (78/78 with robustness docs) |
| Renders | 3/3 | 8/9 | **6/6** (9/9 with robustness docs) |
| First statement, mean / worst | 2.12 s / 2.80 s | 1.61 s / 2.33 s | 1.92 s / 2.85 s |
| Whole app, mean | 19.1 s | 19.2 s | 21.9 s (follow-ups included) |

Coverage facts are listed per document in `scripts/eval.mts` (`brewlineCoverage`, `northwindCoverage`, `lanternCoverage`): a fact counts when an item of the right kind states it with its number. Guard violations: a TurnTracker outside a game rulebook, a Checklist of caps, a checklist group that is a note, a Rule whose answer repeats its question or whose quote is the question, a header-row quote, a scoring Calculator in a setup tab, a step whose text matches a neighbour's quote better than its own, and a long document's search that is missing or not wired to `search_doc`.

**Robustness documents.** IRS W-4 (with the request "second job, married filing jointly"): renders, 48/48 quotes, 33 s; in round 2 it never rendered. LulzBot SideKick: renders, 5 tabs, 83.3% quotes (round 2: 82.5%), search wired. Gift of the Magi: DocReader only, 1.5 s.

### Mechanisms

1. **Coverage check and one follow-up** (`src/app/api/build/coverage.ts`, `route.ts`). The plan now gives a row count per tool (`# Care: CodeLookup (p15-16 error codes: 9 rows; p17 lights: 8 rows)`). After the main reply, the route compares the built app with: the codes the document prints on its error-code pages (`E1`…`E9`), the plan's row and cause counts, each player-count group against its own table row on the page (the numbers in the row must appear in the group's labels or in a player-count Calculator), a player-count checklist with no groups, a cap rule written for some categories of the form's select but not all, and names that were listed but never written. Gaps go to **one** edit-mode call in the same stream (4,000 tokens, only the parts of the app the gaps are about, new names `x1_…`), which streams more items; the follow-up stops early if it only copies the program back. In the final run 4 of 9 builds needed one (31 statements added, 2.8–4.2 s each). In both Brewline runs the main reply had only 2 of the 9 codes; the follow-up brought them to 7/9 and 9/9.
2. **Guards** (`structure.ts` `applyGuards`, run before the coverage check and again at the end): TurnTracker outside a game → StepWizard; a Checklist that is mostly caps → `Table(["Item", "Limit"])`; a scoring Calculator in a setup tab → the score or play tab; Rules that echo their question are dropped; a group that is really a note goes into its item's label; on an excerpted long document the search is rewired to `$docQuery` + `Query("search_doc", …)` and added as a tab if missing. 1 guard fix in the final run (SideKick search rewired), several in iterations.
3. **Quote repair** (`quotes.ts`): a FormRule whose quote lacks its threshold gets the page line that holds it (for `total > 2500`, the "Above $2,500" row, not the range row); a header-row quote on an item, Calculator or Field gets the row with the item's number or the first data row; an FAQ Rule quoting its question gets the answer sentence. 20 repairs in the final run, all logged. The matcher is unchanged.
4. **Prompt**: row counts in the plan; every code and every light; one Cause per listed cause; one CheckItem per number of each variant row with `pick = "How many players?"`; caps never as CheckItems; a quote on every Calculator Option (the UI shows the picked row); `capOf` on cap rules; a Step's quote is its whole instruction sentence (the UI shows it as the main text) with the title naming that same action.
5. **Search on long documents** (task 4). Searching itself worked (`searchDoc` finds "filament" on pp. 90-91); the judge's app had a DocSearch whose query was a value the Query never read, so nothing re-ran. The guard above makes the wiring canonical. `scripts/smoke-search.sh` checks this with no model call: 5 searches on the SideKick guide with every snippet found on its page, and 5 wiring variants run through the guards, parsed and queried (all pass). Snippets also drop the sidebar number runs.
6. **W-4 failure** (task 5). The round-2 and judge runs hit the token limit while writing the 12×12 Multiple Jobs table as one formula; the route then skipped its dangling-name pass, so the app read undefined names and the client gave up after its retry. Now an unfinished statement over 4,000 characters (or a list of 80+ names) stops the reply at once (`stopped early (runaway)`: 12–23 s instead of 50+), never-written names go to the follow-up, dangling names are always dropped, and a retry reads half the excerpt with "keep every statement short". Iterations 1 and 4 each stopped a runaway W-4 build this way and finished it with the follow-up (iteration 4 then failed on a number in a Field's options slot, which tidy now drops); the final W-4 run had no runaway.
7. **Added after the final run** (checked by replaying saved programs through the route with a mock provider, no model call): a cap field read against daily or nightly caps gets "per day" / "per night" in its label; a TurnTracker whose end condition names the last round ("After round 6") gets `maxRounds`; an Option quote that isn't on its page is pointed at its own table row; a player-count item with no group gets the group of the row it was copied from, and each group's items are kept together.
8. **Tidy**: invented Callout kinds (`caution` → `warning`), extra arguments, a Field `options` slot that is not a list, and a picker question in the `done` slot.

### Remaining issues after round 3

- **Lantern variance.** One of two final runs put only the island column of the p6 table in its player-count checklist, without groups (4/16 facts). The coverage check did not cover that shape; it does now (replayed: the follow-up gets the four rows with their columns). In the ready-made runs below, the follow-up wrote 10 of the 12 missing setup items in 4 of 5 tries (it stops before the 5-player row) and twice swapped the coastal-offer and market columns.
- **Northwind.** One run had no lodging rules, the other missed the Tier 3 meal rule and the 30-day deadline. The missing-category case now triggers the follow-up (replayed); a whole missing cap table does not. Some FAQ quotes are question plus answer (found, but longer than needed).
- **Brewline "Descale light remains on"** (a symptom with 2 causes on p17) is missing in every run.
- **Long document quotes** stay at 83%: the model reads excerpts.
- All 5 guard violations left are header-row quotes on lookup Calculators (repaired since, replayed). SideKick has 2 steps whose text matches a neighbour's quote better.

### Ready-made apps, round 3 (21 live calls)

`scripts/prebuild.sh` has three more gates: Brewline's CodeLookup has E1–E9 (plus the descale light, as before), Lantern's setup has the coastal offer, market tiles and starting coins for each player count (in the groups or a player-count Calculator), and every Calculator choice has a quote that is found on its page. Follow-up calls now count as calls.

| Sample | Live tries | Shipped | Tabs | Quotes found | Build / first part |
|---|---|---|---|---|---|
| Brewline | 1 | try 1 of `prebuild-2026-12-11-11-29-54-…` | 4 | 91/96 | 30.5 s / 2.6 s |
| Northwind | 6 | try 1 of `prebuild-2026-12-11-11-36-40-…` | 4 | 52/52 | 18.8 s / 2.0 s |
| Lantern | 7 | try 2 of `prebuild-2026-12-11-11-29-54-…`, replayed | 3 | 62/63 | 16.9 s / 1.3 s |

Northwind failed "meals per day checked against the city-tier caps" in 5 tries: the rules were right, but the meal field was labelled "Total meal and incidental spend". The label guard above was added for that; the next try qualified. No Lantern try passed every gate live. The shipped Lantern app is a live build (try 2, which had all the setup numbers) passed again through the final route with its saved program as the model reply (`prebuild-replay-lantern-try2.json`, 0 calls): the route added `maxRounds` 6 from its end condition, pointed the "2 players" choice at its table row and grouped 8 setup items by their rows. Times are the live build's. Screenshots of every tab were checked in the dev app; the player picker shows one group at a time.

### Live calls

Round 3: 59 calls (eval iterations 1–4: 25, final eval: 13, ready-made apps: 21). Total across rounds: 90 + 76 + 59.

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
