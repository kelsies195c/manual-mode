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
// Run: scripts/prebuild.sh [--only w4,highway,poker] [--tries 4]
//      scripts/prebuild.sh --from eval/results/prebuild-<a>.json,prebuild-<b>.json
//        (re-check the saved attempts of one or more runs and write the files again, no model call; --dry: check only)
// Every attempt (programs and checks, no key, no prompt) goes to eval/results/prebuild-<date>.json.

import fs from "node:fs";
import path from "node:path";
import { createParser, type ElementNode, type LibraryJSONSchema } from "@openuidev/lang-core";
import { POST } from "../src/app/api/build/route";
import { calcFaults, docConditions } from "../src/app/api/build/coverage";
import { calcProblems, type CalcSpec } from "../src/app/api/build/calcs";
import { checkConsistency } from "../src/app/api/build/consistency";
import spec from "../src/generated/spec.json";
import { createMatcher } from "../src/lib/verify";
import { formulaNumbers, formulaVars, printedOn, tryEvaluate, type Value } from "../src/lib/expr";
import { withoutPhases } from "../src/lib/build-client";
import { adoptSections, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "../src/lib/program-text";
import { MAX_TABS, shapeApp } from "../src/lib/structure";
import { readFieldsForModel, readPages, type EvalPage } from "./eval-pdf.mts";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");
const MIN_FOUND = 0.9;

// ── The story parts each sample must have ──

interface Sample {
  id: string;
  file: string;
  /** the tool the first tab must open on (the hero task) */
  hero: string;
  story: (nodes: ElementNode[]) => Record<string, boolean>;
}

const SAMPLES: Sample[] = [
  {
    id: "w4",
    file: "irs-form-w4-2026.pdf",
    hero: "Interview",
    story: (nodes) => {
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
        "Step 3 questions asked whatever the other answers": asks.filter((a) => /child|dependent/i.test(String(a.props.question))).length > 0 && asks.filter((a) => /child|dependent/i.test(String(a.props.question))).every((a) => shownAlways(a, asks, conditionAsks(asks))),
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
    id: "highway",
    file: "highway-code-extract.pdf",
    hero: "Quiz",
    story: (nodes) => ({
      "Quiz with 10+ questions": of(nodes, "Quiz").some((q) => kids(q.props.questions).filter((x) => ((x.props.choices as string[]) ?? []).includes(String(x.props.answer))).length >= 10),
      "signs listed by their printed caption (no description of the picture)": !of(nodes, "Rule").some((r) => /\b(red|blue|green|white|yellow|triangle|circle|rectangle|diagonal)\b/i.test(String(r.props.question)) && !/\b(red|blue|green|white|yellow|triangle|circle|rectangle|diagonal)\b/i.test(String(r.props.quote))),
      "stopping distance by speed (6 speeds)": of(nodes, "Calculator").some((c) => /stopping/i.test(text(c)) && kids(c.props.inputs).some((i) => kids(i.props.options).filter((o) => /mph/i.test(String(o.props.label))).length >= 6)),
      "speed limit by vehicle and road (cars on a motorway = 70)": of(nodes, "Calculator").some((c) => speedCell(c, /^cars?\b.*motorcycles/i, /motorway/i) === 70),
      "sign or rule lookup (8+ entries)": [...of(nodes, "RuleLookup").map((r) => kids(r.props.rules)), ...of(nodes, "CodeLookup").map((r) => kids(r.props.codes))].some((l) => l.length >= 8),
    }),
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
/** Is the Ask shown for every combination of the yes/no and choice answers (an empty showIf always is)? */
function shownAlways(ask: ElementNode, asks: ElementNode[], holds: ElementNode[] = []): boolean {
  const cond = String(ask.props.showIf ?? "").trim();
  if (!cond) return true;
  // a condition the form prints next to the lines (income under the limit, the form the steps go on) holds
  const choices = asks.filter((a) => a !== ask && (a.props.kind === "yesno" || a.props.kind === "select")).map((a) => ({ a, vals: holds.includes(a) ? [true] : a.props.kind === "yesno" ? [true, false] : ((a.props.options as string[]) ?? []) as Value[] }));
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
  badCalculators: string[];
  answers?: string[];
  missing: string[];
}

function check(program: string, s: Sample, pages: EvalPage[]): Check {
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
  const story = r.root ? s.story(nodes) : {};
  const bad = badCalculators(nodes, pages);
  // every choice of a lookup calculator shows its own row: a quote that is found on its page
  const options = of(nodes, "Calculator").flatMap((c) => kids(c.props.inputs)).flatMap((i) => kids(i.props.options));
  const optionMisses = options.filter((o) => {
    const q = typeof o.props.quote === "string" ? o.props.quote : "";
    const m = q ? matcher.match(typeof o.props.page === "number" ? o.props.page : null, q) : null;
    return !m || (m.status !== "verified" && m.status !== "moved");
  });
  // answers against their quotes (the route's own check, report only)
  const answers = checkConsistency(splitStatements(program), { name: s.file, pages }, { final: true, dry: true }).problems;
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
  return { qualifies: !missing.length, renders, errors, unresolved, skipped: shaped.skipped, tabs, tabTitles: shaped.tabs.flatMap((t) => (t.more ?? [t]).map((x) => x.title)), quotes, story, firstPart, badCalculators: bad, answers, missing };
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
  return { only: get("only")?.split(","), tries: Number(get("tries") ?? "4"), from: get("from"), replay: a.includes("--replay"), dry: a.includes("--dry") };
}

/**
 * --replay (with --from): each saved program goes through the current route again, with a local
 * stand-in for the model that streams the saved program as the reply and an empty reply to any
 * follow-up call. No model call; shows what the current checks and repairs do to a saved build.
 */
async function replayServer(): Promise<{ queue: string[]; close: () => void }> {
  const http = await import("node:http");
  const queue: string[] = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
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
  const replay = o.replay && o.from ? await replayServer() : null;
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
    if (s.id === "w4") W4_CONDITIONS = docConditions({ name: s.file, pages }).map((c) => c.text);
    const fields = previous ? [] : await readFieldsForModel(path.join(root, "samples", s.file));
    const mine: Attempt[] = [];
    const replays: { a: Attempt; i: number }[] = [];
    if (previous) {
      previous.attempts
        .filter((x) => x.sample === s.id)
        .forEach((a, i) => {
          const c = a.ok ? check(a.program, s, pages) : null;
          mine.push({ ...a, try: i + 1, check: c });
          console.log(`[prebuild] ${s.id} try ${i + 1} (saved, ${a.log}): ${line({ ...a, check: c })}`);
          if (replay && a.ok) replays.push({ a, i });
        });
    } else {
      for (let n = 1; n <= o.tries; n++) {
        const a = await build(s, pages, n, fields);
        if (a.ok) a.check = check(a.program, s, pages);
        mine.push(a);
        console.log(`[prebuild] ${s.id} try ${n}: ${line(a)}`);
        if (a.check?.qualifies) break;
      }
    }
    // each saved program again through the current route (the stand-in model replies with it)
    for (const { a, i } of replays) {
      replay!.queue.splice(0, replay!.queue.length, a.program);
      const b = await build(s, pages, i + 1, []);
      if (b.ok) b.check = check(b.program, s, pages);
      const r: Attempt = { ...b, builtAt: a.builtAt, buildMs: a.buildMs, firstPartMs: a.firstPartMs, log: `${a.log} (replayed)` };
      mine.push(r);
      console.log(`[prebuild] ${s.id} try ${i + 1} replayed through the current route: ${line(r)}`);
    }
    attempts.push(...mine);
    // replayed: the program as the current route sends it comes before the saved one
    const done = mine.filter((a) => a.check).sort((x, y) => Number(!!y.log?.endsWith("(replayed)")) - Number(!!x.log?.endsWith("(replayed)")));
    const pick = done.find((a) => a.check?.qualifies) ?? [...done].sort((x, y) => rank(y.check as Check) - rank(x.check as Check))[0];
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
    // the replayed builds (0 model calls), next to the logs they came from
    const out = o.dry ? path.join((await import("node:os")).tmpdir(), "mm-prebuild-replay.json") : path.join(root, "eval/results", `prebuild-replay-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${samples.map((x) => x.id).join("-")}.json`);
    fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), model: previous?.model ?? null, calls: 0, replayed: o.from, attempts: attempts.filter((a) => a.log?.endsWith("(replayed)")) }, null, 1));
    console.log(`[prebuild] replayed builds in ${out}`);
  }
  if (!previous) {
    const log = path.join(root, "eval/results", `prebuild-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${samples.map((x) => x.id).join("-")}.json`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, JSON.stringify({ date: new Date().toISOString(), model, calls, attempts }, null, 1));
    console.log(`[prebuild] ${calls} model call(s). Attempts in ${path.relative(root, log)}`);
  }
}

await main();
