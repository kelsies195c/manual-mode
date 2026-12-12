// "Ask": a question typed (or tapped) over an app opens the screen that answers it, with no model
// call. The app's own parts are searched (rules, codes, problems, steps, checklist items, the
// questions of a form interview, deadlines, trackers), and the best one is opened: its tab, the
// entry inside it (a rule pinned, an interview at that question, a code open) and its page chip.
// A question nothing answers well is said to be so; the chatbot comparison is the second option.

import { createParser, type LibraryJSONSchema } from "@openuidev/lang-core";
import spec from "../generated/spec.json";
import { ASKING, coverage, rank, type Doc } from "./search";
import { contentWords } from "./verify";
import { strings, text } from "./sub";

const parser = createParser((spec as unknown as { schema: LibraryJSONSchema }).schema, "ManualApp");

interface Node {
  type: "element";
  typeName: string;
  statementId?: string;
  props: Record<string, unknown>;
}
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element";
const kids = (v: unknown) => (Array.isArray(v) ? v.filter(isNode) : isNode(v) ? [v] : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : null);
const varName = (v: unknown) => text(v).replace(/[^\w]/g, "_");

/** Where a question lands. */
export interface AskHit {
  /** the part to open and mark (statement id of a direct child of a section) */
  part: string;
  /** the section (tab) statement id, when the part is inside one */
  section?: string;
  /** the tab's title */
  tab: string;
  /** what was found: Rule, Code, Problem, Step, CheckItem, Ask (an interview question), Deadline, or a part type */
  type: string;
  /** the entry the part opens on: a rule's question, a code, a symptom, a step title, an Ask's name */
  item?: string;
  /** what the answer is called on screen */
  label: string;
  /** an interview question: the choice that answers (ground D when "I paid already") */
  option?: string;
  page: number | null;
  quote?: string;
  /** "answer": it covers the question's words; "closest": only some of them */
  strength: "answer" | "closest";
}

interface Entry {
  part: string;
  section?: string;
  tab: string;
  type: string;
  item?: string;
  label: string;
  page: number | null;
  quote?: string;
  /** an interview question: its showIf, and its name and statement id */
  showIf?: string;
  name?: string;
  alias?: string;
  options?: string[];
  /** a whole part (not one entry in it) */
  whole?: boolean;
  /** its other words: a rule's answer, a code's meaning, a question's help, a deadline's rule */
  more: string;
}

const moreOf = (p: Record<string, unknown>) => [p.answer, p.meaning, p.action, p.help, p.rule, p.detail, p.caution, p.showdown, p.resultLabel, p.topic, p.group].map(text).filter(Boolean).join(" ");

/** Words that tell nothing about the subject ("What if I paid already?"). */
const FILLER = new Set("already still just really actually even ever also now yet anyway please ok okay much many".split(" "));
/** Questions about time: they go to a Deadline when the app has one. */
const TIME = /\b(still|too late|late|deadline|due|by when|how long|time limit|in time|how much time|how many days|when (?:do|must|should|have|is|are|can) (?:i|we|it|they))\b/i;

/** Every part and entry of the app, with the tab it is in. */
function entriesOf(program: string): Entry[] {
  let root: Node | null = null;
  try {
    root = parser.parse(program).root as Node | null;
  } catch {
    root = null;
  }
  if (!root) return [];
  const out: Entry[] = [];
  const parts: { node: Node; section?: string; tab: string }[] = [];
  for (const s of kids(root.props.sections)) {
    if (s.typeName !== "Section") parts.push({ node: s, tab: text(s.props.title) });
    else for (const c of kids(s.props.children)) parts.push({ node: c, section: s.statementId, tab: text(s.props.title) });
  }
  for (const { node, section, tab } of parts) {
    const part = node.statementId;
    if (!part) continue;
    const p = node.props;
    const base = { part, section, tab };
    out.push({ ...base, type: node.typeName, label: text(p.title) || text(p.label) || tab, page: num(p.page) ?? num(p.showPage), quote: text(p.quote) || text(p.showQuote) || undefined, whole: true, more: moreOf(p) });
    const add = (list: unknown, type: string, label: (q: Record<string, unknown>) => string, extra?: (n: Node) => Partial<Entry>) => {
      for (const n of kids(list).filter((x) => x.typeName === type)) {
        const l = label(n.props);
        if (l) out.push({ ...base, type, item: l, label: l, page: num(n.props.page), quote: text(n.props.quote) || undefined, more: moreOf(n.props), ...extra?.(n) });
      }
    };
    switch (node.typeName) {
      case "RuleLookup":
        add(p.rules, "Rule", (q) => text(q.question));
        break;
      case "CodeLookup":
        add(p.codes, "Code", (q) => text(q.code));
        break;
      case "TroubleshootTree":
        add(p.problems, "Problem", (q) => text(q.symptom));
        break;
      case "StepWizard":
        add(p.steps, "Step", (q) => text(q.title));
        break;
      case "Checklist":
        add(p.items, "CheckItem", (q) => text(q.label));
        break;
      case "Interview":
        add(p.questions, "Ask", (q) => text(q.question), (n) => ({ item: varName(n.props.name), name: varName(n.props.name), alias: n.statementId, showIf: text(n.props.showIf), options: strings(n.props.options) }));
        break;
    }
  }
  return out;
}

/** All the words of an entry: what counts most (its own label) and the rest. */
function docOf(e: Entry, all: Entry[]): Doc<Entry> {
  if (e.whole) {
    const inside = all.filter((x) => !x.whole && x.part === e.part);
    return { item: e, head: `${e.tab} ${e.label}`, body: [e.quote ?? "", e.more, ...inside.map((x) => `${x.label} ${(x.options ?? []).join(" ")} ${x.more} ${x.quote ?? ""}`)].join(" ") };
  }
  return { item: e, head: e.label, body: [...(e.options ?? []), e.more, e.quote ?? ""].join(" ") };
}

const askName = (e: Entry) => [e.name, e.alias].filter(Boolean) as string[];

/**
 * An interview question shown only after another answer ("Date it was paid" after ground D) opens
 * the question that leads to it, on the choice that does: that is the screen the person can use.
 */
function leadingAsk(e: Entry, all: Entry[]): { to: Entry; option?: string } | null {
  if (e.type !== "Ask" || !e.showIf) return null;
  const m = e.showIf.match(/^\s*\(?\s*([A-Za-z_]\w*)\s*==\s*("(?:[^"\\]|\\.)*"|true)/);
  if (!m) return null;
  const to = all.find((x) => x.type === "Ask" && x.part === e.part && askName(x).includes(m[1]));
  if (!to || to === e) return null;
  const v = m[2] === "true" ? "yes" : m[2].slice(1, -1).replace(/\\"/g, '"');
  return { to, option: v === "yes" ? undefined : v };
}

/** The screen that answers a question, or null when nothing in the app does. */
export function routeQuestion(program: string, question: string): AskHit | null {
  const all = entriesOf(program);
  if (!all.length || !question.trim()) return null;
  // Only the words about the subject: "What if I paid already?" is about "paid".
  const q = contentWords(question)
    .filter((w) => !ASKING.has(w.toLowerCase().replace(/['’]s$/, "")) && !FILLER.has(w.toLowerCase()))
    .join(" ");
  const docs = all.map((e) => docOf(e, all));
  const hit = (e: Entry, strength: AskHit["strength"], option?: string): AskHit => {
    const lead = leadingAsk(e, all);
    const to = lead?.to ?? e;
    return {
      part: to.part,
      section: to.section,
      tab: to.tab,
      type: to.type,
      item: to.whole ? undefined : to.item,
      label: to.label,
      option: lead ? lead.option : option,
      page: to.page,
      quote: to.quote,
      strength,
    };
  };

  // A question about time ("Can I still…?", "When is it due?") is answered by the app's deadline.
  const deadlines = docs.filter((d) => d.item.type === "Deadline");
  if (deadlines.length && TIME.test(question)) {
    const best = rank(deadlines, q)[0]?.item ?? deadlines[0].item;
    return hit(best, "answer");
  }

  const cover = (d: Doc<Entry>) => coverage(q, `${d.head} ${d.body}`);
  // Entries first: one rule, one question, one code that covers the question is the answer.
  const entries = docs.filter((d) => !d.item.whole && d.item.type !== "Question");
  // On a tie, an entry that answers (a rule, a code, a problem) goes before a question the form asks.
  const weight = (e: Entry) => (e.type === "Rule" || e.type === "Code" || e.type === "Problem" ? 1.25 : 1);
  const top = rank(entries, q)
    .slice(0, 8)
    .map((r) => ({ r, c: cover(entries.find((d) => d.item === r.item) as Doc<Entry>), s: r.score * weight(r.item) }))
    .sort((a, b) => b.c - a.c || b.s - a.s);
  if (top[0] && top[0].c >= 0.6) {
    const e = top[0].r.item;
    // a choice of an interview question that says the question's words ("paid in full")
    const opt = e.type === "Ask" ? (e.options ?? []).map((o) => ({ o, c: coverage(q, o) })).sort((a, b) => b.c - a.c)[0] : undefined;
    return hit(e, "answer", opt && opt.c >= 0.5 ? opt.o : undefined);
  }
  // Else the part that shares the most words; it answers when it covers most of them.
  const wholes = docs.filter((d) => d.item.whole);
  const best = rank(wholes, q)[0];
  if (best) {
    const d = wholes.find((x) => x.item === best.item) as Doc<Entry>;
    const inPart = rank(
      entries.filter((x) => x.item.part === best.item.part),
      q,
    )[0];
    // A quiz asks questions; it doesn't answer them.
    const c = cover(d);
    if (c >= 0.5) return hit(inPart?.item ?? best.item, c >= 0.6 && best.item.type !== "Quiz" ? "answer" : "closest");
  }
  // Only a partial entry match: the closest thing, said as such.
  if (top[0] && top[0].c >= 0.5) return hit(top[0].r.item, "closest");
  return null;
}

/** Everyday questions for the four sample documents, as people would ask them. */
const SAMPLE_QUESTIONS: Record<string, string[]> = {
  "hmcts-te13-unpaid-penalty-charge.pdf": ["Can I still challenge this?", "What if I paid already?", "What if none of the grounds apply?"],
  "irs-form-w4-2026.pdf": ["What if I have two jobs?", "Can I claim exemption?", "How much do I get per child?"],
  "common-paper-csa-v1.0.pdf": ["Does it renew automatically?", "How do we cancel?", "Will they delete our data?"],
  "roberts-rules-of-poker-holdem.pdf": ["Who shows first?", "Is a string raise legal?", "What if a card is exposed?"],
};

/**
 * Two or three questions to tap, from the app's own content: everyday ones for the sample documents,
 * else "Is there a deadline?" when the app has one and its shortest rule questions. Each is kept only
 * when it really lands on an answer in this app.
 */
export function askExamples(program: string, docName: string): string[] {
  const all = entriesOf(program);
  const pool = [...(SAMPLE_QUESTIONS[docName] ?? [])];
  if (all.some((e) => e.type === "Deadline")) pool.push("Is there a deadline?");
  const rules = all
    .filter((e) => (e.type === "Rule" || e.type === "Problem") && /\?$/.test(e.label) && e.label.length <= 48)
    .map((e) => e.label)
    .sort((a, b) => a.length - b.length);
  pool.push(...rules);
  for (const e of all.filter((x) => x.type === "Code").slice(0, 2)) pool.push(`What does ${e.label} mean?`);
  const out: string[] = [];
  const parts = new Set<string>();
  for (const q of pool) {
    if (out.length >= 3) break;
    if (out.includes(q)) continue;
    const h = routeQuestion(program, q);
    if (!h || h.strength !== "answer") continue;
    // different screens, not three rules of one list (unless that is all the app has)
    const key = `${h.part}|${h.item ?? ""}`;
    if (parts.has(key)) continue;
    parts.add(key);
    out.push(q);
  }
  return out;
}
