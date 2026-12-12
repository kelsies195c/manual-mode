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
// A value written in a row of character boxes (a comb field, or several side by side, like a
// reference number printed as 3 + 7 + 1 + 1 boxes) is spread over them, and a date goes into such
// boxes in the order printed above them ("Day Month Year" -> DDMMYYYY).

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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A date answer (YYYY-MM-DD) as the field takes it: digits in the printed order for boxes, else "20 November 2026". */
function dateText(v: string, f: FormField): string {
  const m = v.match(ISO_DATE);
  if (!m) return v;
  const [, y, mo, d] = m;
  if (f.comb && f.comb >= 8) return f.dateOrder === "mdy" ? `${mo}${d}${y}` : f.dateOrder === "ymd" ? `${y}${mo}${d}` : `${d}${mo}${y}`;
  if (f.comb === 6) return f.dateOrder === "mdy" ? `${mo}${d}${y.slice(2)}` : f.dateOrder === "ymd" ? `${y.slice(2)}${mo}${d}` : `${d}${mo}${y.slice(2)}`;
  return `${Number(d)} ${MONTHS[Number(mo) - 1] ?? mo} ${y}`;
}

function valueFor(line: FillLine, f: FormField, pages: PageInfo[]): string | boolean | null {
  const v = line.value;
  if (v == null || v === "") return null;
  if (isTick(f)) return line.choice ? true : v === true ? true : null;
  if (typeof v === "boolean") return null;
  if (typeof v === "number" && (v === 0 || !Number.isFinite(v))) return null;
  const t = fieldText(v, pages);
  return typeof v === "string" ? dateText(t, f) : t;
}

/** The comb fields side by side on one row that this one belongs to, left to right (just itself when alone). */
function combRun(f: FormField, fields: FormField[]): FormField[] {
  if (!f.comb) return [f];
  const cy = f.y + f.h / 2;
  const row = fields.filter((g) => g.page === f.page && g.type === "text" && g.comb && Math.abs(g.y + g.h / 2 - cy) < f.h / 2).sort((a, b) => a.x - b.x);
  const i = row.indexOf(f);
  let a = i;
  let b = i;
  const close = (l: FormField, r: FormField) => r.x - (l.x + l.w) < Math.max(24, f.h);
  while (a > 0 && close(row[a - 1], row[a])) a--;
  while (b < row.length - 1 && close(row[b], row[b + 1])) b++;
  return row.slice(a, b + 1);
}

/** A value spread over a run of character boxes: one piece per field, spaces dropped when it wouldn't fit. */
function spread(value: string, run: FormField[]): string[] {
  const room = run.reduce((n, f) => n + (f.comb ?? 0), 0);
  const v = value.length > room || run.length > 1 ? value.replace(/[\s-]+/g, "") : value;
  const out: string[] = [];
  let at = 0;
  run.forEach((f, k) => {
    const n = k === run.length - 1 ? Infinity : (f.comb ?? 0);
    out.push(v.slice(at, at + n));
    at += n;
  });
  return out;
}

/** A yes/no goes into a box, an amount or a word into a text field; a choice ticks its box or is written out.
 * A signature box is never filled: only the person signs. */
const fits = (line: FillLine, f: FormField) => !/signature/i.test(f.label) && (line.choice ? (isTick(f) ? matchesOption(f, line.value) : typeof line.value === "string") : typeof line.value === "boolean" ? isTick(f) : !isTick(f));
/** for the later passes: a choice that found no box of its own is written as words */
const fitsText = (line: FillLine, f: FormField) => (line.choice ? !isTick(f) && typeof line.value === "string" : fits(line, f));

/** The field each line goes into: one entry per line, in order, then one more for each further box of
 * a value spread over a row of character boxes (same line, the next field, the next piece). */
export function placeLines(lines: FillLine[], fields: FormField[], pages: PageInfo[], matcher: Matcher): Placed[] {
  const taken = new Set<FormField>();
  const out: Placed[] = lines.map((line) => ({ line, field: null, how: null, value: null }));
  // a row of character boxes is one place: the value starts in its first box
  const runs = new Map<Placed, FormField[]>();
  const put = (p: Placed, f: FormField, how: Placed["how"]) => {
    const run = isTick(f) ? [f] : combRun(f, fields);
    p.field = run[0];
    p.how = how;
    for (const g of run) taken.add(g);
    if (run.length > 1) runs.set(p, run);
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
  // 3. a chosen option: the box printed with that option's words (the best one, when it is the only best)
  for (const p of out) {
    if (p.field || !p.line.choice || typeof p.line.value !== "string" || !p.line.value) continue;
    const scored = fields
      .filter((f) => isTick(f) && !taken.has(f) && matchesOption(f, p.line.value))
      .map((f) => ({ f, s: optionScore(f, p.line.value as string) }))
      .sort((a, b) => b.s - a.s);
    if (scored.length === 1 || (scored.length > 1 && scored[0].s - scored[1].s > 0.05)) put(p, scored[0].f, "choice");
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
      // on the line's cited page first: two boxes printed "Date" on two pages are told apart by it
      const score = Math.min(shared / want.length, shared / have.size) + (p.line.page != null && f.page === p.line.page ? 0.001 : 0);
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
  for (const p of out) if (p.field && typeof p.value === "string" && p.field.comb && p.value.replace(/[\s-]+/g, "").length > p.field.comb && !runs.has(p)) p.value = p.value.replace(/[\s-]+/g, "");
  // the further boxes of a split value: one more entry each (same line, same way it was found)
  const more: Placed[] = [];
  for (const [p, run] of runs) {
    if (typeof p.value !== "string") continue;
    const pieces = spread(p.value, run);
    p.value = pieces[0] || null;
    run.slice(1).forEach((f, k) => more.push({ line: p.line, field: f, how: p.how, value: pieces[k + 1] || null }));
  }
  return [...out, ...more];
}

/** The option's words against a box's printed words: [share of the option's words on the box, share of the box's words in the option]. */
function overlap(f: FormField, value: string): [number, number] {
  const want = [...new Set(wordsOf(value.replace(/^\s*\(?[A-Za-z0-9]\)?[.:)]\s+/, "")))];
  const have = [...new Set(wordsOf(f.label.replace(/\s*\([^)]*\)\s*$/, "")))];
  if (!want.length || !have.length) return [0, 0];
  const shared = want.filter((w) => have.includes(w)).length;
  return [shared / want.length, shared / have.length];
}
/** A chosen option is this box: most of the option's words are printed there, and the box says little
 * else (a long printed option may be shortened in the question, "I did not receive the Penalty Charge
 * Notice" for "… Notice to owner/Enforcement Notice."). */
function matchesOption(f: FormField, value: unknown): boolean {
  if (typeof value !== "string") return false;
  const [w, h] = overlap(f, value);
  return w >= 0.75 && (h >= 0.75 || (w >= 0.9 && h >= 0.35));
}
const optionScore = (f: FormField, value: string) => {
  const [w, h] = overlap(f, value);
  return w + h;
};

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
