// Manual Mode eval: builds apps for the sample and robustness documents through the real /api/build
// route handler (same system prompt, same streaming, same edit patching), then scores each program
// headlessly with the OpenUI parser and the app's own quote matcher. No browser.
//
// Run: scripts/eval.sh [--tag name] [--runs 3] [--robust 1] [--edits] [--only brewline,lantern]
//      [--from <results.json> (re-score its programs instead of building; add --edits to edit them)]
//      [--no-hint] [--concurrency 1] [--score program.txt --only <doc>]
// Writes eval/results/<tag>.json (programs and scores; no key, no prompts).

import fs from "node:fs";
import path from "node:path";
import { createParser, mergeStatements, type ElementNode, type LibraryJSONSchema } from "@openuidev/lang-core";
import { POST } from "../src/app/api/build/route";
import spec from "../src/generated/spec.json";
import { createMatcher, type Matcher } from "../src/lib/verify";
import { formulaNumbers, formulaVars } from "../src/lib/expr";
import { adoptSections, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "../src/lib/program-text";
import { readPages, type EvalPage } from "./eval-pdf.mts";
import { echoes, isCapLabel } from "../src/app/api/build/structure";
import { isHeaderQuote, isQuestionQuote } from "../src/app/api/build/quotes";
import { contentWords, stem } from "../src/lib/verify";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");

// ── Documents and what a good app for each must contain ──

interface DocCase {
  id: string;
  file: string;
  robust: boolean;
  kind: string[];
  /** named checks of the component mix; all must pass */
  mix: (a: Analysis) => Record<string, boolean>;
  /** facts of the document the app must carry (round 3): name -> present */
  coverage?: (a: Analysis) => Record<string, boolean>;
  /** what the user typed in "Say what you need first" (the judge's W-4 run) */
  request?: string;
  edits: EditCase[];
}

interface EditCase {
  request: string;
  /** a tab is a valid target when its headline (tab title + its components' types and titles) matches */
  target: RegExp;
}

const DOCS: DocCase[] = [
  {
    id: "brewline",
    file: "samples/brewline-c3-manual.pdf",
    robust: false,
    kind: ["manual"],
    mix: (a) => ({
      CodeLookup: a.has("CodeLookup"),
      StepWizard: a.has("StepWizard"),
      // the descale interval per water hardness (the table on the descaling page), not just the hardness test
      // the sample card's story: the descale light is blinking, so status lights must be lookup entries
      "Code(status light)": a.nodes.some((n) => n.typeName === "Code" && /light/i.test(String(n.props.code))),
      "Calculator(hardness -> interval)": a.nodes.some((n) => n.typeName === "Calculator" && /hard/i.test(text(n)) && /brew|week|interval|descal/i.test(text(n))),
    }),
    coverage: brewlineCoverage,
    edits: [
      { request: "add a reminder for the next descale", target: /descal/i },
      { request: "make the error code actions shorter", target: /CodeLookup/ },
      { request: "in troubleshooting, add what to do if the espresso tastes sour", target: /TroubleshootTree/ },
    ],
  },
  {
    id: "northwind",
    file: "samples/northwind-expense-procedure.pdf",
    robust: false,
    kind: ["procedure"],
    mix: (a) => ({
      FormWizard: a.has("FormWizard"),
      "FormRule(approval)": a.nodes.some((n) => n.typeName === "FormRule" && /approv/i.test(text(n))),
      // a limit that depends on the city tier, checked inside the form: a FormRule like tier == "Tier 2" && amount > 240
      "FormRule(tier limit)": tierRules(a).length > 0,
      // the per-diem caps by tier, checked against a per-day amount the user enters
      "FormRule(meals by tier)": tierRules(a).some((r) => /meal|per diem|per-diem|daily/i.test(text(r))),
    }),
    coverage: northwindCoverage,
    edits: [
      { request: "add a mileage line for my own car", target: /FormWizard/ },
      { request: "warn me when a hotel night is over the lodging cap", target: /FormWizard/ },
      { request: "add a question about tips and gratuities to the FAQ", target: /RuleLookup/ },
    ],
  },
  {
    id: "lantern",
    file: "samples/lantern-harbor-rules.pdf",
    robust: false,
    kind: ["rulebook"],
    mix: (a) => ({
      // pick your player count: Checklist items grouped by player count, or a Calculator whose input is the player count
      "player-count setup (grouped Checklist or Calculator)": playerGroups(a) > 0 || playerCalcs(a) > 0,
      TurnTracker: a.has("TurnTracker"),
      RuleLookup: a.has("RuleLookup"),
    }),
    coverage: lanternCoverage,
    edits: [
      { request: "make it for 3 players", target: /Checklist|TurnTracker/ },
      { request: "add the rule about what happens when a supply runs out", target: /RuleLookup/ },
      { request: "make the phase descriptions in the turn tracker shorter", target: /TurnTracker/ },
    ],
  },
  {
    id: "irs-w4",
    file: "eval/docs/irs-fw4.pdf",
    robust: true,
    kind: ["procedure", "manual"],
    mix: (a) => ({ "an interactive tool": INTERACTIVE.some((t) => a.has(t)), "FormWizard or Calculator": a.has("FormWizard") || a.has("Calculator") }),
    // the judge's run (round 3): this request made the build fail after 102 s
    request: "second job, married filing jointly",
    edits: [],
  },
  {
    id: "lulzbot-sidekick",
    file: "eval/docs/lulzbot-sidekick-user-guide.pdf",
    robust: true,
    kind: ["manual"],
    mix: (a) => ({ DocSearch: a.has("DocSearch"), "StepWizard or TroubleshootTree": a.has("StepWizard") || a.has("TroubleshootTree") }),
    edits: [],
  },
  {
    id: "story",
    file: "eval/docs/gift-of-the-magi.txt",
    robust: true,
    kind: ["other"],
    mix: (a) => ({ DocReader: a.has("DocReader"), "no tools forced": !INTERACTIVE.some((t) => a.has(t)) }),
    edits: [],
  },
];

// ── Coverage (round 3): the facts the judge looked for, from the sample PDFs ──

const kidsOf = (v: unknown): ElementNode[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object" && (x as ElementNode).type === "element") as ElementNode[]) : []);
const strOf = (n: ElementNode, k: string) => String(n.props[k] ?? "");

function brewlineCoverage(a: Analysis): Record<string, boolean> {
  const codes = a.nodes.filter((n) => n.typeName === "Code").map((n) => `${strOf(n, "code")} ${strOf(n, "meaning")}`);
  const out: Record<string, boolean> = {};
  for (let i = 1; i <= 9; i++) out[`code E${i}`] = codes.some((c) => new RegExp(`\\bE-?${i}(?!\\d)`).test(c));
  const lights: [string, RegExp][] = [
    ["Power pulsing white", /power.*puls/i],
    ["Power solid white", /power.*solid/i],
    ["Single or Double pulsing", /(single|double).*puls/i],
    ["Steam solid green", /steam.*(solid|green)/i],
    ["Steam pulsing amber", /steam.*(puls|amber)/i],
    ["Descale light blinking amber", /descal/i],
    ["Power flashing red", /power.*(flash|red)/i],
    ["All lights off", /\boff\b/i],
  ];
  for (const [k, re] of lights) out[`light ${k}`] = codes.some((c) => re.test(c));
  // p17: symptom -> causes listed
  const symptoms: [string, RegExp, number][] = [
    ["No water flow", /no water|water flow/i, 3],
    ["Weak or slow coffee", /weak or slow|slow coffee|weak.*coffee/i, 3],
    ["Fast, pale coffee", /fast|pale/i, 3],
    ["Leaks around portafilter", /leak.*portafilter|portafilter.*leak/i, 3],
    ["Water beneath machine", /beneath|under the machine|below/i, 3],
    ["Noisy pump", /nois/i, 3],
    ["Steam weak or wet", /steam.*(weak|wet)/i, 3],
    ["Milk large bubbles", /milk|bubble/i, 3],
    ["Coffee not hot enough", /not hot|hot enough/i, 3],
    ["Descale light remains on", /descale light|light remains/i, 2],
  ];
  const problems = a.nodes.filter((n) => n.typeName === "Problem");
  for (const [k, re, causes] of symptoms) {
    const p = problems.find((x) => re.test(strOf(x, "symptom")));
    out[`symptom ${k}`] = !!p;
    const n = p ? kidsOf(p.props.causes).length : 0;
    for (let i = 1; i <= causes; i++) out[`cause ${i}/${causes} of ${k}`] = n >= i;
  }
  return out;
}

function lanternCoverage(a: Analysis): Record<string, boolean> {
  // p6 "Setup by player count": coastal offer, market tiles, starting coins, special setup per count
  const rows: Record<number, { coastal: number; market: number; coins: number; special: RegExp }> = {
    2: { coastal: 3, market: 4, coins: 6, special: /ember/i },
    3: { coastal: 4, market: 5, coins: 5, special: /bell/i },
    4: { coastal: 5, market: 6, coins: 5, special: /all six|no closed|no .*seal/i },
    5: { coastal: 6, market: 7, coins: 4, special: /4 goods|four goods/i },
  };
  const items = a.nodes.filter((n) => n.typeName === "CheckItem");
  const calcs = a.nodes.filter((n) => n.typeName === "Calculator");
  const out: Record<string, boolean> = {};
  for (const [count, r] of Object.entries(rows)) {
    const group = items.filter((i) => new RegExp(`(^|\\D)${count}(\\D|$)`).test(strOf(i, "group"))).map((i) => strOf(i, "label")).join("\n");
    const has = (re: RegExp, n: number) =>
      group.split("\n").some((l) => re.test(l) && new RegExp(`(^|\\D)${n}(\\D|$)`).test(l)) ||
      // or a calculator by player count whose option for this count gives the number
      calcs.some((c) => re.test(text(c)) && kidsOf(c.props.inputs).some((i) => kidsOf(i.props.options).some((o) => new RegExp(`(^|\\D)${count}(\\D|$)`).test(strOf(o, "label")) && String(o.props.value).includes(String(n)))));
    out[`${count}p coastal offer ${r.coastal}`] = has(/coastal|contract|offer/i, r.coastal);
    out[`${count}p market tiles ${r.market}`] = has(/market|tile/i, r.market);
    out[`${count}p coins ${r.coins}`] = has(/coin/i, r.coins);
    out[`${count}p special setup`] = r.special.test(group);
  }
  return out;
}

function northwindCoverage(a: Analysis): Record<string, boolean> {
  const rules = a.nodes.filter((n) => n.typeName === "FormRule").map((n) => ({ when: strOf(n, "when"), all: `${strOf(n, "when")} ${strOf(n, "message")}` }));
  // the number is the rule's own threshold (in its condition), the words may be in its message
  const rule = (num: number, re?: RegExp) => rules.some((r) => new RegExp(`(^|[^\\d.])${num}(?![\\d])`).test(r.when) && (!re || re.test(r.all)));
  const out: Record<string, boolean> = {};
  [["Tier 1", 83], ["Tier 2", 100], ["Tier 3", 124]].forEach(([t, n]) => (out[`meals cap ${t} $${n}`] = rule(n as number, new RegExp(String(t), "i"))));
  [["Tier 1", 180], ["Tier 2", 240], ["Tier 3", 325]].forEach(([t, n]) => (out[`lodging cap ${t} $${n}`] = rule(n as number, new RegExp(String(t), "i"))));
  out["approval above $500"] = rule(500, /approv|director|manager/i);
  out["approval above $2,500"] = rule(2500, /approv|VP|vice/i);
  out["deadline 30 days"] = rule(30);
  return out;
}

// ── Guard violations (round 3): the wrong tool for the content, quotes that verify nothing ──

function guardViolations(a: Analysis, docKind: string | null, tabs: ElementNode[], excerpt: boolean): string[] {
  const out: string[] = [];
  for (const n of a.nodes) {
    if (n.typeName === "TurnTracker" && docKind !== "rulebook") out.push(`TurnTracker in a ${docKind} document`);
    if (n.typeName === "Checklist") {
      const labels = kidsOf(n.props.items).map((i) => strOf(i, "label"));
      if (labels.length >= 2 && labels.filter(isCapLabel).length >= Math.max(2, Math.ceil(labels.length * 0.67))) out.push(`Checklist of caps "${n.props.title}"`);
      const groups = new Map<string, number>();
      for (const i of kidsOf(n.props.items)) if (i.props.group) groups.set(strOf(i, "group"), (groups.get(strOf(i, "group")) ?? 0) + 1);
      for (const [g] of groups) if (/[.!]\s*$/.test(g) || g.split(/\s+/).length > 5) out.push(`CheckItem group used as a note "${g.slice(0, 40)}"`);
    }
    if (n.typeName === "Rule") {
      if (echoes(strOf(n, "answer"), strOf(n, "question"))) out.push(`Rule answer repeats its question "${strOf(n, "question").slice(0, 40)}"`);
      if (isQuestionQuote(strOf(n, "quote"), strOf(n, "question"))) out.push(`Rule quotes the question "${strOf(n, "quote").slice(0, 40)}"`);
    }
    if (["FormRule", "Code", "Rule", "CheckItem", "Step", "Cause", "Calculator", "Phase"].includes(n.typeName) && isHeaderQuote(strOf(n, "quote"))) out.push(`${n.typeName} quotes a header row "${strOf(n, "quote").slice(0, 40)}"`);
    if (n.typeName === "StepWizard") {
      // a step whose text says what a neighbouring step's quote says, more than its own (the step's
      // text and quote shifted by one, as in the judge's descale wizard)
      const steps = kidsOf(n.props.steps).filter((x) => x.typeName === "Step");
      const stems = (t: string) => new Set(contentWords(t).map(stem));
      const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
      steps.forEach((st, i) => {
        const said = stems(`${strOf(st, "title")} ${strOf(st, "detail")}`);
        const own = shared(said, stems(strOf(st, "quote")));
        const near = Math.max(...[steps[i - 1], steps[i + 1]].filter(Boolean).map((x) => shared(said, stems(strOf(x, "quote")))), 0);
        if (near > own) out.push(`Step text matches a neighbour's quote better than its own "${strOf(st, "title").slice(0, 40)}"`);
      });
    }
  }
  for (const t of tabs) {
    if (!/\b(set ?up|prepar|before)/i.test(strOf(t, "title"))) continue;
    for (const c of kidsOf(t.props.children)) if (c.typeName === "Calculator" && /\b(scor\w*|renown|victory|points?)\b/i.test(`${c.props.title} ${c.props.resultLabel}`) && !/\bstart/i.test(strOf(c, "title"))) out.push(`scoring Calculator "${c.props.title}" in "${t.props.title}"`);
  }
  if (excerpt) {
    const ds = a.nodes.find((n) => n.typeName === "DocSearch");
    if (!ds) out.push("long document without a search");
    else if ((ds.props.query as { k?: string } | undefined)?.k !== "StateRef" || (ds.props.results as { obj?: { refType?: string } } | undefined)?.obj?.refType !== "query") out.push("search not wired to search_doc");
  }
  return out;
}

/** Nodes inside FormWizards. */
function formOf(a: Analysis): ElementNode[] {
  const out: ElementNode[] = [];
  for (const n of a.nodes) if (n.typeName === "FormWizard") walk([n.props.fields, n.props.rules], out);
  return out;
}
/** FormRules like tier == "Tier 2" && lodging > 240 whose names are all fields of their form (so the app can compute them). */
function tierRules(a: Analysis): ElementNode[] {
  const out: ElementNode[] = [];
  for (const f of a.nodes.filter((x) => x.typeName === "FormWizard")) {
    const fields: ElementNode[] = [];
    walk(f.props.fields, fields);
    const names = new Set(fields.filter((x) => x.typeName === "Field").map((x) => String(x.props.name)));
    const rules: ElementNode[] = [];
    walk(f.props.rules, rules);
    for (const r of rules) {
      const w = String(r.props.when ?? "");
      if (r.typeName === "FormRule" && /==\s*["']/.test(w) && />/.test(w) && /tier/i.test(text(r)) && formulaVars(w).every((v) => names.has(v))) out.push(r);
    }
  }
  return out;
}
const playerGroups = (a: Analysis) => new Set(a.nodes.filter((n) => n.typeName === "CheckItem" && /player|^\s*\d/i.test(String(n.props.group ?? ""))).map((n) => String(n.props.group))).size;
function playerCalcs(a: Analysis): number {
  return a.nodes.filter((n) => {
    if (n.typeName !== "Calculator") return false;
    const sub: ElementNode[] = [];
    walk(n.props.inputs, sub);
    return sub.some((x) => x.typeName === "SelectInput" && /player/i.test(`${x.props.name} ${x.props.label}`));
  }).length;
}

const INTERACTIVE = ["TroubleshootTree", "StepWizard", "Checklist", "CodeLookup", "RuleLookup", "Calculator", "FormWizard", "TurnTracker"];
/** Components that are list items: each should be its own statement so the app fills in while streaming. */
const ITEMS = new Set(["Problem", "Cause", "Step", "CheckItem", "Code", "Rule", "Option", "NumberInput", "SelectInput", "Field", "FormRule", "Phase"]);
const STATEFUL = ["Checklist", "StepWizard", "Calculator", "FormWizard", "TurnTracker", "TroubleshootTree"];

// ── Program analysis ──

interface Cite {
  type: string;
  page: number | null;
  quote: string;
  words: number;
  status: string;
}

interface Analysis {
  nodes: ElementNode[];
  has: (t: string) => boolean;
}

const text = (n: unknown) => JSON.stringify(n);

function walk(v: unknown, out: ElementNode[]) {
  if (Array.isArray(v)) for (const x of v) walk(x, out);
  else if (v && typeof v === "object") {
    const n = v as ElementNode;
    if (n.type === "element") {
      out.push(n);
      for (const p of Object.values(n.props ?? {})) walk(p, out);
    }
  }
}

/** The tabs: root's sections that really are Sections (anything else in that list is dropped by the app). */
function sectionsOf(root: ElementNode | null): ElementNode[] {
  return tabsOf(root).filter((x) => x.typeName === "Section");
}

function tabsOf(root: ElementNode | null): ElementNode[] {
  const s = (root?.props as { sections?: unknown[] } | undefined)?.sections;
  return Array.isArray(s) ? (s.filter((x) => x && typeof x === "object" && (x as ElementNode).type === "element") as ElementNode[]) : [];
}

function citesOf(nodes: ElementNode[], matcher: Matcher): Cite[] {
  const out: Cite[] = [];
  const pairs: [string, string][] = [["page", "quote"], ["fallbackPage", "fallbackQuote"], ["endPage", "endQuote"]];
  for (const n of nodes) {
    for (const [pk, qk] of pairs) {
      const q = n.props[qk];
      if (typeof q !== "string" || !q.trim()) continue;
      const page = typeof n.props[pk] === "number" ? (n.props[pk] as number) : null;
      out.push({ type: n.typeName, page, quote: q, words: q.trim().split(/\s+/).length, status: matcher.match(page, q).status });
    }
  }
  return out;
}

/** Inline item components (written inside another statement instead of as their own statement). */
function inlineItems(program: string): { inline: number; own: number; biggest: number } {
  let inline = 0;
  let own = 0;
  let biggest = 0;
  for (const st of splitStatements(program)) {
    biggest = Math.max(biggest, st.length);
    const body = st.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    const calls = [...body.matchAll(/\b([A-Z]\w*)\(/g)].map((m) => m[1]);
    if (calls[0] && ITEMS.has(calls[0])) own++;
    inline += calls.slice(1).filter((c) => ITEMS.has(c)).length;
  }
  return { inline, own, biggest };
}

const numOnPage = (n: number, pageText: string) =>
  new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(pageText.replace(/,(?=\d{3})/g, ""));

/** Calculator constants and Field limits that are not on the page their quote was found on. */
function unbackedNumbers(nodes: ElementNode[], pages: EvalPage[], matcher: Matcher): string[] {
  const out: string[] = [];
  const pageOf = (p: unknown, q: unknown) => {
    const m = matcher.match(typeof p === "number" ? p : null, typeof q === "string" ? q : "");
    if (m.status === "not-found" || m.status === "missing") return "";
    return pages.find((pg) => pg.n === (m.page ?? m.cited))?.text ?? "";
  };
  for (const n of nodes) {
    if (n.typeName === "Calculator") {
      const opts = new Set<number>();
      const sub: ElementNode[] = [];
      walk(n.props.inputs, sub);
      for (const o of sub) if (o.typeName === "Option" && typeof o.props.value === "number") opts.add(o.props.value);
      const pt = pageOf(n.props.page, n.props.quote);
      for (const c of formulaNumbers(String(n.props.formula ?? ""))) if (!opts.has(c) && !numOnPage(c, pt)) out.push(`Calculator "${n.props.title}": ${c}`);
    }
    if (n.typeName === "Field" && n.props.kind === "number" && typeof n.props.max === "number") {
      if (!numOnPage(n.props.max, pageOf(n.props.page, n.props.quote))) out.push(`Field "${n.props.label}" max ${n.props.max}`);
    }
  }
  return out;
}

/** The prompt asks for a FormRule threshold or Field max to be in that item's quote. */
function numbersNotInQuote(nodes: ElementNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    const q = String(n.props.quote ?? "");
    const nums = n.typeName === "FormRule" ? formulaNumbers(String(n.props.when ?? "")).filter((x) => x !== 0) : n.typeName === "Field" && typeof n.props.max === "number" ? [n.props.max] : [];
    for (const x of nums) if (!numOnPage(x, q)) out.push(`${n.typeName} ${n.typeName === "FormRule" ? n.props.when : n.props.label}: ${x}`);
  }
  return out;
}

const FUNCS = new Set(["min", "max", "round", "ceil", "floor", "abs"]);

/** Calculator formulas / FormRule conditions that read names the tool doesn't have or call unknown functions. */
function badFormulas(nodes: ElementNode[]): string[] {
  const out: string[] = [];
  const check = (what: string, src: string, names: Set<string>) => {
    const unknown = formulaVars(src).filter((v) => !names.has(v.replace(/^\$/, "")) && !["true", "false", "null"].includes(v));
    const fns = [...src.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "").matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]).filter((f) => !FUNCS.has(f));
    if (unknown.length || fns.length) out.push(`${what}: ${src} (${[...unknown, ...fns.map((f) => f + "()")].join(", ")})`);
  };
  const vn = (v: unknown) => String(v ?? "").replace(/[^\w]/g, "_");
  for (const n of nodes) {
    if (n.typeName === "Calculator") {
      const sub: ElementNode[] = [];
      walk(n.props.inputs, sub);
      check(`Calculator "${n.props.title}"`, String(n.props.formula ?? ""), new Set(sub.filter((x) => x.typeName !== "Option").map((x) => vn(x.props.name))));
    }
    if (n.typeName === "FormWizard") {
      const fields: ElementNode[] = [];
      walk(n.props.fields, fields);
      const names = new Set(fields.filter((x) => x.typeName === "Field").map((x) => vn(x.props.name)));
      const rules: ElementNode[] = [];
      walk(n.props.rules, rules);
      for (const r of rules) if (r.typeName === "FormRule") check(`FormRule "${r.props.message}"`, String(r.props.when ?? ""), names);
    }
  }
  return out;
}

/** Leftovers of the prompt's examples: <angle placeholders> or the example's own instructions. */
function leaks(program: string): string[] {
  const strings = [...program.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  return strings.filter((s) => /<[^<>]{2,60}>/.test(s) || /words copied from|from the document>|placeholder/i.test(s)).slice(0, 10);
}

interface Score {
  parseOk: boolean;
  renders: boolean;
  wouldRetry: boolean;
  errors: string[];
  unresolved: string[];
  docKind: string | null;
  kindOk: boolean;
  sections: number;
  nonSectionTabs: number;
  sectionTitles: string[];
  components: Record<string, number>;
  mix: Record<string, boolean>;
  mixOk: boolean;
  cites: number;
  citesFound: number;
  citesExactPage: number;
  notFound: { type: string; page: number | null; quote: string }[];
  quotesOver25Words: number;
  quoteWordsMean: number | null;
  /** quotes under 5 words (usually a heading: found, but it backs nothing) */
  quotesUnder5Words: number;
  /** FormRule thresholds and Field caps whose number is not in the item's own quote */
  numbersNotInQuote: string[];
  plainFieldCites: string[];
  unbacked: string[];
  badFormulas: string[];
  statements: number;
  /** names defined more than once (the later statement silently replaces the earlier one) */
  duplicateNames: string[];
  itemsOwn: number;
  itemsInline: number;
  biggestStatement: number;
  leaks: string[];
  /** round 3: facts the app carries / facts the document has (null when the doc has no fact list) */
  coverage: { found: number; total: number; missing: string[] } | null;
  /** round 3: wrong tool for the content, quotes that verify nothing */
  guardViolations: string[];
  /** round 3: Options of lookup Calculators, how many carry their own row's quote, and how many of those are found */
  optionQuotes: { options: number; quoted: number; found: number };
}

const EXCERPT_CHARS = 60_000;

function score(program: string, c: DocCase, pages: EvalPage[], resent: string[] = []): Score {
  const matcher = createMatcher(pages);
  const r = parser.parse(program);
  const nodes: ElementNode[] = [];
  walk(r.root, nodes);
  const a: Analysis = { nodes, has: (t) => nodes.some((n) => n.typeName === t) };
  const secs = sectionsOf(r.root);
  const components: Record<string, number> = {};
  for (const n of nodes) components[n.typeName] = (components[n.typeName] ?? 0) + 1;
  const cites = citesOf(nodes, matcher);
  const docKind = typeof r.root?.props.docKind === "string" ? (r.root.props.docKind as string) : null;
  const mix = r.root ? c.mix(a) : {};
  const g = inlineItems(program);
  const unresolved = r.meta.unresolved;
  const errors = r.meta.errors.map((e) => e.message);
  const parseOk = !!r.root && secs.length > 0;
  return {
    parseOk,
    renders: parseOk && !errors.length && !unresolved.length,
    wouldRetry: !parseOk || unresolved.length >= 3 || errors.length >= 3,
    errors: errors.slice(0, 6),
    unresolved: unresolved.slice(0, 10),
    docKind,
    kindOk: !!docKind && c.kind.includes(docKind),
    sections: secs.length,
    nonSectionTabs: tabsOf(r.root).length - secs.length,
    sectionTitles: secs.map((s) => String(s.props.title ?? "")),
    components,
    mix,
    mixOk: !!r.root && Object.values(mix).every(Boolean),
    cites: cites.length,
    citesFound: cites.filter((x) => x.status === "verified" || x.status === "moved").length,
    citesExactPage: cites.filter((x) => x.status === "verified").length,
    notFound: cites.filter((x) => x.status === "not-found" || x.status === "missing").map(({ type, page, quote }) => ({ type, page, quote })),
    quotesOver25Words: cites.filter((x) => x.words > 25).length,
    quoteWordsMean: mean(cites.map((x) => x.words)),
    quotesUnder5Words: cites.filter((x) => x.words < 5).length,
    numbersNotInQuote: numbersNotInQuote(nodes),
    plainFieldCites: nodes
      .filter((n) => n.typeName === "Field" && typeof n.props.quote === "string" && n.props.quote && (["text", "date"].includes(String(n.props.kind)) || (n.props.kind === "number" && typeof n.props.max !== "number")))
      .map((n) => String(n.props.label)),
    unbacked: unbackedNumbers(nodes, pages, matcher),
    badFormulas: badFormulas(nodes),
    statements: r.meta.statementCount,
    // a parent the route sent again with an adopted item is not a model duplicate
    duplicateNames: [...new Set(statementNames(program).filter((n, i, all) => all.indexOf(n) !== i && !resent.includes(n)))],
    itemsOwn: g.own,
    itemsInline: g.inline,
    biggestStatement: g.biggest,
    leaks: leaks(program),
    coverage: c.coverage && r.root ? (() => {
      const f = c.coverage!(a);
      const miss = Object.entries(f).filter(([, ok]) => !ok).map(([k]) => k);
      return { found: Object.keys(f).length - miss.length, total: Object.keys(f).length, missing: miss };
    })() : null,
    optionQuotes: (() => {
      const opts = nodes.filter((n) => n.typeName === "Calculator").flatMap((c) => kidsOf(c.props.inputs)).flatMap((i) => kidsOf(i.props.options));
      const quoted = opts.filter((o) => typeof o.props.quote === "string" && String(o.props.quote).trim());
      const found = quoted.filter((o) => ["verified", "moved"].includes(matcher.match(typeof o.props.page === "number" ? o.props.page : null, String(o.props.quote)).status));
      return { options: opts.length, quoted: quoted.length, found: found.length };
    })(),
    guardViolations: r.root ? guardViolations(a, docKind, secs, pages.reduce((n, p) => n + p.text.length, 0) > EXCERPT_CHARS) : [],
  };
}

// ── Calling the route ──

let calls = 0;
// The route logs what tidy.ts changed; the eval reads it to report what the model wrote before the fix.
const routeLog: string[] = [];
const log = console.log;
console.log = (...a: unknown[]) => {
  routeLog.push(a.map(String).join(" "));
  log(...a);
};
const tidied = (from: number) => routeLog.slice(from).reduce((n, l) => n + Number(l.match(/dropped (\d+) citation/)?.[1] ?? 0), 0);
const planOf = (from: number) => routeLog.slice(from).find((l) => / plan: /.test(l))?.replace(/^.* plan: /, "").split(" / ") ?? [];
const logCount = (from: number, re: RegExp) => routeLog.slice(from).reduce((n, l) => n + Number(l.match(re)?.[1] ?? 0), 0);
const adopted = (from: number) => routeLog.slice(from).reduce((n, l) => n + Number(l.match(/adopted (\d+) unlisted/)?.[1] ?? 0), 0);

interface Call {
  raw: string;
  ok: boolean;
  status: number;
  error: string | null;
  firstTokenMs: number | null;
  firstStatementMs: number | null;
  totalMs: number;
  /** citations tidy.ts removed from plain fields */
  tidied: number;
  /** new edit items tidy.ts had to add to their parent list */
  adopted: number;
  /** the model's # plan lines (new apps), as the route logged them */
  plan: string[];
  /** Field caps with no citation that tidy.ts dropped */
  uncitedMax: number;
  /** list references to a same-named statement of another kind that the route renamed */
  renamed: number;
  /** lookup Calculator inputs renamed to the formula's name */
  rewired: number;
  /** parents the route sent again (an unlisted item added, or never-written names removed) */
  resent: string[];
  /** names listed but never written, removed from their lists by the route */
  dangling: number;
  /** tab-structure repairs (duplicate tools, extra tabs, broken parts), see structure.ts */
  structureFixes: number;
  /** edits: existing tools or titles put back */
  keptBack: number;
  /** round 3: follow-up calls the route made (coverage gaps, never-written names) */
  followUps: number;
  /** round 3: statements the follow-up added */
  followUpAdded: number;
  /** round 3: quotes repaired by the route (header rows, FAQ questions) */
  quotesRepaired: number;
  /** round 3: component guard fixes by the route */
  guardFixes: number;
  /** round 3: the reply was stopped early (runaway, length, timeout) and finished from what was there */
  stoppedEarly: string | null;
}

async function callBuild(name: string, pages: EvalPage[], current?: string, request?: string): Promise<Call> {
  const r = await callBuildRaw(name, pages, current, request);
  calls += r.followUps;
  return r;
}

async function callBuildRaw(name: string, pages: EvalPage[], current?: string, request?: string): Promise<Call> {
  calls++;
  const logFrom = routeLog.length;
  const t0 = Date.now();
  const res = await POST(
    new Request("http://eval.local/api/build", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ doc: { name, pages }, current, request }),
    }),
  );
  if (!res.ok || !res.body) return { raw: "", ok: false, status: res.status, error: (await res.text()).slice(0, 200), firstTokenMs: null, firstStatementMs: null, totalMs: Date.now() - t0, tidied: 0, adopted: 0, plan: [], uncitedMax: 0, renamed: 0, rewired: 0, resent: [], dangling: 0, structureFixes: 0, keptBack: 0, followUps: 0, followUpAdded: 0, quotesRepaired: 0, guardFixes: 0, stoppedEarly: null };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let raw = "";
  let firstToken: number | null = null;
  let firstStmt: number | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += dec.decode(value, { stream: true });
    if (firstToken == null && raw.trim()) firstToken = Date.now() - t0;
    if (firstStmt == null && (current ? raw.includes("\n") : completeStatements(extractProgram(raw)).trim())) firstStmt = Date.now() - t0;
  }
  const error = raw.includes(STREAM_ERROR) ? raw.slice(raw.indexOf(STREAM_ERROR)).trim() : null;
  return { raw: error ? raw.slice(0, raw.indexOf(STREAM_ERROR)) : raw, ok: !error, status: res.status, error, firstTokenMs: firstToken, firstStatementMs: firstStmt, totalMs: Date.now() - t0, tidied: tidied(logFrom), adopted: adopted(logFrom), plan: planOf(logFrom), uncitedMax: logCount(logFrom, /dropped (\d+) uncited Field max/), renamed: logCount(logFrom, /renamed (\d+) reused name/), rewired: logCount(logFrom, /rewired (\d+) lookup input/), resent: routeLog.slice(logFrom).flatMap((l) => [...l.matchAll(/(?:unlisted new item\(s\): .*? into|from lists: .*? in|\), resent) ([\w]+(?:, [\w]+)*)/g)].flatMap((m) => m[1].split(/,\s*/))), dangling: logCount(logFrom, /dropped (\d+) never-written/), structureFixes: logCount(logFrom, /structure: (\d+) fix/), keptBack: logCount(logFrom, /kept (\d+) existing part/), followUps: logCount(logFrom, /follow-up (\d+) call/), followUpAdded: logCount(logFrom, /follow-up \d+ call for \d+ gap\(s\): \+(\d+)/), quotesRepaired: logCount(logFrom, /repaired (\d+) quote/), guardFixes: logCount(logFrom, /guards: (\d+) fix/), stoppedEarly: routeLog.slice(logFrom).find((l) => /stopped early/.test(l))?.match(/stopped early \(([^)]*)\)/)?.[1] ?? null };
}

// ── Edits ──

interface EditScore {
  request: string;
  ok: boolean;
  renders: boolean;
  changed: string[];
  touchedSections: string[];
  targetSections: string[];
  rootChanged: boolean;
  inTarget: boolean;
  stateKept: boolean;
  lostState: string[];
  orphaned: string[];
  pass: boolean;
  firstStatementMs: number | null;
  totalMs: number;
  adopted: number;
  /** existing tools or titles the edit dropped and the route put back */
  keptBack: number;
  patch: string;
}

/** For each top-level section: the statement names in its subtree. */
function sectionMembers(program: string): { title: string; id: string; members: Set<string>; text: string }[] {
  const r = parser.parse(program);
  return sectionsOf(r.root).map((s) => {
    const nodes: ElementNode[] = [];
    walk(s, nodes);
    const members = new Set(nodes.map((n) => n.statementId).filter((x): x is string => !!x));
    const children = Array.isArray(s.props.children) ? (s.props.children as ElementNode[]).filter((c) => c && c.type === "element") : [];
    const headline = [s.props.title, ...children.map((c) => `${c.typeName} ${c.props.title ?? ""}`)].join(" | ");
    return { title: String(s.props.title ?? ""), id: s.statementId ?? "", members, headline };
  });
}

function statefulTitles(program: string): Map<string, string> {
  const nodes: ElementNode[] = [];
  walk(parser.parse(program).root, nodes);
  const m = new Map<string, string>();
  for (const n of nodes) if (STATEFUL.includes(n.typeName) && n.statementId) m.set(n.statementId, `${n.typeName}:${n.props.title}`);
  return m;
}

async function runEdit(c: DocCase, e: EditCase, base: string, pages: EvalPage[], hint: boolean): Promise<EditScore> {
  // Like the app: the request carries the tab the user is looking at. A fresh app opens on its first tab.
  const first = sectionMembers(base)[0]?.title;
  const call = await callBuild(path.basename(c.file), pages, base, hint && first ? `${e.request} (The user is looking at the "${first}" tab.)` : e.request);
  return scoreEdit(e, base, extractProgram(call.raw), call);
}

function scoreEdit(e: EditCase, base: string, patch: string, call: Pick<Call, "ok" | "firstStatementMs" | "totalMs"> & { adopted?: number; keptBack?: number }): EditScore {
  const merged = adoptSections(patch.trim() ? mergeStatements(base, patch) : base);
  const r = parser.parse(merged);
  const b = parser.parse(base);
  // The edit must not break anything that worked: no more dropped components or missing names than before.
  const renders = !!r.root && sectionsOf(r.root).length > 0 && r.meta.errors.length + r.meta.unresolved.length <= b.meta.errors.length + b.meta.unresolved.length;
  const changed = statementNames(patch);
  const after = sectionMembers(merged);
  const before = sectionMembers(base);
  const targets = before.filter((s) => e.target.test(s.headline)).map((s) => s.title);
  const touched = new Set<string>();
  for (const name of changed) {
    if (name === "root") continue;
    for (const s of after) if (s.members.has(name)) touched.add(s.title);
    if (!after.some((s) => s.members.has(name)) && !name.startsWith("$")) touched.add(`(unreachable ${name})`);
  }
  const rootChanged = changed.includes("root");
  // A new tab is fine only when no existing tab fits the request.
  const inTarget = touched.size > 0 && [...touched].every((t) => targets.includes(t)) && (!rootChanged || targets.length === 0);
  const beforeState = statefulTitles(base);
  const afterState = statefulTitles(merged);
  const lost = [...beforeState].filter(([id, v]) => afterState.get(id) !== v).map(([id, v]) => `${id} ${v}`);
  const vars = new Set(Object.keys(r.stateDeclarations));
  for (const v of Object.keys(b.stateDeclarations)) if (!vars.has(v)) lost.push(v);
  const stateKept = lost.length === 0;
  const orphaned = r.meta.orphaned.filter((x) => !b.meta.orphaned.includes(x));
  return {
    request: e.request,
    ok: call.ok,
    renders,
    changed,
    touchedSections: [...touched],
    targetSections: targets,
    rootChanged,
    inTarget,
    stateKept,
    lostState: lost,
    orphaned,
    pass: call.ok && renders && inTarget && stateKept,
    firstStatementMs: call.firstStatementMs,
    totalMs: call.totalMs,
    adopted: call.adopted ?? 0,
    keptBack: call.keptBack ?? 0,
    patch,
  };
}

// ── Main ──

function args() {
  const a = process.argv.slice(2);
  const get = (k: string, d?: string) => {
    const i = a.indexOf(`--${k}`);
    return i >= 0 ? a[i + 1] : d;
  };
  return {
    tag: get("tag", `run-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`)!,
    runs: Number(get("runs", "3")),
    robust: Number(get("robust", "1")),
    edits: a.includes("--edits"),
    editsOnly: get("from"),
    only: get("only")?.split(","),
    scoreFile: get("score"),
    hint: !a.includes("--no-hint"),
    concurrency: Number(get("concurrency", "1")),
  };
}

async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, n) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
      }
    }),
  );
  return out;
}

interface BuildRun {
  doc: string;
  run: number;
  ok: boolean;
  error: string | null;
  firstTokenMs: number | null;
  firstStatementMs: number | null;
  totalMs: number;
  tidied?: number;
  uncitedMax?: number;
  renamed?: number;
  rewired?: number;
  resent?: string[];
  dangling?: number;
  structureFixes?: number;
  plan?: string[];
  followUps?: number;
  followUpAdded?: number;
  quotesRepaired?: number;
  guardFixes?: number;
  stoppedEarly?: string | null;
  score: Score | null;
  program: string;
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

function summarize(builds: BuildRun[], edits: (EditScore & { doc: string })[]) {
  const per: Record<string, unknown> = {};
  const groups = [...new Set(builds.map((b) => b.doc))];
  const agg = (bs: BuildRun[]) => {
    const s = bs.map((b) => b.score).filter((x): x is Score => !!x);
    const cites = s.reduce((a, x) => a + x.cites, 0);
    const own = s.reduce((a, x) => a + x.itemsOwn, 0);
    const inline = s.reduce((a, x) => a + x.itemsInline, 0);
    return {
      runs: bs.length,
      completed: bs.filter((b) => b.ok).length,
      parseOk: s.filter((x) => x.parseOk).length,
      renders: s.filter((x) => x.renders).length,
      wouldRetry: s.filter((x) => x.wouldRetry).length,
      kindOk: s.filter((x) => x.kindOk).length,
      mixOk: s.filter((x) => x.mixOk).length,
      sectionsMean: mean(s.map((x) => x.sections)),
      sectionsMax: s.length ? Math.max(...s.map((x) => x.sections)) : null,
      over5Sections: s.filter((x) => x.sections > 5).length,
      cites,
      citesFoundPct: pct(s.reduce((a, x) => a + x.citesFound, 0), cites),
      citesExactPagePct: pct(s.reduce((a, x) => a + x.citesExactPage, 0), cites),
      quotesOver25Words: s.reduce((a, x) => a + x.quotesOver25Words, 0),
      quoteWordsMean: mean(s.map((x) => x.quoteWordsMean ?? NaN).filter((x) => !Number.isNaN(x))),
      quotesUnder5Words: s.reduce((a, x) => a + (x.quotesUnder5Words ?? 0), 0),
      numbersNotInQuote: s.reduce((a, x) => a + (x.numbersNotInQuote?.length ?? 0), 0),
      runsWithPlan: bs.filter((b) => b.plan?.length).length,
      plainFieldCites: s.reduce((a, x) => a + x.plainFieldCites.length, 0),
      plainFieldCitesTidied: bs.reduce((a, b) => a + (b.tidied ?? 0), 0),
      uncitedMaxTidied: bs.reduce((a, b) => a + (b.uncitedMax ?? 0), 0),
      reusedNamesRenamed: bs.reduce((a, b) => a + (b.renamed ?? 0), 0),
      lookupInputsRewired: bs.reduce((a, b) => a + (b.rewired ?? 0), 0),
      runsWithResentParents: bs.filter((b) => b.resent?.length).length,
      neverWrittenNamesDropped: bs.reduce((a, b) => a + (b.dangling ?? 0), 0),
      structureFixes: bs.reduce((a, b) => a + (b.structureFixes ?? 0), 0),
      unbackedNumbers: s.reduce((a, x) => a + x.unbacked.length, 0),
      badFormulas: s.reduce((a, x) => a + (x.badFormulas?.length ?? 0), 0),
      itemsOwnStatementPct: pct(own, own + inline),
      statementsMean: mean(s.map((x) => x.statements)),
      runsWithDuplicateNames: s.filter((x) => x.duplicateNames?.length).length,
      biggestStatementMax: s.length ? Math.max(...s.map((x) => x.biggestStatement)) : null,
      leakRuns: s.filter((x) => x.leaks.length).length,
      firstStatementMsMean: mean(bs.map((b) => b.firstStatementMs ?? NaN).filter((x) => !Number.isNaN(x))),
      firstStatementMsMax: bs.length ? Math.max(...bs.map((b) => b.firstStatementMs ?? 0)) : null,
      totalMsMean: mean(bs.map((b) => b.totalMs)),
      optionQuotes: s.reduce((a, x) => a + (x.optionQuotes?.options ?? 0), 0),
      optionQuotesQuoted: s.reduce((a, x) => a + (x.optionQuotes?.quoted ?? 0), 0),
      optionQuotesFound: s.reduce((a, x) => a + (x.optionQuotes?.found ?? 0), 0),
      coveragePct: pct(s.reduce((a, x) => a + (x.coverage?.found ?? 0), 0), s.reduce((a, x) => a + (x.coverage?.total ?? 0), 0)),
      coverageFacts: s.reduce((a, x) => a + (x.coverage?.total ?? 0), 0),
      guardViolations: s.reduce((a, x) => a + (x.guardViolations?.length ?? 0), 0),
      runsWithGuardViolations: s.filter((x) => x.guardViolations?.length).length,
      followUpCalls: bs.reduce((a, b) => a + (b.followUps ?? 0), 0),
      followUpStatements: bs.reduce((a, b) => a + (b.followUpAdded ?? 0), 0),
      quotesRepaired: bs.reduce((a, b) => a + (b.quotesRepaired ?? 0), 0),
      guardFixes: bs.reduce((a, b) => a + (b.guardFixes ?? 0), 0),
      stoppedEarly: bs.filter((b) => b.stoppedEarly).length,
      failed: bs.filter((b) => !b.ok).length,
    };
  };
  for (const g of groups) per[g] = agg(builds.filter((b) => b.doc === g));
  const samples = builds.filter((b) => !DOCS.find((d) => d.id === b.doc)?.robust);
  return {
    samples: agg(samples),
    all: agg(builds),
    perDoc: per,
    edits: edits.length
      ? {
          n: edits.length,
          pass: edits.filter((e) => e.pass).length,
          inTarget: edits.filter((e) => e.inTarget).length,
          renders: edits.filter((e) => e.renders).length,
          stateKept: edits.filter((e) => e.stateKept).length,
          adoptedItems: edits.reduce((a, e) => a + (e.adopted ?? 0), 0),
          keptBack: edits.reduce((a, e) => a + (e.keptBack ?? 0), 0),
          firstStatementMsMean: mean(edits.map((e) => e.firstStatementMs ?? NaN).filter((x) => !Number.isNaN(x))),
          totalMsMean: mean(edits.map((e) => e.totalMs)),
        }
      : null,
  };
}

async function main() {
  const o = args();
  const root = process.cwd();
  if (!fs.existsSync(path.join(root, "samples"))) throw new Error("run from the project root (scripts/eval.sh does)");
  const docs = DOCS.filter((d) => !o.only || o.only.includes(d.id));
  const pages = new Map<string, EvalPage[]>();
  for (const d of docs) pages.set(d.id, await readPages(path.join(root, d.file)));

  if (o.scoreFile) {
    // Offline: score a saved program (no model call). Needs --only <doc id>.
    const d = docs[0];
    console.log(JSON.stringify(score(adoptSections(extractProgram(fs.readFileSync(o.scoreFile, "utf8"))), d, pages.get(d.id)!), null, 1));
    return;
  }
  let builds: BuildRun[] = [];
  if (o.editsOnly) {
    // Re-score saved programs with the current scorer (no model call).
    builds = (JSON.parse(fs.readFileSync(o.editsOnly, "utf8")).builds as BuildRun[])
      .filter((b) => docs.some((d) => d.id === b.doc))
      .map((b) => ({ ...b, score: b.ok && b.program ? score(b.program, docs.find((d) => d.id === b.doc)!, pages.get(b.doc)!, b.resent) : null }));
  } else {
    const jobs: (() => Promise<BuildRun>)[] = [];
    for (const d of docs) {
      const n = d.robust ? o.robust : o.runs;
      for (let run = 1; run <= n; run++)
        jobs.push(async () => {
          const call = await callBuild(path.basename(d.file), pages.get(d.id)!, undefined, d.request);
          const program = adoptSections(extractProgram(call.raw));
          const s = call.ok && program ? score(program, d, pages.get(d.id)!, call.resent) : null;
          const line = s
            ? `render=${s.renders} kind=${s.docKind} sections=${s.sections} mix=${s.mixOk} cites=${s.citesFound}/${s.cites} coverage=${s.coverage ? `${s.coverage.found}/${s.coverage.total}` : "-"} guards=${s.guardViolations.length} followUps=${call.followUps} repaired=${call.quotesRepaired} plain=${s.plainFieldCites.length} leaks=${s.leaks.length}`
            : `FAILED ${call.error ?? call.status}`;
          console.log(`[eval] ${d.id} #${run}: first stmt ${call.firstStatementMs} ms, total ${call.totalMs} ms, ${line}`);
          return { doc: d.id, run, ok: call.ok, error: call.error, firstTokenMs: call.firstTokenMs, firstStatementMs: call.firstStatementMs, totalMs: call.totalMs, tidied: call.tidied, uncitedMax: call.uncitedMax, renamed: call.renamed, rewired: call.rewired, resent: call.resent, dangling: call.dangling, structureFixes: call.structureFixes, plan: call.plan, followUps: call.followUps, followUpAdded: call.followUpAdded, quotesRepaired: call.quotesRepaired, guardFixes: call.guardFixes, stoppedEarly: call.stoppedEarly, score: s, program };
        });
    }
    builds = await pool(jobs, o.concurrency);
  }

  const edits: (EditScore & { doc: string })[] = [];
  const baseOf = (id: string) => (builds.find((b) => b.doc === id && b.score?.renders) ?? builds.find((b) => b.doc === id && b.score?.parseOk))?.program;
  if (o.editsOnly && !o.edits) {
    // Re-score the saved edits too.
    for (const old of JSON.parse(fs.readFileSync(o.editsOnly, "utf8")).edits as (EditScore & { doc: string })[]) {
      const d = docs.find((x) => x.id === old.doc);
      const e = d?.edits.find((x) => x.request === old.request);
      const base = d && baseOf(d.id);
      if (d && e && base) edits.push({ doc: d.id, ...scoreEdit(e, base, old.patch, old) });
    }
  }
  if (o.edits) {
    const jobs: (() => Promise<EditScore & { doc: string }>)[] = [];
    for (const d of docs) {
      if (!d.edits.length) continue;
      const base = baseOf(d.id);
      if (!base) {
        console.log(`[eval] ${d.id}: no rendering base app, edits skipped`);
        continue;
      }
      for (const e of d.edits)
        jobs.push(async () => {
          const r = await runEdit(d, e, base, pages.get(d.id)!, o.hint);
          console.log(`[eval] edit ${d.id} "${e.request}": pass=${r.pass} changed=[${r.changed.join(",")}] touched=[${r.touchedSections.join("|")}] target=[${r.targetSections.join("|")}] stateKept=${r.stateKept}`);
          return { doc: d.id, ...r };
        });
    }
    edits.push(...(await pool(jobs, o.concurrency)));
  }

  const out = {
    tag: o.tag,
    date: new Date().toISOString(),
    model: process.env.OPENUI_LLM_MODEL ?? null,
    calls,
    /** model calls made by the run whose programs were re-scored (--from) */
    callsInSource: o.editsOnly ? (JSON.parse(fs.readFileSync(o.editsOnly, "utf8")).calls ?? 0) + (JSON.parse(fs.readFileSync(o.editsOnly, "utf8")).callsInSource ?? 0) : 0,
    editHint: o.editsOnly && !o.edits ? JSON.parse(fs.readFileSync(o.editsOnly, "utf8")).editHint ?? false : o.hint,
    summary: summarize(builds, edits),
    builds,
    edits,
  };
  const dir = path.join(root, "eval/results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${o.tag}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.summary, null, 1));
  console.log(`[eval] ${calls} model calls. Wrote ${path.relative(root, file)}`);
}

await main();
