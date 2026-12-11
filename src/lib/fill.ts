// Puts an app's answers into the PDF form they came from. Each line is matched to a field with what
// is printed on the page, never with a table per form:
//   1. "tag": the line's own number ("Step 3(a): …" -> 3(a)) printed right before a box ("… 3(a) $").
//   2. "named": the field key the model chose from the field list it was given (Outcome/Field `field`).
//   3. "label": a field whose printed label says the same words as the line (a name, an address).
//   4. "near": the box to the right of, or just below, the end of the line's cited quote on its page
//      (the printed line it fills ends in that box).
// A yes/no line only goes into a checkbox, an amount or a word only into a text field, and a chosen
// option ticks the box printed with that option's words. Then, what's left: the blocks of the form
// the person still fills by hand (names, ID numbers) and where to sign, in the form's own words.

import { pageContext, type FormField } from "./form-fields";
import type { PageInfo } from "./pdf";
import type { Matcher } from "./verify";

export interface FillLine {
  label: string;
  value: number | string | boolean | null;
  page?: number | null;
  quote?: string;
  /** field key the model chose */
  field?: string;
  /** a choice among the form's printed options (ticks the box with that option's words) */
  choice?: boolean;
}

export interface Placed {
  line: FillLine;
  field: FormField | null;
  how: "tag" | "named" | "label" | "near" | "choice" | null;
  /** what goes into the field (null: left blank, e.g. a zero amount or an unticked box) */
  value: string | boolean | null;
}

const isTick = (f: FormField) => f.type === "checkbox" || f.type === "radio";
const STOP = new Set(["the", "of", "and", "or", "a", "an", "to", "in", "on", "for", "your", "you", "my", "is", "are", "this", "that", "here", "enter", "from", "with", "if", "by", "any"]);
const wordsOf = (s: string) => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOP.has(w) && w.length > 1);

/** "Step 3(a): Child tax credit" -> "3(a)"; "Line 15" -> "15"; the line number of a label, if it has one. */
export function lineTag(label: string): string | null {
  const head = label.split(/:|\s[–—-]\s/)[0];
  const scope = head.length < label.length ? head : label.split(/\s+/).slice(0, 3).join(" ");
  const m = scope.match(/(?:^|[\s(])(\d{1,2}[a-z]?(?:\s?\([a-z0-9]{1,2}\))?)(?=$|[\s:,.)])/i);
  return m ? m[1].replace(/\s/g, "").toLowerCase() : null;
}

/** The text a field gets: numbers grouped the way the document prints them. */
function fieldText(v: number | string, pages: PageInfo[]): string {
  if (typeof v === "string") return v.trim();
  const n = Math.round(v * 100) / 100;
  const all = pages.map((p) => p.text).join(" ");
  const locale = /\d,\d{3}(?!\d)/.test(all) ? "en-US" : /\d\.\d{3}(?!\d)/.test(all) ? "de-DE" : null;
  const opts = { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 };
  return locale ? n.toLocaleString(locale, opts) : n.toFixed(Number.isInteger(n) ? 0 : 2);
}

function valueFor(line: FillLine, f: FormField, pages: PageInfo[]): string | boolean | null {
  const v = line.value;
  if (v == null || v === "") return null;
  if (isTick(f)) return line.choice ? true : v === true ? true : null;
  if (typeof v === "boolean") return null;
  if (typeof v === "number" && (v === 0 || !Number.isFinite(v))) return null;
  return fieldText(v, pages);
}

/** A yes/no goes into a box, an amount or a word into a text field; a choice ticks its box or is written out. */
const fits = (line: FillLine, f: FormField) => (line.choice ? isTick(f) ? matchesOption(f, line.value) : typeof line.value === "string" : typeof line.value === "boolean" ? isTick(f) : !isTick(f));
/** for the later passes: a choice that found no box of its own is written as words */
const fitsText = (line: FillLine, f: FormField) => (line.choice ? !isTick(f) && typeof line.value === "string" : fits(line, f));

/** The field each line goes into. */
export function placeLines(lines: FillLine[], fields: FormField[], pages: PageInfo[], matcher: Matcher): Placed[] {
  const taken = new Set<FormField>();
  const out: Placed[] = lines.map((line) => ({ line, field: null, how: null, value: null }));
  const put = (p: Placed, f: FormField, how: Placed["how"]) => {
    p.field = f;
    p.how = how;
    taken.add(f);
  };

  // 1. the line's number printed right before a box: on the cited page first, else the only one in the document
  for (const p of out) {
    const tag = p.line.choice ? null : lineTag(p.line.label);
    if (!tag) continue;
    const hits = fields.filter((f) => f.tag === tag && fits(p.line, f) && !taken.has(f));
    const onPage = hits.filter((f) => f.page === p.line.page);
    const pick = onPage.length === 1 ? onPage[0] : hits.length === 1 ? hits[0] : null;
    if (pick) put(p, pick, "tag");
  }
  // 2. the field the model named from the field list
  for (const p of out) {
    if (p.field || !p.line.field) continue;
    const want = p.line.field.trim();
    const f = fields.find((x) => (x.key === want || x.name === want) && fits(p.line, x) && !taken.has(x));
    if (f) put(p, f, "named");
  }
  // 3. a chosen option: the box printed with that option's words
  for (const p of out) {
    if (p.field || !p.line.choice || typeof p.line.value !== "string" || !p.line.value) continue;
    const boxes = fields.filter((f) => isTick(f) && !taken.has(f) && matchesOption(f, p.line.value));
    if (boxes.length === 1) put(p, boxes[0], "choice");
  }
  // 4. a field whose printed label says the line's words
  for (const p of out) {
    if (p.field) continue;
    const want = wordsOf(p.line.label.replace(/^[^:]*\d[^:]*:\s*/, ""));
    if (!want.length) continue;
    let best: FormField | null = null;
    let bestScore = 0;
    let tie = false;
    for (const f of fields) {
      if (taken.has(f) || !fitsText(p.line, f)) continue;
      const have = new Set(wordsOf(f.label));
      if (!have.size) continue;
      const shared = want.filter((w) => have.has(w)).length;
      // both ways: the line's words are on the label, and the label is mostly those words
      const score = Math.min(shared / want.length, shared / have.size);
      if (score > bestScore + 1e-9) [best, bestScore, tie] = [f, score, false];
      else if (Math.abs(score - bestScore) < 1e-9) tie = true;
    }
    if (best && bestScore >= 0.6 && !tie) put(p, best, "label");
  }
  // 5. the box at the end of the line's quote
  for (const p of out) {
    if (p.field || !p.line.quote) continue;
    const f = nearQuote(p.line, fields, pages, matcher, taken);
    if (f) put(p, f, "near");
  }
  for (const p of out) if (p.field) p.value = valueFor(p.line, p.field, pages);
  return out;
}

function matchesOption(f: FormField, value: unknown): boolean {
  if (typeof value !== "string") return false;
  const want = wordsOf(value);
  const have = wordsOf(f.label.replace(/\s*\(.*$/, ""));
  if (!want.length || !have.length) return false;
  const shared = want.filter((w) => have.includes(w)).length;
  return shared / want.length >= 0.75 && shared / have.length >= 0.75;
}

function nearQuote(line: FillLine, fields: FormField[], pages: PageInfo[], matcher: Matcher, taken: Set<FormField>): FormField | null {
  const m = matcher.match(line.page ?? null, line.quote ?? "");
  if (!m.page || m.status === "not-found" || m.status === "missing") return null;
  const page = pages.find((p) => p.n === m.page);
  if (!page) return null;
  const end = m.parts?.length ? m.parts[m.parts.length - 1][1] : m.end;
  const start = m.parts?.length ? m.parts[0][0] : m.start;
  const boxes = page.items.filter((it) => it.b > start && it.a < end && page.text.slice(it.a, it.b).trim());
  if (!boxes.length) return null;
  const last = boxes[boxes.length - 1];
  const top = Math.min(...boxes.map((b) => b.y));
  const left = Math.min(...boxes.map((b) => b.x));
  const lineH = last.h || 10;
  const cy = last.y + last.h / 2;
  let best: FormField | null = null;
  let bestScore = Infinity;
  for (const f of fields) {
    if (f.page !== page.n || taken.has(f) || !fitsText(line, f)) continue;
    const fy = f.y + f.h / 2;
    if (fy < top - 2) continue; // above the quote
    const dy = fy - cy;
    let score: number;
    if (Math.abs(dy) <= Math.max(last.h, f.h) * 0.75) {
      if (f.x < last.x + last.w - 4) continue; // same row, but before the words
      score = (f.x - (last.x + last.w)) / 200;
    } else if (dy > 0) {
      if (dy > lineH * 6) continue; // too far below: another line's box
      score = dy + (f.x + f.w < left ? 40 : 0);
    } else score = 10 - dy; // on an earlier row of the quote, to its right
    if (score < bestScore) [best, bestScore] = [f, score];
  }
  return best;
}

// ── what the person still fills by hand ──

export interface LeftItem {
  /** the block of the form, as printed ("Step 1: Enter Personal Information") */
  where: string;
  /** what to do there, in the form's words */
  what: string;
  /** only when it applies to the person (a lone box to tick) */
  optional?: boolean;
  sign?: boolean;
}

const shortName = (s: string) => {
  const head = s.split(":")[0];
  return head.length < s.length && head.length <= 14 ? head.trim() : s;
};
const short = (s: string) => {
  const t = s.replace(/\s*\(.*$/, "").trim();
  return t.length >= 3 ? t : s;
};

/** The blocks of the form's filled pages that no line reached, and where to sign. */
export function leftForYou(fields: FormField[], placed: Placed[], pages: PageInfo[]): { items: LeftItem[]; headline: string } {
  const filled = new Set(placed.filter((p) => p.field).map((p) => p.field as FormField));
  const onPages = new Set([...filled].map((f) => f.page));
  const items: LeftItem[] = [];
  const blocks = new Map<string, FormField[]>();
  for (const f of fields) {
    if (!onPages.has(f.page)) continue;
    const k = f.section ?? `page ${f.page}`;
    blocks.set(k, [...(blocks.get(k) ?? []), f]);
  }
  for (const [where, fs] of blocks) {
    // a block someone else fills ("Employers Only", "For office use")
    if (/\bonly\b|office use|official use/i.test(where)) continue;
    // a block the lines already filled (an amount or a word went in): its other boxes were the person's choice
    if (fs.some((f) => filled.has(f) && !isTick(f))) continue;
    const texts = fs.filter((f) => !isTick(f) && !filled.has(f) && !/signature/i.test(f.label));
    const ticks = fs.filter(isTick);
    const picked = ticks.some((f) => filled.has(f));
    const parts: string[] = [];
    if (texts.length) parts.push(uniq(texts.map((f) => short(f.label))).join(", "));
    if (ticks.length > 1 && !picked) parts.push(`tick one box: ${uniq(ticks.map((f) => `“${short(f.label)}”`)).join(", ")}`);
    if (parts.length) items.push({ where, what: parts.join("; and ") });
    else if (ticks.length === 1 && !picked) items.push({ where, what: "Tick the box only if it applies to you.", optional: true });
  }
  // where to sign: the printed "signature" on the filled pages (a signature field, or a line with none)
  for (const p of pages) {
    if (!onPages.has(p.n)) continue;
    const sig = p.items.find((it) => /signature/i.test(p.text.slice(it.a, it.b)) && !/\bonly\b|office use/i.test(headingAt(p, it.y) ?? ""));
    if (!sig) continue;
    const words = p.text.slice(sig.a, sig.b).trim();
    const date = p.items.some((it) => Math.abs(it.y - sig.y) < sig.h * 1.5 && /^date\b/i.test(p.text.slice(it.a, it.b).trim()));
    const where = headingAt(p, sig.y) ?? `page ${p.n}`;
    const existing = items.find((i) => i.where === where);
    const what = `sign${date ? " and date" : ""} (${words}${date ? ", Date" : ""})`;
    if (existing) existing.what += `; then ${what}`;
    else items.push({ where, what: what[0].toUpperCase() + what.slice(1), sign: true });
    break;
  }
  const todo = items.filter((i) => !i.optional);
  const fill = todo.filter((i) => !i.sign).map((i) => shortName(i.where));
  const sign = todo.find((i) => i.sign || /\bsign\b/.test(i.what));
  const signText = sign ? `${/date/.test(sign.what) ? "sign and date" : "sign"} ${shortName(sign.where)}` : "";
  const headline = fill.length
    ? `Add what only you can write in ${list(fill)}${signText ? `, then ${signText}` : ""}.`
    : signText
      ? `Then ${signText}.`
      : "";
  return { items, headline: headline ? headline[0].toUpperCase() + headline.slice(1) : "" };
}

/** The margin heading of the block a point of a page is in. */
function headingAt(p: PageInfo, y: number): string | undefined {
  return [...pageContext(p).headings].reverse().find((h) => h.y <= y + 2)?.text;
}

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
