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
import { docLines, type Gap } from "./coverage";
import { CALL, HEAD, listRefs, paramIndex as at, splitArgs } from "./tidy";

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
  } else if (coverage(answer, quote) < 0.5) return `its quote doesn't say the answer "${answer}"`;
  const cov = ansNums.length ? 1 : coverage(answer, quote);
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
      const q = quoteFrom(s, need);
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
    if (i > 0 && (/^\s*$/.test(l) || /^\s*(\d{1,2}\.|\(\w\)|Rule \d+|Laws?\s+[A-Z]|[A-Z][A-Z \-–]{5,}$)/.test(l))) break;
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
  let heading: string | null = null;
  for (let p = page; p >= Math.max(1, page - 2); p--) {
    const text = ctx.pages.get(p) ?? "";
    const before = (p === page ? text.slice(0, Math.max(0, end)) : text).split("\n").reverse();
    for (const l of before) {
      const t = l.trim();
      if (/^[A-Z]/.test(t) && /\bsigns?\b/i.test(t) && /[.]$/.test(t) && t.split(/\s+/).length >= 5) return t.match(/^[^.]*\./)?.[0] ?? t;
      if (!heading && /^(Signs\b.{0,40}|[A-Z][a-z]+ signs)$/.test(t)) heading = t;
    }
    if (heading) return heading;
  }
  return heading;
}

/** "there are only two jobs total" -> "Are there only two jobs total?" */
function asQuestion(clause: string): string {
  const c = clause.trim().replace(/[.,:;]+$/, "");
  const m = c.match(/^(there|you|your spouse|it)\s+(are|is|have|has|were|was|will|can)\s+(.*)$/i);
  if (m) {
    const [, who, verb, rest] = m;
    if (/^(have|has)$/i.test(verb)) return `Do${/^(it|your spouse)$/i.test(who) ? "es" : ""} ${who.toLowerCase()} ${verb.toLowerCase() === "has" ? "have" : "have"} ${rest}?`;
    return `${verb[0].toUpperCase()}${verb.slice(1).toLowerCase()} ${who.toLowerCase()} ${rest}?`;
  }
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
      p.remove(item);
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
    const choices = p.strList(item, "choices");
    const answer = p.str(item, "answer") ?? "";
    const quote = p.str(item, "quote") ?? "";
    const where = pageOf(ctx, p.num(item, "page"), quote);
    if (!where.found) continue; // a quote that isn't in the document is already shown and counted as such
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

  // Rules.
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
    const why = ruleFault(question, answer, quote);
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

  res.statements = opts.dry ? [] : p.statements();
  return res;
}
