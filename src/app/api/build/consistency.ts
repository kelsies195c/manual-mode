// Answer–quote consistency: the quote check proves a quote is in the document; this checks that the
// answer drawn from it is what the quote says. Run on a new app once the model has finished (before
// the follow-up call, and again at the very end), and by the prebuild as a gate.
//
// - Quiz Question: the answer is one of its choices; the quote speaks about what the question asks
//   (a "headlights" question can't be answered by a "sidelights" sentence); the answer's numbers, or
//   most of its words, are in the quote; and the quote doesn't state a wrong choice instead (a horn
//   question whose quote prints the choice "between 7 am and 11:30 pm" can't have "only when another
//   road user poses a danger" as its answer).
// - Rule: the numbers and times of the answer are in its quote; an answer that only repeats a one-line
//   quote gets the rest of the document's passage ("String raises are not allowed." + how to protect
//   your raise).
// - Pictures: a question that describes what a sign or symbol looks like ("a red circle with a car and
//   a diagonal line") when its quote, the printed caption, doesn't: the model can't see pictures, so a
//   Rule is asked by the printed caption instead and a practice Question about the picture goes.
// - Interview: a yes/no box line ("If there are only two jobs total, you may check this box") is asked
//   with the counts the form prints (never "more than one job" for "only two jobs").
//
// Repairs are deterministic and copy the document's own words: a quote moved to the page's sentence
// that does support the answer, a Rule asked by its caption, a passage added to a thin answer, an
// Interview question reworded to the printed condition. What can't be repaired becomes a "rewrite"
// gap for the route's one follow-up call; at the end, what still fails is left out of its list, and
// every repair and removal is logged.

import type { DocPayload } from "@/lib/llm";
import { printedOn } from "@/lib/expr";
import { contentWords, createMatcher, normalizeQuote, stem, type Matcher } from "@/lib/verify";
import { docConditions, docLines, docTimeLimits, type Gap } from "./coverage";
import { CALL, HEAD, listRefs, paramIndex as at, splitArgs } from "./tidy";
import { fragmentOptions, groupSteps, plainProblem } from "@/lib/steps";

const strOf = (a: string | undefined) => (a && /^"(?:[^"\\]|\\.)*"$/.test(a.trim()) ? (JSON.parse(a.trim()) as string) : null);
const lit = (s: string) => JSON.stringify(s.replace(/\s+/g, " ").trim());

/** The latest statement per name, read and rewritten by parameter name. */
export class Prog {
  latest = new Map<string, string>();
  types = new Map<string, string>();
  out = new Map<string, string>();
  constructor(sent: string[]) {
    for (const st of sent) {
      const m = st.match(HEAD);
      if (!m) continue;
      this.latest.set(m[1], st);
      if (m[2]) this.types.set(m[1], m[2]);
    }
  }
  args(name: string): string[] {
    const m = this.latest.get(name)?.match(CALL);
    return m ? splitArgs(m[5]) : [];
  }
  raw(name: string, prop: string): string | undefined {
    const i = at(this.types.get(name) ?? "", prop);
    return i < 0 ? undefined : this.args(name)[i];
  }
  str(name: string, prop: string): string | null {
    return strOf(this.raw(name, prop));
  }
  num(name: string, prop: string): number | null {
    const v = Number(this.raw(name, prop));
    return this.raw(name, prop) != null && Number.isFinite(v) ? v : null;
  }
  list(name: string, prop: string): string[] {
    return listRefs(this.raw(name, prop));
  }
  strList(name: string, prop: string): string[] {
    try {
      const v = JSON.parse(this.raw(name, prop) ?? "null");
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  }
  put(name: string, st: string) {
    this.latest.set(name, st);
    this.out.set(name, st);
    const t = st.match(CALL)?.[4];
    if (t) this.types.set(name, t);
  }
  /** Set some arguments by parameter name (missing optional ones before them become null). */
  set(name: string, values: Record<string, string>) {
    const m = this.latest.get(name)?.match(CALL);
    const type = this.types.get(name);
    if (!m || !type) return;
    const args = splitArgs(m[5]);
    for (const [prop, v] of Object.entries(values)) {
      const i = at(type, prop);
      if (i < 0) continue;
      while (args.length < i) args.push("null");
      args[i] = v;
    }
    this.put(name, `${m[1]}${name}${m[3]}${type}(${args.join(", ")})`);
  }
  /** Take an item out of every list that names it; returns the owners. */
  remove(item: string): string[] {
    const owners: string[] = [];
    for (const [name, st] of this.latest) {
      const m = st.match(CALL);
      if (!m) continue;
      const args = splitArgs(m[5]);
      let changed = false;
      const next = args.map((a) => {
        const refs = listRefs(a);
        if (!refs.includes(item)) return a;
        changed = true;
        return `[${refs.filter((r) => r !== item).join(", ")}]`;
      });
      if (changed) {
        owners.push(name);
        this.put(name, `${m[1]}${name}${m[3]}${m[4]}(${next.join(", ")})`);
      }
    }
    return owners;
  }
  /** Items listed (directly) by a statement of one of these types that is itself on screen. */
  listed(ownerType: string, prop: string): { owner: string; item: string }[] {
    const out: { owner: string; item: string }[] = [];
    for (const [name, t] of this.types) if (t === ownerType) for (const item of this.list(name, prop)) if (this.latest.has(item)) out.push({ owner: name, item });
    return out;
  }
  /** Changed statements, items before their lists, tabs and root last. */
  statements(): string[] {
    const rank = (t?: string) => (t === "ManualApp" ? 3 : t === "Section" ? 2 : 1);
    return [...this.out.keys()].sort((a, b) => rank(this.types.get(a)) - rank(this.types.get(b))).map((n) => this.out.get(n)!);
  }
}

// ── Words and numbers ──

/** Question words that say nothing about the topic. */
const GENERIC = new Set(
  "what which when where who whom how why must should may might can could would will shall you your yours rule rules about mean means meaning does do did use used using allowed permitted required need needs happen happens there here is are was were be been the a an of in on at for to with i my me we our it its this that these those".split(" ").map(stem),
);
const stems = (s: string) => new Set(contentWords(s).map(stem).filter((w) => w && !GENERIC.has(w)));
function coverage(of: string, by: string): number {
  const a = stems(of);
  if (!a.size) return 1;
  const b = stems(by);
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / a.size;
}

/** Numbers as values: "11:30" and "11.30" are the same time, "7.00 am" is 7, "$2,200" is 2200. */
export function numbersOf(s: string): number[] {
  return (s.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:[.:]\d+)?/g) ?? []).map((x) => Number(x.replace(":", "."))).filter(Number.isFinite);
}
const inText = (n: number, text: string) => numbersOf(text).includes(n) || printedOn(n, text);

const COUNT_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, single: 1, both: 2 };
const counts = (s: string) => [...numbersOf(s), ...(s.toLowerCase().match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|both)\b/g) ?? []).map((w) => COUNT_WORDS[w])];

/** Words that describe what a sign or symbol looks like. */
const VISUAL = /\b(red|blue|green|yellow|white|black|brown|orange|purple|triangles?|triangular|circles?|circular|rectangles?|rectangular|squares?|diamonds?|octagons?|octagonal|diagonal|arrows?|symbols?|pictures?|silhouettes?|borders?|outlines?|icons?|drawings?)\b/gi;
export function inventedLook(question: string, quote: string): string[] {
  const q = quote.toLowerCase();
  return [...new Set((question.match(VISUAL) ?? []).map((w) => w.toLowerCase()))].filter((w) => !q.includes(w.replace(/s$/, "")));
}

const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === b.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Why a practice question's answer isn't what its quote says (null when it is). */
export function questionFault(question: string, choices: string[], answer: string, quote: string): string | null {
  if (!choices.some((c) => same(c, answer))) return `its answer "${answer}" is not one of its choices`;
  const look = inventedLook(question, quote);
  if (look.length) return `it describes a picture the document doesn't describe (${look.join(", ")})`;
  const topic = stems(question);
  const qs = stems(quote);
  const hits = [...topic].filter((w) => qs.has(w) || /^\d/.test(w) && inText(Number(w), quote));
  if (topic.size && (!hits.length || (topic.size >= 3 && hits.length / topic.size < 0.34)))
    return `its quote doesn't speak about what the question asks (${[...topic].filter((w) => !hits.includes(w)).slice(0, 4).join(", ")} not in it)`;
  const asked = new Set(numbersOf(question));
  const ansNums = numbersOf(answer).filter((n) => !asked.has(n));
  if (ansNums.length) {
    const missing = ansNums.filter((n) => !inText(n, quote));
    if (missing.length) return `its quote doesn't print the answer's ${missing.join(", ")}`;
  }
  // a yes/no answer: the quote says yes or no ("is permitted" / "never", "not allowed"); what follows
  // "Yes, if ..." is checked like any answer
  const yn = answer.match(/^\s*(yes|no)\b[\s,.;:–-]*(.*)$/i);
  const rest = yn ? yn[2] : answer;
  if (yn) {
    const negated = /\b(not|never|no|cannot|can't|mustn't|prohibited|forbidden|illegal)\b|n[’']t\b/i.test(quote);
    const askedNegated = /\b(not|never)\b|n[’']t\b/i.test(question);
    if (!rest.trim() && (yn[1].toLowerCase() === "yes") === (negated !== askedNegated)) return `its quote says the opposite of "${answer}"`;
  }
  if (!ansNums.length && stems(rest).size && coverage(rest, quote) < 0.5) return `its quote doesn't say the answer "${answer}"`;
  const cov = ansNums.length ? 1 : coverage(rest, quote);
  for (const c of choices) {
    if (same(c, answer)) continue;
    const cNums = numbersOf(c).filter((n) => !asked.has(n));
    if (!ansNums.length && cNums.length && cNums.every((n) => inText(n, quote))) return `its quote states the wrong choice "${c}" (${cNums.join(", ")})`;
    const cc = coverage(c, quote);
    if (!ansNums.length && !cNums.length && stems(c).size >= 2 && cc >= 0.75 && cc > cov + 0.2) return `its quote reads like the wrong choice "${c}"`;
  }
  return null;
}

/** Why a rule's answer isn't backed by its quote: a number or time the quote doesn't print. */
export function ruleFault(question: string, answer: string, quote: string): string | null {
  const asked = new Set(numbersOf(question));
  const missing = numbersOf(answer).filter((n) => !asked.has(n) && !inText(n, quote));
  return missing.length ? `its quote doesn't print the answer's ${missing.join(", ")}` : null;
}

const plainWords = (t: string) => t.toLowerCase().replace(/\bauto-(\w+)/g, "automatically $1").replace(/n['’]t\b/g, " not").replace(/\bcannot\b/g, "can not");

/** What a sentence claims with a modal verb: "does not auto-renew", "may not use" -> no; "may use" -> yes. Verb stem -> yes/no. */
function modalClaims(t: string): Map<string, Set<boolean>> {
  const out = new Map<string, Set<boolean>>();
  const re = /\b(?:will|shall|may|must|can|could|does|do|did|is|are|would|should|might)\s+(not\s+|never\s+)?(?:(?:automatically|only|also|then|still|be|be\s+able\s+to)\s+)*([a-z]{3,})/g;
  for (const m of plainWords(t).matchAll(re)) {
    if (/^(the|any|its|this|that|such|all|each|both|either|have|been|being|not|never|than|there|more|less|made|done)$/.test(m[2])) continue;
    const k = stem(m[2]);
    out.set(k, (out.get(k) ?? new Set()).add(!m[1]));
  }
  return out;
}

/** How a text uses a verb, wherever it is ("… and automatically renew for …"): yes, unless "not", "never" or "no" is just before it. */
function saysOf(t: string, v: string): Set<boolean> {
  const words = plainWords(t).match(/[a-z]+/g) ?? [];
  const out = new Set<boolean>();
  words.forEach((w, i) => {
    if (stem(w) === v) out.add(!words.slice(Math.max(0, i - 3), i).some((x) => /^(not|never|no|nor|without)$/.test(x)));
  });
  return out;
}

/** The answer says the opposite of its quote: "does not auto-renew" against "… automatically renew …", "may use" against "may not use". */
export function polarityFault(answer: string, quote: string): string | null {
  for (const [v, said] of modalClaims(answer)) {
    const there = saysOf(quote, v);
    if (said.size !== 1 || there.size !== 1) continue;
    const yes = [...said][0];
    if (yes !== [...there][0]) return `its answer says the opposite of its quote (the answer: "${yes ? "" : "not "}${v}…", the quote: "${yes ? "not " : ""}${v}…")`;
  }
  return null;
}

/**
 * Why a rule can't be shown as what the document says, whatever its words: its quote is a label or
 * heading, not a sentence ("Non-Renewal Notice Date"); its quote is an option the form offers to tick
 * (a cover page's checkbox), which is a choice, not a term; its answer states such an option as a term;
 * its answer says the opposite of its quote; or its answer still has a blank of the form in it ("[days]").
 */
export function ruleShapeFault(answer: string, quote: string, quotePage: number | null, options: { label: string; page: number }[], inOption = false): string | null {
  const q = quote.replace(/\s+/g, " ").trim();
  const n = q.split(" ").length;
  if (n < 5 || (n < 8 && !/[.!?]["”’)]*$/.test(q))) return `its quote "${q}" is a label or a heading, not a sentence of the document`;
  // the words of a box to tick, printed on the quote's page, are in the quote (or the quote is printed inside one): it quotes the option
  const opt = options.find((o) => o.page === quotePage && stems(o.label).size >= 3 && coverage(o.label, q) >= 0.75);
  if (opt || inOption) return `its quote is ${opt ? `an option the form offers to tick ("${opt.label.slice(0, 60)}")` : "printed in an option the form offers to tick"}, not a term`;
  // an answer that says what a box to tick says, unless its quote says it too elsewhere in the document (the terms)
  const stated = options.find((o) => stems(o.label).size >= 6 && coverage(o.label, answer) >= 0.75 && (coverage(o.label, q) < 0.5 || o.page === quotePage));
  if (stated) return `its answer states an option the form only offers to tick ("${stated.label.slice(0, 60)}") as a term`;
  const pol = polarityFault(answer, q);
  if (pol) return pol;
  const blank = answer.match(/\[[^\]]{1,40}\]/);
  if (blank) return `its answer has a blank of the form in it ("${blank[0]}")`;
  return null;
}

/**
 * Is a quote printed inside an option the form offers to tick? Its start lies in the text of a box's
 * label on that page: the label as printed, or, for a label the field list shortens ("…", 100
 * characters), up to the next option on the page (at most 600 characters on).
 */
function inOptionText(ctx: Ctx, page: number | null, quote: string, options: { label: string; page: number }[]): boolean {
  if (page == null) return false;
  const m = ctx.matcher.match(page, quote);
  if (m.status !== "verified" && m.status !== "moved") return false;
  const at = m.parts?.length ? m.parts[0][0] : m.start;
  const spans = options
    .filter((o) => o.page === m.page && o.label.split(/\s+/).length >= 4)
    .map((o) => {
      const head = o.label.replace(/…$/, "").split(/\s+/).slice(0, 10).join(" ");
      const h = ctx.matcher.match(m.page, head);
      const full = ctx.matcher.match(m.page, o.label.replace(/…$/, ""));
      return h.status === "verified" ? { start: h.start, end: full.status === "verified" ? full.end : h.end, cut: o.label.endsWith("…") || o.label.length >= 100 } : null;
    })
    .filter((x): x is { start: number; end: number; cut: boolean } => !!x)
    .sort((a, b) => a.start - b.start);
  return spans.some((x, i) => {
    const end = x.cut ? Math.min(spans[i + 1]?.start ?? Infinity, x.start + 600) : x.end;
    return at >= x.start && at < end;
  });
}

/** A sentence said twice, or once inside a longer one, is kept once ("A. During …, A." -> "During …, A."). */
export function onceEach(text: string): string {
  const parts = text.match(/[^.!?]+(?:[.!?]+["”’)]*|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  if (parts.length < 2) return text;
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const kept = parts.filter((x, i) => !parts.some((y, j) => j !== i && flat(y).includes(flat(x)) && (flat(y) !== flat(x) || j < i)));
  return kept.length < parts.length ? kept.join(" ") : text;
}

/** The sentence of the document (outside the pages' boxes to tick) that speaks most about a question: a hint for writing a rule again. */
function closestSentence(ctx: Ctx, question: string, options: { label: string; page: number }[]): { page: number; text: string } | null {
  let best: { page: number; text: string; score: number } | null = null;
  for (const [page, text] of ctx.pages) {
    for (const { s } of sentences(text)) {
      const w = s.split(/\s+/).length;
      if (w < 8 || w > 90) continue;
      if (options.some((o) => o.page === page && stems(o.label).size >= 3 && coverage(o.label, s) >= 0.75)) continue;
      const score = coverage(question, s);
      if (score > (best?.score ?? 0.34)) best = { page, text: s, score };
    }
  }
  return best ? { page: best.page, text: best.text } : null;
}

/** The page's sentences, lines joined (a sentence often runs over several lines). */
function sentences(text: string): { s: string; from: number }[] {
  const out: { s: string; from: number }[] = [];
  const flat = text.replace(/\s*\n\s*/g, " ");
  const re = /[^.!?]+(?:[.!?](?!\d)|$)/g;
  for (const m of flat.matchAll(re)) {
    const s = m[0].trim();
    if (s.split(/\s+/).length >= 4) out.push({ s, from: m.index ?? 0 });
  }
  return out;
}

/** A quote cut from a sentence: whole when short, else its first words up to the last word that matters. */
function quoteFrom(sentence: string, need: string[]): string {
  const words = sentence.split(/\s+/);
  if (words.length <= 25) return sentence;
  let last = 11;
  words.forEach((w, i) => {
    const s = stem(w);
    if (need.includes(s) || need.some((n) => /^\d/.test(n) && w.includes(n))) last = Math.max(last, i);
  });
  return words.slice(0, Math.min(words.length, Math.max(12, last + 1), 40)).join(" ");
}

interface Ctx {
  doc: DocPayload;
  matcher: Matcher;
  pages: Map<number, string>;
}

/** The page a quote is on (where it was found, else the cited page when it exists). */
function pageOf(ctx: Ctx, page: number | null, quote: string): { page: number | null; end: number; found: boolean } {
  const m = ctx.matcher.match(page, quote);
  if (m.status === "verified" || m.status === "moved") return { page: m.page, end: m.end, found: true };
  return { page: page != null && ctx.pages.has(page) ? page : null, end: -1, found: false };
}

/** A sentence of the quote's page (or the cited page) for which `ok` holds. */
function requote(ctx: Ctx, pages: (number | null)[], ok: (s: string) => boolean, need: string[], avoid?: string): { page: number; quote: string } | null {
  const old = avoid ? normalizeQuote(avoid) : "";
  for (const p of [...new Set(pages.filter((x): x is number => x != null))]) {
    for (const { s } of sentences(ctx.pages.get(p) ?? "")) {
      if (s.split(/\s+/).length > 45 || !ok(s)) continue;
      // the old quote spoke about something else: the evidence is another sentence, not one around it
      if (old && (normalizeQuote(s).includes(old.slice(0, 40)) || old.includes(normalizeQuote(s).slice(0, 40)))) continue;
      let q = quoteFrom(s, need);
      // words before the sentence's own start (a page header run into it) are cut while it still says it
      // (only at a word that starts a sentence: the shortest such ending that still says it)
      const words = q.split(" ");
      for (let i = 1; words.length - i >= 4; i++) {
        const rest = words.slice(i).join(" ");
        if (/^[A-Z‘“"']/.test(words[i]) && ok(rest)) q = rest;
      }
      const m = ctx.matcher.match(p, q);
      if ((m.status === "verified" || m.status === "moved") && ok(q)) return { page: m.page ?? p, quote: q };
    }
  }
  return null;
}

/** The rest of the passage after a quote: the sentences up to the next numbered rule or heading. */
function passageAfter(text: string, end: number, maxWords = 70): string {
  const rest = text.slice(end);
  const lines = rest.split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // the next numbered rule, a heading, or a citation line ("Laws RTA 1988 sect 36") ends the passage
    // (or the next lettered option of a form: "B. I made representations …")
    if (i > 0 && (/^\s*$/.test(l) || /^\s*(\d{1,2}\.|[A-H]\.\s|\(\w\)|Rule \d+|Laws?\s+[A-Z]|[A-Z][A-Z \-–]{5,}$)/.test(l))) break;
    kept.push(l.trim());
  }
  const flat = kept.join(" ").replace(/\s+/g, " ").trim();
  // whole sentences only (a passage cut at the page end is left out)
  const parts = (flat.match(/[^.!?]+[.!?](?!\d)["”’)]*/g) ?? []).filter((x) => !/^\s*(Laws?\s+[A-Z]|See\b)/.test(x));
  const out: string[] = [];
  let n = 0;
  for (const p of parts) {
    const w = p.trim().split(/\s+/).length;
    if (n && n + w > maxWords) break;
    // three sentences at most, and never into a rule for one kind of game ("In stud games, ...")
    if (out.length >= 3 || /^\s*(In|At|For)\s+[\w’'-]+\s+games?\b/.test(p)) break;
    out.push(p.trim());
    n += w;
  }
  return out.join(" ").trim();
}

/** The sentence a sign group is described by, above a caption ("Signs with red circles are mostly prohibitive."), else its heading ("Warning signs"). */
function signGroup(ctx: Ctx, page: number, end: number): string | null {
  // the nearest group heading above the caption ("Signs giving orders", "Warning signs"); else the
  // sentence about signs above it. A sentence under the heading ("Signs with red circles are mostly
  // prohibitive.") may not fit every sign of the group (a give-way triangle), so the heading comes first.
  let sentence: string | null = null;
  for (let p = page; p >= Math.max(1, page - 2); p--) {
    const text = ctx.pages.get(p) ?? "";
    const before = (p === page ? text.slice(0, Math.max(0, end)) : text).split("\n").reverse();
    for (const l of before) {
      const t = l.trim();
      if (/^(Signs\b.{0,40}|[A-Z][a-z]+ signs)$/.test(t)) return t;
      if (!sentence && /^[A-Z]/.test(t) && /\bsigns?\b/i.test(t) && /[.]$/.test(t) && t.split(/\s+/).length >= 5) sentence = t.match(/^[^.]*\./)?.[0] ?? t;
    }
  }
  return sentence;
}

/** "there are only two jobs total" -> "Are there only two jobs total?" */
/** A form's first-person statement as a yes/no question: "I am authorised by the respondent …" -> "Are you authorised by the respondent …?" */
export function statementQuestion(statement: string): string {
  const c = statement.trim().replace(/[.,:;]+$/, "").replace(/^but\s+/i, "");
  const you = (t: string) => t.replace(/\bmy\b/g, "your").replace(/\bme\b/g, "you").replace(/\bI\b/g, "you");
  let m;
  if ((m = c.match(/^I am\s+(.*)$/))) return `Are you ${you(m[1])}?`;
  if ((m = c.match(/^(?:I\s+)?(have|had)\s+(.*)$/i))) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} you ${you(m[2])}?`;
  if ((m = c.match(/^I\s+(\w+)\s+(.*)$/))) return `Do you ${m[1]} ${you(m[2])}?`;
  if ((m = c.match(/^(the\s+.+?)\s+(has|have|had|was|were|is|are)\s+(.*)$/i))) return `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()} ${m[1][0].toLowerCase()}${m[1].slice(1)} ${you(m[3])}?`;
  // anything else (a contract's checkbox label: "Fee may increase") is left as printed
  return statement;
}

function asQuestion(clause: string): string {
  const c = clause.trim().replace(/[.,:;]+$/, "");
  const m = c.match(/^(there|you|your spouse|it)\s+(are|is|have|has|were|was|will|can)\s+(.*)$/i);
  if (m) {
    const [, who, verb, rest] = m;
    // "you have not completed …" (a perfect tense) -> "Have you not completed …?"
    if (/^(have|has)$/i.test(verb) && /^(not\s+)?\w+(ed|en|ne|t)\b/i.test(rest)) return `${verb[0].toUpperCase()}${verb.slice(1).toLowerCase()} ${who.toLowerCase()} ${rest}?`;
    if (/^(have|has)$/i.test(verb)) return `Do${/^(it|your spouse)$/i.test(who) ? "es" : ""} ${who.toLowerCase()} ${verb.toLowerCase() === "has" ? "have" : "have"} ${rest}?`;
    return `${verb[0].toUpperCase()}${verb.slice(1).toLowerCase()} ${who.toLowerCase()} ${rest}?`;
  }
  const y = c.match(/^(your\s+[a-z ]+?)\s+(will|is|are)\s+(.*)$/i);
  if (y) return y[2].toLowerCase() === "will" ? `Will ${y[1].toLowerCase()} ${y[3]}?` : `${y[2][0].toUpperCase()}${y[2].slice(1).toLowerCase()} ${y[1].toLowerCase()} ${y[3]}?`;
  const v = c.match(/^you\s+(\w+)\s+(.*)$/i);
  if (v) return `Do you ${v[1]} ${v[2]}?`;
  return `Does this apply to you: ${c}?`;
}

export interface Consistency {
  statements: string[];
  notes: string[];
  gaps: Gap[];
  /** what still fails (the prebuild's gate) */
  problems: string[];
  repaired: number;
  dropped: string[];
}

/**
 * Check every answer against its quote. `final`: what can't be repaired is left out of its list (else it
 * becomes a rewrite gap for the follow-up). `dry`: report only (the prebuild).
 */
export function checkConsistency(sent: string[], doc: DocPayload, opts: { final: boolean; dry?: boolean }): Consistency {
  const p = new Prog(sent);
  const ctx: Ctx = { doc, matcher: createMatcher(doc.pages), pages: new Map(doc.pages.map((x) => [x.n, x.text])) };
  const res: Consistency = { statements: [], notes: [], gaps: [], problems: [], repaired: 0, dropped: [] };
  const fail = (item: string, owner: string, why: string, ask: string) => {
    res.problems.push(`${item}: ${why}`);
    if (opts.dry) return;
    if (opts.final) {
      // a list left empty (a lookup whose only rule failed) goes too, never shown as an empty tool
      for (const o of p.remove(item)) if (p.types.get(o) !== "Section" && p.types.get(o) !== "ManualApp" && /\[\s*\]/.test(p.latest.get(o) ?? "") && !/\[\s*[A-Za-z_]/.test(p.latest.get(o) ?? "")) p.remove(o);
      res.dropped.push(item);
      res.notes.push(`${item} left out of ${owner}: ${why}`);
    } else res.gaps.push({ owner: item, kind: "rewrite", item: "", have: 0, want: 1, detail: `${why}. ${ask}` });
  };
  const fixed = (item: string, what: string) => {
    res.repaired++;
    res.notes.push(`${item}: ${what}`);
  };

  // Quiz questions.
  for (const { owner, item } of p.listed("Quiz", "questions")) {
    if (p.types.get(item) !== "Question") continue;
    const question = p.str(item, "question") ?? "";
    let choices = p.strList(item, "choices");
    let answer = p.str(item, "answer") ?? "";
    const quote = p.str(item, "quote") ?? "";
    const where = pageOf(ctx, p.num(item, "page"), quote);
    if (!where.found) continue; // a quote that isn't in the document is already shown and counted as such
    // the answer written as its choice with other punctuation: the choice as written
    const twin = choices.find((c) => c !== answer && same(c, answer));
    if (twin && !choices.includes(answer) && !opts.dry) {
      p.set(item, { answer: lit(twin) });
      answer = twin;
    }
    // the answer is what the quote says, and one choice says it in other words ("Slow down and pull over
    // when safe" for "Pull over and stop as soon as it is safe to do so"): that choice becomes the answer
    if (!choices.some((c) => same(c, answer)) && !opts.dry) {
      const a = stems(answer);
      const scored = choices.map((c, i) => ({ i, hits: [...stems(c)].filter((w) => a.has(w)).length }));
      const best = Math.max(0, ...scored.map((x) => x.hits));
      const top = scored.filter((x) => x.hits === best);
      const swapped = choices.map((c, i) => (i === top[0]?.i ? answer : c));
      if (best >= 2 && top.length === 1 && !questionFault(question, swapped, answer, quote)) {
        const was = choices[top[0].i];
        choices = swapped;
        p.set(item, { choices: `[${choices.map(lit).join(", ")}]` });
        fixed(item, `its answer "${answer}" said in other words by the choice "${was}"; that choice is now the answer's words`);
        continue;
      }
    }
    const why = questionFault(question, choices, answer, quote);
    if (!why) continue;
    // a quote about something else, or one cut before the answer: the page's sentence that does say it
    // (when the quote states a wrong choice, the answer is what is wrong, not the quote)
    if (!/picture|not one of its choices|wrong choice/.test(why) && !opts.dry) {
      const again = requote(ctx, [where.page, p.num(item, "page")], (s) => !questionFault(question, choices, answer, s), [...stems(question), ...stems(answer), ...numbersOf(answer).map(String)], /speak about/.test(why) ? quote : undefined);
      if (again) {
        p.set(item, { page: String(again.page), quote: lit(again.quote) });
        fixed(item, `${why}; quote moved to "${again.quote.slice(0, 60)}…" (p. ${again.page})`);
        continue;
      }
    }
    fail(item, owner, why, `Write ${item} again with its answer taken from the document's words on page ${where.page}: the quote is the sentence that states the answer (copied exactly), the answer is one of the choices and says what that sentence says, and the wrong choices are things the sentence does not say${/picture/.test(why) ? "; ask about what the document's words say, never about what a picture looks like" : ""}`);
  }

  // Rules. The options a form offers to tick (checkbox and radio labels) are choices, never terms.
  const options = (doc.fields ?? []).filter((f) => f.type === "checkbox" || f.type === "radio").map((f) => ({ label: f.label.replace(/\s+/g, " ").trim(), page: f.page })).filter((o) => o.label);
  for (const { owner, item } of p.listed("RuleLookup", "rules")) {
    if (p.types.get(item) !== "Rule") continue;
    const question = p.str(item, "question") ?? "";
    const answer = p.str(item, "answer") ?? "";
    const quote = p.str(item, "quote") ?? "";
    const where = pageOf(ctx, p.num(item, "page"), quote);
    if (!where.found || where.page == null) continue;
    // a sign asked by how it looks: asked by its printed caption instead
    const look = inventedLook(question, quote);
    if (look.length) {
      if (opts.dry) {
        res.problems.push(`${item}: it describes a picture the document doesn't describe (${look.join(", ")})`);
        continue;
      }
      const caption = quote.replace(/\s+/g, " ").trim();
      if (caption.split(" ").length <= 14) {
        const group = signGroup(ctx, where.page, where.end);
        p.set(item, { question: lit(`“${caption}”`), answer: lit(group ? `${group.replace(/[.\s]*$/, "")}. The sign is on the cited page.` : "The sign is on the cited page, with this caption.") });
        fixed(item, `asked by a picture description (${look.join(", ")}); asked by its printed caption instead`);
      } else fail(item, owner, `it describes a picture the document doesn't describe (${look.join(", ")})`, "Ask it by the caption printed under the sign, copied exactly");
      continue;
    }
    // a label for a quote, a box to tick stated as a term, or an answer that says the opposite: written again
    const shape = ruleShapeFault(answer, quote, where.page, options, inOptionText(ctx, where.page, quote, options));
    if (shape) {
      const near = opts.final || opts.dry ? null : closestSentence(ctx, question, options);
      fail(
        item,
        owner,
        shape,
        `Write ${item} again from the sentence of the terms that answers its question: quote = that whole sentence copied exactly (8+ words; never a heading, a label or an option the form offers to tick), answer = what that sentence says, with the same yes or no (renews / does not renew, may / must not), and no blank like [days]; if that sentence answers a slightly different question, ask that question instead (the question the sentence answers, in a reader's words)${near ? `. The closest sentence on that topic is on page ${near.page}: "${near.text.slice(0, 300)}"` : ""}`,
      );
      continue;
    }
    // the same sentence said twice in an answer or a quote is said once
    if (!opts.dry) {
      const a1 = onceEach(answer);
      const q1 = onceEach(quote);
      if (a1 !== answer || q1 !== quote) {
        p.set(item, { answer: lit(a1), ...(q1 !== quote && ctx.matcher.match(p.num(item, "page"), q1).status !== "not-found" ? { quote: lit(q1) } : {}) });
        fixed(item, "a sentence said twice, kept once");
      }
    }
    // an answer copied from the passage the quote starts: its numbers may be in the sentences after it
    const passage = `${quote} ${(ctx.pages.get(where.page) ?? "").slice(Math.max(0, where.end), Math.max(0, where.end) + 1500)}`;
    const why = ruleFault(question, answer, coverage(answer, passage) >= 0.9 ? passage : quote);
    if (why) {
      const nums = numbersOf(answer);
      const again = opts.dry ? null : requote(ctx, [where.page, p.num(item, "page")], (s) => !ruleFault(question, answer, s) && coverage(question, s) > 0, [...stems(question), ...nums.map(String)]);
      if (again) {
        p.set(item, { page: String(again.page), quote: lit(again.quote) });
        fixed(item, `${why}; quote moved to the sentence that prints it (p. ${again.page})`);
      } else fail(item, owner, why, `Write ${item} again: its answer gives only what its quote's page says, with the numbers and times as printed, and its quote is the sentence that prints them`);
      continue;
    }
    // a one-line answer when the document explains the rule in the sentences after it
    if (!opts.dry && where.end > 0 && contentWords(answer).length <= 8 && coverage(answer, quote) >= 0.8 && /[.!?]["”’)]*\s*$/.test(quote.trim())) {
      const more = passageAfter(ctx.pages.get(where.page) ?? "", where.end);
      if (more.split(/\s+/).length >= 8 && coverage(more, answer) < 0.8) {
        p.set(item, { answer: lit(`${answer.trim().replace(/([^.!?])$/, "$1.")} ${more}`) });
        fixed(item, `one-line answer; the passage after it added (${more.split(/\s+/).length} words, p. ${where.page})`);
      }
    }
  }

  // Signs and symbols listed by their caption: the page shows the picture above the caption, so what an
  // entry says about it comes from the page (the heading of its group: "Signs with red circles are mostly
  // prohibitive."), never a description the page doesn't print.
  if (!opts.dry)
    for (const [ownerType, prop, type, says] of [["CodeLookup", "codes", "Code", ["meaning", "action"]], ["RuleLookup", "rules", "Rule", ["answer"]]] as const)
      for (const { item } of p.listed(ownerType, prop)) {
        if (p.types.get(item) !== type) continue;
        const quote = (p.str(item, "quote") ?? "").replace(/\s+/g, " ").trim();
        const where = pageOf(ctx, p.num(item, "page"), quote);
        if (!where.found || where.page == null || quote.split(" ").length > 14 || /[.!?]["”’)]*$/.test(quote)) continue;
        const group = signGroup(ctx, where.page, where.end);
        if (!group) continue;
        const set: Record<string, string> = {};
        for (const k of says) {
          const v = p.str(item, k) ?? "";
          // the caption and its group's heading are all the page says about one sign
          if (!v.trim() || coverage(v, `${quote} ${group}`) >= 0.8) continue;
          set[k] = lit(k === "action" ? "" : `${group.replace(/[.\s]*$/, "")}.`);
        }
        if (!Object.keys(set).length) continue;
        p.set(item, set);
        fixed(item, `said about the sign "${quote}" what its page doesn't print; the page's words for its group instead`);
      }

  // Interview boxes: the question asks the condition the box line prints.
  const boxes = docLines(doc).filter((l) => l.box);
  for (const { item: iv } of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => ({ item: n }))) {
    const asks = p.list(iv, "questions");
    for (const out of p.list(iv, "results")) {
      const f = (p.str(out, "formula") ?? "").trim();
      const ask = asks.find((a) => p.str(a, "name") === f || a === f);
      if (!ask || p.str(ask, "kind") !== "yesno") continue;
      const label = (p.str(out, "label") ?? "").toLowerCase().replace(/\s+/g, "");
      const box = boxes.find((b) => new RegExp(`(^|[^0-9(])${b.label.replace(/[()]/g, "\\$&")}(?![a-z0-9(])`).test(label));
      const cond = box?.text ?? p.str(out, "quote") ?? "";
      const clause = cond.match(/\bif\s+(.+?)(?:,|\.|;|$)/i)?.[1];
      if (!clause || clause.split(/\s+/).length < 3) continue;
      const q = p.str(ask, "question") ?? "";
      const want = counts(clause);
      const have = counts(q);
      const loose = /\b(more than|at least|or more|several|multiple)\b/i;
      const wrong = want.some((n) => !have.includes(n)) || have.some((n) => !want.includes(n)) || (loose.test(q) && !loose.test(clause)) || (/\bonly\b/i.test(clause) && !/\b(only|exactly)\b/i.test(q));
      if (!wrong) continue;
      const why = `the question "${q}" doesn't ask what the form prints for ${p.str(out, "label")}: "${clause}"`;
      if (opts.dry) {
        res.problems.push(`${ask}: ${why}`);
        continue;
      }
      const page = box?.page ?? p.num(out, "page") ?? 1;
      const sentence = cond.match(/^[^.]*\./)?.[0] ?? cond;
      const m = ctx.matcher.match(page, sentence);
      const cited = m.status === "verified" || m.status === "moved";
      p.set(ask, {
        question: lit(asQuestion(clause)),
        help: lit(`The form: “${(cond.match(/^(?:[^.]*\.){1,2}/)?.[0] ?? cond).trim()}”`),
        ...(cited ? { page: String(m.page ?? page), quote: lit(sentence) } : {}),
      });
      fixed(ask, `${why}; asked as printed`);
    }
  }

  // Interview conditions the form prints next to its lines ("If your total income will be $200,000 or
  // less ...:", "Complete Steps 3–4(b) on Form W-4 for only ONE of these jobs."): asked as a question, and
  // the lines they govern are filled only when they hold. A condition asked only in some case (the
  // only-one-form rule, asked when there is more than one job) holds in the other cases.
  // A question the model wrote and a line or another question uses, but left out of the interview's
  // list (the line would never get a value): listed, after the question written before it.
  if (!opts.dry) neededAsks(p, fixed);
  if (!opts.dry) conditionAsks(p, doc, fixed);
  // A case in which the form says to fill only some steps ("To claim exemption … check the box …
  // Then, complete Steps 1(a), 1(b), and 5. Do not complete any other steps."): asked first, and in
  // that case every other step's question is skipped and its line left blank.
  // A choice the form prints as one field with a box per option (the W-4's filing status) that no
  // question asks: asked where the form prints it (before the exempt rule, which may skip it).
  if (!opts.dry) askedChoices(p, doc, fixed);
  if (!opts.dry) onlyStepsRule(p, doc, fixed);
  // A box that is one option of a choice ("tick only one option": grounds A–D) is ticked by that choice;
  // a separate yes/no line for the same box could tick a second option.
  if (!opts.dry) choiceBoxes(p, doc, fixed);
  if (!opts.dry) detailLines(p, doc, fixed);
  if (!opts.dry) limitFirst(p, doc, fixed);
  if (!opts.dry) sameQuestions(p, fixed);
  // a yes/no written as the form's statement ("I am authorised by …") is asked as a question
  if (!opts.dry)
    for (const [a, t] of p.types)
      if (t === "Ask" && p.str(a, "kind") === "yesno") {
        const q = (p.str(a, "question") ?? "").trim();
        if (!q || q.endsWith("?")) continue;
        const asked = statementQuestion(q);
        if (asked === q) continue;
        p.set(a, { question: lit(asked) });
        fixed(a, `asked as a question: "${asked.slice(0, 60)}"`);
      }

  // A due date's count must be what its words say: "within 21 days of …" adds days, "by the date
  // shown on the order" adds none (the date the person copies IS the due date).
  if (!opts.dry) deadlineFrom(p, fixed);
    deadlineWording(p, ctx, opts.dry ? (item, why) => res.problems.push(`${item}: ${why}`) : (item, why) => fail(item, "its tab", why, "Write it again from the sentence that sets the limit"), opts.dry ? null : fixed);

  // Steps: a detail box printed beside a step's boxes joins that step; every step asks in plain words
  if (!opts.dry) fragmentChoices(p, fixed);
  if (!opts.dry) joinSteps(p, doc, fixed);
  if (!opts.dry) placeLateSteps(p, doc, fixed);
  if (!opts.dry) splitParties(p, fixed);
  if (!opts.dry) sameNameAsks(p, fixed);
  if (!opts.dry) impliedTicks(p, fixed);
  if (!opts.dry) splitContact(p, fixed);
  if (!opts.dry) labelGates(p, fixed);
  if (!opts.dry && doc.fields?.length) nowhereNumbers(p, fixed);
  if (!opts.dry) pairSteps(p, doc, fixed);
  plainSteps(p, opts.dry ? (item, why) => res.problems.push(`${item}: ${why}`) : null, fixed);

  // a lookup, quiz or checklist with nothing left in it is not shown
  if (!opts.dry)
    for (const [name, type] of [...p.types]) {
      const prop = { RuleLookup: "rules", CodeLookup: "codes", Quiz: "questions", Checklist: "items" }[type];
      if (prop && p.raw(name, prop) != null && !p.list(name, prop).length && p.remove(name).length) res.notes.push(`${name}: nothing left in it, not shown`);
    }

  res.statements = opts.dry ? [] : p.statements();
  return res;
}

const flatText = (s: string) => s.toLowerCase().replace(/[^a-z0-9$]+/g, " ").trim();

function conditionAsks(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const conds = docConditions(doc);
  if (!conds.length) return;
  const lines = docLines(doc);
  const refOf = (x: string) => new RegExp(`\\b(${[p.str(x, "name") ?? x, x].map((y) => y.replace(/\W/g, "\\$&")).join("|")})\\b`);
  const onLine = (label: string, line: string) => new RegExp(`(^|[^0-9(])${line.replace(/[()]/g, "\\$&")}(?![a-z0-9(])`).test(label.toLowerCase().replace(/\s+/g, ""));
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    // an only-one-form rule no question asks: asked by the server, after the box question printed just
    // before it (on the W-4, the Step 2(c) box), in the form's words
    const one = conds.find((c) => /\bonly one\b/i.test(c.text));
    if (one && !p.list(iv, "questions").some((a) => p.str(a, "kind") === "yesno" && /\bonly one\b/i.test(`${p.str(a, "question")} ${p.str(a, "quote")}`))) {
      const text = (doc.pages.find((x) => x.n === one.page)?.text ?? "").replace(/\s+/g, " ").toLowerCase();
      const at = text.indexOf(one.text.replace(/\s+/g, " ").toLowerCase().slice(0, 30));
      const boxes = lines.filter((l) => l.box && l.page === one.page).map((l) => ({ l, pos: text.indexOf(l.text.replace(/\s+/g, " ").toLowerCase().slice(0, 30)) })).filter((b) => b.pos >= 0 && b.pos < at).sort((x, y) => y.pos - x.pos);
      const parent = boxes
        .flatMap((b) => p.list(iv, "results").filter((o) => onLine(p.str(o, "label") ?? "", b.l.label)))
        .map((o) => (p.str(o, "formula") ?? "").trim())
        .map((f) => p.list(iv, "questions").find((q) => p.str(q, "kind") === "yesno" && refOf(q).test(f) && f.replace(refOf(q), "").trim() === ""))
        .find(Boolean);
      const steps = one.text.match(/\bComplete\s+(.+?)\s+on\b/i)?.[1];
      if (at >= 0 && parent && steps) {
        let name = "oneForm";
        while (p.types.has(name)) name += "_";
        p.put(name, `${name} = Ask("oneForm", ${lit(`Is this the one form you complete ${steps} on?`)}, "yesno", null, ${lit(`${p.str(parent, "name") ?? parent} == true`)}, ${lit(`The form: “${one.text}”`)}, null, ${one.page}, ${lit(one.text.split(/(?<=\.)\s/)[0])})`);
        const order = p.list(iv, "questions");
        order.splice(order.indexOf(parent) + 1, 0, name);
        p.set(iv, { questions: `[${order.join(", ")}]` });
        fixed(name, `the form's only-one-form rule asked after ${parent}`);
      }
    }
    const asks = p.list(iv, "questions");
    const outs = p.list(iv, "results");
    for (const a of asks) {
      if (p.str(a, "kind") !== "yesno") continue;
      const said = flatText(`${p.str(a, "question") ?? ""} ${p.str(a, "quote") ?? ""}`);
      const cond = conds.find((c) => {
        const t = flatText(c.text);
        return (/\bonly one\b/.test(t) && /\bonly one\b/.test(said)) || said.includes(t.slice(0, 30)) || t.includes(flatText(p.str(a, "quote") ?? "").slice(0, 30) || "\u0000");
      });
      if (!cond) continue;
      const one = /\bonly one\b/i.test(cond.text);
      // the condition copied as a statement ("If your total income will be ...:"): asked as a question
      const q = (p.str(a, "question") ?? "").trim();
      if (!/\?\s*$/.test(q)) {
        const steps = cond.text.match(/\bComplete\s+(.+?)\s+on\b/i)?.[1];
        const ifc = cond.text.match(/^If\s+(.+?):?\s*$/i)?.[1];
        const ask = one && steps ? `Is this the one form you complete ${steps} on?` : ifc ? asQuestion(ifc) : null;
        if (ask) {
          p.set(a, { question: lit(ask) });
          fixed(a, `condition written as a statement; asked as a question`);
        }
      }
      const name = p.str(a, "name") ?? a;
      const ref = new RegExp(`\\b(${[name, a].map((x) => x.replace(/\W/g, "\\$&")).join("|")})\\b(\\s*==\\s*true)?`, "g");
      // the case in which the form fills only some steps (onlyStepsRule) skips this question on its own
      const when = withoutStepGates(p, (p.str(a, "showIf") ?? "").trim());
      // asked only in some case: the lines it governs are filled in the other cases too
      if (when)
        for (const x of [...outs, ...asks.filter((y) => y !== a)]) {
          const cond2 = p.str(x, "showIf") ?? "";
          if (!ref.test(cond2) || cond2.includes(`!(${when})`)) continue;
          ref.lastIndex = 0;
          p.set(x, { showIf: lit(cond2.replace(ref, (_m, tok) => `(${tok} == true || !(${when}))`)) });
          fixed(x, `filled when "${name}" holds or isn't asked (${when} doesn't hold)`);
        }
      ref.lastIndex = 0;
      // the steps an only-one-form rule names ("Steps 3–4(b)") are filled only on that form
      const range = one ? cond.text.match(/Steps?\s+(\d+(?:\([a-z]\))?)\s*(?:–|-|through|to)\s*(\d+(?:\([a-z]\))?)/i) : null;
      if (!range) continue;
      const from = lines.findIndex((l) => l.label.startsWith(range[1]));
      const to = lines.findIndex((l) => l.label === range[2]);
      if (from < 0 || to < from) continue;
      const governed = lines.slice(from, to + 1).map((l) => l.label);
      const gate = when ? `(${name} == true || !(${when}))` : name;
      for (const o of outs) {
        const c = (p.str(o, "showIf") ?? "").trim();
        if (!governed.some((l) => onLine(p.str(o, "label") ?? "", l))) {
          // a line the rule doesn't name (4(c) after "Steps 3–4(b)") goes on every form
          if (c && (when ? c.split(`!(${when})`).join("") : c).replace(ref, "").replace(/[\s()|]/g, "") === "") {
            p.set(o, { showIf: "null" });
            fixed(o, `not one of ${range[0]}: filled on every form`);
          }
          ref.lastIndex = 0;
          continue;
        }
        ref.lastIndex = 0;
        if (ref.test(c)) continue;
        p.set(o, { showIf: lit(c ? `(${c}) && ${gate}` : gate) });
        fixed(o, `a line of ${range[0]}: filled only on the one form`);
      }
    }
    // each condition is asked before the questions of the lines it governs, after the answer it depends on
    for (const a of p.list(iv, "questions")) {
      if (p.str(a, "kind") !== "yesno") continue;
      const said = flatText(`${p.str(a, "question") ?? ""} ${p.str(a, "quote") ?? ""}`);
      if (!conds.some((c) => (/\bonly one\b/i.test(c.text) && /\bonly one\b/.test(said)) || said.includes(flatText(c.text).slice(0, 30)))) continue;
      const order = p.list(iv, "questions");
      const me = refOf(a);
      const reads = new Set(outs.filter((o) => me.test(p.str(o, "showIf") ?? "")).flatMap((o) => order.filter((q) => q !== a && refOf(q).test(p.str(o, "formula") ?? ""))));
      const first = order.findIndex((q) => reads.has(q));
      const parent = Math.max(-1, ...order.map((q, i) => (q !== a && refOf(q).test(p.str(a, "showIf") ?? "") ? i : -1)));
      const here = order.indexOf(a);
      if (first < 0 || here < first || first <= parent) continue;
      const moved = order.filter((q) => q !== a);
      moved.splice(first, 0, a);
      p.set(iv, { questions: `[${moved.join(", ")}]` });
      fixed(a, `asked before the questions of the lines it governs`);
    }
  }
}

function neededAsks(p: Prog, fixed: (item: string, what: string) => void) {
  const ivs = [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n);
  const listed = new Set(ivs.flatMap((n) => p.list(n, "questions")));
  const defined = [...p.types.keys()];
  const unlisted = [...p.types].filter(([n, t]) => t === "Ask" && !listed.has(n)).map(([n]) => n);
  for (const iv of ivs) {
    const order = p.list(iv, "questions");
    const uses = [...p.list(iv, "results").flatMap((o) => [p.str(o, "formula"), p.str(o, "showIf")]), ...order.map((a) => p.str(a, "showIf"))].join(" ");
    const added: string[] = [];
    const names = new Set([...listed].map((a) => p.str(a, "name") ?? a));
    for (const a of unlisted) {
      // its value comes another way: a listed question of the same name, or the choice it repeats
      // (a "Respondent" yes/no shown when "Who is signing?" is "Respondent")
      const m = (p.str(a, "showIf") ?? "").trim().match(/^\w+\s*==\s*"([^"]*)"$/);
      const q = (p.str(a, "question") ?? "").replace(/[?.:\s]+$/, "").trim().toLowerCase();
      if (names.has(p.str(a, "name") ?? a) || (m && m[1].replace(/[?.:\s]+$/, "").trim().toLowerCase() === q)) continue;
      if (listed.has(a) || !new RegExp(`\\b(${[p.str(a, "name") ?? a, a].map((y) => y.replace(/\W/g, "\\$&")).join("|")})\\b`).test(uses)) continue;
      let at = -1;
      order.forEach((e, j) => {
        if (defined.indexOf(e) < defined.indexOf(a)) at = j;
      });
      order.splice(at + 1, 0, a);
      listed.add(a);
      names.add(p.str(a, "name") ?? a);
      added.push(a);
    }
    if (!added.length) continue;
    p.set(iv, { questions: `[${order.join(", ")}]` });
    fixed(iv, `${added.length} question(s) its lines use were left out of its list: ${added.join(", ")}; asked`);
  }
}

/** The case's own box (the W-4's "Exempt from withholding"), when no line ticks it: the tick box printed
 * with the sentence the question quotes, ticked by the answer. */
function caseBox(p: Prog, doc: DocPayload, iv: string, trigger: string, aim: string | undefined, fixed: (item: string, what: string) => void) {
  const name = p.str(trigger, "name") ?? trigger;
  const ref = new RegExp(`\\b(${[name, trigger].map((y) => y.replace(/\W/g, "\\$&")).join("|")})\\b`);
  const outs = p.list(iv, "results");
  if (outs.some((o) => ref.test(p.str(o, "formula") ?? ""))) return;
  const page = p.num(trigger, "page");
  const text = flatText(doc.pages.find((x) => x.n === page)?.text ?? "");
  const at = text.indexOf(flatText(p.str(trigger, "quote") ?? "").slice(0, 40));
  if (!page || at < 0) return;
  const used = new Set([...p.types].filter(([, t]) => t === "Outcome").map(([n]) => p.str(n, "field")));
  const box = (doc.fields ?? [])
    .filter((f) => f.page === page && /check|radio/i.test(f.type) && !used.has(f.key))
    .map((f) => ({ f, pos: text.indexOf(flatText(f.label.replace(/^…/, "")).slice(0, 30)) }))
    .filter((x) => x.pos >= at && x.pos - at < 300)
    .sort((x, y) => x.pos - y.pos)[0]?.f;
  if (!box) return;
  let id = `${trigger}_box`;
  while (p.types.has(id)) id += "_";
  const label = aim ? aim[0].toUpperCase() + aim.slice(1) : (p.str(trigger, "question") ?? box.label);
  p.put(id, `${id} = Outcome(${lit(label)}, ${lit(name)}, ${page}, ${lit(p.str(trigger, "quote") ?? "")}, null, null, ${lit(box.key)})`);
  p.set(iv, { results: `[${[...outs, id].join(", ")}]` });
  fixed(id, `the box ${box.key} printed with ${trigger}'s sentence is ticked by its answer`);
}

/** "1(c)" -> 103, "3" -> 300: steps in the order the form prints them. */
const stepRank = (s: string | null) => {
  const m = s?.match(/(\d+)(?:\(([a-z])\))?/);
  return m ? Number(m[1]) * 100 + (m[2] ? m[2].charCodeAt(0) - 96 : 0) : Infinity;
};

/** The step a text is printed in on its page: the last "Step N" line above it, and the "(c)" it starts with ("1(c)"). */
function printedStep(doc: DocPayload, page: number | null, said: string): string | null {
  const want = flatText(said).slice(0, 25);
  if (want.length < 8) return null;
  // no page given: the first page that prints it
  const lines = (doc.pages.find((x) => (page ? x.n === page : flatText(x.text).includes(want)))?.text ?? "").split("\n");
  const at = lines.findIndex((l) => flatText(l).includes(want));
  if (at < 0) return null;
  for (let i = at; i >= 0; i--) {
    const m = lines[i].match(/^\s*Step\s+(\d+)\b/i);
    if (!m) continue;
    const sub = lines[at].match(/^\s*\(([a-z])\)\s/)?.[1];
    return `${m[1]}${sub ? `(${sub})` : ""}`;
  }
  return null;
}

function askedChoices(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const ivs = [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n);
  if (!ivs.length) return;
  const groups = new Map<string, { key: string; page: number; label: string }[]>();
  for (const f of (doc.fields ?? []).filter((x) => /check|radio/i.test(x.type))) {
    const k = `${f.page}|${f.key.replace(/\[\d+\]$/, "")}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const same = (o: string, l: string) => {
    const a = optWords(o);
    const b = optWords(l.replace(/\s*\([^)]*\)?\s*$/, ""));
    const shared = a.filter((w) => b.includes(w)).length;
    return a.length > 0 && b.length > 0 && shared / a.length >= 0.75 && shared / b.length >= 0.75;
  };
  let n = 0;
  for (const g of groups.values()) {
    const labels = g.map((f) => f.label.trim());
    if (g.length < 2 || labels.some((l) => optWords(l).length < 1) || new Set(labels).size < labels.length) continue;
    const keys = new Set(g.map((f) => f.key));
    const asked = ivs.some(
      (iv) =>
        p.list(iv, "questions").some((a) => p.str(a, "kind") === "select" && p.strList(a, "options").filter((o) => labels.some((l) => same(o, l))).length >= 2) ||
        p.list(iv, "results").some((o) => keys.has(p.str(o, "field") ?? "")),
    );
    if (asked) continue;
    const page = g[0].page;
    const iv = ivs.find((x) => p.list(x, "results").some((o) => (doc.fields ?? []).some((f) => f.key === p.str(o, "field") && f.page === page))) ?? ivs[0];
    const step = printedStep(doc, page, labels[0]);
    const where = step ? `Step ${step}` : "";
    let name = `choice${++n}`;
    while (p.types.has(name)) name = `choice${++n}`;
    const quote = labels[0] ? labels[0].replace(/\s*\([^)]*\)?\s*$/, "") : null;
    p.put(name, `${name} = Ask(${lit(name)}, ${lit(`${where ? `${where}: ` : ""}Which of these applies to you?`)}, "select", [${labels.map(lit).join(", ")}], null, null, null, ${page}, ${quote ? lit(quote) : "null"})`);
    const order = p.list(iv, "questions");
    const mine = stepRank(where || null);
    const before = mine === Infinity ? -1 : order.findIndex((a) => {
      // the step its question names, else the step its quote is printed in
      const r = stepRank(stepOf(p.str(a, "question") ?? "") ?? printedStep(doc, p.num(a, "page"), p.str(a, "quote") ?? ""));
      return r !== Infinity && r > mine;
    });
    order.splice(before < 0 ? order.length : before, 0, name);
    p.set(iv, { questions: `[${order.join(", ")}]` });
    fixed(name, `the form's choice ${where || `on page ${page}`} (${labels.length} boxes, one field) was asked by no question; asked`);
  }
}

/** A condition without the gates onlyStepsRule adds ("(c) && !(exempt == true)" -> "c"). */
function withoutStepGates(p: Prog, c: string): string {
  let out = c;
  for (const [n, t] of p.types) {
    if (t !== "Ask" || !/other steps/.test(p.str(n, "help") ?? "")) continue;
    const gate = `!(${p.str(n, "name") ?? n} == true)`;
    if (out === gate) return "";
    out = out.split(` && ${gate}`).join("");
    const m = out.match(/^\((.*)\)$/);
    if (m && m[1].split("(").length === m[1].split(")").length) out = m[1];
  }
  return out;
}

/** The step a question or line names ("Step 3(a): …" -> "3(a)", "Step 5" -> "5"). */
const stepOf = (s: string) => s.match(/\bsteps?\s*(\d+(?:\s*\([a-z]\))?)/i)?.[1].replace(/\s/g, "").toLowerCase() ?? null;

function onlyStepsRule(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  for (const page of doc.pages) {
    const flat = page.text.replace(/\s*\n\s*/g, " ");
    for (const m of flat.matchAll(/\bcomplete (?:only )?(Steps?\s+[^.]{1,80}?)\.\s*Do not complete any other steps?\b\.?/gi)) {
      const allowed = (m[1].match(/\d+(?:\([a-z]\))?/gi) ?? []).map((x) => x.toLowerCase());
      if (!allowed.length || m.index == null) continue;
      // "1" (printed in Step 1, no letter) is kept when the rule keeps a part of Step 1 ("1(a)")
      const ok = (step: string | null) => !!step && (allowed.includes(step) || (!/\(/.test(step) ? allowed.some((x) => x.startsWith(`${step}(`)) : allowed.includes(step.replace(/\(.*$/, ""))));
      // the passage the rule closes: the paragraph before it on its page
      const passage = flatText(flat.slice(Math.max(0, m.index - 1200), m.index + m[0].length));
      // what the case is, in the sentence before the rule ("To claim exemption from withholding, certify …")
      const aim = [...flat.slice(Math.max(0, m.index - 400), m.index).matchAll(/\bTo ([a-z]+(?: [a-z]+){1,4}),/gi)].pop()?.[1];
      const aimStems = (aim ?? "").toLowerCase().split(" ").slice(1).filter((w) => w.length > 3).map((w) => w.slice(0, 6));
      for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
        let asks = p.list(iv, "questions");
        const outs = p.list(iv, "results");
        // else the yes/no that says that case (its question, quote or the line it fills: "Exempt from withholding")
        const said = (a: string) => {
          const ref = new RegExp(`\\b(${[p.str(a, "name") ?? a, a].map((y) => y.replace(/\W/g, "\\$&")).join("|")})\\b`);
          const lines = outs.filter((o) => ref.test(p.str(o, "formula") ?? "")).map((o) => p.str(o, "label") ?? "");
          return flatText([p.str(a, "question"), p.str(a, "quote"), ...lines].join(" "));
        };
        // (also one the model wrote but left out of every interview's list: then it is asked, first)
        const listed = new Set([...p.types].filter(([, t]) => t === "Interview").flatMap(([n]) => p.list(n, "questions")));
        const unlisted = [...p.types].filter(([n, t]) => t === "Ask" && !listed.has(n)).map(([n]) => n);
        const named = aimStems.length ? [...asks, ...unlisted].find((a) => p.str(a, "kind") === "yesno" && aimStems.every((w) => said(a).includes(w))) : undefined;
        // the yes/no question whose quote is the nearest before the rule
        const trigger = asks
          .map((a) => {
            const q = flatText(p.str(a, "quote") ?? "");
            return { a, at: p.str(a, "kind") === "yesno" && q.length > 20 ? passage.lastIndexOf(q.slice(0, 40)) : -1 };
          })
          .filter((x) => x.at >= 0)
          .sort((x, y) => y.at - x.at)[0]?.a ?? named;
        if (!trigger) continue;
        if (!asks.includes(trigger)) {
          asks = [trigger, ...asks];
          p.set(iv, { questions: `[${asks.join(", ")}]` });
          fixed(trigger, "written but in no interview's list; asked");
        }
        const name = p.str(trigger, "name") ?? trigger;
        caseBox(p, doc, iv, trigger, aim, fixed);
        const refOf = (x: string) => new RegExp(`\\b(${[p.str(x, "name") ?? x, x].map((y) => y.replace(/\W/g, "\\$&")).join("|")})\\b`);
        const me = refOf(trigger);
        const gate = `!(${name} == true)`;
        const gateIt = (x: string) => {
          const c = (p.str(x, "showIf") ?? "").trim();
          if (c.includes(gate)) return false;
          p.set(x, { showIf: lit(c ? `(${c}) && ${gate}` : gate) });
          return true;
        };
        // lines: the case's own box stays, and the lines of the steps it lists; the rest are blank in that case
        const keptOuts = new Set(outs.filter((o) => {
          const f = (p.str(o, "formula") ?? "").trim();
          if ((me.test(f) && f.replace(new RegExp(me.source, "g"), "").replace(/[\s()=!]|true|false/g, "") === "") || ok(stepOf(p.str(o, "label") ?? ""))) return true;
          // a line naming no step that copies a written detail (a name, an address): the person's details stay
          const src = asks.find((a) => f === (p.str(a, "name") ?? a) || f === a);
          return !stepOf(p.str(o, "label") ?? "") && !!src && /^(text|date)$/.test(p.str(src, "kind") ?? "");
        }));
        let gated = 0;
        for (const o of outs) if (!keptOuts.has(o) && gateIt(o)) gated++;
        // questions: kept when they name a listed step or only feed its lines; the rest are skipped
        for (const a of asks) {
          if (a === trigger) continue;
          // the step its question names, else the step its words are printed in (its quote, question or first option)
          const named = stepOf(`${p.str(a, "question") ?? ""} ${p.str(a, "help") ?? ""}`) ?? (p.strList(a, "options")[0] ? printedStep(doc, null, p.strList(a, "options")[0]) : null) ?? [p.str(a, "quote"), p.str(a, "question")].map((t) => printedStep(doc, p.num(a, "page"), t ?? "")).find(Boolean) ?? null;
          const feeds = outs.filter((o) => refOf(a).test(`${p.str(o, "formula") ?? ""} ${p.str(o, "showIf") ?? ""}`));
          // a question that names no step and fills no line yet (a name or address the server places in its
          // box later) is kept: the steps the case keeps are the person's details
          if (named ? ok(named) : feeds.every((o) => keptOuts.has(o))) continue;
          if (gateIt(a)) gated++;
        }
        // asked before any question it skips, with the form's words
        const order = p.list(iv, "questions");
        const first = order.findIndex((a) => a !== trigger && (p.str(a, "showIf") ?? "").includes(gate));
        const here = order.indexOf(trigger);
        if (first >= 0 && here > first) {
          const moved = order.filter((a) => a !== trigger);
          moved.splice(first, 0, trigger);
          p.set(iv, { questions: `[${moved.join(", ")}]` });
        }
        if (!(p.str(trigger, "help") ?? "").includes("other steps")) p.set(trigger, { help: lit(`The form: “${m[0].replace(/^complete/, "Complete")}”`) });
        if (gated || here > first) fixed(trigger, `"${m[0]}": asked first; in that case ${gated} other questions and lines are skipped`);
      }
    }
  }
}

/** Words of a label or option, for telling which printed box an option is. */
const optWords = (t: string) => [...new Set((t.toLowerCase().replace(/^\s*\(?[a-z0-9]\)?[.:)]\s+/, "").match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2))];

function choiceBoxes(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const ticks = (doc.fields ?? []).filter((f) => /check|radio/i.test(f.type));
  if (!ticks.length) return;
  const boxOf = (opt: string) => {
    const want = optWords(opt);
    const scored = ticks
      .map((f) => {
        const have = optWords(f.label.replace(/\s*\([^)]*\)\s*$/, ""));
        const shared = want.filter((w) => have.includes(w)).length;
        return { f, w: want.length ? shared / want.length : 0, h: have.length ? shared / have.length : 0 };
      })
      .filter((x) => x.w >= 0.75 && (x.h >= 0.75 || (x.w >= 0.9 && x.h >= 0.35)))
      .sort((a, b) => b.w + b.h - (a.w + a.h));
    return scored[0]?.f;
  };
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const asks = p.list(iv, "questions");
    for (const sel of asks.filter((a) => p.str(a, "kind") === "select")) {
      const name = p.str(sel, "name") ?? sel;
      const opts = p.strList(sel, "options");
      const boxes = new Map<string, { key: string }>();
      for (const o of opts) {
        const f = boxOf(o);
        if (f) boxes.set(o, f);
      }
      if (boxes.size < 2) continue;
      for (const out of p.list(iv, "results")) {
        const key = p.str(out, "field") ?? "";
        const formula = (p.str(out, "formula") ?? "").trim();
        if (!key || formula === name || formula === sel) continue;
        const opt = [...boxes].find(([, f]) => f.key === key)?.[0];
        if (!opt) continue;
        // the yes/no that fed it is asked only for that option, and the line goes: the choice ticks the box
        const ask = asks.find((a) => a !== sel && (p.str(a, "name") === formula || a === formula));
        const owner = p.remove(out);
        if (!owner.length) continue;
        if (ask) {
          const gate = `${name} == ${JSON.stringify(opt)}`;
          const c = (p.str(ask, "showIf") ?? "").trim();
          if (!c.includes(gate)) p.set(ask, { showIf: lit(c ? `(${c}) && ${gate}` : gate) });
        }
        fixed(out, `ticked the box of the option "${opt.slice(0, 40)}" a second way; the choice ${sel} ticks it${ask ? `, and ${ask} is asked only for that option` : ""}`);
      }
    }
  }
}

/**
 * A detail asked (a text or date Ask) that no line copies goes into the box printed with its words:
 * the one text field with that label, or among several ("Title" for each party) the one whose key
 * names the Ask ("providerSignerTitle" -> "Provider Signer Title").
 */
function detailLines(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const texts = (doc.fields ?? []).filter((f) => f.type === "text");
  if (!texts.length) return;
  const norm = (t: string) => t.toLowerCase().replace(/[\s:.…]+$/g, "").replace(/\s+/g, " ").trim();
  const words = (t: string) => new Set(t.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z0-9]+/g) ?? []);
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const results = p.list(iv, "results");
    const used = new Set(results.map((o) => p.str(o, "field") ?? "").filter(Boolean));
    const read = new Set(results.map((o) => (p.str(o, "formula") ?? "").trim()));
    const added: string[] = [];
    for (const a of p.list(iv, "questions")) {
      if (!["text", "date"].includes(p.str(a, "kind") ?? "")) continue;
      const name = p.str(a, "name") ?? a;
      if (read.has(name) || read.has(a)) continue;
      const said = [p.str(a, "quote"), p.str(a, "question")].filter(Boolean).map((t) => norm(t!));
      const cands = texts.filter((f) => !used.has(f.key) && (said.includes(norm(f.label)) || said.includes(norm(f.key))));
      const mine = words(name);
      const score = (k: string) => [...words(k)].filter((w) => mine.has(w)).length;
      const best = cands.sort((x, y) => score(y.key) - score(x.key));
      if (!best.length || (best.length > 1 && score(best[0].key) === score(best[1].key))) continue;
      const f = best[0];
      const out = `${a}_line`;
      if (p.latest.has(out)) continue;
      const showIf = p.raw(a, "showIf") ?? "null";
      p.put(out, `${out} = Outcome(${lit(f.label.replace(/[\s:…]+$/, ""))}, ${lit(name)}, ${p.num(a, "page") ?? f.page}, ${lit(p.str(a, "quote") ?? f.label)}, null, ${showIf}, ${lit(f.key)})`);
      used.add(f.key);
      added.push(out);
      fixed(out, `copies ${a} into the box "${f.key}"`);
    }
    if (added.length) p.set(iv, { results: `[${[...results, ...added].join(", ")}]` });
  }
}

/** The question about the form's own time limit ("within 21 days") comes first: past it, the rest may not matter.
 * The limit also gets a Deadline beside the Interview when the model wrote none. */
function limitFirst(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const limits = docTimeLimits(doc);
  if (!limits.length) return;
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const k = qs.findIndex((a) => p.str(a, "kind") === "yesno" && !p.str(a, "showIf") && limits.some((l) => [p.str(a, "quote"), p.str(a, "question")].some((t) => t && t.toLowerCase().includes(l.limit.toLowerCase()))));
    if (k > 0) {
      p.set(iv, { questions: `[${[qs[k], ...qs.filter((_, i) => i !== k)].join(", ")}]` });
      fixed(qs[k], "asked first: the form's time limit");
    }
    // and the limit as a due date beside the Interview, when the app has none
    if ([...p.types.values()].includes("Deadline")) continue;
    const l = limits.find((x) => /day|week/i.test(x.limit));
    const section = [...p.types].find(([n, t]) => t === "Section" && p.list(n, "children").includes(iv))?.[0];
    if (!l || !section) continue;
    const n = Number(l.limit.match(/\d+/)?.[0]) * (/week/i.test(l.limit) ? 7 : 1);
    const act = l.text.match(/^(?:use|send|return|complete|submit|file)\s+(?:this|the)\s+form\s+to\s+(.+?)\s+within\b/i)?.[1];
    const label = act ? act[0].toUpperCase() + act.slice(1) : "Send the form";
    const due = `${iv}_due`;
    if (p.latest.has(due)) continue;
    p.put(due, `${due} = Deadline(${lit(label)}, ${lit(l.text.replace(/\.+$/, ""))}, ${n}, null, ${l.page}, ${lit(l.text)})`);
    p.set(section, { children: `[${[...p.list(section, "children"), due].join(", ")}]` });
    fixed(due, `the form's time limit as a due date: ${n} days`);
  }
}

/**
 * A due date "by the date shown on the order" is the date the person copies from that order: the
 * question it reads must ask that date (not the date they sign), and the Deadline is shown (a
 * Deadline in no tab goes beside the Interview).
 */
function deadlineFrom(p: Prog, fixed: (item: string, what: string) => void) {
  const ivs = [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n);
  const sections = [...p.types].filter(([, t]) => t === "Section").map(([n]) => n);
  for (const d of [...p.types].filter(([, t]) => t === "Deadline").map(([n]) => n)) {
    if (!sections.some((s) => p.list(s, "children").includes(d))) {
      const home = sections.find((s) => ivs.some((iv) => p.list(s, "children").includes(iv)));
      if (home) {
        p.set(home, { children: `[${[...p.list(home, "children"), d].join(", ")}]` });
        fixed(d, `in no tab; shown beside the Interview in ${home}`);
      }
    }
    if (p.num(d, "days") != null) continue;
    const said = `${p.str(d, "rule") ?? ""} ${p.str(d, "quote") ?? ""}`;
    if (!BY_DATE.test(said)) continue;
    const obj = said.match(/\bdate\s+(?:shown|given|printed|stated|written|specified)\s+(?:on|in)\s+(?:the\s+)?(?:form\s+)?([a-z][a-z ]{2,40}?)(?=[.,;]|\s+(?:you|if|and|or|but)\b|$)/i)?.[1]?.trim();
    if (!obj) continue;
    const need = obj.toLowerCase().split(/\s+/).filter((w) => w.length > 3).map((w) => w.slice(0, 5));
    const asks = [...p.types].filter(([, t]) => t === "Ask").map(([n]) => n);
    const text = (a: string) => `${p.str(a, "question") ?? ""} ${p.str(a, "quote") ?? ""} ${p.str(a, "help") ?? ""}`.toLowerCase();
    const reads = (a: string) => p.str(a, "kind") === "date" && need.length > 0 && need.every((w) => text(a).includes(w));
    const from = p.str(d, "from");
    const cur = from ? asks.find((a) => a === from || p.str(a, "name") === from) : undefined;
    if (cur && reads(cur)) continue;
    let ask = asks.find(reads);
    if (!ask) {
      const iv = ivs.find((x) => sections.some((s) => p.list(s, "children").includes(x) && p.list(s, "children").includes(d))) ?? ivs[0];
      if (!iv) continue;
      ask = `${d}_date`;
      while (p.types.has(ask)) ask += "_";
      const page = p.num(d, "page");
      p.put(ask, `${ask} = Ask(${lit(ask)}, ${lit(`What date is shown on the ${obj}?`)}, "date", null, null, null, null, ${page ?? "null"}, ${lit(p.str(d, "quote") ?? "")})`);
      p.set(iv, { questions: `[${[...p.list(iv, "questions"), ask].join(", ")}]` });
    }
    p.set(d, { from: lit(p.str(ask, "name") ?? ask) });
    fixed(d, `due by the date shown on the ${obj}: it reads ${ask}${cur ? `, not ${cur}` : ""}`);
  }
}

/** "by the date shown on the order", "no later than the date given on the notice": a due date, nothing to add */
export const BY_DATE = /\b(?:by|before|no later than|on or before|not later than)\s+(?:the\s+)?(?:date|deadline|day)\s+(?:shown|given|printed|stated|written|specified|set out|on)\b/i;
/** "within 21 days", "21 days of", "21 days after", "21 days from" */
const countsDays = (t: string, n: number) => new RegExp(`\\b${n}\\s+(?:calendar\\s+|working\\s+|business\\s+|clear\\s+)?days?\\b`, "i").test(t);

/**
 * A Deadline's count must match its words. With days N, its quote prints "N days", and the date it
 * counts from (`from`) is a start, not a due date: when the document says to send it BY the date shown
 * on a letter (in the Deadline's rule, its quote, or the question that asks for the date), that date
 * is the due date, and nothing is added. Repaired to no days, quoting the "by the date shown" sentence;
 * a count no sentence supports is reported (and, at the end, left out).
 */
function deadlineWording(p: Prog, ctx: Ctx, report: (item: string, why: string) => void, fixed: ((item: string, what: string) => void) | null) {
  for (const [d, t] of [...p.types]) {
    if (t !== "Deadline" || !p.latest.has(d)) continue;
    const n = p.num(d, "days");
    const quote = p.str(d, "quote") ?? "";
    const rule = p.str(d, "rule") ?? "";
    const from = p.str(d, "from") ?? "";
    const ask = from ? [...p.types].find(([a, ty]) => ty === "Ask" && (p.str(a, "name") === from || a === from))?.[0] : undefined;
    const askText = ask ? [p.str(ask, "question"), p.str(ask, "quote"), p.str(ask, "help"), p.str(ask, "group")].filter(Boolean).join(" ") : "";
    const byIn = [quote, rule, ask ? p.str(ask, "quote") ?? "" : ""].find((x) => BY_DATE.test(x)) ?? "";
    // the "by the date shown …" sentence of the document, found where the deadline or its date question points
    const bySentence = (): { page: number; quote: string } | null => {
      // the deadline's own words or its date question's quote, when they say it and are in the document
      for (const [pg, q] of [[p.num(d, "page"), quote], [p.num(d, "page"), rule], [ask ? p.num(ask, "page") : null, ask ? p.str(ask, "quote") ?? "" : ""]] as const) {
        if (!q || !BY_DATE.test(q) || q.split(/\s+/).length < 6) continue;
        const m = ctx.matcher.match(pg, q);
        if (m.status === "verified" || m.status === "moved") return { page: m.page ?? (pg as number), quote: q };
      }
      return requote(ctx, [p.num(d, "page"), ask ? p.num(ask, "page") : null, ...ctx.doc.pages.map((x) => x.n)], (s) => BY_DATE.test(s) && s.split(/\s+/).length >= 6, ["date", "shown"]);
    };
    const toDueDate = (why: string) => {
      const by = bySentence();
      if (!fixed || !by) return report(d, why);
      p.set(d, { days: "null", page: String(by.page), quote: lit(by.quote), ...(BY_DATE.test(rule) ? {} : { rule: lit(by.quote.replace(/\.+$/, "")) }) });
      // the date question's help must not tell the person to count days from it either
      if (ask && n != null && countsDays(p.str(ask, "help") ?? "", n)) p.set(ask, { help: "null" });
      fixed(d, `${why}; a due date entered from the document, nothing added (quote: "${by.quote.slice(0, 60)}")`);
    };
    if (n != null) {
      if (BY_DATE.test(rule) || (ask && BY_DATE.test(askText)) || (BY_DATE.test(quote) && !countsDays(quote, n)))
        toDueDate(`it adds ${n} days to a date the document says to send it by ("${byIn.slice(0, 70)}")`);
      else if (!countsDays(quote, n)) report(d, `its quote doesn't print the ${n} days it counts`);
    } else if (from && !BY_DATE.test(`${quote} ${rule}`)) {
      // no days and a date from the form: the quote must say the date is the due date
      if (bySentence()) toDueDate("its quote doesn't say the date it reads is the due date");
      else report(d, "it reads a date from the form as its due date, but the document says no such thing");
    }
  }
}

/** Two questions printed alike ("Title" for each party) say whose they are, from their names: "Provider signer: Title". */
function sameQuestions(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const by = new Map<string, string[]>();
    for (const a of qs) {
      const q = (p.str(a, "question") ?? "").trim().toLowerCase();
      // details (text or date) only: a yes/no and its amount share a label on purpose
      if (q && ["text", "date"].includes(p.str(a, "kind") ?? "")) by.set(q, [...(by.get(q) ?? []), a]);
    }
    for (const [q, same] of by) {
      if (same.length < 2) continue;
      // asked in different steps ("Who signs for the provider?" / "… the customer?"): the step says whose
      const groups = same.map((a) => (p.str(a, "group") ?? "").trim().toLowerCase());
      if (groups.every(Boolean) && new Set(groups).size === groups.length) continue;
      const have = new Set(q.match(/[a-z0-9]+/g) ?? []);
      const whose = same.map((a) =>
        (p.str(a, "name") ?? a)
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .toLowerCase()
          .split(/[^a-z]+/)
          .filter((w) => w && !have.has(w)),
      );
      // only when every one gets its own words
      const tags = whose.map((w) => w.join(" "));
      if (tags.some((t) => !t) || new Set(tags).size < tags.length) continue;
      same.forEach((a, k) => {
        const asked = `${tags[k][0].toUpperCase()}${tags[k].slice(1)}: ${p.str(a, "question")}`;
        p.set(a, { question: lit(asked) });
        fixed(a, `asked as "${asked.slice(0, 40)}" (printed twice)`);
      });
    }
  }
}

/** The printed label of the box an Ask's answer goes into: the line that copies it. */
function printedOf(p: Prog, iv: string, a: string): string {
  const name = p.str(a, "name") ?? a;
  const o = p.list(iv, "results").find((x) => [name, a].includes((p.str(x, "formula") ?? "").trim()));
  return o ? (p.str(o, "label") ?? "") : "";
}

/**
 * A text, date or number box asked on its own between the boxes of a step, printed next to them on
 * the form (within a few fields on the same page), is asked in that step: the follow-up adds the boxes
 * the first pass missed one by one, and they belong with the boxes printed around them.
 */
function joinSteps(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const fields = doc.fields ?? [];
  if (!fields.length) return;
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    if (qs.filter((a) => (p.str(a, "group") ?? "").trim()).length < 2) continue;
    const fieldAt = (a: string) => {
      const name = p.str(a, "name") ?? a;
      const key = p.list(iv, "results").map((o) => ((p.str(o, "formula") ?? "").trim() === name || (p.str(o, "formula") ?? "").trim() === a ? p.str(o, "field") : null)).find(Boolean);
      const i = key ? fields.findIndex((f) => f.key === key) : -1;
      return i >= 0 ? { i, page: fields[i].page } : null;
    };
    for (let k = 0; k < qs.length; k++) {
      const a = qs[k];
      if ((p.str(a, "group") ?? "").trim() || !["text", "date", "number"].includes(p.str(a, "kind") ?? "") || p.str(a, "showIf")) continue;
      const me = fieldAt(a);
      if (!me) continue;
      const near = [qs[k - 1], qs[k + 1], ...qs.filter((x) => (p.str(x, "group") ?? "").trim())]
        .filter((x): x is string => !!x && !!(p.str(x, "group") ?? "").trim())
        .map((x) => ({ x, f: fieldAt(x) }))
        .filter((n) => n.f && n.f.page === me.page && Math.abs(n.f.i - me.i) <= 3)
        .sort((m, n) => Math.abs(m.f!.i - me.i) - Math.abs(n.f!.i - me.i))[0];
      if (!near) continue;
      const g = p.str(near.x, "group")!;
      p.set(a, { group: lit(g) });
      fixed(a, `asked in the step "${g.slice(0, 50)}" (printed beside its boxes)`);
    }
  }
}

const lowerLabel = (t: string) =>
  t
    .split(/\s+/)
    .map((w, i) => (/^[A-Z0-9]{2,4}\)?$/.test(w.replace(/^\(/, "")) ? w : i === 0 || /^[A-Z][a-z]/.test(w) || /^[A-Z]{5,}/.test(w) ? w.toLowerCase() : w))
    .join(" ");

/** A plain question for a box asked by its printed label (a fallback: the prompt asks the model for one). */
export function plainQuestionFor(kind: string, label: string): string {
  const clean = label
    .replace(/\s*\((?:tick|please|optional)[^)]*\)/gi, "")
    .replace(/[\s:.,;]+$/, "")
    // a line's code before its words ("4(b): Deductions", "Step 3:") is not part of the question
    .replace(/^(?:step\s*)?\d+\s*(?:\([a-z]\))?\s*[:.]\s*/i, "")
    .trim();
  if (kind === "select") return "Which of these applies to you?";
  // "Multiply the number of other dependents by $500": how many other dependents?
  const count = kind === "number" ? clean.match(/\bnumber of (.+?)(?:\s+by\b.*)?$/i)?.[1] : null;
  if (count) return `How many ${count}?`;
  if (kind === "yesno") {
    const q = statementQuestion(clean);
    return q !== clean && /\?$/.test(q) ? q : `Does this apply: “${clean}”?`;
  }
  const words = clean.split(/\s+/);
  if (words.length <= 6 && !/\b(?:of|to|are|is|on|at|for|by|up)$/i.test(clean)) return `What ${/[^s]s$/i.test(clean) ? "are" : "is"} the ${lowerLabel(clean)}?`;
  return `What goes in “${clean}”?`;
}

/**
 * Every step asks in plain words: a question on its own that is the label the form prints ("Cloud
 * Service"), its lead-in ("The respondent, declares that: (tick only one option)") or no question at
 * all is asked as one; a step's group question is checked the same way. `report`: the prebuild's dry
 * run, which only lists what fails.
 */
function plainSteps(p: Prog, report: ((item: string, why: string) => void) | null, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions").filter((a) => p.types.get(a) === "Ask");
    for (const a of qs.filter((x) => p.str(x, "kind") === "select")) {
      const bad = fragmentOptions(p.strList(a, "options"));
      if (bad.length && report) report(a, `its choices include fragments of a sentence, not choices (${bad.map((o) => `"${o.slice(0, 30)}"`).join(", ")})`);
    }
    for (const step of groupSteps(qs, (a) => p.str(a, "group") ?? "")) {
      const printed = step.items.flatMap((a) => [printedOf(p, iv, a), p.str(a, "quote") ?? ""]);
      if (step.group) {
        const why = plainProblem(step.group, printed);
        if (why && report) report(step.items[0], `the step "${step.group.slice(0, 60)}" is ${why}`);
        // a one-question step under a heading that isn't a question (one of its options, a printed lead-in): asked under its own question
        if (why && !report && step.items.length === 1) {
          p.set(step.items[0], { group: "null" });
          fixed(step.items[0], `its heading "${step.group.slice(0, 40)}" was ${why}; asked under its own question`);
        } else continue;
      }
      const a = step.items[0];
      const q = p.str(a, "question") ?? "";
      const why = plainProblem(q, printed);
      if (!why) continue;
      if (report) {
        report(a, `the question "${q.slice(0, 60)}" is ${why}`);
        continue;
      }
      const asked = plainQuestionFor(p.str(a, "kind") ?? "text", printedOf(p, iv, a) || q);
      if (plainProblem(asked, printed)) continue;
      p.set(a, { question: lit(asked) });
      fixed(a, `asked in plain words: "${asked.slice(0, 60)}" (was "${q.slice(0, 40)}")`);
    }
  }
}

/**
 * Questions the follow-up added (named x1_…) come at the end of the list; each goes where its box is
 * printed instead: after the last question whose box comes before it on the form (a step's question
 * is asked where the first of its boxes is), so "What are you buying?" is not asked after the signers.
 */
function placeLateSteps(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const fields = doc.fields ?? [];
  if (!fields.length) return;
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const late = qs.filter((a) => /^x\d+_/.test(a));
    if (!late.length || late.length === qs.length) continue;
    const at = (a: string) => {
      const name = p.str(a, "name") ?? a;
      const key = p.list(iv, "results").map((o) => ([name, a].includes((p.str(o, "formula") ?? "").trim()) ? p.str(o, "field") : null)).find(Boolean);
      return key ? fields.findIndex((f) => f.key === key) : -1;
    };
    const order = qs.filter((a) => !late.includes(a));
    const moved: string[] = [];
    for (const a of late) {
      const i = at(a);
      if (i < 0) {
        // no box of its own (a choice that ticks one of several): before the first question it opens
        const name = p.str(a, "name") ?? a;
        const opens = order.findIndex((e) => new RegExp(`\\b${name}\\b`).test(p.str(e, "showIf") ?? ""));
        if (opens >= 0) {
          order.splice(opens, 0, a);
          moved.push(a);
        } else order.push(a);
        continue;
      }
      let k = -1;
      order.forEach((e, j) => {
        const x = at(e);
        if (x >= 0 && x <= i) k = j;
      });
      if (k < 0) k = order.findIndex((e) => at(e) > i) - 1;
      order.splice(k + 1, 0, a);
      if (k + 1 < order.length - 1) moved.push(a);
    }
    if (order.join() === qs.join()) continue;
    p.set(iv, { questions: `[${order.join(", ")}]` });
    if (moved.length) fixed(iv, `${moved.length} added question(s) asked where their boxes are printed: ${moved.join(", ")}`);
  }
}

/**
 * A step that asks the same boxes for two parties ("Who signs for each party?": the provider's name,
 * title and date, then the customer's) is two steps, one per party, so no card asks six things.
 */
function splitParties(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    for (const step of groupSteps(qs, (a) => p.str(a, "group") ?? "")) {
      if (!step.group || step.items.length < 5) continue;
      const partyOf = (a: string) => {
        const q = (p.str(a, "question") ?? "").match(/^(\w+)['’]s\b/)?.[1];
        const n = (p.str(a, "name") ?? "").match(/^([a-z]+)(?=[A-Z])/)?.[1];
        return (q ?? n ?? "").toLowerCase();
      };
      const parties = [...new Set(step.items.map(partyOf))];
      if (parties.length !== 2 || parties.some((x) => !x || step.items.filter((a) => partyOf(a) === x).length < 2)) continue;
      for (const party of parties) {
        const g = /\b(each|both|the two|either) part(y|ies)\b/i.test(step.group) ? step.group.replace(/\b(each|both|the two|either) part(y|ies)\b/i, `the ${party}`) : `${step.group.replace(/\?\s*$/, "")} for the ${party}?`;
        for (const a of step.items.filter((x) => partyOf(x) === party)) p.set(a, { group: lit(g) });
      }
      fixed(step.items[0], `the step "${step.group.slice(0, 40)}" asked once per party (${parties.join(", ")})`);
    }
  }
}

/** Two questions with the same name (the follow-up asked again what the first pass asked): the first one stays. */
function sameNameAsks(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const seen = new Set<string>();
    // the same box asked twice under two names: same printed words, same question ("Company name (if applicable)", "Company name")
    const same = (a: string) => `${(p.str(a, "quote") ?? "").trim().toLowerCase()}|${(p.str(a, "question") ?? "").replace(/\s*\([^)]*\)/g, "").trim().toLowerCase()}`;
    const keep = qs.filter((a) => {
      const n = p.str(a, "name") ?? a;
      const k = same(a);
      if (seen.has(n) || (p.str(a, "quote") && seen.has(k))) return false;
      seen.add(n);
      seen.add(k);
      return true;
    });
    const gone = qs.filter((a) => !keep.includes(a)).flatMap((a) => [p.str(a, "name") ?? a, a]);
    const results = p.list(iv, "results");
    const keepOuts = results.filter((o) => !gone.includes((p.str(o, "formula") ?? "").trim()) || keep.some((a) => [p.str(a, "name"), a].includes((p.str(o, "formula") ?? "").trim())));
    if (keepOuts.length !== results.length) p.set(iv, { results: `[${keepOuts.join(", ")}]` });
    if (keep.length === qs.length) continue;
    p.set(iv, { questions: `[${keep.join(", ")}]` });
    fixed(iv, `asked once each: ${qs.filter((a) => !keep.includes(a)).join(", ")} repeated an earlier question's name`);
  }
}

/**
 * A choice whose options are pieces of one printed sentence ("x the fees paid …", "The greater of",
 * "or": the boxes of a liability cap) is no choice a person can make: it is taken out, with the lines
 * that copy it, and the questions it gated are asked plainly.
 */
function fragmentChoices(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const bad = qs.filter((a) => p.str(a, "kind") === "select" && fragmentOptions(p.strList(a, "options")).length * 2 >= Math.max(1, p.strList(a, "options").length));
    if (!bad.length) continue;
    const names = bad.flatMap((a) => [p.str(a, "name") ?? a, a]);
    const reads = (t: string) => names.some((n) => new RegExp(`\\b${n.replace(/\W/g, "\\$&")}\\b`).test(t));
    const outs = p.list(iv, "results");
    const keepOuts = outs.filter((o) => !names.includes((p.str(o, "formula") ?? "").trim()));
    for (const x of [...qs.filter((a) => !bad.includes(a)), ...keepOuts]) if (reads(p.str(x, "showIf") ?? "")) p.set(x, { showIf: "null" });
    p.set(iv, { questions: `[${qs.filter((a) => !bad.includes(a)).join(", ")}]`, results: `[${keepOuts.join(", ")}]` });
    fixed(iv, `choices made of a sentence's pieces taken out: ${bad.join(", ")}`);
  }
}

/**
 * Two boxes printed next to each other but asked as two one-box steps (the follow-up gives each box it
 * adds its own question: "When must invoices be paid?", "How often are invoices sent?") are asked on
 * one card, under both questions joined ("When must invoices be paid, and how often are invoices sent?").
 */
function pairSteps(p: Prog, doc: DocPayload, fixed: (item: string, what: string) => void) {
  const fields = doc.fields ?? [];
  if (!fields.length) return;
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    if (!qs.some((a) => (p.str(a, "group") ?? "").trim())) continue;
    const at = (a: string) => {
      const name = p.str(a, "name") ?? a;
      const key = p.list(iv, "results").map((o) => ([name, a].includes((p.str(o, "formula") ?? "").trim()) ? p.str(o, "field") : null)).find(Boolean);
      const i = key ? fields.findIndex((f) => f.key === key) : -1;
      return i >= 0 ? { i, page: fields[i].page } : null;
    };
    const steps = groupSteps(qs, (a) => p.str(a, "group") ?? "");
    for (let k = 0; k + 1 < steps.length; k++) {
      const [x, y] = [steps[k], steps[k + 1]];
      if (x.items.length !== 1 || y.items.length !== 1) continue;
      const [a, b] = [x.items[0], y.items[0]];
      if (![a, b].every((q) => ["text", "date", "number"].includes(p.str(q, "kind") ?? "") && !p.str(q, "showIf"))) continue;
      const [fa, fb] = [at(a), at(b)];
      if (!fa || !fb || fa.page !== fb.page || Math.abs(fa.i - fb.i) > 4) continue;
      const qa = (x.group || p.str(a, "question") || "").trim();
      const qb = (y.group || p.str(b, "question") || "").trim();
      if (!/\?$/.test(qa) || !/\?$/.test(qb) || !/^(what|when|where|which|who|how|is|are|does|do)\b/i.test(qb)) continue;
      const joined = `${qa.replace(/\?$/, "")}, and ${qb[0].toLowerCase()}${qb.slice(1)}`;
      if (joined.length > 90) continue;
      for (const q of [a, b]) {
        if (!(p.str(q, "group") ?? "").trim()) p.set(q, { question: lit(printedOf(p, iv, q) || (p.str(q, "question") ?? "")) });
        p.set(q, { group: lit(joined) });
      }
      fixed(a, `asked with ${b} on one card: "${joined.slice(0, 60)}"`);
      k++;
    }
  }
}

/**
 * A yes/no shown only when a choice picked its own words ("Respondent", shown when signerType ==
 * "Respondent") asks what was just answered: it goes, and the box it ticked follows the choice.
 */
function impliedTicks(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const gone: string[] = [];
    for (const a of qs) {
      if (p.str(a, "kind") !== "yesno") continue;
      const m = (p.str(a, "showIf") ?? "").trim().match(/^(\w+)\s*==\s*"([^"]*)"$/);
      const q = (p.str(a, "question") ?? "").replace(/[?.:\s]+$/, "").trim().toLowerCase();
      if (!m || m[2].replace(/[?.:\s]+$/, "").trim().toLowerCase() !== q) continue;
      const name = p.str(a, "name") ?? a;
      for (const o of p.list(iv, "results")) if ((p.str(o, "formula") ?? "").trim() === name) p.set(o, { formula: lit(`${m[1]} == "${m[2]}"`) });
      gone.push(a);
    }
    if (!gone.length) continue;
    p.set(iv, { questions: `[${qs.filter((a) => !gone.includes(a)).join(", ")}]` });
    fixed(iv, `yes/no questions the choice before them already answers: ${gone.join(", ")} (their boxes follow the choice)`);
  }
}

const CONTACT = /\b(address|street|town|city|county|country|post ?code|zip|e-?mail|phone|telephone)\b/i;

/** A step of 8+ boxes that ends in an address (name, company, then address lines, postcode, email) asks the address on its own card. */
function splitContact(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    for (const step of groupSteps(qs, (a) => p.str(a, "group") ?? "")) {
      if (!step.group || step.items.length < 8) continue;
      const contact = step.items.filter((a) => CONTACT.test(`${p.str(a, "question") ?? ""} ${p.str(a, "quote") ?? ""}`));
      if (contact.length < 3 || step.items.length - contact.length < 2) continue;
      const who = step.group.match(/^who (?:is|are) (.+?)\??$/i)?.[1];
      const heading = who ? `What is ${/^you$/i.test(who) ? "your" : `${who}’s`} address?` : "What is the address?";
      for (const a of contact) p.set(a, { group: lit(heading) });
      // asked right after the rest of the step, not where the first address box happened to be listed
      const rest = qs.filter((a) => !contact.includes(a));
      const after = rest.indexOf(step.items.filter((a) => !contact.includes(a)).at(-1)!);
      qs.splice(0, qs.length, ...rest.slice(0, after + 1), ...contact, ...rest.slice(after + 1));
      p.set(iv, { questions: `[${qs.join(", ")}]` });
      fixed(step.items[0], `the address of "${step.group.slice(0, 40)}" asked on its own card (${contact.length} boxes)`);
    }
  }
}

/**
 * A yes/no that is a label, not a question ("Deadline to send form"), ticks no box and only opens
 * other questions (shown when it is true) is a click with nothing behind it: it goes, and what it
 * opened is asked always.
 */
function labelGates(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const results = p.list(iv, "results");
    for (const a of qs) {
      if (p.str(a, "kind") !== "yesno" || /\?\s*$/.test(p.str(a, "question") ?? "")) continue;
      const name = p.str(a, "name") ?? a;
      const gate = new RegExp(`^\\s*${name}\\s*==\\s*true\\s*$`);
      const opened = qs.filter((x) => gate.test(p.str(x, "showIf") ?? ""));
      const reads = new RegExp(`\\b${name}\\b`);
      const boxed = results.some((o) => reads.test(p.str(o, "formula") ?? "") || reads.test(p.str(o, "showIf") ?? ""));
      const other = qs.some((x) => !opened.includes(x) && x !== a && reads.test(p.str(x, "showIf") ?? ""));
      if (!opened.length || boxed || other) continue;
      for (const x of opened) p.set(x, { showIf: "null" });
      p.set(iv, { questions: `[${p.list(iv, "questions").filter((x) => x !== a).join(", ")}]` });
      fixed(a, `a label, not a question, that only opened ${opened.join(", ")}: taken out, those are asked always`);
    }
  }
}

/**
 * On a fillable form, a number no box takes and nothing reads ("Days since the order date": its line
 * has no field, no other line, question or tool uses it) is a question with nowhere to go: it goes.
 */
function nowhereNumbers(p: Prog, fixed: (item: string, what: string) => void) {
  for (const iv of [...p.types].filter(([, t]) => t === "Interview").map(([n]) => n)) {
    const qs = p.list(iv, "questions");
    const results = p.list(iv, "results");
    const gone: string[] = [];
    for (const a of qs) {
      if (p.str(a, "kind") !== "number") continue;
      const name = p.str(a, "name") ?? a;
      const reads = new RegExp(`\\b${name}\\b`);
      const own = results.filter((o) => (p.str(o, "formula") ?? "").trim() === name);
      if (own.some((o) => p.str(o, "field"))) continue;
      const used = [...p.latest.keys()].some((k) => k !== a && !own.includes(k) && reads.test(p.latest.get(k) ?? ""));
      if (used) continue;
      gone.push(a, ...own);
    }
    if (!gone.length) continue;
    p.set(iv, { questions: `[${qs.filter((a) => !gone.includes(a)).join(", ")}]`, results: `[${results.filter((o) => !gone.includes(o)).join(", ")}]` });
    fixed(iv, `numbers no box takes and nothing reads: ${gone.join(", ")} taken out`);
  }
}
