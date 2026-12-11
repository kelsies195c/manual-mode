// What a Calculator actually computes, checked by running it (the route, in live builds, and the
// prebuild use the same checks):
// 1. Behaviour: a calculator that gives the same value whatever the inputs, only repeats one of its
//    inputs, or only renumbers its own choices ("Big blind multiplier": 2 players -> 1, 3+ -> 2)
//    works nothing out.
// 2. Lookups: when every input is a choice with its own row quote, the value shown for each choice
//    must be printed in that choice's row ("20 mph" -> 12 must be in the 20 mph row).
// 3. Worksheets: when the calculator cites a worksheet page (numbered lines ending in "1a $",
//    "Add lines 1a, 1b, and 1c", "Subtract line 4 from line 8a", "Divide ... by ... line 3"), each
//    printed line becomes an operation, every NumberInput is matched to the line it asks for, and the
//    formula must move the result the way the printed arithmetic does: an amount the worksheet adds
//    can't lower it, an amount it subtracts (or only compares) can't raise it, an amount outside the
//    result's lines can't change it. When every line the result reads is an input, the values must
//    be equal. This catches "Total deductions" = income + standard deduction + ... ($90,000 of
//    income becoming $156,200 of deductions).

import { formulaVars, printedOn, tryEvaluate, type Value } from "@/lib/expr";
import { contentWords, normalize, stem } from "@/lib/verify";

export interface CalcInput {
  kind: "number" | "select";
  name: string;
  label: string;
  options: { label: string; value: Value; quote: string }[];
}

export interface CalcSpec {
  title: string;
  formula: string;
  resultLabel: string;
  page: number | null;
  quote: string;
  inputs: CalcInput[];
}

interface PageLike {
  n: number;
  text: string;
}

/** Inputs as the formula reads them: the name argument, made an identifier (the app does the same). */
const vn = (s: string) => s.replace(/[^\w$]/g, "_");

/** Deterministic pseudo-random numbers, so a check gives the same answer every time. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

const num = (v: Value | null) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const numbersIn = (v: Value) => (typeof v === "number" ? [v] : typeof v === "string" ? (v.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number) : []);

/** Every combination of the choices (at most `cap`), each number input set from `numbers`. */
function samples(c: CalcSpec, cap = 240): Record<string, Value>[] {
  let combos: Record<string, Value>[] = [{}];
  for (const i of c.inputs) {
    if (i.kind !== "select") continue;
    const vals = i.options.map((o) => o.value);
    if (!vals.length) continue;
    combos = combos.flatMap((x) => vals.map((v) => ({ ...x, [vn(i.name)]: v }))).slice(0, cap);
  }
  const NUMS = [0, 3, 17, 250, 4000, 60000];
  const out: Record<string, Value>[] = [];
  combos.forEach((x, k) => {
    for (let j = 0; j < 3; j++) {
      const v = { ...x };
      c.inputs.forEach((i, n) => {
        if (i.kind === "number") v[vn(i.name)] = NUMS[(k + j * 2 + n * 3) % NUMS.length];
      });
      out.push(v);
    }
  });
  return out.slice(0, cap);
}

/** 1 + 2: a calculator that works nothing out, or shows a value its choice's row doesn't print. */
export function behaviourFaults(c: CalcSpec): string[] {
  const out: string[] = [];
  if (!c.inputs.length || !c.formula.trim()) return out;
  const runs = samples(c).map((vars) => ({ vars, v: tryEvaluate(c.formula, vars).value })).filter((r) => r.v != null) as { vars: Record<string, Value>; v: Value }[];
  if (runs.length < 2) return out;
  const distinctInputs = new Set(runs.map((r) => JSON.stringify(r.vars))).size;
  const results = new Set(runs.map((r) => String(r.v)));
  if (distinctInputs >= 2 && results.size === 1) out.push(`gives ${String(runs[0].v)} whatever the inputs`);
  // only repeats a number input
  for (const i of c.inputs.filter((x) => x.kind === "number"))
    if (runs.every((r) => num(r.v) != null && num(r.v) === r.vars[vn(i.name)]) && results.size > 1) out.push(`only repeats the input "${i.label}"`);
  const selects = c.inputs.filter((i) => i.kind === "select");
  if (selects.length === 1 && c.inputs.length === 1) {
    const s = selects[0];
    const bare = c.formula.trim() === vn(s.name) || c.formula.trim() === s.name;
    // the value of each choice is the number in its own label ("1.75 mm" -> 1.75, "4 players" -> 4)
    if (bare && s.options.length > 1 && s.options.every((o) => String(o.label).match(/\d+(?:\.\d+)?/)?.[0] != null && Number(String(o.label).match(/\d+(?:\.\d+)?/)![0]) === Number(o.value)))
      out.push("only repeats the choice (each value is the number in its own label)");
    // a formula that only maps the choices' own values onto each other
    const values = new Set(s.options.map((o) => String(o.value)));
    if (!bare && results.size > 1 && [...results].every((r) => values.has(r))) out.push("only renumbers its own choices");
  }
  // every value shown is printed in the row of the choice(s) that give it
  if (selects.length && selects.length === c.inputs.length && selects.every((s) => s.options.length && s.options.every((o) => o.quote.trim()))) {
    for (const r of runs) {
      const picked = selects.map((s) => s.options.find((o) => o.value === r.vars[vn(s.name)])).filter(Boolean) as CalcInput["options"];
      const support = picked.map((o) => `${o.label} ${o.quote}`).join(" \n ");
      const missing = numbersIn(r.v).filter((n) => !printedOn(n, support));
      if (missing.length) {
        out.push(`shows ${String(r.v)} for ${picked.map((o) => `"${o.label}"`).join(" + ")}, but that row's quote doesn't print ${missing.join(", ")}`);
        break;
      }
    }
  }
  return out;
}

// ── Worksheets ──

type WsExpr =
  | { k: "line"; l: string }
  | { k: "num"; v: number }
  | { k: "add"; xs: WsExpr[] }
  | { k: "sub"; a: WsExpr; b: WsExpr }
  | { k: "mul"; a: WsExpr; b: WsExpr }
  | { k: "div"; a: WsExpr; b: WsExpr }
  | { k: "max0"; a: WsExpr }
  | { k: "gt"; a: WsExpr; b: WsExpr; then: WsExpr; else: WsExpr };

export interface WsLine {
  label: string;
  text: string;
  expr: WsExpr | null;
  /** amounts printed on a line the person fills ("Enter: $768,700 if ... $640,600 if ...") */
  amounts: number[];
}

const L = "(\\d{1,2}[a-h]?)";
const line = (l: string): WsExpr => ({ k: "line", l: l.toLowerCase() });

/** One instruction: "enter the amount from line 7", "subtract line 11 from line 10", "multiply line 7 by 94% (0·94)", "enter -0-". */
function simpleOp(s: string): WsExpr | null {
  let m = s.match(new RegExp(`subtract line ${L} from line ${L}`));
  if (m) return { k: "sub", a: line(m[2]), b: line(m[1]) };
  m = s.match(new RegExp(`multiply line ${L} by [^(]*?\\(([\\d·]+)\\)`)) ?? s.match(new RegExp(`multiply line ${L} by ([\\d·]+)\\s*%`));
  if (m) {
    const v = Number(m[2].replace("·", "."));
    return { k: "mul", a: line(m[1]), b: { k: "num", v: /%/.test(m[0]) && !/\(/.test(m[0]) ? v / 100 : v } };
  }
  m = s.match(new RegExp(`(?:enter|use) the (?:amount|result) (?:from|on) line ${L}`));
  if (m) return line(m[1]);
  if (/enter\s*-0-/.test(s)) return { k: "num", v: 0 };
  return null;
}

function lineOp(text: string): WsExpr | null {
  // decimal points kept apart from sentence ends
  const s = text.toLowerCase().replace(/(\d)\.(\d)/g, "$1·$2").replace(/\s+/g, " ");
  const cmp = "(?:greater|more|larger) than";
  let m = s.match(new RegExp(`if line ${L} is ${cmp} line ${L}, ([^.]+)\\.\\s*(?:otherwise,?\\s*|if line \\2 is ${cmp} line \\1,\\s*)([^.]+)`));
  if (m) {
    const a = simpleOp(m[3]);
    const b = simpleOp(m[4]);
    if (a && b) return { k: "gt", a: line(m[1]), b: line(m[2]), then: a, else: b };
  }
  m = s.match(new RegExp(`divide [^.]*?\\bline ${L}(?: or line ${L})? by [^.]*?\\bline ${L}`));
  if (m) return { k: "div", a: m[2] ? { k: "add", xs: [line(m[1]), line(m[2])] } : line(m[1]), b: line(m[3]) };
  m = s.match(new RegExp(`subtract line ${L} from line ${L}`));
  if (m) {
    const e: WsExpr = { k: "sub", a: line(m[2]), b: line(m[1]) };
    return /enter\s*-0-/.test(s) ? { k: "max0", a: e } : e;
  }
  m = s.match(/\badd (?:the amounts (?:from|on) )?lines? ((?:\d{1,2}[a-h]?(?:\s*,\s*(?:and\s+)?|\s+and\s+)?)+)/);
  if (m) {
    const ls = m[1].match(/\d{1,2}[a-h]?/g) ?? [];
    if (ls.length >= 2) return { k: "add", xs: ls.map(line) };
  }
  m = s.match(new RegExp(`multiply line ${L} by`));
  if (m) return simpleOp(s);
  return null;
}

/** The numbered lines of a worksheet page: "2 Add lines 1a, 1b, and 1c. Enter the result here . . . 2 $". */
export function parseWorksheet(pageText: string): WsLine[] {
  const out: WsLine[] = [];
  let num = "";
  let buf: string[] = [];
  for (const raw of pageText.split("\n")) {
    const l = raw.trim();
    const n = l.match(/^(\d{1,2})\s+\S/);
    const sub = l.match(/^([a-h])\s+[A-Z]/);
    if (n && Number(n[1]) <= 40) {
      num = n[1];
      buf = [];
    } else if (sub) buf = [];
    buf.push(l);
    const end = l.match(/(?:^|[\s.])(\d{1,2}[a-h]?)\s*\$?\s*$/);
    if (!end || !num || !end[1].startsWith(num) || (end[1].length > num.length && !/[a-h]$/.test(end[1]))) continue;
    // a label that is only a number at the end of a sentence ("... on line 3") is not a line to fill
    if (!/(\.\s*){2,}\s*\d{1,2}[a-h]?\s*\$?\s*$|\$\s*$/.test(l) && !/\s\d{1,2}[a-h]?\s*\$\s*$/.test(l)) continue;
    const joined = buf.join(" ");
    const text = (/(?:\s*\.){2,}/.test(joined) ? joined.replace(/(?:\s*\.){2,}.*$/, "") : joined.replace(/\s+\d{1,2}[a-h]?\s*\$?\s*$/, "")).trim();
    const label = end[1].toLowerCase();
    if (!out.some((o) => o.label === label)) {
      const amounts = (text.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\$\s?\d+(?:\.\d+)?/g) ?? []).map((a) => Number(a.replace(/[$\s]/g, "")));
      out.push({ label, text, expr: lineOp(text), amounts });
    }
    buf = [];
  }
  return out;
}

export const isWorksheet = (ws: WsLine[]) => ws.length >= 3 && ws.some((w) => w.expr);

function refs(e: WsExpr, out = new Set<string>()): Set<string> {
  switch (e.k) {
    case "line":
      out.add(e.l);
      break;
    case "num":
      break;
    case "add":
      e.xs.forEach((x) => refs(x, out));
      break;
    case "max0":
      refs(e.a, out);
      break;
    case "gt":
      [e.a, e.b, e.then, e.else].forEach((x) => refs(x, out));
      break;
    default:
      refs(e.a, out);
      refs(e.b, out);
  }
  return out;
}

/** The lines a result line is worked out from (itself included). */
function closure(ws: WsLine[], label: string): Set<string> {
  const by = new Map(ws.map((w) => [w.label, w]));
  const seen = new Set<string>();
  const visit = (l: string) => {
    if (seen.has(l)) return;
    seen.add(l);
    const e = by.get(l)?.expr;
    if (e) for (const r of refs(e)) visit(r);
  };
  visit(label);
  return seen;
}

function evalWs(ws: WsLine[], label: string, leaf: (l: string) => number): number {
  const by = new Map(ws.map((w) => [w.label, w]));
  const memo = new Map<string, number>();
  const ev = (e: WsExpr, depth: number): number => {
    switch (e.k) {
      case "num":
        return e.v;
      case "line":
        return get(e.l, depth + 1);
      case "add":
        return e.xs.reduce((s, x) => s + ev(x, depth), 0);
      case "sub":
        return ev(e.a, depth) - ev(e.b, depth);
      case "mul":
        return ev(e.a, depth) * ev(e.b, depth);
      case "div": {
        const b = ev(e.b, depth);
        return b ? ev(e.a, depth) / b : 0;
      }
      case "max0":
        return Math.max(0, ev(e.a, depth));
      case "gt":
        return ev(e.a, depth) > ev(e.b, depth) ? ev(e.then, depth) : ev(e.else, depth);
    }
  };
  const get = (l: string, depth: number): number => {
    if (memo.has(l)) return memo.get(l)!;
    const w = by.get(l);
    const v = depth > 30 || !w?.expr ? leaf(l) : ev(w.expr, depth);
    memo.set(l, v);
    return v;
  };
  return get(label, 0);
}

const show = (e: WsExpr): string => {
  switch (e.k) {
    case "line":
      return e.l;
    case "num":
      return String(e.v);
    case "add":
      return e.xs.map(show).join(" + ");
    case "sub":
      return `${show(e.a)} - ${show(e.b)}`;
    case "mul":
      return `${show(e.a)} * ${show(e.b)}`;
    case "div":
      return `(${show(e.a)}) / ${show(e.b)}`;
    case "max0":
      return `max(0, ${show(e.a)})`;
    case "gt":
      return `${show(e.a)} > ${show(e.b)} ? ${show(e.then)} : ${show(e.else)}`;
  }
};

/** The worksheet's arithmetic in one line per computed line, for the follow-up ("line 2 = 1a + 1b + 1c; ..."). */
export function worksheetText(ws: WsLine[], result?: string): string {
  const keep = result ? closure(ws, result) : null;
  return ws.filter((w) => w.expr && (!keep || keep.has(w.label))).map((w) => `line ${w.label} = ${show(w.expr!)}`).join("; ");
}

const GENERIC = new Set(["line", "enter", "amount", "result", "here", "estimate", "your", "total", "number"].map(stem));
const descStems = (s: string) => new Set(contentWords(s).map(stem).filter((w) => w && !GENERIC.has(w) && !/^\d/.test(w)));

/** Which printed line an input asks for: "Line 1a: Qualified tips", name line1a, or the line whose words its label repeats. */
function lineOfInput(i: CalcInput, ws: WsLine[]): string | null {
  const labels = new Set(ws.map((w) => w.label));
  const explicit = `${i.label} ${i.name}`.match(/\b(?:line|ln\.?)[\s_]*(\d{1,2}[a-h]?)\b/i) ?? i.label.match(/^\s*(\d{1,2}[a-h]?)\s*[:.)-]/) ?? i.name.match(/^(?:line|l)_?(\d{1,2}[a-h]?)$/i);
  if (explicit && labels.has(explicit[1].toLowerCase())) return explicit[1].toLowerCase();
  const want = descStems(i.label);
  if (want.size < 1) return null;
  const hits = (text: string) => {
    const have = descStems(text);
    let n = 0;
    for (const s of want) if (have.has(s)) n++;
    return n;
  };
  // the line's own name (its first sentence: "11 Standard deduction.") counts first, then its first words
  const scored = ws
    .map((w) => ({ l: w.label, name: hits(w.text.split(/\.\s/)[0]), near: hits(w.text.slice(0, 160)) }))
    .sort((a, b) => b.name - a.name || b.near - a.near);
  const [best, next] = scored;
  if (!best) return null;
  const by = best.name ? "name" : "near";
  if (best[by] / want.size < 0.5 || (next && next.name === best.name && next.near === best.near)) return null;
  return best.l;
}

/** The line the calculator works out: "line 15" in its result label or title, else the line its quote is from. */
function resultLine(c: CalcSpec, ws: WsLine[]): string | null {
  const labels = new Set(ws.map((w) => w.label));
  const said = `${c.resultLabel} ${c.title}`.match(/\bline\s*(\d{1,2}[a-h]?)\b/i);
  if (said && labels.has(said[1].toLowerCase())) return said[1].toLowerCase();
  // a quote that starts with its line's number ("15 Add lines 2, 4, 5, and 14 ...")
  const lead = c.quote.match(/^\s*(\d{1,2}[a-h]?)\s+[A-Z]/)?.[1]?.toLowerCase();
  if (lead && labels.has(lead)) return lead;
  const q = normalize(c.quote.replace(/^\s*\d{1,2}[a-h]?\s+(?=[A-Z])/, "")).s.slice(0, 60);
  if (q.length >= 12) {
    const hit = ws.find((w) => normalize(w.text).s.includes(q));
    if (hit) return hit.label;
  }
  return null;
}

/**
 * 3: a calculator on a worksheet page against the page's printed arithmetic. Returns faults, plus the
 * worksheet's arithmetic for the result line (for a rewrite) when the calculator could be read.
 */
export function worksheetFaults(c: CalcSpec, pages: PageLike[], citedPage: number | null): { faults: string[]; arithmetic: string; result: string | null } {
  const page = pages.find((p) => p.n === citedPage);
  const ws = page ? parseWorksheet(page.text) : [];
  if (!isWorksheet(ws)) return { faults: [], arithmetic: "", result: null };
  const result = resultLine(c, ws);
  if (!result) return { faults: [], arithmetic: worksheetText(ws), result: null };
  const arithmetic = worksheetText(ws, result);
  const reach = closure(ws, result);
  const numbers = c.inputs.filter((i) => i.kind === "number");
  const mapped = numbers.map((i) => ({ i, l: lineOfInput(i, ws) }));
  const known = mapped.filter((m) => m.l) as { i: CalcInput; l: string }[];
  const faults: string[] = [];
  if (numbers.length && known.length * 2 < numbers.length) faults.push(`its inputs don't follow the worksheet's numbered lines (${numbers.length - known.length} of ${numbers.length} name no printed line)`);
  if (!known.length) return { faults, arithmetic, result };
  // leaves: an input's line is a value in its own right, even when the worksheet computes it
  // an input for the result line itself asks the person for the answer it should work out
  for (const k of known) if (k.l === result) faults.push(`"${k.i.label}" asks for line ${result}, the result it should work out`);
  const asLeaf = new Set(known.map((k) => k.l).filter((l) => l !== result));
  const wsCut = ws.map((w) => (asLeaf.has(w.label) ? { ...w, expr: null } : w));
  const by = new Map(ws.map((w) => [w.label, w]));
  const leafs = [...closure(wsCut, result)].filter((l) => !wsCut.find((w) => w.label === l)?.expr);
  const unmappedLeafs = leafs.filter((l) => !asLeaf.has(l));
  const rand = rng(7919);
  const pick = (l: string) => {
    const a = by.get(l)?.amounts ?? [];
    // a line that prints its amounts ("Enter: $768,700 if ... $640,600 if ...") takes one of them; a
    // line the calculator never asks for is mostly empty (the person has nothing to enter there)
    if (a.length) return a[Math.floor(rand() * a.length)];
    return rand() < 0.7 ? 0 : Math.round(rand() * 80000);
  };
  const selects = c.inputs.filter((i) => i.kind === "select");
  const signs = (f: (vals: Map<string, number>, extra: Record<string, Value>) => number | null, i: CalcInput, l: string) => {
    const seen = new Set<number>();
    for (let k = 0; k < 48; k++) {
      const vals = new Map<string, number>();
      for (const m of known) vals.set(m.l, Math.round(rand() * 60000));
      for (const u of unmappedLeafs) vals.set(u, pick(u));
      const extra: Record<string, Value> = {};
      for (const s of selects) if (s.options.length) extra[vn(s.name)] = s.options[Math.floor(rand() * s.options.length)].value;
      for (const n of numbers) if (!known.some((m) => m.i === n)) extra[vn(n.name)] = Math.round(rand() * 60000);
      const a = f(vals, extra);
      vals.set(l, (vals.get(l) ?? 0) + 2500);
      const b = f(vals, extra);
      if (a == null || b == null) continue;
      const d = b - a;
      seen.add(Math.abs(d) < 1e-6 ? 0 : Math.sign(d));
    }
    return seen;
  };
  const wsValue = (vals: Map<string, number>) => evalWs(wsCut, result, (l) => vals.get(l) ?? 0);
  const calcValue = (vals: Map<string, number>, extra: Record<string, Value>) => {
    const vars: Record<string, Value> = { ...extra };
    for (const m of known) vars[vn(m.i.name)] = vals.get(m.l) ?? 0;
    return num(tryEvaluate(c.formula, vars).value);
  };
  for (const m of known) {
    const want = reach.has(m.l) ? signs((v) => wsValue(v), m.i, m.l) : new Set([0]);
    const got = signs(calcValue, m.i, m.l);
    const bad = [...got].filter((s) => !want.has(s));
    if (bad.length) {
      const how = bad.includes(1) ? "raises" : bad.includes(-1) ? "lowers" : "doesn't change";
      const should = !reach.has(m.l) ? `line ${m.l} is not one of the lines line ${result} is worked out from` : want.has(1) && !want.has(-1) ? `the worksheet adds line ${m.l} into line ${result}` : want.has(-1) && !want.has(1) ? `the worksheet subtracts or only compares line ${m.l} on the way to line ${result}` : want.size === 1 && want.has(0) ? `line ${m.l} never moves line ${result} in the worksheet` : `the worksheet ${[...want].map((s) => (s > 0 ? "raises" : s < 0 ? "lowers" : "keeps")).join(" or ")} it`;
      faults.push(`"${m.i.label}" (line ${m.l}) ${how} the result, but ${should}`);
    }
  }
  // every line the result reads is an input: the values must agree
  if (!faults.length && !unmappedLeafs.length && !selects.length) {
    for (let k = 0; k < 16; k++) {
      const vals = new Map<string, number>();
      for (const m of known) vals.set(m.l, Math.round(rand() * 60000) + 1);
      const want = wsValue(vals);
      const got = calcValue(vals, {});
      if (got == null || Math.abs(got - want) > Math.max(1, Math.abs(want) * 0.01)) {
        faults.push(`gives ${got ?? "nothing"} where the worksheet's lines give ${Math.round(want * 100) / 100}`);
        break;
      }
    }
  }
  return { faults, arithmetic, result };
}

/** All of the above for one calculator: [] when it can be trusted. */
export function calcProblems(c: CalcSpec, pages: PageLike[], citedPage: number | null): { faults: string[]; arithmetic: string } {
  const ws = worksheetFaults(c, pages, citedPage);
  return { faults: [...behaviourFaults(c), ...ws.faults], arithmetic: ws.arithmetic };
}

/** Names a formula reads (for callers that need to know whether a calculator is wired at all). */
export const readsAny = (c: CalcSpec) => formulaVars(c.formula).length > 0;

/** A Calculator statement and its inputs as a CalcSpec (null when it isn't one). */
export function specFromStatements(name: string, latest: Map<string, string>, splitArgs: (s: string) => string[]): CalcSpec | null {
  const CALL = /^(\s*)(\$?[A-Za-z_]\w*)(\s*=\s*)([A-Z]\w*)\(([\s\S]*)\)\s*$/;
  const call = (n: string) => {
    const m = latest.get(n)?.match(CALL);
    return m ? { type: m[4], args: splitArgs(m[5]) } : null;
  };
  const s = (a: string | undefined) => (a && /^"(?:[^"\\]|\\.)*"$/.test(a.trim()) ? (JSON.parse(a.trim()) as string) : "");
  const refs = (a: string | undefined) => a?.match(/^\[\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*\]$/)?.[1].split(/\s*,\s*/) ?? [];
  const c = call(name);
  if (!c || c.type !== "Calculator") return null;
  const inputs: CalcInput[] = [];
  for (const i of refs(c.args[1])) {
    const ic = call(i);
    if (!ic) continue;
    if (ic.type === "NumberInput") inputs.push({ kind: "number", name: s(ic.args[0]), label: s(ic.args[1]), options: [] });
    else if (ic.type === "SelectInput")
      inputs.push({
        kind: "select",
        name: s(ic.args[0]),
        label: s(ic.args[1]),
        options: refs(ic.args[2]).flatMap((o) => {
          const oc = call(o);
          if (!oc || oc.type !== "Option") return [];
          const raw = oc.args[1]?.trim() ?? "";
          const value: Value = /^"/.test(raw) ? s(raw) : Number(raw);
          return [{ label: s(oc.args[0]), value, quote: s(oc.args[3]) }];
        }),
      });
  }
  const page = Number(c.args[5]);
  return { title: s(c.args[0]), formula: s(c.args[2]), resultLabel: s(c.args[3]), page: Number.isFinite(page) ? page : null, quote: s(c.args[6]), inputs };
}
