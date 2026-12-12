// The app's shape, enforced in code once a new app has finished streaming (the prompt asks for all of
// this, and the model doesn't always comply):
// - a tab part that can't work is dropped: it reads a name nothing defines (a DocSearch wired to an
//   undefined `search_results`), or it is a DocSearch in a document short enough to be read whole;
// - a tool shown twice is kept once: the same statement, or the same kind with the same title, in a
//   later tab;
// - tabs with the same title are merged, empty tabs are dropped, and tabs past the fifth are merged
//   into the fifth.
// Changed statements are returned to be sent again (a later statement with a name replaces the earlier).

import { CALL, HEAD, listRefs, splitArgs, stripStrings } from "./tidy";
import { calcFaults, planTools, variantRow } from "./coverage";
import { calcProblems, specFromStatements } from "./calcs";
import { formulaNumbers, printedOn } from "@/lib/expr";
import type { DocPayload } from "@/lib/llm";

const MAX_TABS = 5;
/** Short text parts: two with the same title can still say different things. */
const NOTES = new Set(["Callout", "Text", "PageChip"]);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const title = (st: string | undefined) => norm(st?.match(/\(\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "");

export function enforceStructure(sent: string[], opts: { excerpt: boolean }): { statements: string[]; notes: string[] } {
  const latest = new Map<string, string>();
  const types = new Map<string, string>();
  for (const st of sent) {
    const m = st.match(HEAD);
    if (!m) continue;
    latest.set(m[1], st);
    if (m[2]) types.set(m[1], m[2]);
  }
  const root = latest.get("root");
  const rm = root?.match(CALL);
  if (!root || !rm || rm[4] !== "ManualApp") return { statements: [], notes: [] };
  const rootArgs = splitArgs(rm[5]);
  const notes: string[] = [];

  /** Names a statement reads outside its strings: list items and bare references (not members, not calls). */
  const undefinedRefs = (name: string, seen = new Set<string>()): string[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    const st = latest.get(name);
    if (!st) return [name];
    const body = stripStrings(st.replace(HEAD, ""));
    const ids = [...body.matchAll(/(?<![.\w$])([A-Za-z_]\w*)(?![\w(])(?!\s*\()/g)].map((m) => m[1]).filter((x) => !["true", "false", "null"].includes(x));
    return ids.filter((x) => !latest.has(x));
  };

  // Tabs in root order, with their children.
  const tabs: { name: string; args: string[]; children: string[] }[] = [];
  for (const name of listRefs(rootArgs[3])) {
    const st = latest.get(name);
    const m = st?.match(CALL);
    if (!m || m[4] !== "Section") {
      notes.push(`not a tab: ${name}`);
      continue;
    }
    const args = splitArgs(m[5]);
    tabs.push({ name, args, children: listRefs(args[1]) });
  }

  const seenTool = new Set<string>();
  const seenKey = new Set<string>();
  for (const tab of tabs) {
    tab.children = tab.children.filter((c) => {
      const type = types.get(c) ?? "";
      if (type === "DocSearch" && !opts.excerpt) return notes.push(`search in a short document: ${c}`), false;
      const missing = undefinedRefs(c);
      if (latest.has(c) && missing.length) return notes.push(`${c} reads undefined ${missing.join(", ")}`), false;
      const key = `${type}|${title(latest.get(c))}`;
      const byTitle = !!title(latest.get(c)) && !NOTES.has(type) && seenKey.has(key);
      if (seenTool.has(c) || byTitle) return notes.push(`shown twice: ${c}`), false;
      seenTool.add(c);
      seenKey.add(key);
      return true;
    });
  }

  // Same-titled tabs merge into the first; empty tabs go; tabs past the fifth merge into the fifth.
  const kept: typeof tabs = [];
  for (const tab of tabs) {
    const same = kept.find((k) => title(latest.get(k.name)) === title(latest.get(tab.name)));
    if (same) {
      same.children.push(...tab.children);
      notes.push(`same tab title: ${tab.name} merged into ${same.name}`);
    } else if (tab.children.length) kept.push(tab);
    else notes.push(`empty tab: ${tab.name}`);
  }
  while (kept.length > MAX_TABS) {
    const extra = kept.pop()!;
    kept[MAX_TABS - 1].children.push(...extra.children);
    notes.push(`over ${MAX_TABS} tabs: ${extra.name} merged into ${kept[MAX_TABS - 1].name}`);
  }
  if (!notes.length || !kept.length) return { statements: [], notes: [] };

  const out: string[] = [];
  for (const tab of kept) {
    const old = latest.get(tab.name)!;
    const args = [...tab.args];
    args[1] = `[${tab.children.join(", ")}]`;
    const m = old.match(CALL)!;
    const next = `${m[1]}${tab.name}${m[3]}Section(${args.join(", ")})`;
    if (next !== old) out.push(next);
  }
  const names = kept.map((t) => t.name);
  if (names.join(",") !== listRefs(rootArgs[3]).join(",")) {
    rootArgs[3] = `[${names.join(", ")}]`;
    out.unshift(`${rm[1]}root${rm[3]}ManualApp(${rootArgs.join(", ")})`);
  }
  return { statements: out, notes };
}

// ── Component guards: the right tool for the content (run before enforceStructure) ──
// - a TurnTracker in a document that is not a game becomes a StepWizard (its Phases become Steps);
// - a Checklist of caps ("Breakfast: $15 max") becomes a Table: nothing there is a task to tick;
// - a scoring Calculator filed under a setup tab moves to the scoring (or play) tab;
// - a Rule whose answer only repeats its question is left out of its RuleLookup;
// - a CheckItem group used as a note ("None are dishwasher-safe.") goes back into the item's label;
// - a long document's DocSearch is wired to the search_doc Query (and added when missing).

export interface GuardContext {
  excerpt: boolean;
  /** the whole document text (game cues) */
  docText: string;
  /** the pages, to find the table row an ungrouped variant item was copied from */
  doc?: DocPayload;
  /** the model's # plan lines: which tab each tool was planned for */
  plan?: string[];
  /** the last pass, after the follow-up: what still can't work is left out */
  final?: boolean;
}

/** Does the document read like a game (players, rounds or turns, the word game)? */
export function isGameText(text: string): boolean {
  const n = (re: RegExp) => (text.match(re) ?? []).length;
  return n(/\bplayers?\b/gi) >= 6 && n(/\b(rounds?|turns?)\b/gi) >= 4 && n(/\bgames?\b/gi) >= 2;
}

const CAP_LABEL = /\b(max|maximum|limit|cap|up to|no more than|at most)\b/i;
/** "Breakfast: $15 max", "Lodging cap $180", "Daily maximum $83": a limit, not a task. */
export const isCapLabel = (label: string) =>
  /\d/.test(label) &&
  (CAP_LABEL.test(label) ||
    /^[^:]{1,40}:\s*[$€£]?\s?\d[\d,.]*\s*\S{0,6}\s*$/.test(label) ||
    // ends with an amount: "Tier 1: Breakfast $15", "Lodging $180 per night"
    /[$€£]\s?\d[\d,.]*\s*(per \w+|each|a day|a night|\/\s?\w+)?\s*$/i.test(label));
const SETUP_TAB = /\b(set ?up|prepar|before|start|getting started)/i;
const SCORE_TEXT = /\b(scor\w*|renown|victory|points?|vp)\b/i;
const VARIANT_GROUP = /\d|\b(tier|level|class|size|model|type|region|zone|player|mode)\b/i;

const strArg = (a: string | undefined) => (a && /^"(?:[^"\\]|\\.)*"$/.test(a.trim()) ? (JSON.parse(a.trim()) as string) : null);
const lit = (s: string) => JSON.stringify(s);
const contentSet = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !/^(the|and|for|you|your|can|does|what|when|how|are|with|this|that|from|any|will)$/.test(w)));

/** The answer says nothing the question doesn't. */
export function echoes(answer: string, question: string): boolean {
  const a = contentSet(answer);
  const q = contentSet(question);
  if (!a.size) return true;
  let shared = 0;
  for (const w of a) if (q.has(w)) shared++;
  return shared / a.size >= 0.85;
}

export function applyGuards(sent: string[], ctx: GuardContext): { statements: string[]; notes: string[] } {
  const latest = new Map<string, string>();
  const types = new Map<string, string>();
  for (const st of sent) {
    const m = st.match(HEAD);
    if (!m) continue;
    latest.set(m[1], st);
    if (m[2]) types.set(m[1], m[2]);
  }
  const root = latest.get("root");
  const rm = root?.match(CALL);
  if (!root || !rm || rm[4] !== "ManualApp") return { statements: [], notes: [] };
  const notes: string[] = [];
  const out = new Map<string, string>();
  const put = (name: string, st: string) => {
    latest.set(name, st);
    out.set(name, st);
    const t = st.match(CALL)?.[4];
    if (t) types.set(name, t);
  };
  const argsOf = (name: string) => {
    const m = latest.get(name)?.match(CALL);
    return m ? { m, args: splitArgs(m[5]) } : null;
  };
  const write = (m: RegExpMatchArray, name: string, type: string, args: string[]) => `${m[1]}${name}${m[3]}${type}(${args.join(", ")})`;
  const docKind = strArg(splitArgs(rm[5])[2]) ?? "";

  // 0. A tool the model wrote but listed in no tab goes to the tab its plan line put it in (else the last tab).
  const TOOLS = new Set(["Quiz", "Interview", "BettingTracker", "CodeLookup", "RuleLookup", "Calculator", "StepWizard", "Checklist", "TroubleshootTree", "FormWizard", "TurnTracker", "Table", "DocSearch"]);
  {
    const listed = new Set([...latest.values()].flatMap((st) => { const m = st.match(CALL); return m ? splitArgs(m[5]).flatMap(listRefs) : []; }));
    const tabs = listRefs(splitArgs(rm[5])[3]).filter((t) => types.get(t) === "Section");
    const planned = ctx.plan ? planTools(ctx.plan) : [];
    for (const [name, type] of [...types]) {
      if (!TOOLS.has(type) || listed.has(name) || !tabs.length) continue;
      const want = planned.find((p) => p.tool === type)?.tab ?? "";
      const tab = tabs.find((t) => norm(strArg(argsOf(t)?.args[0]) ?? "") === norm(want)) ?? tabs[tabs.length - 1];
      const s = argsOf(tab)!;
      const args = [...s.args];
      args[1] = `[${[...listRefs(args[1]), name].join(", ")}]`;
      put(tab, write(s.m, tab, "Section", args));
      listed.add(name);
      notes.push(`${type} ${name} listed in no tab -> ${tab}`);
    }
  }

  // 1. Turn tracker on a document that isn't a game.
  if (docKind !== "rulebook" && !isGameText(ctx.docText)) {
    for (const [name, type] of [...types]) {
      if (type !== "TurnTracker") continue;
      const t = argsOf(name);
      if (!t) continue;
      const phases = listRefs(t.args[1]);
      for (const ph of phases) {
        const p = argsOf(ph);
        if (!p || p.m[4] !== "Phase") continue;
        // Phase(name, detail, page, quote) -> Step(title, page, quote, detail)
        put(ph, write(p.m, ph, "Step", [p.args[0], p.args[2] ?? "null", p.args[3] ?? '""', p.args[1] ?? '""']));
      }
      const end = strArg(t.args[4]);
      put(name, write(t.m, name, "StepWizard", [t.args[0], t.args[1], ...(end ? [lit(end)] : [])]));
      notes.push(`turn tracker in a ${docKind || "non-game"} document: ${name} -> StepWizard`);
    }
  }

  // 1b. An Interview asks only what its lines can use: yes/no, numbers, choices, and the details a
  // form asks for (a name, an address, a reference: text; a date), which a line copies into its box.
  // An Ask of any other kind can't be worked into a line, so it and the lines that only copy it are
  // left out.
  for (const [name, type] of [...types]) {
    if (type !== "Interview") continue;
    const iv = argsOf(name);
    if (!iv) continue;
    const asks = listRefs(iv.args[1]);
    const drop = asks.filter((q) => { const k = strArg(argsOf(q)?.args[2]); return argsOf(q)?.m[4] === "Ask" && !!k && !["yesno", "number", "select", "text", "date"].includes(k); });
    if (!drop.length) continue;
    const gone = new Set(drop.flatMap((q) => [q, strArg(argsOf(q)?.args[0]) ?? q]));
    const outs = listRefs(iv.args[2]);
    const dropOut = outs.filter((o) => { const v = (strArg(argsOf(o)?.args[1]) ?? "").match(/[A-Za-z_]\w*/g) ?? []; return v.length > 0 && v.every((x) => gone.has(x)); });
    const args = [...iv.args];
    args[1] = `[${asks.filter((q) => !drop.includes(q)).join(", ")}]`;
    if (dropOut.length) args[2] = `[${outs.filter((o) => !dropOut.includes(o)).join(", ")}]`;
    put(name, write(iv.m, name, "Interview", args));
    notes.push(`questions an Interview can't compute with: ${[...drop, ...dropOut].join(", ")} left out`);
  }

  // 2. A checklist of caps is reference data.
  for (const [name, type] of [...types]) {
    if (type !== "Checklist") continue;
    const c = argsOf(name);
    if (!c) continue;
    const items = listRefs(c.args[1]).map((x) => ({ x, a: argsOf(x) })).filter((i) => i.a?.m[4] === "CheckItem");
    const labels = items.map((i) => strArg(i.a!.args[0]) ?? "");
    const caps = labels.filter(isCapLabel).length;
    if (items.length < 2 || caps < Math.max(2, Math.ceil(items.length * 0.67))) continue;
    const rows = labels.map((l) => {
      const colon = l.indexOf(":");
      if (colon > 0) return [l.slice(0, colon).trim(), l.slice(colon + 1).trim()];
      const num = l.search(/[$€£]?\s?\d/);
      return num > 0 ? [l.slice(0, num).trim(), l.slice(num).trim()] : [l, ""];
    });
    const first = items[0].a!.args;
    put(name, write(c.m, name, "Table", [c.args[0], '["Item", "Limit"]', `[${rows.map((r) => `[${r.map(lit).join(", ")}]`).join(", ")}]`, first[1] ?? "null", first[2] ?? '""']));
    notes.push(`checklist of caps: ${name} -> Table`);
  }

  // Tabs and their children, for the moves below.
  const tabs = listRefs(splitArgs(rm[5])[3]).filter((t) => types.get(t) === "Section");
  const kidsOf = (tab: string) => listRefs(argsOf(tab)?.args[1]);
  const setKids = (tab: string, kids: string[]) => {
    const s = argsOf(tab)!;
    s.args[1] = `[${kids.join(", ")}]`;
    put(tab, write(s.m, tab, "Section", s.args));
  };
  const tabTitle = (tab: string) => strArg(argsOf(tab)?.args[0]) ?? "";

  // 3. A scoring calculator in a setup tab.
  const scoreTab = tabs.find((t) => /scor|final|end/i.test(tabTitle(t))) ?? tabs.find((t) => kidsOf(t).some((k) => types.get(k) === "TurnTracker")) ?? tabs.find((t) => /play|turn|round/i.test(tabTitle(t)));
  for (const tab of tabs) {
    if (!SETUP_TAB.test(tabTitle(tab)) || !scoreTab || scoreTab === tab) continue;
    const kids = kidsOf(tab);
    const move = kids.filter((k) => {
      if (types.get(k) !== "Calculator") return false;
      const c = argsOf(k)!;
      const own = [c.args[0], c.args[3], c.args[6]].map((a) => strArg(a) ?? "").join(" ");
      return SCORE_TEXT.test(own) && !/\bstart(ing)?\b|\bsetup\b/i.test(strArg(c.args[0]) ?? "");
    });
    if (!move.length) continue;
    setKids(tab, kids.filter((k) => !move.includes(k)));
    setKids(scoreTab, [...kidsOf(scoreTab), ...move.filter((k) => !kidsOf(scoreTab).includes(k))]);
    notes.push(`scoring calculator in a setup tab: ${move.join(", ")} -> ${scoreTab}`);
  }

  // 3b. The tool that answers the document's main job leaves no copy of itself next to it: a form app
  // with an Interview drops a FormWizard that asks the same things again, a hand of betting rounds
  // drops a turn tracker of the same rounds, a game has no form to fill, and practice questions
  // belong to a code people are tested on (or a game), never to a form, a procedure or a device manual.
  const hasInterview = [...types.values()].includes("Interview");
  const hasBetting = [...types.values()].includes("BettingTracker");
  for (const tab of tabs) {
    const kids = kidsOf(tab);
    const drop = kids.filter(
      (k) =>
        (types.get(k) === "FormWizard" && (hasInterview || docKind === "rulebook")) ||
        (types.get(k) === "TurnTracker" && hasBetting) ||
        (types.get(k) === "Quiz" && ["form", "procedure", "manual"].includes(docKind)),
    );
    if (!drop.length) continue;
    setKids(tab, kids.filter((k) => !drop.includes(k)));
    notes.push(`${drop.map((k) => `${types.get(k)} ${k}`).join(", ")} beside the main tool of a ${docKind || "document"}: left out`);
  }

  // 3b'. A calculator that only repeats the choice (formula = its one select, every option's value the
  // number in its label: "4 players" -> 4) works nothing out.
  for (const tab of tabs) {
    const kids = kidsOf(tab);
    const echo = kids.filter((k) => {
      if (types.get(k) !== "Calculator") return false;
      const c = argsOf(k)!;
      const inputs = listRefs(c.args[1]);
      if (inputs.length !== 1 || (strArg(c.args[2]) ?? "").trim() !== strArg(argsOf(inputs[0])?.args[0])) return false;
      const opts = listRefs(argsOf(inputs[0])?.args[2]).map((o) => argsOf(o)?.args ?? []);
      return opts.length > 1 && opts.every((o) => { const n = (strArg(o[0]) ?? "").match(/\d+(?:\.\d+)?/)?.[0]; return n != null && Number(n) === Number(o[1]); });
    });
    if (!echo.length) continue;
    setKids(tab, kids.filter((k) => !echo.includes(k)));
    notes.push(`calculator that only repeats the choice: ${echo.join(", ")} left out`);
  }

  // 3b''. After the follow-up, a calculator whose formula still reads undefined names, ignores one of
  // its inputs or skips the arithmetic its quote prints ("Divide ... by ...") would show a wrong
  // number with a citation: it is left out.
  if (ctx.final) {
    for (const tab of tabs) {
      const kids = kidsOf(tab);
      const wrong = kids.filter((k) => {
        if (types.get(k) !== "Calculator") return false;
        const c = argsOf(k)!;
        const f = calcFaults(strArg(c.args[2]) ?? "", strArg(c.args[6]) ?? "", listRefs(c.args[1]).map((i) => strArg(argsOf(i)?.args[0]) ?? ""));
        // constants that aren't on the cited page (a table typed into the formula): the app would say "Check this result"
        const options = new Set(listRefs(c.args[1]).flatMap((i) => listRefs(argsOf(i)?.args[2])).map((o) => Number(argsOf(o)?.args[1])));
        const pageText = ctx.doc?.pages.find((p) => p.n === Number(c.args[5]))?.text;
        const unbacked = pageText == null ? [] : formulaNumbers(strArg(c.args[2]) ?? "").filter((n) => !options.has(n) && !printedOn(n, pageText));
        // what it computes: a constant, an echo, a value its row doesn't print, arithmetic against its worksheet
        const spec = specFromStatements(k, latest, splitArgs);
        const run = spec && ctx.doc ? calcProblems(spec, ctx.doc.pages, Number(c.args[5])).faults : [];
        if (run.length) notes.push(`${k}: ${run.join("; ")}`);
        // a calculator that answers with words ("x the fees paid …"), not a number, is a lookup, not a calculation
        const words = /[?:]\s*"/.test(strArg(c.args[2]) ?? "") || /^\s*"/.test(strArg(c.args[2]) ?? "");
        if (words) notes.push(`${k}: answers with words, not a number`);
        return f.undef.length + f.ops.length + f.unread.length + unbacked.length + run.length + (words ? 1 : 0) > 0;
      });
      if (!wrong.length) continue;
      setKids(tab, kids.filter((k) => !wrong.includes(k)));
      notes.push(`calculator whose formula doesn't follow its inputs, its quote or its page: ${wrong.join(", ")} left out`);
    }
  }

  // 3c. The tab of the main job comes first (an Interview, a BettingTracker, a code's Quiz), and it
  // opens on that tool: a Text, Callout or Table in front of it moves behind it.
  const HERO = (k: string) => types.get(k) === "Interview" || types.get(k) === "BettingTracker" || (types.get(k) === "Quiz" && docKind === "code");
  const heroTab = tabs.find((t) => kidsOf(t).some(HERO));
  if (heroTab && heroTab !== tabs[0]) {
    const order = [heroTab, ...tabs.filter((t) => t !== heroTab)];
    const ra = splitArgs(rm[5]);
    const rest = listRefs(ra[3]).filter((t) => !order.includes(t));
    ra[3] = `[${[...order, ...rest].join(", ")}]`;
    put("root", write(rm, "root", "ManualApp", ra));
    tabs.splice(0, tabs.length, ...order);
    notes.push(`main tool's tab first: ${heroTab}`);
  }
  const first = tabs[0];
  if (first) {
    const kids = kidsOf(first);
    const NOTE = new Set(["Text", "Callout", "Table", "PageChip"]);
    const hero = kids.findIndex(HERO);
    const lead = hero >= 0 ? hero : kids.findIndex((k) => !NOTE.has(types.get(k) ?? ""));
    if (lead > 0) {
      setKids(first, [...kids.slice(lead, lead + 1), ...kids.slice(0, lead), ...kids.slice(lead + 1)]);
      notes.push(`first tab opens on ${kids[lead]}`);
    }
  }

  // 4. Rules that only repeat their question.
  for (const [name, type] of [...types]) {
    if (type !== "RuleLookup") continue;
    const l = argsOf(name)!;
    const rules = listRefs(l.args[1]);
    const keep = rules.filter((r) => {
      const a = argsOf(r);
      if (!a || a.m[4] !== "Rule") return true;
      return !echoes(strArg(a.args[1]) ?? "", strArg(a.args[0]) ?? "");
    });
    if (keep.length === rules.length || !keep.length) continue;
    l.args[1] = `[${keep.join(", ")}]`;
    put(name, write(l.m, name, "RuleLookup", l.args));
    notes.push(`rules that repeat their question: ${rules.filter((r) => !keep.includes(r)).join(", ")}`);
  }

  // 5. A CheckItem group that is really a note.
  for (const [name, type] of [...types]) {
    if (type !== "Checklist") continue;
    const items = listRefs(argsOf(name)?.args[1]).filter((x) => types.get(x) === "CheckItem");
    const groups = new Map<string, string[]>();
    for (const x of items) {
      const g = strArg(argsOf(x)!.args[3]);
      if (g) groups.set(g, [...(groups.get(g) ?? []), x]);
    }
    for (const [g, xs] of groups) {
      const note = /[.!]\s*$/.test(g) || g.split(/\s+/).length > 5 || (xs.length === 1 && !VARIANT_GROUP.test(g) && groups.size > 1);
      if (!note) continue;
      for (const x of xs) {
        const a = argsOf(x)!;
        const label = strArg(a.args[0]) ?? "";
        const sentence = /[.!]\s*$/.test(g) && g.split(/\s+/).length <= 14 && !label.toLowerCase().includes(g.toLowerCase().replace(/[.!]\s*$/, ""));
        a.args[0] = lit(sentence ? `${label.replace(/[.\s]*$/, "")}. ${g}` : label);
        put(x, write(a.m, x, "CheckItem", a.args.slice(0, 3)));
      }
      notes.push(`checklist note used as a group heading: ${xs.join(", ")}`);
    }
  }

  // 7. A turn tracker whose end condition names the last round ("After round 6") gets that maxRounds.
  for (const [name, type] of [...types]) {
    if (type !== "TurnTracker") continue;
    const a = argsOf(name);
    const round = (strArg(a?.args[4]) ?? "").match(/\b(?:after|end of|at the end of)\s+(?:the\s+)?(?:round|turn)\s+(\d{1,2})\b/i);
    if (!a || !round || /^\d+$/.test(a.args[7]?.trim() ?? "")) continue;
    const args = [...a.args];
    while (args.length < 7) args.push("null");
    args[7] = round[1];
    put(name, write(a.m, name, type, args));
    notes.push(`turn tracker without its last round: ${name} maxRounds ${round[1]}`);
  }

  // 8. A cap field checked against daily or nightly caps says so in its label ("Meal and incidental
  // total" read against "$83 a day" makes the user enter a trip total).
  for (const [name, type] of [...types]) {
    if (type !== "FormRule") continue;
    const r = argsOf(name);
    const field = strArg(r?.args[4]);
    const msg = `${strArg(r?.args[1]) ?? ""} ${strArg(r?.args[0]) ?? ""}`;
    const per = /\b(daily|per day|a day)\b/i.test(msg) ? "per day" : /\b(nightly|per night|a night)\b/i.test(msg) ? "per night" : null;
    if (!field || !per) continue;
    for (const [fname, ftype] of [...types]) {
      if (ftype !== "Field") continue;
      const f = argsOf(fname);
      const label = strArg(f?.args[1]);
      if (!f || strArg(f.args[0]) !== field || !label || /\b(day|daily|night|nightly|diem)\b/i.test(label)) continue;
      const args = [...f.args];
      args[1] = lit(`${label.replace(/^total\s+/i, "").replace(/\s+total$/i, "").replace(/^./, (c) => c.toUpperCase())} ${per}`);
      put(fname, write(f.m, fname, ftype, args));
      notes.push(`cap field label without its period: ${fname} -> ${per}`);
    }
  }

  // 9. In a checklist of variants ("2 players"…), an item with no group that was copied from one
  // variant's table row goes to that group (otherwise the picker shows it as "Other" for everyone).
  const flat = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const [name, type] of [...types]) {
    if (type !== "Checklist" || !ctx.doc) continue;
    const items = listRefs(argsOf(name)?.args[1] ?? "").filter((x) => types.get(x) === "CheckItem");
    const groupOf = (x: string) => strArg(argsOf(x)?.args[3]);
    const groups = [...new Set(items.map(groupOf).filter((g): g is string => !!g && /^\d+\b/.test(g)))];
    if (groups.length < 2) continue;
    const taken = new Map<string, number>();
    for (const x of items) {
      const a = argsOf(x);
      if (!a || groupOf(x) || a.args.length > 4) continue;
      const q = flat(strArg(a.args[2]) ?? "");
      const page = Number(a.args[1]);
      if (q.split(" ").length < 2) continue;
      const rows = groups.filter((g) => {
        const r = variantRow(ctx.doc!, [page], g);
        return r && flat(r.text).includes(q);
      });
      if (!rows.length) continue;
      // the same words in several rows ("All six islands"): the first row not given that quote yet
      const g = rows[Math.min(taken.get(q) ?? 0, rows.length - 1)];
      taken.set(q, (taken.get(q) ?? 0) + 1);
      const args = [...a.args];
      while (args.length < 3) args.push('""');
      args[3] = lit(g);
      put(x, write(a.m, x, "CheckItem", args));
      notes.push(`variant item with no group: ${x} -> "${g}"`);
    }
    // each group's items together (a follow-up appends a second "2 players"… run after the first)
    const order = [...new Set(items.map((x) => groupOf(x) ?? ""))];
    const sorted = [...items].sort((x, y) => order.indexOf(groupOf(x) ?? "") - order.indexOf(groupOf(y) ?? ""));
    const runs = items.filter((x, i) => i === 0 || groupOf(x) !== groupOf(items[i - 1])).length;
    const c = argsOf(name);
    if (c && runs > order.length && listRefs(c.args[1]).length === items.length) {
      const args = [...c.args];
      args[1] = `[${sorted.join(", ")}]`;
      put(name, write(c.m, name, "Checklist", args));
      notes.push(`variant groups split in several runs: ${name} items ordered by group`);
    }
  }

  // 10. A StepWizard of one step is no procedure ("Driving in hot weather, 1 steps"): it becomes a
  // Callout with the wizard's title and the step's words, citing the same sentence.
  for (const [name, type] of [...types]) {
    if (type !== "StepWizard") continue;
    const w = argsOf(name);
    const steps = listRefs(w?.args[1]);
    const s = steps.length === 1 ? argsOf(steps[0]) : null;
    if (!w || !s || s.m[4] !== "Step") continue;
    // Step(title, page, quote, detail?, caution?) -> Callout(kind, title, page, quote, body)
    const body = [strArg(s.args[0]), strArg(s.args[3]), strArg(s.args[4])].filter(Boolean).map((x) => x!.replace(/[.\s]*$/, ".")).join(" ");
    put(name, write(w.m, name, "Callout", ['"tip"', w.args[0] ?? '""', s.args[1] ?? "null", s.args[2] ?? '""', lit(body)]));
    notes.push(`one-step wizard: ${name} -> Callout`);
  }

  // 11. A rulebook about one game: a rule, question or setup item for another game it only mentions in
  // passing ("In stud, when facing a bet, ..." in a hold'em app) is left out. The other games are the
  // words the document uses as "In <game>," / "<game> games" that neither its headings nor the app's
  // own titles name.
  if (docKind === "rulebook") {
    const flatWord = (w: string) => w.toLowerCase().replace(/[’'`-]/g, "");
    const headings = ctx.docText.split("\n").filter((l) => { const t = l.replace(/[^A-Za-z]/g, ""); return t.length >= 4 && (t === t.toUpperCase() || /^\s*(section|chapter|part)\s+\d+\s*[-–:]\s*[^,.]{0,40}$/i.test(l)); });
    const titles = [...latest.values()].map((st) => st.match(CALL)).filter((m) => m && ["ManualApp", "Section", "BettingTracker", "TurnTracker"].includes(m[4])).map((m) => [0, 1].map((i) => strArg(splitArgs(m![5])[i]) ?? "").join(" "));
    const subject = new Set(`${headings.join(" ")} ${titles.join(" ")}`.split(/[^A-Za-z’'`-]+/).map(flatWord).filter(Boolean));
    const COMMON = new Set(["the", "a", "an", "all", "most", "some", "other", "these", "those", "such", "any", "each", "both", "either", "this", "that", "many", "certain", "home", "money", "private", "public", "casino", "big", "small", "live", "home"]);
    // a game is named as a condition at least once ("In stud, ...", "In stud games, ...") and mentioned again
    const named = new Set([...ctx.docText.matchAll(/\b(?:In|At)\s+([a-z][\w’'-]+)(?:\s+games?)?,/g)].map((m) => flatWord(m[1])).filter((w) => w.length >= 3 && !COMMON.has(w)));
    const mentions = (w: string) => (ctx.docText.toLowerCase().replace(/[’'`-]/g, "").match(new RegExp(`\\b${w}\\b`, "g")) ?? []).length;
    const other = [...named].filter((w) => !/^non/.test(w) && mentions(w) >= 2 && !subject.has(w));
    if (other.length) {
      const re = new RegExp(`\\b(?:in|at|for|of|playing)\\s+(?:a\\s+)?(${other.join("|")})\\b|\\b(${other.join("|")})\\s+games?\\b`, "i");
      const lists: [string, number, string][] = [["RuleLookup", 1, "Rule"], ["Quiz", 1, "Question"], ["Checklist", 1, "CheckItem"]];
      for (const [owner, at, item] of lists)
        for (const [name, type] of [...types]) {
          if (type !== owner) continue;
          const a = argsOf(name)!;
          const items = listRefs(a.args[at]);
          // the question names the other game, or the rule's answer is about it ("a game with two betting
          // rounds (such as lowball or draw) allows ...")
          const about = new RegExp(`\\((?:such as|e\\.g\\.,?|like)\\s+(?:[^)]*\\b)?(${other.join("|")})\\b`, "i");
          const flat = (v: string | undefined) => (strArg(v) ?? "").toLowerCase().replace(/[’'`-]/g, "");
          const drop = items.filter((x) => types.get(x) === item && (re.test(flat(argsOf(x)?.args[0])) || (item === "Rule" && about.test(flat(argsOf(x)?.args[1])))));
          // a list item of an answer for the other game ("(c) In stud, you pick up your upcards ...") is cut
          if (item === "Rule")
            for (const x of items.filter((y) => !drop.includes(y) && types.get(y) === "Rule")) {
              const r = argsOf(x)!;
              const ans = strArg(r.args[1]) ?? "";
              const cut = ans.replace(new RegExp(`\\s*\\([a-z]\\)\\s+(?:In|At)\\s+(?:${other.join("|")})\\b[^.]*\\.`, "gi"), "");
              if (cut === ans || cut.trim().length < 20) continue;
              r.args[1] = JSON.stringify(cut.trim());
              put(x, write(r.m, x, "Rule", r.args));
              notes.push(`answer part for another game cut: ${x}`);
            }
          if (!drop.length || drop.length === items.length) continue;
          a.args[at] = `[${items.filter((x) => !drop.includes(x)).join(", ")}]`;
          put(name, write(a.m, name, owner, a.args));
          notes.push(`rules for another game (${other.join(", ")}): ${drop.join(", ")} left out of ${name}`);
        }
    }
  }

  // 6. Long documents: the search tab must reach the search_doc Query.
  if (ctx.excerpt) {
    const searches = [...types].filter(([, t]) => t === "DocSearch").map(([n]) => n);
    const free = (base: string) => {
      for (let k = 1; ; k++) {
        const n = k === 1 ? base : `${base}${k}`;
        if (!latest.has(n) && !latest.has(`$${n}`)) return n;
      }
    };
    const wired = (s: string) => {
      const a = argsOf(s)!.args;
      const v = a[1]?.match(/^\$([A-Za-z_]\w*)$/)?.[1];
      const q = a[2]?.match(/^([A-Za-z_]\w*)\.results$/)?.[1];
      const qs = q && latest.get(q);
      return !!v && latest.has(`$${v}`) && !!qs && /=\s*Query\(\s*"search_doc"\s*,\s*\{\s*query\s*:\s*\$/.test(qs) && qs.includes(`$${v}`);
    };
    let fixedVar: string | null = null;
    let fixedQuery: string | null = null;
    const wire = () => {
      if (fixedVar && fixedQuery) return [fixedVar, fixedQuery];
      fixedVar = `$${free("docQuery").replace(/^\$/, "")}`;
      fixedQuery = free("docHits");
      put(fixedVar, `${fixedVar} = ""`);
      put(fixedQuery, `${fixedQuery} = Query("search_doc", {query: ${fixedVar}}, {results: []})`);
      return [fixedVar, fixedQuery];
    };
    for (const s of searches) {
      if (wired(s)) continue;
      const a = argsOf(s)!;
      const [v, q] = wire();
      put(s, write(a.m, s, "DocSearch", [a.args[0] ?? '"Search the document"', v, `${q}.results`]));
      notes.push(`search not wired to search_doc: ${s} rewired`);
    }
    const listed = tabs.some((t) => kidsOf(t).some((k) => types.get(k) === "DocSearch"));
    if (!listed) {
      const [v, q] = wire();
      const s = free("docSearch");
      put(s, `${s} = DocSearch("Search the document", ${v}, ${q}.results)`);
      const tab = free("searchTab");
      put(tab, `${tab} = Section("Search", [${s}])`);
      const r = splitArgs(rm[5]);
      r[3] = `[${[...tabs, tab].join(", ")}]`;
      put("root", `${rm[1]}root${rm[3]}ManualApp(${r.join(", ")})`);
      notes.push(`long document without a search tab: ${tab} added`);
    }
  }

  // Sections and root last, so their new lists arrive after the items they name.
  const order = [...out.keys()].sort((a, b) => rank(types.get(a)) - rank(types.get(b)));
  return { statements: order.map((n) => out.get(n)!), notes };
}

const rank = (t: string | undefined) => (t === "ManualApp" ? 3 : t === "Section" ? 2 : t === undefined ? 0 : 1);
