// Quotes that are found on the page but verify nothing, pointed at the passage that does. Applied to
// each statement of a new app before it is sent; every repair is logged (the eval counts them).
// The new quote is always words copied from the cited page, so the trust check still holds:
// 1. A FormRule whose quote doesn't hold its threshold (often the table's header row, "TOTAL CLAIM
//    AMOUNT REQUIRED APPROVAL ROUTE"): the quote becomes the start of the line on that page that
//    holds the number ("Above $2,500 Manager, department director, then Finance VP").
// 2. Another item (a CheckItem, a Code, a Table) quoting a header row while its own text states a
//    number ("Tier 1: Breakfast $15"): the quote becomes the line with that number.
// 3. A Rule whose quote is the FAQ question itself ("Do I receive the full per diem
//    automatically?"): the quote becomes the start of the sentence that follows it on the page.
// 4. A lookup's header-row quote becomes its first data row; an Option's row that isn't on its page
//    becomes the line that starts with the Option's number and shows its value.

import { formulaNumbers } from "@/lib/expr";
import { contentWords, createMatcher, normalize, stem, type Matcher } from "@/lib/verify";
import type { DocPayload } from "@/lib/llm";
import { CALL, PAGE_QUOTE, splitArgs } from "./tidy";
import { variantRow } from "./coverage";

const str = (a: string | undefined) => (a && /^"(?:[^"\\]|\\.)*"$/.test(a.trim()) ? JSON.parse(a.trim()) as string : null);
/** Items whose header-row quote is pointed at the row with their number (FormRule and Rule have their own repairs). */
const HEADER_FIX = new Set(["CheckItem", "Code", "Step", "Cause", "Table", "Phase", "Callout", "Question", "Outcome", "BetRound"]);
const lit = (s: string) => JSON.stringify(s.replace(/\s+/g, " ").trim());

/** A table header row: 3+ words, no digits, nearly all capitals. */
export function isHeaderQuote(q: string): boolean {
  const words = q.trim().split(/\s+/);
  const letters = q.replace(/[^A-Za-z]/g, "");
  return words.length >= 3 && !/\d/.test(q) && letters.length >= 8 && letters.replace(/[^A-Z]/g, "").length / letters.length >= 0.8;
}

/** Does the text show this number as printed ("2500" as "2,500" or "$2,500")? */
export function hasNumber(text: string, n: number): boolean {
  return new RegExp(`(^|[^\\d.,])${String(n).replace(".", "\\.")}(?![\\d]|[.,]\\d)`).test(text.replace(/(\d),(?=\d{3}\b)/g, "$1"));
}

/** 6-12 words copied from `text` starting at `from` (whole words, one line break joins the next line). */
function wordsFrom(text: string, from: number, max = 12): string {
  const words = text.slice(from).split(/\s+/).filter(Boolean);
  return words.slice(0, max).join(" ");
}

export class QuoteFixer {
  private matcher: Matcher;
  private pages: Map<number, string>;
  /** what was repaired, for the log: "fr2 header row -> threshold row" */
  fixed: string[] = [];
  /** page arguments set to the page the quote is really on (a rule number written as a page): "qz1 113 -> 3" */
  moved: string[] = [];

  constructor(private doc: DocPayload) {
    this.matcher = createMatcher(doc.pages);
    this.pages = new Map(doc.pages.map((p) => [p.n, p.text]));
  }

  fix(st: string): string {
    return this.boxQuote(this.relocate(this.repair(st)));
  }

  /** After relocate(), so an Ask's left-out optional argument is already put back and its page/quote sit where they belong. */
  private boxQuote(st: string): string {
    const m = st.match(CALL);
    if (!m) return st;
    const [, pad, name, eq, type, body] = m;
    const args = splitArgs(body);
    if (type === "Ask" || type === "Outcome") {
      // a box's quote written by the model ("Part I: Choose SSN or EIN.") instead of copied from the form:
      // the line of the form that shares most of its words (its printed label), else (an Ask, whose
      // quote is optional) no quote at all rather than one the PDF doesn't hold
      const at = PAGE_QUOTE.get(type)?.[0]?.[0] ?? -1;
      const q = at >= 0 ? str(args[at + 1]) : null;
      const page = Number(args[at]);
      if (q == null || !Number.isFinite(page)) return st;
      const hit = this.matcher.match(page, q);
      if (hit.status === "verified" || hit.status === "moved") return st;
      const pages = [page, ...this.doc.pages.map((p) => p.n).filter((n) => n !== page)];
      const line =
        (type === "Outcome" ? (this.labelOnPage(str(args[0]) ?? "", pages) ?? this.labelOnPage(str(args[0]) ?? "", [page], 3)) : null) ??
        this.closestLine(`${q} ${type === "Ask" ? (str(args[1]) ?? "") : (str(args[0]) ?? "")}`, page);
      if (line) {
        args[at] = String(line.page);
        args[at + 1] = lit(line.quote);
        this.fixed.push(`${name} quote not in the PDF -> the form's line "${line.quote}"`);
      } else if (type === "Ask") {
        args[at + 1] = "null";
        this.fixed.push(`${name} quote not in the PDF -> no quote`);
      } else return st;
      return `${pad}${name}${eq}${type}(${args.join(", ")})`;
    }
    return st;
  }

  /**
   * Every page argument points at a page of the document: the page its quote is found on, else (a page
   * that doesn't exist, often a rule number: "124" in a 27-page PDF) the page that holds most of the
   * quote's words. Section page ranges and chips are read from these arguments.
   */
  private relocate(st: string): string {
    const m = st.match(CALL);
    if (!m) return st;
    const [, pad, name, eq, type, body] = m;
    const pairs = PAGE_QUOTE.get(type);
    if (!pairs) return st;
    const args = splitArgs(body);
    const count = this.doc.pages.length;
    let changed = false;
    // an optional argument left out before the page (Ask(..., help, 1, "quote") for Ask(..., help, unit, 1,
    // "quote")): the page and quote are one place early, so a null goes in where the left-out one was
    const last = pairs[pairs.length - 1];
    if (args.length === last[1] && /^\d+$/.test(args[last[0] - 1]?.trim() ?? "") && str(args[last[0]]) != null) {
      args.splice(last[0] - 1, 0, "null");
      this.moved.push(`${name} argument left out before its page -> null`);
      changed = true;
    }
    for (const [pi, qi] of pairs) {
      const raw = args[pi]?.trim();
      const q = str(args[qi]);
      if (!raw || !/^\d+$/.test(raw) || !q || !q.trim()) continue;
      const page = Number(raw);
      const hit = this.matcher.match(page, q);
      let to: number | null = null;
      if (hit.status === "moved" && hit.page) to = hit.page;
      else if (hit.status !== "verified" && (page < 1 || page > count)) to = this.bestPage(q) ?? Math.min(Math.max(page, 1), count);
      if (to != null && to !== page) {
        args[pi] = String(to);
        this.moved.push(`${name} ${page} -> ${to}`);
        changed = true;
      }
    }
    return changed ? `${pad}${name}${eq}${type}(${args.join(", ")})` : st;
  }

  /** The page sharing the most words with a quote. */
  private bestPage(q: string): number | null {
    const want = new Set(contentWords(q).map(stem));
    let best: { n: number; hits: number } | null = null;
    for (const p of this.doc.pages) {
      const have = new Set(contentWords(p.text).map(stem));
      let hits = 0;
      for (const w of want) if (have.has(w)) hits++;
      if (hits && (!best || hits > best.hits)) best = { n: p.n, hits };
    }
    return best?.n ?? null;
  }

  /**
   * The line (with the next one when it is short) that shares most content words with `text`, on the
   * cited page first: at least 3 shared words, and at least half of the line's own words.
   */
  private closestLine(text: string, page: number): { page: number; quote: string } | null {
    const want = new Set(contentWords(text).map(stem));
    let best: { page: number; quote: string; score: number } | null = null;
    for (const n of [page, ...this.doc.pages.map((p) => p.n).filter((x) => x !== page)]) {
      const lines = (this.pages.get(n) ?? "").split("\n");
      lines.forEach((l, i) => {
        let row = l;
        if (row.split(/\s+/).filter(Boolean).length < 5 && lines[i + 1]) row += " " + lines[i + 1];
        const own = [...new Set(contentWords(row).map(stem))];
        const hits = own.filter((w) => want.has(w)).length;
        if (hits < 3 || hits < own.length / 2) return;
        const score = hits + (n === page ? 0.5 : 0);
        if (!best || score > best.score) best = { page: n, quote: wordsFrom(row, 0, 14), score };
      });
      if (best && n === page) break;
    }
    return best;
  }

  /** A choice's own heading as printed ("Single carriageways"), found by its label: a heading at a line start, in the label's case, first. */
  private labelOnPage(label: string, pages: number[], min = 6): { page: number; quote: string } | null {
    const clean = label.replace(/\([^)]*\)/g, " ").trim();
    const want = normalize(clean).s;
    if (want.length < min) return null;
    let best: { page: number; quote: string; score: number } | null = null;
    for (const n of pages) {
      const text = this.pages.get(n);
      if (!text) continue;
      const t = normalize(text);
      for (let i = t.s.indexOf(want); i >= 0; i = t.s.indexOf(want, i + 1)) {
        const start = t.map[i];
        let end = t.map[i + want.length - 1] + 1;
        while (end < text.length && /[\p{L}\p{N}]/u.test(text[end])) end++;
        const score = (/(^|\n)\s*$/.test(text.slice(Math.max(0, start - 3), start)) ? 2 : 0) + (text[start] === clean[0] ? 1 : 0);
        if (!best || score > best.score) best = { page: n, quote: text.slice(start, end).replace(/\s+/g, " ").trim(), score };
        if (best.score === 3) return best;
      }
    }
    return best;
  }

  private repair(st: string): string {
    const m = st.match(CALL);
    if (!m) return st;
    const [, pad, name, eq, type, body] = m;
    const args = splitArgs(body);
    if (type === "FormRule") {
      const q = str(args[3]);
      const page = Number(args[2]);
      const nums = formulaNumbers(str(args[0]) ?? "").filter((x) => x !== 0);
      const text = this.pages.get(page);
      if (q == null || !text || !nums.length || nums.some((x) => hasNumber(q, x))) return st;
      // the line on the cited page that holds the rule's threshold, from its first word: for a lower
      // bound only ("total > 2500") the row that says above/over it, for a range the row without
      const when = str(args[0]) ?? "";
      const lowerOnly = />/.test(when) && !/</.test(when);
      const lines = text.split("\n");
      const target = [...nums].sort((a, b) => b - a);
      const ABOVE = /\b(above|over|more than|exceed\w*|greater than)\b|>/i;
      for (const n of target) {
        const hits = lines.map((l, i) => ({ l, i })).filter(({ l }) => hasNumber(l, n));
        if (!hits.length) continue;
        const best = hits.find(({ l }) => ABOVE.test(l) === lowerOnly) ?? hits[0];
        const i = best.i;
        let row = lines[i];
        if (row.split(/\s+/).filter(Boolean).length < 6 && lines[i + 1]) row += " " + lines[i + 1];
        args[3] = lit(wordsFrom(row, 0));
        this.fixed.push(`${name} ${isHeaderQuote(q) ? "header row" : "quote without its threshold"} -> the row with ${n}`);
        return `${pad}${name}${eq}${type}(${args.join(", ")})`;
      }
      return st;
    }
    if (type === "Option") {
      // a choice's own row that isn't on its page ("2 players: 6 each"): the page line that starts
      // with the label's number and shows the value ("2 Gull, Pine, Saffron, Moon (4) 3 face up 4 face up 6 each")
      const q = str(args[3]);
      const page = Number(args[2]);
      const text = this.pages.get(page);
      const lead = (str(args[0]) ?? "").match(/^\s*(\d+)\b/)?.[1];
      const value = Number(args[1]);
      if (q == null) return st;
      const m = this.matcher.match(page, q);
      if (m.status === "verified" || m.status === "moved") return st;
      const row = lead && text && Number.isFinite(value) ? variantRow(this.doc, [page], str(args[0]) ?? "")?.text : undefined;
      if (row && hasNumber(row.replace(/^\s*\d+/, ""), value)) {
        const fixedQuote = wordsFrom(row, 0, 25);
        const check = this.matcher.match(page, fixedQuote);
        if (check.status === "verified" || check.status === "moved") {
          args[3] = lit(fixedQuote);
          this.fixed.push(`${name} choice row not on its page -> the row that starts with ${lead}`);
          return `${pad}${name}${eq}${type}(${args.join(", ")})`;
        }
      }
      // a row or column heading quoted with a summary instead ("Single carriageways: 60 (96) for cars,
      // 50 (80) for others"): the heading as printed, found by the choice's label
      const own = this.labelOnPage(str(args[0]) ?? "", [page, ...this.doc.pages.map((p) => p.n).filter((n) => n !== page)]);
      if (!own) return st;
      args[2] = String(own.page);
      args[3] = lit(own.quote);
      this.fixed.push(`${name} choice quote not on its page -> its heading "${own.quote}"`);
      return `${pad}${name}${eq}${type}(${args.join(", ")})`;
    }
    if (type === "Calculator" || type === "Field") {
      // a lookup's header row: the first data row under it (each Option quotes its own row)
      const at = args.findIndex((a, i) => i > 0 && /^\d+$/.test(a.trim()) && str(args[i + 1]) != null);
      const q = at > 0 ? str(args[at + 1]) : null;
      const text = at > 0 ? this.pages.get(Number(args[at])) : undefined;
      if (q == null || !text || !isHeaderQuote(q)) return st;
      const lines = text.split("\n");
      const head = q.split(/\s+/).slice(0, 3).join(" ").toLowerCase();
      const i = lines.findIndex((l) => l.replace(/\s+/g, " ").toLowerCase().includes(head));
      const row = i >= 0 ? lines.slice(i + 1).find((l) => /\d/.test(l) && !isHeaderQuote(l)) : undefined;
      if (!row) return st;
      args[at + 1] = lit(wordsFrom(row, 0));
      this.fixed.push(`${name} header row -> the first row under it`);
      return `${pad}${name}${eq}${type}(${args.join(", ")})`;
    }
    if (HEADER_FIX.has(type)) {
      // a header-row quote on an item that states a number: the line of the page that holds it
      const at = args.findIndex((a, i) => /^\d+$/.test(a.trim()) && str(args[i + 1]) != null && i > 0);
      const q = at > 0 ? str(args[at + 1]) : null;
      const text = at > 0 ? this.pages.get(Number(args[at])) : undefined;
      if (q == null || !text || !isHeaderQuote(q)) return st;
      const own = args.filter((_, i) => i !== at + 1).map((a) => str(a) ?? (/^\[/.test(a) ? a : "")).join(" ");
      const nums = [...new Set((own.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number))].sort((a, b) => String(b).length - String(a).length);
      const lines = text.split("\n");
      for (const n of nums) {
        const i = lines.findIndex((l) => hasNumber(l, n) && !isHeaderQuote(l));
        if (i < 0) continue;
        let row = lines[i];
        if (row.split(/\s+/).filter(Boolean).length < 6 && lines[i + 1]) row += " " + lines[i + 1];
        args[at + 1] = lit(wordsFrom(row, 0));
        this.fixed.push(`${name} header row -> the row with ${n}`);
        return `${pad}${name}${eq}${type}(${args.join(", ")})`;
      }
      return st;
    }
    if (type === "Rule") {
      const question = str(args[0]) ?? "";
      const q = str(args[3]);
      const page = Number(args[2]);
      if (q == null || !isQuestionQuote(q, question)) return st;
      const hit = this.matcher.match(page, q);
      if (hit.status !== "verified" && hit.status !== "moved") return st;
      const text = this.pages.get(hit.page ?? page) ?? "";
      // the answer: the text after the question, from its first word
      let at = hit.end;
      const qm = text.indexOf("?", Math.max(0, at - 2));
      if (qm >= 0 && qm < at + 40) at = qm + 1;
      const answer = wordsFrom(text, at);
      if (answer.split(/\s+/).length < 4 || /\?/.test(answer.split(/(?<=[.?!])\s/)[0])) return st;
      args[3] = lit(answer);
      if (hit.page && hit.page !== page) args[2] = String(hit.page);
      this.fixed.push(`${name} FAQ question -> its answer`);
      return `${pad}${name}${eq}${type}(${args.join(", ")})`;
    }
    return st;
  }
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);

/** A quote that is the FAQ's question, not its answer. */
export function isQuestionQuote(quote: string, question: string): boolean {
  const q = quote.trim();
  if (/\?\s*$/.test(q)) return true;
  if (!q.includes("?")) return false;
  const a = words(q);
  const b = words(question);
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return a.size > 0 && shared / a.size >= 0.6;
}
