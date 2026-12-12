// Builds the ready-made sample apps in public/prebuilt/<sample>.json.
//
// Each sample is built live through the real POST handler of /api/build (same prompt, streaming,
// tidying and structure repairs as the app), then checked with the OpenUI parser, the app's own
// tab shaping and the app's quote matcher. A run is kept only if it renders with no skipped part,
// has at most 5 tabs, opens on the sample's hero task (its first tab's first part), at least 90% of
// its quotes are found and every practice Question's quote is found, it has the sample's story
// parts, and no Calculator or form line the app would flag (or a Calculator that only repeats its input).
// Up to --tries builds per sample; when none qualifies, the best one is kept and what it misses is
// written into its file. The model's program is never edited: only exact repeats of a statement
// name are merged (the later statement wins, as in the parser).
//
// Run: scripts/prebuild.sh [--only w4,contract,parking,poker] [--tries 4]
//      scripts/prebuild.sh --from eval/results/prebuild-<a>.json,prebuild-<b>.json
//        (re-check the saved attempts of one or more runs and write the files again, no model call; --dry: check only)
// Every attempt (programs and checks, no key, no prompt) goes to eval/results/prebuild-<date>.json.

import fs from "node:fs";
import path from "node:path";
import { createParser, type ElementNode, type LibraryJSONSchema } from "@openuidev/lang-core";
import { POST } from "../src/app/api/build/route";
import { calcFaults, docConditions } from "../src/app/api/build/coverage";
import { calcProblems, type CalcSpec } from "../src/app/api/build/calcs";
import { BY_DATE, checkConsistency } from "../src/app/api/build/consistency";
import spec from "../src/generated/spec.json";
import { createMatcher } from "../src/lib/verify";
import { formulaNumbers, formulaVars, printedOn, tryEvaluate, type Value } from "../src/lib/expr";
import { withoutPhases } from "../src/lib/build-client";
import { adoptSections, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "../src/lib/program-text";
import { MAX_TABS, shapeApp } from "../src/lib/structure";
import { readFieldsForModel, readForm, readPages, type EvalPage } from "./eval-pdf.mts";
import { placeLines, type FillLine } from "../src/lib/fill";
import { fieldsForModel } from "../src/lib/form-fields";
import { groupSteps, plainProblem } from "../src/lib/steps";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");
const MIN_FOUND = 0.9;

// ── The story parts each sample must have ──

interface Sample {
  id: string;
  file: string;
  /** the tool the first tab must open on (the hero task) */
  hero: string;
  story: (nodes: ElementNode[], form: Form | null) => Record<string, boolean>;
}

type Form = Awaited<ReturnType<typeof readForm>>;

const SAMPLES: Sample[] = [
  {
    id: "w4",
    file: "irs-form-w4-2026.pdf",
    hero: "Interview",
    story: (nodes, form) => {
      const outs = of(nodes, "Outcome");
      const line = (re: RegExp) => outs.filter((o) => re.test(String(o.props.label)));
      const nums = outs.flatMap((o) => formulaNumbers(String(o.props.formula ?? "")));
      const asks = of(nodes, "Ask");
      return {
        "Interview with a question about multiple jobs or a working spouse": asks.some((a) => /job|spouse/i.test(String(a.props.question))),
        "Step 2(c) checkbox line (a yes/no formula)": line(/2\s*\(?c\)?/i).some((o) => typeof outcomeValue(o, asks) === "boolean"),
        "Step 3 from children ($2,200) and other dependents ($500)": nums.includes(2200) && nums.includes(500) && line(/step\s*3|\b3\s*\(?[ab]?\)?/i).length > 0,
        "Step 4(a), 4(b) and 4(c) lines": ["a", "b", "c"].every((x) => line(new RegExp(`4\\s*\\(?${x}\\)?`, "i")).length > 0),
        // line 4 of the Multiple Jobs Worksheet: the annual amount (line 1 or 2c) / pay periods (line 3)
        // A Multiple Jobs calculator, when the app has one, works out line 4: the annual amount (line 1
        // or 2c) / pay periods (line 3). One that doesn't is left out by the route's last guard.
        // Step 3 applies to everyone under its income limit: its count questions show whatever the other
        // answers are, once the conditions the form prints next to the lines hold
        "Step 3 questions asked whatever the other answers": asks.filter((a) => /child|dependent/i.test(String(a.props.question))).length > 0 && asks.filter((a) => /child|dependent/i.test(String(a.props.question))).every((a) => shownAlways(a, asks, conditionAsks(asks), exemptAsks(asks))),
        // "To claim exemption … Then, complete Steps 1(a), 1(b), and 5. Do not complete any other steps."
        "claiming exemption is asked first; then Steps 1(c)–4 are skipped and only the exempt box is filled": (() => {
          const ex = exemptAsks(asks)[0];
          const iv = of(nodes, "Interview")[0];
          if (!ex || !iv) return false;
          const order = kids(iv.props.questions);
          const r = runInterview(iv, (a) => (a === ex ? true : exampleAnswer(a, W4_EXAMPLE)));
          const firstStep = order.findIndex((a) => /step\s*[234]/i.test(String(a.props.question)));
          return order.indexOf(ex) >= 0 && (firstStep < 0 || order.indexOf(ex) < firstStep) && r.shown.every((a) => a === ex || !/step\s*(1\s*\(c\)|[234])/i.test(String(a.props.question))) && r.lines.every((l) => l.value === true ? /exempt/i.test(l.label) : !isFilled(l.value));
        })(),
        "fill-back: example answers land in the W-4's boxes (2(c), 3(a), 3(b), 3, 4(a), 4(c), filing status)": fillGate(nodes, form, W4_EXAMPLE, { c1_1: /^true$/, c1_2: /^true$/, f1_06: /^4,400$/, f1_07: /^500$/, f1_08: /^4,900$/, f1_09: /^1,200$/, f1_11: /^50$/ }, ["c1_3", "f1_10"]),
        "filing status asked with the form's choices (Step 1(c))": asks.some((a) => a.props.kind === "select" && ((a.props.options as string[]) ?? []).filter((o) => /single|jointly|head of household/i.test(o)).length >= 3),
        "the $200,000 / $400,000 income condition of Step 3, asked and cited": asks.some((a) => a.props.kind === "yesno" && /200,?000/.test(`${a.props.question} ${a.props.quote}`) && /400,?000/.test(`${a.props.question} ${a.props.quote}`)),
        "Steps 3–4(b) on only ONE W-4: asked, cited, and those lines filled only on that form": (() => {
          const one = asks.find((a) => a.props.kind === "yesno" && /only one/i.test(String(a.props.quote ?? "")));
          if (!one) return false;
          const ref = new RegExp(`\\b(${[vn(one.props.name), one.statementId].filter(Boolean).join("|")})\\b`);
          const lines = (re: RegExp) => outs.filter((o) => re.test(String(o.props.label)));
          const gated = (re: RegExp) => lines(re).length > 0 && lines(re).every((o) => ref.test(String(o.props.showIf ?? "")));
          // 3(a), 3(b), 3, 4(a), 4(b) only on that form; 4(c) on every form
          return gated(/\b3\s*\(?[ab]\)?|step\s*3\b|^3\b/i) && gated(/4\s*\(?[ab]\)/i) && !lines(/4\s*\(?c\)/i).some((o) => ref.test(String(o.props.showIf ?? "")));
        })(),
        "no wrong Multiple Jobs math (2480/26, 1850/12)": of(nodes, "Calculator").filter((c) => /multiple jobs|pay period/i.test(text(c))).every((c) => [[2480, 26], [1850, 12]].every(([a, p]) => near(jobsWorksheet(c, a, p), a / p))),
      };
    },
  },
  {
    id: "contract",
    file: "common-paper-csa-v1.0.pdf",
    hero: "Interview",
    story: (nodes, form) => {
      const asks = of(nodes, "Ask");
      const rules = of(nodes, "Rule").map((r) => `${r.props.question} ${r.props.answer}`);
      return {
        "Interview over the Cover Page with 6+ text or date questions": asks.filter((a) => a.props.kind === "text" || a.props.kind === "date").length >= 6,
        // a guide, not the form's boxes one by one: 8-16 steps, 3+ of them grouping the boxes printed together
        "8–16 steps, 3+ of them asking several boxes printed together": (() => {
          const st = interviewSteps(nodes);
          return st.length >= 8 && st.length <= 16 && st.filter((x) => x.items.length >= 2).length >= 3;
        })(),
        "every step asks in plain words (a question, not the printed label)": plainSteps(nodes),
        "fill-back: both parties' names land in PROVIDER and CUSTOMER": fillGate(nodes, form, CONTRACT_EXAMPLE, { PROVIDER: /Example Cloud/, CUSTOMER: /Example Customer/ }, []),
        "fill-back: subscription period, fees and payment period (2 of 3)": fillGate(nodes, form, CONTRACT_EXAMPLE, { "Subscription Period": /12 months/, "Cloud Service Fees": /12,000/, "Payment Period": /30 days/ }, [], 2),
        "fill-back: governing law and the chosen courts": fillGate(nodes, form, CONTRACT_EXAMPLE, { "Governing Law": /^Delaware$/, "Chosen Courts": /Wilmington/ }, []),
        "fill-back: both signers' names": fillGate(nodes, form, CONTRACT_EXAMPLE, { "Provider Signer Name": /^Jane Example$/, "Customer Signer Name": /^(Jane|John) Example$/ }, []),
        "what the contract says: 8+ rules on termination, the liability cap, data and renewal": rules.length >= 8 && [/terminat/i, /liabilit/i, /\bdata\b|customer content/i, /renew/i].every((re) => rules.some((r) => re.test(r))),
      };
    },
  },
  {
    id: "parking",
    file: "hmcts-te13-unpaid-penalty-charge.pdf",
    hero: "Interview",
    story: (nodes, form) => {
      const asks = of(nodes, "Ask");
      const grounds = asks.filter((a) => a.props.kind === "select" && [/did not receive/i, /representations/i, /appealed/i, /paid in full/i].every((re) => ((a.props.options as string[]) ?? []).some((o) => re.test(o))));
      return {
        "the grounds A–D asked as ONE choice in the form's words": grounds.length === 1,
        "the grounds asked as a plain question (not the form's lead-in)": grounds.length === 1 && !plainProblem(String(grounds[0].props.group || grounds[0].props.question || ""), [String(grounds[0].props.quote ?? "")]) && !/declare|tick/i.test(String(grounds[0].props.group || grounds[0].props.question)),
        "every step asks in plain words (a question, not the printed label)": plainSteps(nodes),
        "at most 14 steps": interviewSteps(nodes).length <= 14,
        // the form says to send it BY the date shown on the order: a Deadline with no days whose due date
        // is the date the Interview asks for (never 21 days added to it), quoting that sentence
        "the time limit as a Deadline due by the date shown on the order (no days added), from a date the Interview asks": of(nodes, "Deadline").some(
          (d) => d.props.days == null && BY_DATE.test(String(d.props.quote ?? "")) && asks.some((a) => (a.props.name === d.props.from || a.statementId === d.props.from) && a.props.kind === "date"),
        ),
        "no Deadline adds days to a date the document says to send it by": of(nodes, "Deadline").every((d) => d.props.days == null || !BY_DATE.test(`${d.props.quote ?? ""} ${d.props.rule ?? ""}`)),
        "fill-back: PCN over its four box groups, name, registration, address, postcode and ground A's box": fillGate(nodes, form, PARKING_EXAMPLE, { Text1: /^ABC$/, Text2: /^1234567$/, Text3: /^D$/, Text4: /^E$/, "Text Field 95": /EX12 ?ABC/, "Text Field 80": /Example Street/, Text5: /^EX1 ?2PL$/, "Check Box 33": /^true$/ }, ["Check Box 32", "Check Box 31", "Check Box 27"]),
      };
    },
  },
  {
    id: "poker",
    file: "roberts-rules-of-poker-holdem.pdf",
    hero: "BettingTracker",
    story: (nodes) => {
      const rules = of(nodes, "Rule").map((r) => text(r));
      return {
        "BettingTracker with 4 rounds (first left of the blinds, then left of the button)": of(nodes, "BettingTracker").some((t) => {
          const r = kids(t.props.rounds);
          return r.length >= 4 && r[0].props.firstToAct === "blinds" && r.slice(1).every((x) => x.props.firstToAct === "button");
        }),
        "who shows first, cited": of(nodes, "BettingTracker").some((t) => typeof t.props.showQuote === "string" && !!t.props.showQuote),
        "rules on string bets, misdeals and the showdown": [/string/i, /misdeal/i, /show/i].every((re) => rules.some((r) => re.test(r))),
        "the string-raise answer explains how to protect a raise (p. 5)": of(nodes, "Rule").some((r) => /string/i.test(String(r.props.question)) && /verbal|declare|single motion|half-bet/i.test(String(r.props.answer))),
        "no rule for another game (stud, lowball)": !of(nodes, "Rule").some((r) => /\b(stud|lowball|omaha|razz)\b/i.test(String(r.props.question))),
      };
    },
  },
];

const text = (n: unknown) => JSON.stringify(n);
/** The steps of the first Interview, as the app shows them (questions sharing a group are one step). */
const interviewSteps = (nodes: ElementNode[]) => {
  const iv = of(nodes, "Interview")[0];
  return iv ? groupSteps(kids(iv.props.questions), (a) => String(a.props.group ?? "")) : [];
};
/** Every step's question (its group's, else its own) is plain words to the person, not a label the form prints. */
const plainSteps = (nodes: ElementNode[]) => {
  const iv = of(nodes, "Interview")[0];
  if (!iv) return false;
  const outs = kids(iv.props.results);
  const printed = (a: ElementNode) => [String(a.props.quote ?? ""), ...outs.filter((o) => [vn(a.props.name), a.statementId].includes(String(o.props.formula ?? "").trim())).map((o) => String(o.props.label ?? ""))];
  const bad = interviewSteps(nodes).filter((st) => plainProblem(st.group || String(st.items[0].props.question ?? ""), st.items.flatMap(printed)));
  if (bad.length) LAST_PLAIN = bad.map((st) => st.group || String(st.items[0].props.question ?? ""));
  return !bad.length;
};
let LAST_PLAIN: string[] = [];
/** Is the Ask shown for every combination of the yes/no and choice answers (an empty showIf always is)? */
function shownAlways(ask: ElementNode, asks: ElementNode[], holds: ElementNode[] = [], fails: ElementNode[] = []): boolean {
  const cond = String(ask.props.showIf ?? "").trim();
  if (!cond) return true;
  // a condition the form prints next to the lines (income under the limit, the form the steps go on) holds;
  // the case in which the form fills only some steps (claiming exemption) doesn't
  const choices = asks.filter((a) => a !== ask && (a.props.kind === "yesno" || a.props.kind === "select")).map((a) => ({ a, vals: fails.includes(a) ? [false] : holds.includes(a) ? [true] : a.props.kind === "yesno" ? [true, false] : ((a.props.options as string[]) ?? []) as Value[] }));
  let combos: Record<string, Value>[] = [{}];
  for (const { a, vals } of choices) combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [vn(a.props.name)]: v, ...(a.statementId ? { [a.statementId]: v } : {}) })));
  return combos.slice(0, 512).every((vars) => {
    for (const a of asks) if (a.props.kind === "number") vars[vn(a.props.name)] = 0;
    return tryEvaluate(cond, vars).value === true;
  });
}
/** Asks that cite a condition the W-4 prints next to its lines (the income limit, "only ONE" form). */
let W4_CONDITIONS: string[] = [];
const conditionAsks = (asks: ElementNode[]) => asks.filter((a) => a.props.kind === "yesno" && (/only one/i.test(String(a.props.quote ?? "")) || W4_CONDITIONS.some((c) => { const q = String(a.props.quote ?? "").replace(/\s+/g, " ").toLowerCase(); return q.length > 10 && c.replace(/\s+/g, " ").toLowerCase().includes(q.slice(0, 30)); })));
const near = (v: Value | null, want: number) => typeof v === "number" && Math.abs(v - want) < 0.01;
/** The question of a case in which the form fills only some steps (the server says so in its help). */
const exemptAsks = (asks: ElementNode[]) => asks.filter((a) => a.props.kind === "yesno" && /other steps/i.test(String(a.props.help ?? "")));
const isFilled = (v: Value | null) => v === true || (typeof v === "number" && v !== 0) || (typeof v === "string" && v.trim() !== "");

// ── Example answers (made up, no real person) and the fill-back check ──

type Example = { yes?: RegExp[]; no?: RegExp[]; numbers?: [RegExp, number][]; pick?: [RegExp, RegExp][]; text?: [RegExp, string][] };
const W4_EXAMPLE: Example = {
  yes: [/only two jobs|two jobs total/i, /\bone form\b|only one/i, /200,?000/i],
  no: [/exempt|no federal income tax liability/i],
  numbers: [[/children|child/i, 2], [/other dependents/i, 1], [/other income/i, 1200], [/additional tax|extra withholding/i, 50]],
  pick: [[/filing status/i, /^single/i]],
};
const CONTRACT_EXAMPLE: Example = { yes: [/./] };
const PARKING_EXAMPLE: Example = {
  yes: [/21 days|in time|within/i, /./],
  pick: [[/ground|declare|which of|apply to you|option/i, /did not receive/i], [/sign|who|capacity|role/i, /^respondent/i]],
};
const TEXT_EXAMPLES: [RegExp, string][] = [
  [/e-?mail/i, "jane@example.com"],
  [/post ?code|zip/i, "EX1 2PL"],
  [/registration|number plate/i, "EX12 ABC"],
  [/penalty charge number|\bpcn\b/i, "ABC 1234567 D E"],
  [/case reference|receipt reference|reference number/i, "EX-2026-0001"],
  [/signer'?s? title|signatory title|job title|position|their title|title of/i, "Director"],
  [/\btitle\b/i, "Ms"],
  [/first name/i, "Jane"],
  [/last name|surname/i, "Example"],
  [/sign(er|ed by|atory|s for)|print name|full name|person signing|respondent.?s name|your name/i, "Jane Example"],
  [/notice address/i, "legal@example.com"],
  [/provider/i, "Example Cloud Ltd"],
  [/customer/i, "Example Customer Inc."],
  [/company name/i, "Example Ltd"],
  [/second line/i, "Flat 2"],
  [/address|first line|street/i, "1 Example Street"],
  [/town|city/i, "Exampletown"],
  [/county/i, "Exampleshire"],
  [/country/i, "United Kingdom"],
  [/governing law|law of|laws of|which (state|law)/i, "Delaware"],
  [/courts?/i, "Wilmington, Delaware"],
  [/subscription period|length of|term of/i, "12 months"],
  [/payment period|pay (each|the|an)? ?invoice|days to pay/i, "30 days from Customer’s receipt of invoice"],
  [/invoice period|how (often|frequently)/i, "Annually"],
  [/fees?|price/i, "$12,000 per year"],
  [/whom|paid to/i, "Example Council"],
  [/cloud service|description|product|service/i, "Example Analytics, Business plan"],
  [/name/i, "Jane Example"],
];

/** A made-up answer for one question: the example's rules first, then a plain example for its kind. */
function exampleAnswer(a: ElementNode, ex: Example): Value | undefined {
  const q = `${a.props.question} ${a.props.name}`;
  const kind = String(a.props.kind ?? "");
  if (kind === "yesno") return ex.no?.some((re) => re.test(q)) ? false : ex.yes?.some((re) => re.test(q)) ? true : false;
  if (kind === "number") return ex.numbers?.find(([re]) => re.test(q))?.[1] ?? 0;
  if (kind === "select") {
    const opts = (a.props.options as string[]) ?? [];
    for (const [re, want] of ex.pick ?? []) if (re.test(q)) return opts.find((o) => want.test(o)) ?? opts[0];
    return opts[0];
  }
  if (kind === "date") return "2026-11-20";
  if (kind === "text") return TEXT_EXAMPLES.find(([re]) => re.test(q))?.[1] ?? "Example";
  return undefined;
}

/** The Interview answered in order (a question is answered only when it applies), as the app runs it. */
function runInterview(iv: ElementNode, answer: (a: ElementNode) => Value | undefined) {
  const asks = kids(iv.props.questions);
  const outs = kids(iv.props.results);
  const values = new Map<ElementNode, Value>();
  const vars = () => {
    const v: Record<string, Value> = {};
    for (const a of asks) {
      const kind = String(a.props.kind ?? "");
      const raw = values.get(a);
      const val: Value = raw ?? (kind === "number" ? 0 : kind === "yesno" ? false : "");
      v[vn(a.props.name)] = val;
      if (a.statementId && !(a.statementId in v)) v[a.statementId] = val;
    }
    return v;
  };
  const applies = (c: unknown, v: Record<string, Value>) => !String(c ?? "").trim() || tryEvaluate(String(c), v).value === true;
  for (const a of asks) if (applies(a.props.showIf, vars())) {
    const x = answer(a);
    if (x !== undefined) values.set(a, x);
  }
  const v = vars();
  const shown = asks.filter((a) => applies(a.props.showIf, v));
  const lv = { ...v };
  for (const o of outs) if (o.statementId && !(o.statementId in lv)) {
    const x = tryEvaluate(String(o.props.formula ?? ""), lv).value;
    if (x != null) lv[o.statementId] = x;
  }
  // as the app does (Interview.tsx): a line that only copies a choice ticks that choice's box, once
  const kept = outs.filter((o) => applies(o.props.showIf, lv));
  const selectOf = (o: ElementNode) => shown.find((a) => a.props.kind === "select" && (vn(a.props.name) === String(o.props.formula ?? "").trim() || a.statementId === String(o.props.formula ?? "").trim()));
  const copied = new Set(kept.map(selectOf).filter(Boolean));
  const lines: FillLine[] = [
    ...kept.map((o) => ({ label: String(o.props.label ?? ""), value: tryEvaluate(String(o.props.formula ?? ""), lv).value, page: typeof o.props.page === "number" ? o.props.page : null, quote: String(o.props.quote ?? ""), field: o.props.field ? String(o.props.field) : undefined, ...(selectOf(o) ? { choice: true } : {}) })),
    ...shown.filter((a) => a.props.kind === "select" && values.get(a) && !copied.has(a)).map((a) => ({ label: String(a.props.question ?? ""), value: values.get(a) as Value, choice: true })),
  ];
  return { shown, lines };
}

/** Every Interview answered with the example; each expected field gets a matching value, the "blank" ones get none.
 * min: how many of the expected fields must match (all by default). */
function fillGate(nodes: ElementNode[], form: Form | null, ex: Example, want: Record<string, RegExp>, blank: string[], min = Object.keys(want).length): boolean {
  const iv = of(nodes, "Interview")[0];
  if (!iv || !form?.fields.length) return false;
  const r = runInterview(iv, (a) => exampleAnswer(a, ex));
  const placed = placeLines(r.lines, form.fields, form.pages, createMatcher(form.pages));
  const got = new Map<string, string>();
  for (const p of placed) if (p.field && p.value != null && p.value !== "") got.set(p.field.key, String(p.value));
  LAST_FILL = [...new Set([...LAST_FILL, ...[...got].map(([k, v]) => `${k}=${v}`)])];
  const hits = Object.entries(want).filter(([k, re]) => re.test(got.get(k) ?? "")).length;
  return hits >= min && blank.every((k) => !got.has(k));
}
/** The fields the last fill-back check filled (written into the check, so a reader sees what went where). */
let LAST_FILL: string[] = [];

/** A Multiple Jobs calculator worked out for one household: the table amount on line 1 (two jobs), the pay periods on line 3, every other number 0. */
function jobsWorksheet(c: ElementNode, amount: number, periods: number): Value | null {
  const vars: Record<string, Value> = {};
  // the annual amount goes on line 1 (an input labelled "Line 1 ..."), else the first amount that isn't 2a-2c
  const line1 = kids(c.props.inputs).find((i) => i.typeName !== "SelectInput" && /\bline\s*1(?![0-9a-z(])/i.test(String(i.props.label)));
  let gotAmount = false;
  for (const i of kids(c.props.inputs)) {
    if (line1) {
      if (i === line1) {
        vars[vn(i.props.name)] = amount;
        continue;
      }
      gotAmount = true;
    }
    const label = `${i.props.name} ${i.props.label}`;
    if (i.typeName === "SelectInput") {
      const opts = kids(i.props.options);
      const per = /period/i.test(label) ? opts.find((o) => Number(o.props.value) === periods) : null;
      vars[vn(i.props.name)] = ((per ?? opts.find((o) => /\btwo\b|\b2\b/i.test(String(o.props.label))) ?? opts[0])?.props.value ?? 0) as Value;
    } else if (/period/i.test(label)) vars[vn(i.props.name)] = periods;
    else if (!gotAmount && !/\b2\s*[abc]\b|three|third/i.test(label)) {
      vars[vn(i.props.name)] = amount;
      gotAmount = true;
    } else vars[vn(i.props.name)] = 0;
  }
  return tryEvaluate(String(c.props.formula ?? ""), vars).value;
}

/** An Outcome evaluated with every yes/no answer true and every number 1 (a checkbox line gives a boolean). */
function outcomeValue(o: ElementNode, asks: ElementNode[]): Value | null {
  const vars: Record<string, Value> = {};
  for (const a of asks) {
    vars[vn(a.props.name)] = a.props.kind === "yesno" ? true : a.props.kind === "number" ? 1 : String(((a.props.options as string[]) ?? [])[0] ?? "");
    // the app also reads an answer by its statement name (a formula that says "a3")
    if (a.statementId && !(a.statementId in vars)) vars[a.statementId] = vars[vn(a.props.name)];
  }
  return tryEvaluate(String(o.props.formula ?? ""), vars).value;
}

/** The value a two-input lookup gives for the row and column whose labels match (null when it has no such inputs). */
function speedCell(c: ElementNode, row: RegExp, col: RegExp): Value | null {
  const inputs = kids(c.props.inputs).filter((i) => i.typeName === "SelectInput");
  const vars: Record<string, Value> = {};
  let hits = 0;
  for (const i of inputs) {
    const opts = kids(i.props.options);
    const pick = opts.find((o) => row.test(String(o.props.label))) ?? opts.find((o) => col.test(String(o.props.label)));
    if (pick) hits++;
    vars[vn(i.props.name)] = (pick ?? opts[0])?.props.value as Value;
  }
  return hits >= 2 ? tryEvaluate(String(c.props.formula ?? ""), vars).value : null;
}
const vn = (v: unknown) => String(v ?? "").replace(/[^\w]/g, "_");
const isNode = (v: unknown): v is ElementNode => !!v && typeof v === "object" && (v as ElementNode).type === "element";
const kids = (v: unknown): ElementNode[] => (Array.isArray(v) ? v.filter(isNode) : []);
const of = (nodes: ElementNode[], t: string) => nodes.filter((n) => n.typeName === t);

function walk(v: unknown, out: ElementNode[]) {
  if (Array.isArray(v)) for (const x of v) walk(x, out);
  else if (isNode(v)) {
    out.push(v);
    for (const p of Object.values(v.props ?? {})) walk(p, out);
  }
}

// ── Checking a program ──

/**
 * Calculators the reader can't trust, by the app's own rules (CalculatorView): the formula reads a
 * name no input defines, or uses a constant that isn't on the cited page (the app shows "Check this
 * result"). Plus a lookup that only repeats the choice (Option values equal to the counts in their
 * labels, formula = the input: "3 players" -> 3).
 */
function badCalculators(nodes: ElementNode[], pages: EvalPage[]): string[] {
  const matcher = createMatcher(pages);
  const out: string[] = [];
  for (const c of of(nodes, "Calculator")) {
    const inputs = kids(c.props.inputs);
    const formula = String(c.props.formula ?? "");
    const names = new Set(inputs.map((i) => vn(i.props.name)));
    const unknown = formulaVars(formula).filter((v) => !names.has(v.replace(/^\$/, "")) && v !== "true" && v !== "false");
    const opts = inputs.flatMap((i) => kids(i.props.options));
    const optionValues = new Set(opts.map((o) => Number(o.props.value)));
    const m = matcher.match(typeof c.props.page === "number" ? c.props.page : null, String(c.props.quote ?? ""));
    const pageText = (pages.find((p) => p.n === (m.page ?? m.cited))?.text ?? "").replace(/,(?=\d{3})/g, "");
    const unbacked = formulaNumbers(formula).filter((n) => !optionValues.has(n) && !printedOn(n, pageText));
    const echo = inputs.length === 1 && formula.trim() === vn(inputs[0].props.name) && opts.length > 1 && opts.every((o) => String(o.props.label).match(/\d+/)?.[0] === String(o.props.value));
    if (unknown.length) out.push(`Calculator "${c.props.title}" reads ${unknown.join(", ")}, which no input defines`);
    const faults = calcFaults(formula, String(c.props.quote ?? ""), inputs.map((i) => String(i.props.name ?? "")));
    if (faults.ops.length) out.push(`Calculator "${c.props.title}" never does the ${faults.ops.join(", ")} its quote prints`);
    if (faults.unread.length) out.push(`Calculator "${c.props.title}" never reads ${faults.unread.join(", ")}`);
    if (unbacked.length) out.push(`Calculator "${c.props.title}" uses ${unbacked.join(", ")}, not on its page`);
    if (echo) out.push(`Calculator "${c.props.title}" only repeats the choice`);
    // what it computes, run (the route's own check): constant, echo, row values, worksheet arithmetic
    const spec: CalcSpec = {
      title: String(c.props.title ?? ""),
      formula,
      resultLabel: String(c.props.resultLabel ?? ""),
      page: typeof c.props.page === "number" ? c.props.page : null,
      quote: String(c.props.quote ?? ""),
      inputs: inputs.map((i) => ({ kind: i.typeName === "SelectInput" ? "select" : "number", name: String(i.props.name ?? ""), label: String(i.props.label ?? ""), options: kids(i.props.options).map((o) => ({ label: String(o.props.label ?? ""), value: o.props.value as Value, quote: String(o.props.quote ?? "") })) })),
    };
    for (const f of calcProblems(spec, pages, m.page ?? m.cited).faults) if (!/only repeats the choice/.test(f) || !echo) out.push(`Calculator "${c.props.title}" ${f}`);
  }
  for (const o of of(nodes, "Outcome")) {
    const m = matcher.match(typeof o.props.page === "number" ? o.props.page : null, String(o.props.quote ?? ""));
    const pageText = (pages.find((p) => p.n === (m.page ?? m.cited))?.text ?? "").replace(/,(?=\d{3})/g, "");
    const unbacked = formulaNumbers(String(o.props.formula ?? "")).filter((n) => n !== 0 && n !== 1 && !printedOn(n, pageText));
    if (unbacked.length) out.push(`Outcome "${o.props.label}" uses ${unbacked.join(", ")}, not on its page`);
  }
  return out;
}

interface Check {
  qualifies: boolean;
  renders: boolean;
  errors: string[];
  unresolved: string[];
  skipped: string[];
  tabs: number;
  tabTitles: string[];
  quotes: { total: number; found: number; exact: number; close: number; notFound: { page: number | null; quote: string }[] };
  story: Record<string, boolean>;
  /** the type of the first part of the first tab */
  firstPart: string;
  /** the fields the fill-back check filled with the example answers (key=value) */
  filled?: string[];
  badCalculators: string[];
  answers?: string[];
  missing: string[];
}

function check(program: string, s: Sample, pages: EvalPage[], form: Form | null = null): Check {
  // the program as the app opens it (a written but unlisted tab is adopted, see adoptSections)
  const r = parser.parse(adoptSections(program));
  const nodes: ElementNode[] = [];
  walk(r.root, nodes);
  const docKind = String(r.root?.props.docKind ?? "other");
  const shaped = r.root ? shapeApp(r.root.props.sections, docKind, false) : { tabs: [], skipped: ["no root"] };
  // shapeApp folds tabs past the fifth into "More"; count the tabs before that.
  const tabs = shaped.tabs.reduce((n, t) => n + (t.more?.length ?? 1), 0);
  const matcher = createMatcher(pages);
  const quotes = { total: 0, found: 0, exact: 0, close: 0, notFound: [] as { page: number | null; quote: string }[] };
  for (const n of nodes)
    for (const [pk, qk] of [["page", "quote"], ["fallbackPage", "fallbackQuote"], ["endPage", "endQuote"], ["showPage", "showQuote"]]) {
      const q = n.props[qk];
      if (typeof q !== "string" || !q.trim()) continue;
      const page = typeof n.props[pk] === "number" ? (n.props[pk] as number) : null;
      const m = matcher.match(page, q);
      quotes.total++;
      if (m.status === "verified" || m.status === "moved") {
        quotes.found++;
        if (m.level === "close") quotes.close++;
        else quotes.exact++;
      } else quotes.notFound.push({ page, quote: q });
    }
  const errors = r.meta.errors.map((e) => e.message);
  const unresolved = r.meta.unresolved;
  const renders = !!r.root && shaped.tabs.length > 0 && !errors.length && !unresolved.length && !shaped.skipped.length;
  const firstTab = shaped.tabs[0]?.node;
  const firstKids = firstTab?.typeName === "Section" && Array.isArray(firstTab.props.children) ? (firstTab.props.children as ElementNode[]) : firstTab ? [firstTab as unknown as ElementNode] : [];
  const firstPart = firstKids.find(isNode)?.typeName ?? "";
  // every practice question shows the document's words for its answer: each one must be found
  const questionMisses = of(nodes, "Question").filter((q) => {
    const m = matcher.match(typeof q.props.page === "number" ? q.props.page : null, String(q.props.quote ?? ""));
    return m.status !== "verified" && m.status !== "moved";
  });
  LAST_FILL = [];
  const story = r.root ? s.story(nodes, form) : {};
  const filled = LAST_FILL;
  const bad = badCalculators(nodes, pages);
  // every choice of a lookup calculator shows its own row: a quote that is found on its page
  const options = of(nodes, "Calculator").flatMap((c) => kids(c.props.inputs)).flatMap((i) => kids(i.props.options));
  const optionMisses = options.filter((o) => {
    const q = typeof o.props.quote === "string" ? o.props.quote : "";
    const m = q ? matcher.match(typeof o.props.page === "number" ? o.props.page : null, q) : null;
    return !m || (m.status !== "verified" && m.status !== "moved");
  });
  // answers against their quotes (the route's own check, report only)
  // (with the form's fields, as the app sends them: a box to tick is never a rule's term)
  const fields = form?.fields?.length ? fieldsForModel(form.fields).map((f) => ({ ...f, label: f.label.slice(0, 100) })) : undefined;
  const answers = checkConsistency(splitStatements(program), { name: s.file, pages, ...(fields ? { fields } : {}) }, { final: true, dry: true }).problems;
  // every page argument is a page of the document
  const badPages = nodes.flatMap((n) => ["page", "showPage", "endPage", "fallbackPage"].map((k) => n.props[k]).filter((v): v is number => typeof v === "number" && (v < 1 || v > pages.length)));
  const oneStep = of(nodes, "StepWizard").filter((w) => kids(w.props.steps).length < 2).map((w) => String(w.props.title));
  const missing = [
    ...(renders ? [] : [`renders cleanly (${[...errors, ...unresolved.map((u) => `undefined ${u}`), ...shaped.skipped.map((x) => `skipped ${x}`)].slice(0, 4).join("; ")})`]),
    ...(tabs > MAX_TABS ? [`at most ${MAX_TABS} tabs (has ${tabs})`] : []),
    ...(quotes.total && quotes.found / quotes.total >= MIN_FOUND ? [] : [`${MIN_FOUND * 100}% of quotes found (${quotes.found} of ${quotes.total})`]),
    ...(firstPart === s.hero ? [] : [`the first tab opens on the ${s.hero} (opens on ${firstPart || "nothing"})`]),
    ...(questionMisses.length ? [`every Question's quote found (${questionMisses.length} not: ${questionMisses.slice(0, 3).map((q) => q.props.question).join(" | ")})`] : []),
    ...Object.entries(story).filter(([, ok]) => !ok).map(([k]) => k),
    ...bad,
    ...(optionMisses.length ? [`every calculator choice has a verified quote (${optionMisses.length} of ${options.length} without: ${optionMisses.slice(0, 4).map((o) => o.props.label).join(", ")})`] : []),
    ...(answers.length ? [`every answer matches its quote (${answers.length} not: ${answers.slice(0, 3).join(" | ")})`] : []),
    ...(badPages.length ? [`every page exists (${badPages.length} not: ${[...new Set(badPages)].slice(0, 5).join(", ")})`] : []),
    ...(oneStep.length ? [`no one-step wizard (${oneStep.join(", ")})`] : []),
  ];
  return { qualifies: !missing.length, renders, errors, unresolved, skipped: shaped.skipped, tabs, tabTitles: shaped.tabs.flatMap((t) => (t.more ?? [t]).map((x) => x.title)), quotes, story, firstPart, filled, badCalculators: bad, answers, missing };
}

/** Rank for "the best run" when none qualifies: story parts first, then a clean render, then quotes. */
const rank = (c: Check) => Object.values(c.story).filter(Boolean).length * 1000 + (c.renders ? 500 : 0) - (c.badCalculators?.length ?? 0) * 150 + (c.tabs <= MAX_TABS ? 200 : 0) + (c.quotes.total ? (100 * c.quotes.found) / c.quotes.total : 0);

/** The program with each statement name once: the last definition, in the place of the first (the parser does the same). */
function mergeRepeats(program: string): string {
  const stmts = splitStatements(program);
  const last = new Map<string, string>();
  for (const st of stmts) last.set(statementNames(st)[0] ?? st, st);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const st of stmts) {
    const name = statementNames(st)[0] ?? st;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(last.get(name) as string);
  }
  return out.join("\n");
}

// ── Building ──

let calls = 0;
// The route logs a follow-up call (coverage gaps) on its own line; each one is a model call too.
const log = console.log;
/** the route's last "done" line: its repairs, guards and answer checks */
let lastDone = "";
console.log = (...a: unknown[]) => {
  const l = a.map(String).join(" ");
  const m = l.match(/follow-up (\d+) call/);
  if (m) calls += Number(m[1]);
  // a counting Interview written again is one more model call
  if (/one question per field; written again/.test(l)) calls++;
  if (/build call #\d+ done in /.test(l)) lastDone = l;
  log(...a);
};

interface Attempt {
  sample: string;
  try: number;
  ok: boolean;
  error: string | null;
  firstPartMs: number | null;
  buildMs: number;
  builtAt: string;
  program: string;
  check: Check | null;
  /** --from: the attempts file this run came from */
  log?: string;
  /** the route's summary line for this build (repairs, guards, answer checks, pages set) */
  routeLog?: string;
}

async function build(s: Sample, pages: EvalPage[], n: number, fields: Awaited<ReturnType<typeof readFieldsForModel>>): Promise<Attempt> {
  calls++;
  const builtAt = new Date().toISOString();
  const t0 = Date.now();
  const res = await POST(
    new Request("http://prebuild.local/api/build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // a fillable PDF's field list goes with it, as the app sends it
      body: JSON.stringify({ doc: { name: s.file, pages, fields: fields.length ? fields : undefined } }),
    }),
  );
  if (!res.ok || !res.body) return { sample: s.id, try: n, ok: false, error: `${res.status} ${(await res.text()).slice(0, 200)}`, firstPartMs: null, buildMs: Date.now() - t0, builtAt, program: "", check: null };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let raw = "";
  let firstPart: number | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += dec.decode(value, { stream: true });
    if (firstPart == null && completeStatements(extractProgram(raw)).trim()) firstPart = Date.now() - t0;
  }
  const buildMs = Date.now() - t0;
  const routeLog = lastDone.replace(/^\[manual-mode\] /, "");
  lastDone = "";
  if (raw.includes(STREAM_ERROR)) return { sample: s.id, try: n, ok: false, error: raw.slice(raw.indexOf(STREAM_ERROR)).trim(), firstPartMs: firstPart, buildMs, builtAt, program: "", check: null };
  // What the app keeps after a build (build-client.ts), with repeated statements merged.
  const program = mergeRepeats(adoptSections(extractProgram(withoutPhases(raw))));
  return { sample: s.id, try: n, ok: true, error: null, firstPartMs: firstPart, buildMs, builtAt, program, check: null, routeLog };
}

function line(a: Attempt): string {
  if (!a.check) return `FAILED ${a.error}`;
  const q = a.check.quotes;
  return `${a.check.qualifies ? "QUALIFIES" : "misses: " + a.check.missing.join(" | ")} · opens on ${a.check.firstPart} · ${a.check.tabs} tabs · quotes ${q.found}/${q.total} (${q.exact} word for word, ${q.close} close) · ${(a.buildMs / 1000).toFixed(1)} s, first part ${a.firstPartMs} ms`;
}

function args() {
  const a = process.argv.slice(2);
  const get = (k: string) => {
    const i = a.indexOf(`--${k}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return { only: get("only")?.split(","), tries: Number(get("tries") ?? "4"), from: get("from"), replay: a.includes("--replay") || a.includes("--replay-live"), live: a.includes("--replay-live"), dry: a.includes("--dry") };
}

/**
 * --replay (with --from): each saved program goes through the current route again, with a local
 * stand-in for the model that streams the saved program as the reply and an empty reply to any
 * follow-up call. No model call; shows what the current checks and repairs do to a saved build.
 * --replay-live: the same, but the route's follow-up call (the gaps and answers to write again) goes
 * to the real model: one model call per replayed build.
 */
let liveCalls = 0;
async function replayServer(live = false): Promise<{ queue: string[]; close: () => void }> {
  const http = await import("node:http");
  const queue: string[] = [];
  const realBase = (process.env.OPENUI_LLM_API_BASE ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const realKey = process.env.OPENUI_LLM_API_KEY ?? "";
  const server = http.createServer((req, res) => {
    const body: Buffer[] = [];
    req.on("data", (c: Buffer) => body.push(c));
    req.on("end", async () => {
      if (!queue.length && live) {
        // the follow-up: to the real model, streamed back as it comes
        liveCalls++;
        try {
          const r = await fetch(`${realBase}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${realKey}` }, body: Buffer.concat(body) });
          res.writeHead(r.status, { "Content-Type": r.headers.get("content-type") ?? "text/event-stream" });
          if (r.body) for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
          res.end();
        } catch (err) {
          res.writeHead(502);
          res.end(String(err));
        }
        return;
      }
      const reply = queue.shift() ?? "";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunk = (content: string, finish: string | null) => `data: ${JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 0, model: "replay", choices: [{ index: 0, delta: content ? { content } : {}, finish_reason: finish }] })}\n\n`;
      for (let i = 0; i < reply.length; i += 400) res.write(chunk(reply.slice(i, i + 400), null));
      res.write(chunk("", "stop"));
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  process.env.OPENUI_LLM_API_BASE = `http://127.0.0.1:${port}/v1`;
  process.env.OPENUI_LLM_API_KEY = "replay";
  return { queue, close: () => server.close() };
}

async function main() {
  const o = args();
  const replay = o.replay && o.from ? await replayServer(o.live) : null;
  const root = process.cwd();
  if (!fs.existsSync(path.join(root, "samples"))) throw new Error("run from the project root (scripts/prebuild.sh does)");
  const samples = SAMPLES.filter((s) => !o.only || o.only.includes(s.id));
  const model = process.env.OPENUI_LLM_MODEL ?? null;
  // --from a.json,b.json: the attempts of several runs, numbered in order (each keeps the log it came from)
  const logs = o.from?.split(",").map((f) => ({ f, j: JSON.parse(fs.readFileSync(f, "utf8")) as { model: string | null; attempts: Attempt[] } }));
  const previous = logs ? { model: logs[0].j.model, attempts: logs.flatMap(({ f, j }) => j.attempts.map((a) => ({ ...a, log: path.basename(f) }))) } : null;
  const attempts: Attempt[] = [];
  const outDir = path.join(root, "public/prebuilt");
  fs.mkdirSync(outDir, { recursive: true });

  for (const s of samples) {
    const pages = await readPages(path.join(root, "samples", s.file));
    const form = await readForm(path.join(root, "samples", s.file));
    if (!form.fields.length) Object.assign(form, { fields: [] });
    if (s.id === "w4") W4_CONDITIONS = docConditions({ name: s.file, pages }).map((c) => c.text);
    const fields = await readFieldsForModel(path.join(root, "samples", s.file));
    const mine: Attempt[] = [];
    const replays: { a: Attempt; i: number }[] = [];
    if (previous) {
      previous.attempts
        .filter((x) => x.sample === s.id)
        .forEach((a, i) => {
          const c = a.ok ? check(a.program, s, pages, form) : null;
          mine.push({ ...a, try: i + 1, check: c });
          console.log(`[prebuild] ${s.id} try ${i + 1} (saved, ${a.log}): ${line({ ...a, check: c })}`);
          if (replay && a.ok) replays.push({ a, i });
        });
    } else {
      for (let n = 1; n <= o.tries; n++) {
        const a = await build(s, pages, n, fields);
        if (a.ok) a.check = check(a.program, s, pages, form);
        mine.push(a);
        console.log(`[prebuild] ${s.id} try ${n}: ${line(a)}`);
        if (a.check?.qualifies) break;
      }
    }
    // each saved program again through the current route (the stand-in model replies with it)
    for (const { a, i } of replays) {
      replay!.queue.splice(0, replay!.queue.length, a.program);
      const b = await build(s, pages, i + 1, fields);
      if (b.ok) b.check = check(b.program, s, pages, form);
      const r: Attempt = { ...b, builtAt: a.builtAt, buildMs: a.buildMs, firstPartMs: a.firstPartMs, log: `${a.log} (replayed)` };
      mine.push(r);
      console.log(`[prebuild] ${s.id} try ${i + 1} replayed through the current route: ${line(r)}`);
    }
    attempts.push(...mine);
    // replayed: the program as the current route sends it comes before the saved one
    const done = mine.filter((a) => a.check).sort((x, y) => Number(!!y.log?.endsWith("(replayed)")) - Number(!!x.log?.endsWith("(replayed)")));
    // PICK_<sample>=<try>: keep that qualifying try instead of the first (e.g. PICK_contract=3)
    const want = Number(process.env[`PICK_${s.id}`] ?? 0);
    const pick = done.find((a) => a.check?.qualifies && (!want || a.try === want)) ?? done.find((a) => a.check?.qualifies) ?? [...done].sort((x, y) => rank(y.check as Check) - rank(x.check as Check))[0];
    if (!pick?.check) {
      console.log(`[prebuild] ${s.id}: no usable run, public/prebuilt/${s.id}.json left as it was`);
      continue;
    }
    const c = pick.check;
    const file = {
      sample: s.id,
      file: s.file,
      title: String(parser.parse(pick.program).root?.props.title ?? ""),
      model: previous?.model ?? model,
      builtAt: pick.builtAt,
      buildMs: pick.buildMs,
      firstPartMs: pick.firstPartMs,
      tries: mine.length,
      chosenTry: pick.try,
      ...(pick.log ? { log: pick.log } : {}),
      quotes: { total: c.quotes.total, found: c.quotes.found, wordForWord: c.quotes.exact, close: c.quotes.close },
      tabs: c.tabTitles,
      story: c.story,
      firstPart: c.firstPart,
      ...(c.filled?.length ? { filledWithExample: c.filled } : {}),
      // the route's answer-quote check on this build: repaired from the page, or left out
      answerChecks: (() => {
        const m = pick.routeLog?.match(/answers: (\d+) repaired, (\d+) left out/);
        return m ? { repaired: Number(m[1]), leftOut: Number(m[2]) } : { repaired: 0, leftOut: 0 };
      })(),
      qualifies: c.qualifies,
      missing: c.missing,
      program: pick.program,
    };
    if (o.dry) continue;
    fs.writeFileSync(path.join(outDir, `${s.id}.json`), JSON.stringify(file, null, 1) + "\n");
    console.log(`[prebuild] ${s.id}: wrote public/prebuilt/${s.id}.json from try ${pick.try}${c.qualifies ? "" : ` (best run; misses ${c.missing.join(", ")})`}`);
  }

  if (replay) {
    replay.close();
    // the replayed builds (0 model calls, or one per build with --replay-live), next to the logs they came from
    const out = o.dry ? path.join((await import("node:os")).tmpdir(), "mm-prebuild-replay.json") : path.join(root, "eval/results", `prebuild-replay-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${samples.map((x) => x.id).join("-")}.json`);
    fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), model: previous?.model ?? null, calls: liveCalls, ...(o.live ? { liveFollowUp: process.env.OPENUI_LLM_MODEL ?? null } : {}), replayed: o.from, attempts: attempts.filter((a) => a.log?.endsWith("(replayed)")) }, null, 1));
    console.log(`[prebuild] replayed builds in ${out}${liveCalls ? ` (${liveCalls} live follow-up call(s))` : ""}`);
  }
  if (!previous) {
    const log = path.join(root, "eval/results", `prebuild-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${samples.map((x) => x.id).join("-")}.json`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, JSON.stringify({ date: new Date().toISOString(), model, calls, attempts }, null, 1));
    console.log(`[prebuild] ${calls} model call(s). Attempts in ${path.relative(root, log)}`);
  }
}

await main();
