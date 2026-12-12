// Word-overlap search: stop words out, crude stems, a few everyday synonyms, rarer words count more.
// Used by the rule and code lookups and by the compare view to find the part that answers a question.

import { contentWords, stem } from "./verify";
import { splitStatements } from "./program-text";
import { rootSections } from "./revisions";

/** Everyday words people type, mapped to the words documents use. */
const SYNONYMS: Record<string, string[]> = {
  beer: ["alcohol"],
  wine: ["alcohol"],
  drink: ["alcohol", "beverage"],
  booze: ["alcohol"],
  tip: ["gratuity", "tips"],
  hotel: ["lodging", "accommodation"],
  room: ["lodging"],
  car: ["mileage", "vehicle"],
  drive: ["mileage", "vehicle"],
  taxi: ["ground", "transport"],
  uber: ["ground", "transport", "rideshare"],
  dinner: ["meal", "meals"],
  lunch: ["meal", "meals"],
  breakfast: ["meal", "meals"],
  food: ["meal", "meals"],
  flight: ["airfare", "air"],
  plane: ["airfare", "air"],
  blinking: ["flashing", "blink", "flash"],
  flashing: ["blinking", "blink", "flash"],
  light: ["lamp", "indicator"],
  broken: ["fault", "error"],
  leak: ["leaks", "leaking", "water"],
  noisy: ["noise", "loud"],
  loud: ["noise", "noisy"],
  clean: ["cleaning", "descale"],
  scale: ["descale", "descaling"],
  limescale: ["descale", "descaling"],
  start: ["setup", "begin"],
  win: ["scoring", "end", "victory"],
  ends: ["end", "final"],
  kid: ["children", "child"],
  kids: ["children", "child"],
  child: ["children"],
  cancel: ["terminate", "termination"],
  quit: ["terminate", "termination"],
  data: ["content"],
  legal: ["allowed", "permitted"],
  allowed: ["permitted"],
  renew: ["renewal", "renewals"],
};

export function queryStems(q: string): string[] {
  const out = new Set<string>();
  for (const w of contentWords(q)) {
    out.add(stem(w));
    for (const s of SYNONYMS[w.toLowerCase()] ?? []) out.add(stem(s));
  }
  out.delete("");
  return [...out];
}

export interface Doc<T> {
  item: T;
  /** text that counts most (a title, a question, a code) */
  head: string;
  /** the rest (answers, steps, quotes) */
  body: string;
}

/** Items ranked by shared words, best first; items sharing nothing are left out. */
export function rank<T>(docs: Doc<T>[], query: string): { item: T; score: number }[] {
  const q = queryStems(query);
  if (!q.length) return [];
  const sets = docs.map((d) => ({ head: new Set(contentWords(d.head).map(stem)), body: new Set(contentWords(d.body).map(stem)) }));
  // Rarer words count more: a word in every item tells nothing apart.
  const idf = new Map(q.map((w) => [w, Math.log(1 + docs.length / (1 + sets.filter((s) => s.head.has(w) || s.body.has(w)).length))]));
  return docs
    .map((d, i) => ({ item: d.item, score: q.reduce((n, w) => n + (idf.get(w) ?? 0) * (sets[i].head.has(w) ? 3 : sets[i].body.has(w) ? 1 : 0), 0) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
}

// ── finding the part of a program that answers a question ──

const nameOf = (st: string) => st.match(/^\s*(\$?[A-Za-z_]\w*)\s*=/)?.[1] ?? "";
const stringsOf = (st: string) => [...st.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\n/g, " "));
const refsOf = (st: string) => new Set(st.replace(/^[^=]*=/, "").replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/[A-Za-z_]\w*/g) ?? []);

export interface PartHit {
  /** the section (tab) statement */
  section: string;
  /** the part inside it (a direct child of the section, or the section itself) */
  part: string;
  /** the best single item inside the part (e.g. a Code's code text), when one stands out */
  item: { type: string; label: string } | null;
  /** "answer": the item (or part) covers most of the question's words; "closest": only some */
  strength: "answer" | "closest";
}

/** Words of a question that say nothing about its subject. */
export const ASKING = new Set("what whats how why who which where whom my me mine get got happens happen there here use using used need needs have has make".split(" "));

/** Share of the question's own words (or their everyday synonyms) that a text contains. */
export function coverage(question: string, text: string): number {
  const words = [...new Set(contentWords(question).map((w) => w.toLowerCase()))].filter((w) => !ASKING.has(w.replace(/['’]s$/, "")));
  if (!words.length) return 0;
  const have = new Set(contentWords(text).map(stem));
  const hit = words.filter((w) => have.has(stem(w)) || (SYNONYMS[w] ?? []).some((x) => have.has(stem(x))));
  return hit.length / words.length;
}

/** The part of the app (and the item in it) that shares the most words with a question. */
export function findPart(program: string, question: string): PartHit | null {
  const stmts = new Map(splitStatements(program).map((st) => [nameOf(st), st]));
  const docs: Doc<PartHit>[] = [];
  const items: Doc<{ part: string; type: string; label: string }>[] = [];
  for (const sec of rootSections(program)) {
    const st = stmts.get(sec);
    if (!st) continue;
    const isSection = /=\s*Section\(/.test(st);
    const secTitle = stringsOf(st)[0] ?? "";
    const kids = isSection ? (st.match(/Section\(\s*"(?:[^"\\]|\\.)*"\s*,\s*\[([^\]]*)\]/)?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean) : [sec];
    for (const kid of kids) {
      const kst = stmts.get(kid);
      if (!kst) continue;
      const head = [secTitle, stringsOf(kst)[0] ?? ""].join(" ");
      const body: string[] = [];
      const seen = new Set<string>();
      const stack = [kid];
      while (stack.length) {
        const n = stack.pop() as string;
        if (seen.has(n)) continue;
        seen.add(n);
        const s = stmts.get(n);
        if (!s) continue;
        const strs = stringsOf(s);
        if (n !== kid) {
          body.push(...strs);
          const type = s.match(/=\s*([A-Z]\w*)\(/)?.[1] ?? "";
          // Items with a label of their own: codes, rules, problems, steps.
          if (["Code", "Rule", "Problem", "Step", "CheckItem"].includes(type) && strs[0]) items.push({ item: { part: kid, type, label: strs[0] }, head: strs[0], body: strs.slice(1).join(" ") });
        } else body.push(...strs.slice(1));
        for (const r of refsOf(s)) if (stmts.has(r)) stack.push(r);
      }
      docs.push({ item: { section: sec, part: kid, item: null, strength: "closest" }, head, body: body.join(" ") });
    }
  }
  // One entry that covers most of the question (a rule, a code, a problem) wins: its part opens on it.
  const sectionOf = new Map(docs.map((d) => [d.item.part, d.item.section]));
  const cover = (d: Doc<unknown>) => coverage(question, `${d.head} ${d.body}`);
  const topItems = rank(items, question).slice(0, 5);
  const bestItem = topItems.map((r) => ({ r, c: cover(items.find((i) => i.item === r.item) as Doc<unknown>) })).sort((a, b) => b.c - a.c || b.r.score - a.r.score)[0];
  if (bestItem && bestItem.c >= 0.6) {
    const it = bestItem.r.item;
    return { section: sectionOf.get(it.part) ?? it.part, part: it.part, item: { type: it.type, label: it.label }, strength: "answer" };
  }
  const best = rank(docs, question)[0];
  if (!best) return null;
  const inPart = rank(
    items.filter((i) => i.item.part === best.item.part),
    question,
  )[0];
  // A part that only shares a word or two with the question is the closest part, not the answer;
  // so is a quiz (it asks the question, it doesn't answer it).
  const whole = docs.find((d) => d.item === best.item) as Doc<unknown>;
  const quiz = /=\s*Quiz\(/.test(stmts.get(best.item.part) ?? "");
  return { ...best.item, item: inPart ? { type: inPart.item.type, label: inPart.item.label } : null, strength: !quiz && cover(whole) >= 0.6 ? "answer" : "closest" };
}
