// Builds the ready-made sample apps in public/prebuilt/<sample>.json.
//
// Each sample is built live through the real POST handler of /api/build (same prompt, streaming,
// tidying and structure repairs as the app), then checked with the OpenUI parser, the app's own
// tab shaping and the app's quote matcher. A run is kept only if it renders with no skipped part,
// has at most 5 tabs, at least 90% of its quotes are found, it has the sample's story parts, and
// no Calculator the app would flag (or that only repeats its input).
// Up to --tries builds per sample; when none qualifies, the best one is kept and what it misses is
// written into its file. The model's program is never edited: only exact repeats of a statement
// name are merged (the later statement wins, as in the parser).
//
// Run: scripts/prebuild.sh [--only brewline,lantern] [--tries 4]
//      scripts/prebuild.sh --from eval/results/prebuild-<a>.json,prebuild-<b>.json
//        (re-check the saved attempts of one or more runs and write the files again, no model call; --dry: check only)
// Every attempt (programs and checks, no key, no prompt) goes to eval/results/prebuild-<date>.json.

import fs from "node:fs";
import path from "node:path";
import { createParser, type ElementNode, type LibraryJSONSchema } from "@openuidev/lang-core";
import { POST } from "../src/app/api/build/route";
import spec from "../src/generated/spec.json";
import { createMatcher } from "../src/lib/verify";
import { formulaNumbers, formulaVars, tryEvaluate, type Value } from "../src/lib/expr";
import { adoptSections, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "../src/lib/program-text";
import { MAX_TABS, shapeApp } from "../src/lib/structure";
import { countsOf, playerAxis } from "../src/components/blocks/Players";
import { readPages, type EvalPage } from "./eval-pdf.mts";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");
const MIN_FOUND = 0.9;

// ── The story parts each sample must have ──

interface Sample {
  id: string;
  file: string;
  story: (nodes: ElementNode[]) => Record<string, boolean>;
}

const SAMPLES: Sample[] = [
  {
    id: "brewline",
    file: "brewline-c3-manual.pdf",
    story: (nodes) => ({
      "CodeLookup with the descale status light": of(nodes, "CodeLookup").some((l) => kids(l.props.codes).some((c) => /descal/i.test(text(c)) && /light|lamp|led|amber/i.test(text(c)))),
      // the placeholder's own example ("e.g. E3") must be there: every E-code of pages 15-16
      "CodeLookup with E1-E9": [1, 2, 3, 4, 5, 6, 7, 8, 9].every((i) => of(nodes, "Code").some((c) => new RegExp(`\\bE-?${i}(?!\\d)`).test(String(c.props.code)))),
      "descaling StepWizard": of(nodes, "StepWizard").some((w) => /descal/i.test(text(w))),
      "hardness Calculator with two thresholds": of(nodes, "Calculator").some((c) => /hard/i.test(text(c)) && twoThresholds(c)),
    }),
  },
  {
    id: "northwind",
    file: "northwind-expense-procedure.pdf",
    story: (nodes) => {
      const forms = of(nodes, "FormWizard");
      const fieldsOf = (f: ElementNode) => kids(f.props.fields).filter((x) => x.typeName === "Field");
      const rulesOf = (f: ElementNode) => kids(f.props.rules).filter((x) => x.typeName === "FormRule");
      const tierField = (f: ElementNode) => fieldsOf(f).find((x) => x.props.kind === "select" && /tier/i.test(text(x)));
      // a per-day amount as the user reads it (the caps are daily), not a trip total
      const mealField = (f: ElementNode) =>
        fieldsOf(f).filter((x) => x.props.kind === "number" && /meal|per.?diem|incidental/i.test(String(x.props.label)) && /\bday\b|daily|per.?diem/i.test(String(x.props.label)) && !/\btotal\b/i.test(String(x.props.label)));
      return {
        "FormWizard with a city tier": forms.some((f) => !!tierField(f)),
        "meals per day checked against the city-tier caps": forms.some((f) => {
          const tier = tierField(f);
          const meals = mealField(f).map((x) => vn(x.props.name));
          if (!tier || !meals.length) return false;
          // cap rules that read the tier and the per-day meal amount and compare it with a number
          return rulesOf(f).some((r) => {
            const v = formulaVars(String(r.props.when ?? ""));
            return v.includes(vn(tier.props.name)) && v.some((x) => meals.includes(x)) && />/.test(String(r.props.when));
          });
        }),
        "approval routing": forms.some((f) => rulesOf(f).some((r) => /approv/i.test(`${r.props.message}`))),
      };
    },
  },
  {
    id: "lantern",
    file: "lantern-harbor-rules.pdf",
    story: (nodes) => ({
      "setup by player count": (() => {
        const groups = new Set(of(nodes, "CheckItem").map((c) => String(c.props.group ?? "")).filter((g) => countsOf(g.replace(/\s*players?.*$/i, "")) || /\d\s*players?/i.test(g)));
        if (groups.size >= 2) return true;
        if (of(nodes, "Table").some((t) => /setup|player/i.test(text(t)) && playerAxis((t.props.headers as string[]) ?? [], (t.props.rows as string[][]) ?? []))) return true;
        return of(nodes, "Calculator").some((c) => kids(c.props.inputs).some((x) => x.typeName === "SelectInput" && /player/i.test(`${x.props.name} ${x.props.label}`)));
      })(),
      // p6: coastal offer, market tiles and starting coins for each player count (in the setup groups or a player-count calculator)
      "setup numbers for every player count": lanternNumbers(nodes).length === 0,
      "TurnTracker with maxRounds 6": of(nodes, "TurnTracker").some((t) => t.props.maxRounds === 6),
      RuleLookup: of(nodes, "RuleLookup").length > 0,
    }),
  },
];

const text = (n: unknown) => JSON.stringify(n);

/** The p6 numbers (per player count) the Lantern app doesn't carry. */
function lanternNumbers(nodes: ElementNode[]): string[] {
  const rows: Record<number, [string, RegExp, number][]> = {
    2: [["coastal offer", /coastal|contract|offer/i, 3], ["market tiles", /market|tile/i, 4], ["coins", /coin/i, 6]],
    3: [["coastal offer", /coastal|contract|offer/i, 4], ["market tiles", /market|tile/i, 5], ["coins", /coin/i, 5]],
    4: [["coastal offer", /coastal|contract|offer/i, 5], ["market tiles", /market|tile/i, 6], ["coins", /coin/i, 5]],
    5: [["coastal offer", /coastal|contract|offer/i, 6], ["market tiles", /market|tile/i, 7], ["coins", /coin/i, 4]],
  };
  const has = (re: RegExp, s: string) => re.test(s);
  const num = (n: number | string) => new RegExp(`(^|\\D)${n}(\\D|$)`);
  const out: string[] = [];
  for (const [count, facts] of Object.entries(rows)) {
    const labels = of(nodes, "CheckItem").filter((i) => num(count).test(String(i.props.group ?? ""))).map((i) => String(i.props.label));
    for (const [what, re, n] of facts) {
      const inGroup = labels.some((l) => has(re, l) && num(n).test(l));
      const inCalc = of(nodes, "Calculator").some((c) => re.test(text(c)) && kids(c.props.inputs).some((i) => kids(i.props.options).some((o) => num(count).test(String(o.props.label)) && String(o.props.value) === String(n))));
      if (!inGroup && !inCalc) out.push(`${count}p ${what} ${n}`);
    }
  }
  return out;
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

/** Every choice of the hardness input gives "N brews or M weeks" (the calculator as the app computes it). */
function twoThresholds(c: ElementNode): boolean {
  const inputs = kids(c.props.inputs);
  const base: Record<string, Value | null> = {};
  for (const i of inputs) {
    const opts = kids(i.props.options);
    base[vn(i.props.name)] = i.typeName === "SelectInput" ? ((opts[0]?.props.value as Value) ?? null) : ((i.props.initial as Value) ?? null);
  }
  const hard = inputs.find((i) => i.typeName === "SelectInput" && /hard/i.test(text(i)));
  if (!hard) return false;
  const results = kids(hard.props.options).map((o) => tryEvaluate(String(c.props.formula ?? ""), { ...base, [vn(hard.props.name)]: o.props.value as Value }).value);
  return results.length >= 2 && results.every((r) => typeof r === "string" && /\d+\s*brews?\b.*\bor\b.*\d+\s*weeks?\b/i.test(r));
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
    const unbacked = formulaNumbers(formula).filter((n) => !optionValues.has(n) && !new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(pageText));
    const echo = inputs.length === 1 && formula.trim() === vn(inputs[0].props.name) && opts.length > 1 && opts.every((o) => String(o.props.label).match(/\d+/)?.[0] === String(o.props.value));
    if (unknown.length) out.push(`Calculator "${c.props.title}" reads ${unknown.join(", ")}, which no input defines`);
    if (unbacked.length) out.push(`Calculator "${c.props.title}" uses ${unbacked.join(", ")}, not on its page`);
    if (echo) out.push(`Calculator "${c.props.title}" only repeats the choice`);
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
  badCalculators: string[];
  missing: string[];
}

function check(program: string, s: Sample, pages: EvalPage[]): Check {
  const r = parser.parse(program);
  const nodes: ElementNode[] = [];
  walk(r.root, nodes);
  const docKind = String(r.root?.props.docKind ?? "other");
  const shaped = r.root ? shapeApp(r.root.props.sections, docKind, false) : { tabs: [], skipped: ["no root"] };
  // shapeApp folds tabs past the fifth into "More"; count the tabs before that.
  const tabs = shaped.tabs.reduce((n, t) => n + (t.more?.length ?? 1), 0);
  const matcher = createMatcher(pages);
  const quotes = { total: 0, found: 0, exact: 0, close: 0, notFound: [] as { page: number | null; quote: string }[] };
  for (const n of nodes)
    for (const [pk, qk] of [["page", "quote"], ["fallbackPage", "fallbackQuote"], ["endPage", "endQuote"]]) {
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
  const story = r.root ? s.story(nodes) : {};
  const bad = badCalculators(nodes, pages);
  // every choice of a lookup calculator shows its own row: a quote that is found on its page
  const options = of(nodes, "Calculator").flatMap((c) => kids(c.props.inputs)).flatMap((i) => kids(i.props.options));
  const optionMisses = options.filter((o) => {
    const q = typeof o.props.quote === "string" ? o.props.quote : "";
    const m = q ? matcher.match(typeof o.props.page === "number" ? o.props.page : null, q) : null;
    return !m || (m.status !== "verified" && m.status !== "moved");
  });
  const missing = [
    ...(renders ? [] : [`renders cleanly (${[...errors, ...unresolved.map((u) => `undefined ${u}`), ...shaped.skipped.map((x) => `skipped ${x}`)].slice(0, 4).join("; ")})`]),
    ...(tabs > MAX_TABS ? [`at most ${MAX_TABS} tabs (has ${tabs})`] : []),
    ...(quotes.total && quotes.found / quotes.total >= MIN_FOUND ? [] : [`${MIN_FOUND * 100}% of quotes found (${quotes.found} of ${quotes.total})`]),
    ...Object.entries(story).filter(([, ok]) => !ok).map(([k]) => k),
    ...bad,
    ...(optionMisses.length ? [`every calculator choice has a verified quote (${optionMisses.length} of ${options.length} without: ${optionMisses.slice(0, 4).map((o) => o.props.label).join(", ")})`] : []),
  ];
  return { qualifies: !missing.length, renders, errors, unresolved, skipped: shaped.skipped, tabs, tabTitles: shaped.tabs.flatMap((t) => (t.more ?? [t]).map((x) => x.title)), quotes, story, badCalculators: bad, missing };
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
console.log = (...a: unknown[]) => {
  const l = a.map(String).join(" ");
  const m = l.match(/follow-up (\d+) call/);
  if (m) calls += Number(m[1]);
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
}

async function build(s: Sample, pages: EvalPage[], n: number): Promise<Attempt> {
  calls++;
  const builtAt = new Date().toISOString();
  const t0 = Date.now();
  const res = await POST(
    new Request("http://prebuild.local/api/build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ doc: { name: s.file, pages } }),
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
  if (raw.includes(STREAM_ERROR)) return { sample: s.id, try: n, ok: false, error: raw.slice(raw.indexOf(STREAM_ERROR)).trim(), firstPartMs: firstPart, buildMs, builtAt, program: "", check: null };
  // What the app keeps after a build (build-client.ts), with repeated statements merged.
  const program = mergeRepeats(adoptSections(extractProgram(raw)));
  return { sample: s.id, try: n, ok: true, error: null, firstPartMs: firstPart, buildMs, builtAt, program, check: null };
}

function line(a: Attempt): string {
  if (!a.check) return `FAILED ${a.error}`;
  const q = a.check.quotes;
  return `${a.check.qualifies ? "QUALIFIES" : "misses: " + a.check.missing.join(" | ")} · ${a.check.tabs} tabs · quotes ${q.found}/${q.total} (${q.exact} word for word, ${q.close} close) · ${(a.buildMs / 1000).toFixed(1)} s, first part ${a.firstPartMs} ms`;
}

function args() {
  const a = process.argv.slice(2);
  const get = (k: string) => {
    const i = a.indexOf(`--${k}`);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return { only: get("only")?.split(","), tries: Number(get("tries") ?? "4"), from: get("from"), dry: a.includes("--dry") };
}

async function main() {
  const o = args();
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
    const mine: Attempt[] = [];
    if (previous) {
      previous.attempts
        .filter((x) => x.sample === s.id)
        .forEach((a, i) => {
          const c = a.ok ? check(a.program, s, pages) : null;
          mine.push({ ...a, try: i + 1, check: c });
          console.log(`[prebuild] ${s.id} try ${i + 1} (saved, ${a.log}): ${line({ ...a, check: c })}`);
        });
    } else {
      for (let n = 1; n <= o.tries; n++) {
        const a = await build(s, pages, n);
        if (a.ok) a.check = check(a.program, s, pages);
        mine.push(a);
        console.log(`[prebuild] ${s.id} try ${n}: ${line(a)}`);
        if (a.check?.qualifies) break;
      }
    }
    attempts.push(...mine);
    const done = mine.filter((a) => a.check);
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
      qualifies: c.qualifies,
      missing: c.missing,
      program: pick.program,
    };
    if (o.dry) continue;
    fs.writeFileSync(path.join(outDir, `${s.id}.json`), JSON.stringify(file, null, 1) + "\n");
    console.log(`[prebuild] ${s.id}: wrote public/prebuilt/${s.id}.json from try ${pick.try}${c.qualifies ? "" : ` (best run; misses ${c.missing.join(", ")})`}`);
  }

  if (!previous) {
    const log = path.join(root, "eval/results", `prebuild-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${samples.map((x) => x.id).join("-")}.json`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, JSON.stringify({ date: new Date().toISOString(), model, calls, attempts }, null, 1));
    console.log(`[prebuild] ${calls} model call(s). Attempts in ${path.relative(root, log)}`);
  }
}

await main();
