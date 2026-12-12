// Coverage check for a new app, run on the server once the model has finished: are the lookups
// complete? Three deterministic signals, each pointing at one list of the app:
// 1. Codes: a page about error/fault codes lists codes at line starts (E1 … E9); every one must be
//    a Code of the CodeLookup.
// 2. The plan: the model's # plan lines name each tool's tables with their row counts
//    ("CodeLookup (p6 status lights: 8 rows; p15-16 error codes: 9 rows)", "TroubleshootTree
//    (p17 symptoms: 10 rows, 29 causes)"); a tool with fewer items than its plan counted is short.
// 3. Variants: in a Checklist grouped by a variant ("2 players", "3 players"), a group with fewer
//    items than the others is missing that row's numbers.
// Also names a list announced but the reply never wrote (a cut-off or runaway reply).
// The route turns the gaps into ONE follow-up edit ("add the missing items to <list>").

import { fragmentOptions } from "@/lib/steps";
import type { DocPayload } from "@/lib/llm";
import { formulaNumbers, printedOn } from "@/lib/expr";
import { isCapLabel } from "./structure";
import { calcProblems, specFromStatements } from "./calcs";
import { CALL, HEAD, listRefs, splitArgs } from "./tidy";

export interface Gap {
  /** the statement whose list is short (or the parent listing never-written names) */
  owner: string;
  kind: "codes" | "plan" | "variant" | "unwritten" | "rewrite";
  /** item type the list holds */
  item: string;
  have: number;
  want: number;
  /** for the follow-up: what is missing, in words */
  detail: string;
}

const strArg = (a: string | undefined) => (a && /^"(?:[^"\\]|\\.)*"$/.test(a.trim()) ? (JSON.parse(a.trim()) as string) : null);

/** Item list argument and item type per tool. */
const LISTS: Record<string, { arg: number; item: string }> = {
  CodeLookup: { arg: 1, item: "Code" },
  TroubleshootTree: { arg: 1, item: "Problem" },
  Checklist: { arg: 1, item: "CheckItem" },
  RuleLookup: { arg: 1, item: "Rule" },
  StepWizard: { arg: 1, item: "Step" },
  Quiz: { arg: 1, item: "Question" },
};

/** Codes listed at line starts on pages about codes: "E3 Flow meter did not…" -> E3. */
export function docCodes(doc: DocPayload): { code: string; page: number }[] {
  const seen = new Map<string, number>();
  for (const p of doc.pages) {
    if (!/\b(error|fault|alarm|warning)\b.{0,40}\bcodes?\b|\bcodes?\b.{0,20}\b(meaning|error|fault)\b/i.test(p.text)) continue;
    for (const line of p.text.split("\n")) {
      const m = line.match(/^\s*([A-Z]{1,3})-?(\d{1,3})\s+(?=[A-Z][a-z])/);
      if (m && !seen.has(`${m[1]}${m[2]}`)) seen.set(`${m[1]}${m[2]}`, p.n);
    }
  }
  // a code family has at least three members (E1, E2, E3), so a stray "A4 paper" doesn't count
  const byPrefix = new Map<string, string[]>();
  for (const c of seen.keys()) {
    const pre = c.replace(/\d+$/, "");
    byPrefix.set(pre, [...(byPrefix.get(pre) ?? []), c]);
  }
  return [...seen].filter(([c]) => (byPrefix.get(c.replace(/\d+$/, ""))?.length ?? 0) >= 3).map(([code, page]) => ({ code, page }));
}

/** The lines a form prints for the person to fill: an amount line ending in its label and "$"
 * ("... by $500 . . . 3(b) $") and a lettered box under a numbered step ("(c) If ..., you may check this box"). */
export function docLines(doc: DocPayload): { label: string; page: number; box: boolean; text: string }[] {
  const out: { label: string; page: number; box: boolean; text: string }[] = [];
  for (const p of doc.pages) {
    const found: typeof out = [];
    let step = "";
    let prev = "";
    for (const line of p.text.split("\n")) {
      step = line.match(/^\s*Step\s+(\d+)\b/i)?.[1] ?? step;
      const amt = line.match(/(?:\.\s*)+\s*(\d{1,2}(?:\([a-z]\))?)\s*\$\s*$/);
      const words = (s: string) => s.replace(/(?:\s*\.){2,}.*$/, "").replace(/^\s*\([a-z]\)\s*/, "").trim();
      if (amt) found.push({ label: amt[1].toLowerCase(), page: p.n, box: false, text: words(words(line).length > 20 ? line : `${prev} ${line}`).slice(0, 90) });
      const box = step && line.match(/^\s*\(([a-z])\)\s.*\b(check this box|check here)\b/i);
      if (box) found.push({ label: `${step}(${box[1]})`, page: p.n, box: true, text: words(line).slice(0, 90) });
      prev = line;
    }
    if (found.filter((f) => !f.box).length >= 3) out.push(...found.filter((f) => !out.some((o) => o.label === f.label)));
    if (out.length) break; // the form's own page: worksheets on later pages have their own lines
  }
  return out;
}

/**
 * The conditions a form prints next to the lines it fills, on the form's own page: a rule that some
 * steps go on only one form ("Complete Steps 3–4(b) on Form W-4 for only ONE of these jobs.") and a
 * condition that introduces a group of lines ("If your total income will be $200,000 or less ($400,000
 * or less if married filing jointly):").
 */
export function docConditions(doc: DocPayload): { text: string; page: number }[] {
  const page = docLines(doc)[0]?.page;
  const text = doc.pages.find((p) => p.n === page)?.text;
  if (!page || !text) return [];
  const out: { text: string; page: number }[] = [];
  const flat = text.replace(/\s*\n\s*/g, " ");
  for (const m of flat.matchAll(/[^.!?:]*\bfor only (?:one|ONE)\b[^.!?]*\./g)) if (/\b(steps?|lines?)\b/i.test(m[0])) out.push({ text: m[0].trim(), page });
  const lines = text.split("\n");
  lines.forEach((l, i) => {
    if (!/^\s*If\b/.test(l)) return;
    const two = `${l} ${lines[i + 1] ?? ""}`;
    const end = two.indexOf(":");
    if (end > 0 && !/[.]/.test(two.slice(0, end))) out.push({ text: two.slice(0, end + 1).replace(/\s+/g, " ").trim(), page });
  });
  return out;
}

/** Time limits a document prints for using its form: "Use this form to challenge a court order … within 21 days."
 * The text starts at the verb (a heading or a URL before it is not part of the sentence). */
export function docTimeLimits(doc: DocPayload): { text: string; page: number; limit: string }[] {
  const out: { text: string; page: number; limit: string }[] = [];
  for (const p of doc.pages) {
    const flat = p.text.replace(/\s*\n\s*/g, " ");
    for (const m of flat.matchAll(/\b(?:use|send|return|complete|submit|file)\s+(?:this|the)\s+form\b[^.!?]*?\bwithin\s+(\d+\s+(?:days?|weeks?|months?))\b[^.!?]*[.!?]/gi))
      out.push({ text: m[0].trim(), page: p.n, limit: m[1] });
  }
  return out;
}

/** Tables of numbers by two things: a page with at least 4 lines of 4+ numbers only ("30 (48) 20 (32) 60 (96) 70 (112)"),
 * each row's label being the words just above it. */
export function docGrids(doc: DocPayload): { page: number; rows: string[]; cols: number }[] {
  const out: { page: number; rows: string[]; cols: number }[] = [];
  for (const p of doc.pages) {
    const rows: string[] = [];
    let label: string[] = [];
    let cols = 0;
    for (const line of p.text.split("\n")) {
      const cells = line.replace(/\(\s*[\d.]+\s*\)|[†*‡]/g, " ").trim().split(/\s+/);
      if (cells.length >= 4 && cells.every((c) => /^\d+(\.\d+)?$/.test(c))) {
        rows.push(label.slice(-3).join(" ").replace(/\([^)]*\)/g, "").replace(/\s*\(.*$/, "").replace(/\s+/g, " ").trim().slice(0, 60));
        cols = Math.max(cols, cells.length);
        label = [];
      } else label.push(line.trim());
    }
    if (rows.length >= 4) out.push({ page: p.n, rows, cols });
  }
  return out;
}

/**
 * What makes a calculator's formula untrustworthy: names none of its inputs define, arithmetic its
 * quote prints ("Divide ... by ...", "Add lines ...") that the formula never does, inputs it never reads.
 */
export function calcFaults(formula: string, quote: string, inputs: string[]): { undef: string[]; ops: string[]; unread: string[] } {
  const f = formula.replace(/"[^"]*"/g, "");
  const undef = [...new Set((f.match(/[A-Za-z_]\w*/g) ?? []).filter((v) => !inputs.includes(v) && v !== "true" && v !== "false"))];
  const ops = ([["divide", "/"], ["multiply", "*"], ["subtract", "-"], ["add", "+"]] as const).filter(([w, op]) => new RegExp(`\\b${w}\\b`, "i").test(quote) && !f.includes(op)).map(([w]) => w);
  const unread = inputs.filter((n) => n && !new RegExp(`\\b${n}\\b`).test(f));
  return { undef, ops, unread };
}

/** Is this code (E3) named in the text ("E3", "E-3", "Error E3"), not as part of E30? */
const namesCode = (text: string, code: string) => {
  const [, pre, num] = code.match(/^([A-Z]+)(\d+)$/) ?? [];
  return !!pre && new RegExp(`(^|[^A-Za-z0-9])${pre}[- ]?0*${num}(?!\\d)`, "i").test(text);
};

interface PlanTool {
  tab: string;
  tool: string;
  rows: number;
  causes: number;
  cue: string;
}

/** The tools of the # plan with the rows the model counted. */
export function planTools(plan: string[]): PlanTool[] {
  const out: PlanTool[] = [];
  for (const line of plan) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const tab = line.slice(0, colon).trim();
    for (const m of line.slice(colon + 1).matchAll(/\b([A-Z][A-Za-z]+)\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
      const cue = m[2];
      const rows = [...cue.matchAll(/(?<![\w-])(\d+)\s*(?:rows?|codes?|lights?|steps?|items?|symptoms?|questions?|rules?|entries|states?)\b/gi)].reduce((n, x) => n + Number(x[1]), 0);
      const causes = Number(cue.match(/(?<![\w-])(\d+)\s*causes?\b/i)?.[1] ?? 0);
      out.push({ tab, tool: m[1], rows, causes, cue: cue.trim() });
    }
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function coverageGaps(sent: string[], doc: DocPayload, plan: string[]): Gap[] {
  const latest = new Map<string, string>();
  const types = new Map<string, string>();
  for (const st of sent) {
    const m = st.match(HEAD);
    if (!m) continue;
    latest.set(m[1], st);
    if (m[2]) types.set(m[1], m[2]);
  }
  const args = (name: string) => {
    const m = latest.get(name)?.match(CALL);
    return m ? splitArgs(m[5]) : [];
  };
  const gaps: Gap[] = [];
  const root = args("root");
  if (!root.length) return gaps;
  const tabs = listRefs(root[3]).filter((t) => types.get(t) === "Section");
  // tools that are on screen, in tab order
  const shown: { name: string; type: string; tab: string }[] = [];
  for (const t of tabs) for (const k of listRefs(args(t)[1])) if (types.has(k)) shown.push({ name: k, type: types.get(k)!, tab: t });

  // 0. Names listed but never written.
  for (const [name, st] of latest) {
    const m = st.match(CALL);
    if (!m) continue;
    const missing = splitArgs(m[5]).flatMap(listRefs).filter((x) => !latest.has(x));
    if (missing.length) {
      const where = m[4] === "Section" ? `the "${strArg(args(name)[0]) ?? name}" tab (${name})` : m[4] === "ManualApp" ? "root (each one a Section)" : `${name} (${m[4]})`;
      gaps.push({ owner: name, kind: "unwritten", item: "", have: 0, want: missing.length, detail: `${missing.join(", ")}, listed in ${where} but never written` });
    }
  }

  // 1. Codes the document lists.
  const lookups = shown.filter((s) => s.type === "CodeLookup");
  const codes = docCodes(doc);
  if (lookups.length && codes.length >= 3) {
    const items = lookups.flatMap((l) => listRefs(args(l.name)[1]));
    const text = items.map((x) => [0, 1].map((i) => strArg(args(x)[i]) ?? "").join(" ")).join("\n");
    const missing = codes.filter((c) => !namesCode(text, c.code));
    if (missing.length) {
      const pages = [...new Set(missing.map((c) => c.page))].join(", ");
      gaps.push({ owner: lookups[0].name, kind: "codes", item: "Code", have: codes.length - missing.length, want: codes.length, detail: `the codes ${missing.map((c) => c.code).join(", ")} (page ${pages})` });
    }
  }

  // 2. Rows the plan counted.
  const used = new Set<string>();
  for (const p of planTools(plan)) {
    const spec = LISTS[p.tool];
    if (!spec || (!p.rows && !p.causes)) continue;
    const cands = shown.filter((s) => s.type === p.tool && !used.has(s.name));
    const tabMatch = cands.filter((s) => norm(strArg(args(s.tab)[0]) ?? "") === norm(p.tab));
    const tool = (tabMatch[0] ?? cands[0])?.name;
    if (!tool) continue;
    used.add(tool);
    const items = listRefs(args(tool)[spec.arg]);
    if (p.rows && p.rows <= 40) {
      const short = p.rows - items.length;
      const strict = p.tool === "CodeLookup" || p.tool === "TroubleshootTree";
      if (short >= (strict ? 1 : 2) && items.length < p.rows * (strict ? 1 : 0.9))
        gaps.push({ owner: tool, kind: "plan", item: spec.item, have: items.length, want: p.rows, detail: `${p.rows - items.length} more ${spec.item} items: the plan counted ${p.rows} rows (${p.cue})` });
    }
    if (p.tool === "TroubleshootTree" && p.causes) {
      const causes = items.reduce((n, pr) => n + listRefs(args(pr)[1]).length, 0);
      const thin = items.filter((pr) => listRefs(args(pr)[1]).length < 2).map((pr) => `${pr} ("${strArg(args(pr)[0])}")`);
      if (p.causes - causes >= 2 && thin.length)
        gaps.push({ owner: tool, kind: "plan", item: "Cause", have: causes, want: p.causes, detail: `${p.causes - causes} more Causes: the plan counted ${p.causes} causes; one Cause per cause each symptom's row lists, for ${thin.slice(0, 12).join(", ")}` });
    }
  }

  // 2b. Category caps: a capped field checked for some categories of the form's select needs a rule for each.
  for (const f of shown.filter((x) => x.type === "FormWizard")) {
    const rules = listRefs(args(f.name)[2]);
    const byField = new Map<string, Set<string>>();
    let cat = "";
    for (const r of rules) {
      const m = (strArg(args(r)[0]) ?? "").match(/(\w+)\s*==\s*"([^"]+)"\s*&&\s*(\w+)\s*>/);
      if (!m) continue;
      cat = m[1];
      byField.set(m[3], (byField.get(m[3]) ?? new Set()).add(m[2]));
    }
    const sel = listRefs(args(f.name)[1]).find((x) => strArg(args(x)[0]) === cat);
    const options = sel ? (args(sel)[3]?.match(/"([^"]+)"/g) ?? []).map((o) => o.slice(1, -1)) : [];
    for (const [field, have] of byField) {
      const lack = options.filter((o) => !have.has(o));
      if (lack.length && have.size >= 1)
        gaps.push({ owner: f.name, kind: "plan", item: "FormRule", have: have.size, want: options.length, detail: `FormRules for ${field} in ${lack.map((o) => `${cat} == "${o}"`).join(", ")}: the same cap rule as the other ${cat} values (when = ${cat} == "<value>" && ${field} > <that row's cap>, capOf = "${field}"), each quoting its own row` });
    }
  }

  // 2c. Form lines: every answer of an Interview reaches a line (an Outcome reads it) or decides a
  // question (a showIf reads it); one that does neither is a line the app forgot to fill.
  for (const iv of shown.filter((x) => x.type === "Interview")) {
    const a = args(iv.name);
    const asks = listRefs(a[1]);
    const outs = listRefs(a[2]);
    const reads = new Set<string>();
    for (const o of outs) for (const v of (strArg(args(o)[1]) ?? "").match(/[A-Za-z_]\w*/g) ?? []) reads.add(v);
    for (const q of asks) for (const v of (strArg(args(q)[4]) ?? "").match(/[A-Za-z_]\w*/g) ?? []) reads.add(v);
    const unused = asks.filter((q) => {
      const qa = args(q);
      const kind = strArg(qa[2]);
      const name = strArg(qa[0]) ?? "";
      return (kind === "number" || kind === "yesno" || kind === "text" || kind === "date") && !reads.has(name) && !reads.has(q);
    });
    // the lines the form prints to fill (3(a) $, a box to check) each get an Outcome
    const labels = outs.map((o) => (strArg(args(o)[0]) ?? "").toLowerCase().replace(/\s+/g, ""));
    const lack = docLines(doc).filter((l) => !labels.some((x) => new RegExp(`(^|[^0-9(])${l.label.replace(/[()]/g, "\\$&")}(?![a-z0-9(])`).test(x)));
    if (lack.length)
      gaps.push({ owner: iv.name, kind: "plan", item: "Outcome", have: 0, want: lack.length, detail: `an Outcome for each line the form prints that no line covers: ${lack.map((l) => `${l.label} on page ${l.page}${l.box ? " (a box to check)" : ""}: "${l.text}"`).join("; ")} (label starts with the line label, formula from the Asks, quote = that line's words), with the Asks those lines need, added to ${iv.name}` });
    // names a line reads that no Ask (and no earlier line) defines: the Ask the line needs was never asked
    const known = new Set([...asks, ...outs, ...asks.map((q) => strArg(args(q)[0]) ?? ""), "true", "false"]);
    const undef = outs.flatMap((o) => ((strArg(args(o)[1]) ?? "").replace(/"[^"]*"/g, "").match(/[A-Za-z_]\w*/g) ?? []).filter((v) => !known.has(v)).map((v) => `${v} (read by ${o})`));
    if (undef.length)
      gaps.push({ owner: iv.name, kind: "plan", item: "Ask", have: 0, want: undef.length, detail: `an Ask for each name a line reads that no Ask defines: ${[...new Set(undef)].join(", ")} (name = that name, kind number or yesno, page/quote = the form's line), added to ${iv.name}'s questions` });
    // the conditions the form prints next to its lines: each one is asked (a yes/no question citing it)
    const asked = asks.map((q) => [1, 5, 8].map((i) => strArg(args(q)[i]) ?? "").join(" ")).join("\n");
    const lacking = docConditions(doc).filter((c) => {
      const nums = (c.text.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d{3,}/g) ?? []);
      const words = new Set((c.text.toLowerCase().match(/[a-z]{4,}/g) ?? []));
      const have = new Set(asked.toLowerCase().match(/[a-z]{4,}/g) ?? []);
      const shared = [...words].filter((w) => have.has(w)).length;
      return nums.length ? !nums.every((n) => asked.replace(/(\d),(?=\d{3}\b)/g, "$1").includes(n)) : shared / Math.max(1, words.size) < 0.5;
    });
    if (lacking.length)
      gaps.push({ owner: iv.name, kind: "plan", item: "Ask", have: 0, want: lacking.length, detail: `a yes/no Ask for each condition the form prints next to the lines it fills, which the Interview doesn't ask yet: ${lacking.map((c) => `"${c.text}" (page ${c.page})`).join("; ")}. Each Ask asks that condition in the form's words, with page/quote = that sentence copied exactly; then give the Outcomes of the lines it governs (and the Asks only those lines read) showIf = that answer (a rule that some steps go on only ONE form: ask "Is this the form those steps go on?" shown when it applies, e.g. to someone with more than one job, and fill those lines only on that form). Write ${iv.name} again with the new Asks in the form's order, then the Asks and the changed Outcomes` });
    // a choice the form prints as boxes (a filing status): a select Ask with those choices
    const groups = new Map<string, string[]>();
    for (const f of doc.fields ?? []) if (/check|radio/i.test(f.type) && f.page === (docLines(doc)[0]?.page ?? 1)) groups.set(f.key.replace(/\[\d+\]$/, ""), [...(groups.get(f.key.replace(/\[\d+\]$/, "")) ?? []), f.label.replace(/\s*\(.*$/, "").trim()]);
    // radio buttons of one group on any page (one choice among printed options)
    for (const f of doc.fields ?? []) if (/radio/i.test(f.type) && f.key.includes("=") && f.label.trim() && f.page !== (docLines(doc)[0]?.page ?? 1)) groups.set(f.key.split("=")[0], [...(groups.get(f.key.split("=")[0]) ?? []), f.label.replace(/\s*\(.*$/, "").trim()]);
    const selects = asks.filter((q) => strArg(args(q)[2]) === "select").map((q) => (args(q)[3] ?? "").toLowerCase());
    for (const [key, labels] of groups) {
      if (labels.length < 2) continue;
      // boxes printed inside one sentence ("[ ] x the fees … [ ] The greater of [ ] or [ ]"): not a choice to ask
      if (fragmentOptions(labels).length) continue;
      const covered = selects.some((o) => labels.filter((l) => o.includes(l.toLowerCase().slice(0, 12))).length >= 2);
      if (!covered) gaps.push({ owner: iv.name, kind: "plan", item: "Ask", have: 0, want: 1, detail: `a select Ask for the choice the form prints as boxes (${key}): options = the form's own words for each box, ${labels.map((l) => `"${l}"`).join(", ")}, page/quote = that line; it goes first if the form asks it first. Write ${iv.name} again with it in its questions` });
    }
    // a time limit the document prints for using the form ("Use this form to challenge … within 21 days")
    const asked2 = asks.map((q) => [1, 5, 8].map((i) => strArg(args(q)[i]) ?? "").join(" ")).join("\n").toLowerCase();
    const limits = docTimeLimits(doc).filter((l) => !asked2.includes(l.limit.toLowerCase()));
    if (limits.length)
      gaps.push({ owner: iv.name, kind: "plan", item: "Ask", have: 0, want: limits.length, detail: `a yes/no Ask for each time limit the document prints for the form, which no question asks: ${limits.map((l) => `"${l.text}" (page ${l.page})`).join("; ")}: the question asks whether the person is still within it (\"Are you still within ${limits[0].limit} of …?\"), page/quote = that sentence copied exactly, help = what the document says to do when it has passed. Write ${iv.name} again with it first in its questions` });
    // a fillable form whose Interview asks for details: every box the person writes gets a question
    const details = asks.filter((q) => ["text", "date"].includes(strArg(args(q)[2]) ?? "")).length;
    if (details >= 3 && doc.fields?.length) {
      const named = new Set(outs.map((o) => strArg(args(o)[6]) ?? "").filter(Boolean));
      const coveredLabels = (doc.fields ?? []).filter((f) => named.has(f.key)).map((f) => f.label.toLowerCase());
      const ticks = (doc.fields ?? []).filter((f) => /check|radio/i.test(f.type));
      const stemOf = (w: string) => w.replace(/(?:ies|es|s)$/, "");
      const wordsOf = (t: string) => new Set((t.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(stemOf));
      const lacking = (doc.fields ?? [])
        .filter((f) => f.type === "text" && !named.has(f.key) && f.label.trim().length >= 3)
        .filter((f) => !/signature|social security|national insurance|tax id|passport|optional|if applicable|if known|office use|official use/i.test(f.label))
        // the amount or words of a box to tick ("Maximum number of users: [ ]", an insurance minimum): an option, not a detail every deal has
        .filter((f) => !ticks.some((t) => t.page === f.page && [...wordsOf(`${f.key} ${f.label}`)].filter((w) => wordsOf(t.label).has(w)).length >= 1 && Math.abs((doc.fields ?? []).indexOf(t) - (doc.fields ?? []).indexOf(f)) <= 3))
        // a box whose printed words a filled box already has, like a second "Total" (not "PROVIDER" beside "Provider Covered Claims")
        .filter((f) => !coveredLabels.includes(f.label.toLowerCase()) || (doc.fields ?? []).filter((g) => g.label.toLowerCase() === f.label.toLowerCase()).length > 1)
        // short printed labels first ("PROVIDER", "Postcode", "Full name"): the details; long ones are clauses
        .sort((a, b) => Math.min(a.label.length, a.key.length) - Math.min(b.label.length, b.key.length))
        .slice(0, 14);
      const grouped = asks.some((q) => (strArg(args(q)[9]) ?? "").trim());
      if (lacking.length)
        gaps.push({ owner: iv.name, kind: "plan", item: "Ask", have: 0, want: lacking.length, detail: `a question for each box of the form the person writes that no line fills yet: ${lacking.map((f) => `${f.key} (page ${f.page}, "${f.label}")`).join("; ")}: a text or date Ask in the form's order and an Outcome copying it, with field = that key, added to ${iv.name}${grouped ? `. Boxes printed together are one step: give them the same group, a plain question (an existing step's group when they are printed with its boxes, else a new one like "Who signs for <party>?"), question = the box's short label in plain words, example = a made-up answer` : ""}` });
    }
    if (unused.length)
      gaps.push({
        owner: iv.name,
        kind: "plan",
        item: "Outcome",
        have: asks.length - unused.length,
        want: asks.length,
        detail: `an Outcome line for each answer no line uses yet: ${unused.map((q) => `${q} ("${strArg(args(q)[1]) ?? ""}")`).join(", ")} (label = the form line it is written on, formula = that answer, page/quote = that line), added to ${iv.name}'s results`,
      });
  }

  // 2d. A calculator whose formula reads names none of its inputs define (a whole table, worksheet
  // lines it never asks for) cannot work out anything.
  for (const c of shown.filter((x) => x.type === "Calculator")) {
    const a = args(c.name);
    const quote = strArg(a[6]) ?? "";
    const { undef: bad, ops, unread } = calcFaults(strArg(a[2]) ?? "", quote, listRefs(a[1]).map((i) => strArg(args(i)[0]) ?? ""));
    const options = new Set(listRefs(a[1]).flatMap((i) => listRefs(args(i)[2])).map((o) => Number(args(o)[1])));
    const pageText = doc.pages.find((p) => p.n === Number(a[5]))?.text;
    const unbacked = pageText == null ? [] : formulaNumbers(strArg(a[2]) ?? "").filter((n) => !options.has(n) && !printedOn(n, pageText));
    if (!bad.length && unbacked.length > 3)
      gaps.push({ owner: c.name, kind: "rewrite", item: "", have: 0, want: 1, detail: `its formula holds ${unbacked.length} numbers that aren't on page ${a[5]} (a table typed into the formula); make each amount the person reads from the table a NumberInput instead and keep only the arithmetic the quote prints` });
    if (!bad.length && (ops.length || unread.length))
      gaps.push({ owner: c.name, kind: "rewrite", item: "", have: 0, want: 1, detail: `its formula must do what its quote says ("${quote.slice(0, 120)}")${ops.length ? `: it never ${ops.map((w) => w + "s").join(" or ")}` : ""}${unread.length ? `; it never reads the inputs ${unread.join(", ")}` : ""}. Write the worksheet's own arithmetic over its inputs (an amount read from a table is a NumberInput, never a SelectInput of table rows), and keep only the inputs that formula reads` });
    if (bad.length)
      gaps.push({ owner: c.name, kind: "rewrite", item: "", have: 0, want: bad.length, detail: `its formula reads ${bad.join(", ")}, which none of its inputs define; the formula may read only its inputs' names and numbers printed on its page, so give each amount the person reads from a table or another line its own NumberInput (name = that name), and write those inputs too (new names)` });
    // what it computes, run: a constant, an echo, a value its row doesn't print, the worksheet's arithmetic
    const spec = !bad.length ? specFromStatements(c.name, latest, splitArgs) : null;
    const run = spec ? calcProblems(spec, doc.pages, Number(a[5])) : null;
    if (run?.faults.length)
      gaps.push({ owner: c.name, kind: "rewrite", item: "", have: 0, want: 1, detail: `it ${run.faults.join("; ")}.${run.arithmetic ? ` The page prints this arithmetic: ${run.arithmetic}. Give each line the person enters its own NumberInput labelled "Line <n>: <what the line asks>" and write the formula as exactly that arithmetic for the result line (a line worked out from others is written out from their inputs)` : " Keep it only if the document gives a number that depends on the inputs, with each choice's value printed in its own row; otherwise write it as a Table or a Callout of what the page says"}` });
  }

  // 2e. A table by two things (a limit per vehicle and per road) is a Calculator with two choices.
  const calcs = shown.filter((x) => x.type === "Calculator");
  for (const g of docGrids(doc)) {
    // a calculator with two choices whose options name the table's rows (its cited page may be a rule number)
    const has = calcs.some((c) => {
      const inputs = listRefs(args(c.name)[1]);
      const opts = inputs.flatMap((i) => listRefs(args(i)[2])).map((o) => norm(strArg(args(o)[0]) ?? "")).join(" | ");
      return inputs.length >= 2 && (Number(args(c.name)[5]) === g.page || g.rows.filter((r) => r && opts.includes(norm(r))).length >= 2);
    });
    if (has || !tabs.length) continue;
    const tab = shown.find((x) => x.type === "Calculator")?.tab ?? tabs[Math.min(1, tabs.length - 1)];
    gaps.push({ owner: tab, kind: "rewrite", item: "", have: 0, want: 1, detail: `list a new Calculator for the table on page ${g.page} (${g.rows.length} rows: ${g.rows.join("; ")}; ${g.cols} columns): two SelectInputs (one Option per row, one Option per column, labels as printed, values 0, 1, 2...) and a nested ternary formula with every cell copied from the table (row == 0 ? (col == 0 ? <cell> : ...) : ...), page ${g.page}, each Option's quote = its own row or column heading copied exactly as printed, nothing added; then write that Calculator, its inputs and options (new names)` });
  }

  // 3. Variants: each group ("3 players") carries the numbers of its table row; else, as many items as the others.
  for (const s of shown.filter((x) => x.type === "Checklist")) {
    const items = listRefs(args(s.name)[1]);
    const groups = new Map<string, string[]>();
    for (const x of items) {
      const g = strArg(args(x)[3]);
      if (g && /\d/.test(g)) groups.set(g, [...(groups.get(g) ?? []), x]);
    }
    if (groups.size < 2) {
      // A player-count checklist whose items carry no group: the variant rows were flattened (or cut
      // to one column). The follow-up rewrites it with one group per row of the page's table.
      const a = args(s.name);
      const pick = strArg(a[3]) ?? "";
      if (groups.size || !/player/i.test(`${strArg(a[0]) ?? ""} ${pick}`)) continue;
      const pages = [...new Set(items.map((x) => Number(args(x)[1])).filter((n) => n > 0))];
      const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, variantRow(doc, pages, `${n} players`)] as const).filter(([, r]) => r);
      if (rows.length < 2) continue;
      const header = variantHeader(doc, pages);
      gaps.push({
        owner: s.name,
        kind: "variant",
        item: "CheckItem",
        have: 0,
        want: rows.length,
        detail: `one group per player count (its items have none). Write it again as ${s.name} = Checklist(<same title>, [<only the new items>], null, "How many players?") and, for each row below${header ? ` (columns: ${header})` : ""}, one CheckItem per number with the number and what it counts in the label ("Reveal 4 contracts face up"), group = "<N> players": ${rows.map(([n, r]) => `"${n} players" (page ${r!.page} row: "${r!.text}")`).join("; ")}`,
      });
      continue;
    }
    const labels = (xs: string[]) => xs.map((x) => strArg(args(x)[0]) ?? "").join("\n");
    // a checklist of caps is turned into a table by the guards: not a setup variant
    if (items.filter((x) => isCapLabel(strArg(args(x)[0]) ?? "")).length >= items.length * 0.67) continue;
    const pages = [...new Set(items.map((x) => Number(args(x)[1])).filter((n) => n > 0))];
    // numbers a player-count calculator already gives for a variant ("3 players" -> 5 coins)
    const calcNums = (g: string) =>
      shown
        .filter((t) => t.type === "Calculator")
        .flatMap((t) => listRefs(args(t.name)[1]))
        .flatMap((i) => listRefs(args(i)[2]))
        .filter((o) => sameVariant(strArg(args(o)[0]) ?? "", g))
        .map((o) => (args(o)[1] ?? "").replace(/"/g, ""));
    const missing: string[] = [];
    for (const [g, xs] of groups) {
      const row = variantRow(doc, pages, g);
      if (!row) continue;
      const have = numbers(labels(xs)).concat(calcNums(g));
      const want = numbers(row.text.replace(/^\s*\d+/, ""));
      const left = [...have];
      const lack = want.filter((n) => {
        const i = left.indexOf(n);
        if (i < 0) return true;
        left.splice(i, 1);
        return false;
      });
      if (lack.length) missing.push(`"${g}" (page ${row.page} row: "${row.text}"; missing ${lack.join(", ")})`);
    }
    if (missing.length) {
      const header = variantHeader(doc, pages);
      gaps.push({
        owner: s.name,
        kind: "variant",
        item: "CheckItem",
        have: groups.size - missing.length,
        want: groups.size,
        detail: `the numbers each variant's table row gives${header ? ` (columns: ${header})` : ""}, one CheckItem per number with the number and what it counts in the label ("Reveal 4 contracts face up"), group = the variant as written: ${missing.join("; ")}. Read each number from its own row, in the columns' order`,
      });
      continue;
    }
    const counts = [...groups].map(([g, xs]) => [g, xs.length] as [string, number]);
    const most = Math.max(...counts.map(([, n]) => n));
    const short = counts.filter(([, n]) => n < most);
    if (most >= 2 && short.length)
      gaps.push({
        owner: s.name,
        kind: "variant",
        item: "CheckItem",
        have: groups.size - short.length,
        want: groups.size,
        detail: `the groups ${short.map(([g, n]) => `"${g}" (${n} item${n === 1 ? "" : "s"})`).join(", ")} have fewer items than "${counts.find(([, n]) => n === most)![0]}" (${most}): add that row's numbers for each (counts, amounts, what to remove or seal), one CheckItem each, with group = the variant as written`,
      });
  }
  // One line per list: the code check and the plan's count often name the same lookup.
  const merged: Gap[] = [];
  for (const g of gaps) {
    const same = g.kind !== "unwritten" && g.kind !== "rewrite" && merged.find((m) => m.kind !== "unwritten" && m.kind !== "rewrite" && m.owner === g.owner && m.item === g.item);
    if (!same) merged.push({ ...g });
    else {
      same.detail += `; in all ${g.detail}`;
      same.want = Math.max(same.want, g.want);
      same.have = Math.max(same.have, g.have);
    }
  }
  return merged;
}

/** The follow-up request: one numbered line per gap. */
export function followUpRequest(gaps: Gap[], prefix: string): string {
  const lines = gaps.map((g, i) => {
    if (g.kind === "unwritten") return `${i + 1}. Write ${g.detail}. Keep each statement short (a lookup table of more than 12 rows becomes a Table, never a long formula).`;
    if (g.kind === "rewrite") return `${i + 1}. Write ${g.owner} again: ${g.detail}.`;
    return `${i + 1}. ${g.owner} has ${g.have} of ${g.want}: add ${g.detail}. Write ${g.owner} again with every name it lists now plus the new names, then the new ${g.item} statements.`;
  });
  return (
    `Complete the app: it is missing items the document lists.\n${lines.join("\n")}\n` +
    `Add only items the document really has, each with its page and a quote copied from that page; keep every existing statement as it is unless a line above says to write it again. ` +
    `New statements get names starting with ${prefix} (${prefix}1, ${prefix}2, ...), except the never-written names above, which keep their names.`
  );
}

/** Numbers as printed in a text ("$1,500" -> 1500, "4 face up" -> 4). */
const numbers = (t: string) => (t.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(String);

/** Do an option label and a group name name the same variant ("3 players", "3")? */
const sameVariant = (a: string, b: string) => {
  const na = a.match(/\d+/)?.[0];
  return !!na && na === b.match(/\d+/)?.[0];
};

const ROW_START = /^\s*(\d{1,2})\s+[A-Z]/;

/**
 * The table row of a variant on the group's pages: from the line that starts with its number and a
 * capital ("3 Gull, Pine, Saffron,") to the next such line or a heading. Lines that start with a
 * number and a small word ("4 face up 5 face up") are cells of the row above, not a new row.
 */
export function variantRow(doc: DocPayload, pages: number[], group: string): { page: number; text: string } | null {
  const n = group.match(/\d+/)?.[0];
  if (!n) return null;
  for (const pg of pages) {
    const lines = (doc.pages.find((p) => p.n === pg)?.text ?? "").split("\n");
    const at = lines.findIndex((l) => ROW_START.test(l) && l.match(ROW_START)![1] === n);
    if (at < 0) continue;
    // a table has at least two such rows
    if (lines.filter((l) => ROW_START.test(l)).length < 2) continue;
    const out = [lines[at]];
    for (let i = at + 1; i < lines.length && out.length < 6; i++) {
      if (ROW_START.test(lines[i]) || isHeading(lines[i])) break;
      // a finished sentence followed by a capitalized line: the text after the table
      if (/[.!]\s*$/.test(out[out.length - 1]) && /^\s*[A-Z]/.test(lines[i])) break;
      out.push(lines[i]);
    }
    return { page: pg, text: out.join(" ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

const isHeading = (l: string) => {
  const letters = l.replace(/[^A-Za-z]/g, "");
  return letters.length >= 4 && letters === letters.toUpperCase();
};

/** The header above the variant rows (the capitals lines right before the first row). */
function variantHeader(doc: DocPayload, pages: number[]): string | null {
  for (const pg of pages) {
    const lines = (doc.pages.find((p) => p.n === pg)?.text ?? "").split("\n");
    const first = lines.findIndex((l) => ROW_START.test(l));
    if (first < 1) continue;
    const head: string[] = [];
    for (let i = first - 1; i >= 0 && isHeading(lines[i]) && head.length < 8; i--) head.unshift(lines[i]);
    if (head.length) return head.join(" ").replace(/\s+/g, " ").trim();
  }
  return null;
}
