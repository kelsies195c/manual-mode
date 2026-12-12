// The fillable fields of a PDF form (AcroForm), read with pdf.js, each with the printed words next to
// it: the label the person reads, the line number printed just before it ("3(a) $" -> "3(a)") and the
// heading of the block it sits in ("Step 1: Enter Personal Information"). Field names in real forms
// are opaque ("topmostSubform[0].Page1[0].f1_06[0]"), so everything here comes from where the field
// sits on the page, never from its name. No form-specific tables.

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageInfo, TextItemBox } from "./pdf";

export interface FormField {
  /** short name, unique in the document (the last part of the field name), what the model writes */
  key: string;
  /** full field name */
  name: string;
  /** annotation ids of its widgets (a text field can show in several places) */
  ids: string[];
  page: number;
  type: "text" | "checkbox" | "radio" | "choice";
  /** box in a scale-1 viewport (CSS px), top-left origin, like the page's text items */
  x: number;
  y: number;
  w: number;
  h: number;
  /** a checkbox's or radio button's "on" value */
  on?: string;
  options?: string[];
  /** printed words next to the field (its tooltip when the form has one) */
  label: string;
  /** the line number printed right before the field, e.g. "3(a)", "15" */
  tag?: string;
  /** heading of the block the field is in, from the page's left margin */
  section?: string;
  /** a text field drawn as a row of character boxes ("comb"): how many boxes */
  comb?: number;
  /** a date written in character boxes under printed "Day Month Year" (or "Month Day Year") */
  dateOrder?: "dmy" | "mdy" | "ymd";
}

interface Widget {
  id: string;
  fieldName?: string;
  fieldType?: string;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string;
  rect: number[];
  alternativeText?: string;
  readOnly?: boolean;
  hidden?: boolean;
  options?: { exportValue?: string; displayValue?: string }[];
  subtype?: string;
  comb?: boolean;
  maxLen?: number;
}

/** Read the form's fields; [] for a PDF without fillable fields. */
export async function readFormFields(pdf: PDFDocumentProxy, pages: PageInfo[]): Promise<FormField[]> {
  const fields: FormField[] = [];
  const byName = new Map<string, FormField>();
  for (const info of pages) {
    const page = await pdf.getPage(info.n);
    const vp = page.getViewport({ scale: 1 });
    const annots = (await page.getAnnotations({ intent: "display" })) as Widget[];
    const ctx = pageContext(info);
    for (const a of annots) {
      if (a.subtype !== "Widget" || !a.fieldName || a.hidden || !a.rect) continue;
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
      ctx.boxes.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
    }
    for (const a of annots) {
      if (a.subtype !== "Widget" || !a.fieldName || a.readOnly || a.hidden || a.pushButton) continue;
      const type = a.fieldType === "Tx" ? "text" : a.fieldType === "Ch" ? "choice" : a.checkBox ? "checkbox" : a.radioButton ? "radio" : null;
      if (!type) continue;
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
      const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      // A text field shown twice is one field; each box of a checkbox group is its own choice.
      const same = type === "text" || type === "choice" ? byName.get(a.fieldName) : undefined;
      if (same) {
        same.ids.push(a.id);
        continue;
      }
      const f: FormField = {
        key: "",
        name: a.fieldName,
        ids: [a.id],
        page: info.n,
        type,
        ...box,
        on: type === "checkbox" ? a.exportValue : type === "radio" ? a.buttonValue : undefined,
        options: type === "choice" ? (a.options ?? []).map((o) => o.displayValue || o.exportValue || "").filter(Boolean) : undefined,
        label: "",
      };
      const near = describe(f, ctx);
      // the tooltip, unless it names something else than the words printed at the box (a copied
      // field's tooltip: "County" on the box printed "Country")
      const tip = a.alternativeText?.trim() ?? "";
      const printed = `${near.label} ${near.above}`;
      f.label = cleanLabel(tip && (!words(printed) || sharesWord(tip, printed)) ? tip : near.label || tip);
      f.tag = near.tag;
      f.section = near.section;
      if (type === "text" && a.comb && a.maxLen && a.maxLen > 0) f.comb = a.maxLen;
      const order = dateOrderOf(`${near.above} ${near.label}`);
      if (type === "text" && order) f.dateOrder = order;
      fields.push(f);
      if (type === "text" || type === "choice") byName.set(a.fieldName, f);
    }
    page.cleanup();
  }
  nameKeys(fields);
  return fields;
}

/** Shortest unique ending of each field name: "f1_06" for "topmostSubform[0].Page1[0].Step3[0].f1_06[0]". */
function nameKeys(fields: FormField[]) {
  const parts = fields.map((f) => f.name.split("."));
  const tries = (p: string[], k: number) => (k === 0 ? p[p.length - 1].replace(/\[0\]$/, "") : p.slice(-k).join("."));
  const keyOf = fields.map(() => "");
  for (let k = 0; k <= 8; k++) {
    const count = new Map<string, number>();
    fields.forEach((_, i) => {
      if (keyOf[i]) return;
      const t = tries(parts[i], k);
      count.set(t, (count.get(t) ?? 0) + 1);
    });
    fields.forEach((f, i) => {
      if (keyOf[i]) return;
      const t = tries(parts[i], k);
      // a checkbox group shares a name: its boxes are told apart by their on value
      if (count.get(t) === 1 && !fields.some((g, j) => j !== i && keyOf[j] === t)) keyOf[i] = t;
    });
  }
  fields.forEach((f, i) => {
    f.key = keyOf[i] || (f.on ? `${f.name}=${f.on}` : f.name);
  });
  // two boxes of one name (a radio group): name=value
  const seen = new Map<string, number>();
  for (const f of fields) seen.set(f.key, (seen.get(f.key) ?? 0) + 1);
  for (const f of fields) if ((seen.get(f.key) ?? 0) > 1 && f.on) f.key = `${f.key}=${f.on}`;
}

// ── the printed words around a field ──

interface Item extends TextItemBox {
  s: string;
  /** a dot leader: kept for spacing, never read */
  leader: boolean;
  /** part of a margin heading */
  head?: boolean;
}

interface Row {
  cy: number;
  items: Item[];
}

interface PageCtx {
  rows: Row[];
  lineH: number;
  headings: { y: number; text: string }[];
  /** the form's field boxes on this page (filled in by readFormFields) */
  boxes: { x: number; y: number; w: number; h: number }[];
}

const LEADER = /^[\s.·…_]+$/;
const words = (s: string) => s.match(/[A-Za-z]{2,}/g)?.length ?? 0;
const STOPS = new Set(["the", "of", "and", "or", "a", "an", "to", "in", "on", "for", "if", "is", "your", "you"]);
const wordSet = (s: string) => new Set((s.toLowerCase().match(/[a-z]{2,}/g) ?? []).filter((w) => !STOPS.has(w)));
const sharesWord = (a: string, b: string) => {
  const B = wordSet(b);
  return [...wordSet(a)].some((w) => B.has(w));
};
/** "Day Month Year" printed at a box of digits: the order a date is written in. */
function dateOrderOf(s: string): FormField["dateOrder"] {
  const t = s.toLowerCase();
  const d = t.search(/\b(day|dd)\b/);
  const m = t.search(/\b(month|mm)\b/);
  const y = t.search(/\b(year|yyyy|yy)\b/);
  if (d < 0 || m < 0 || y < 0) return undefined;
  return y < m && m < d ? "ymd" : m < d ? "mdy" : "dmy";
}

export function pageContext(p: PageInfo): PageCtx {
  const items: Item[] = p.items.map((it) => ({ ...it, s: p.text.slice(it.a, it.b) })).filter((it) => it.s.trim()).map((it) => ({ ...it, leader: LEADER.test(it.s) }));
  const hs = items.filter((it) => !it.leader).map((it) => it.h).sort((a, b) => a - b);
  const lineH = hs.length ? hs[Math.floor(hs.length / 2)] : 10;
  const rows: Row[] = [];
  for (const it of [...items].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const cy = it.y + it.h / 2;
    const r = rows[rows.length - 1];
    if (r && Math.abs(r.cy - cy) < lineH * 0.35) r.items.push(it);
    else rows.push({ cy, items: [it] });
  }
  for (const r of rows) r.items.sort((a, b) => a.x - b.x);
  return { rows, lineH, headings: headings(items, p.width, lineH), boxes: [] };
}

/** Headings in the left margin: short items at the page's left edge that no text follows closely on
 * their row, consecutive ones of one size joined ("Step 1:" + "Enter" + "Personal" + "Information"). */
function headings(items: Item[], width: number, lineH: number): { y: number; text: string }[] {
  const lettered = items.filter((it) => !it.leader && /[A-Za-z]/.test(it.s));
  if (!lettered.length) return [];
  const minX = Math.min(...lettered.map((it) => it.x));
  const cands = lettered
    .filter((it) => it.x - minX < 3 && it.w < width * 0.22 && /^[A-Za-z]/.test(it.s.trim()))
    .filter((it) => !items.some((o) => o !== it && !o.leader && Math.abs(o.y + o.h / 2 - (it.y + it.h / 2)) < lineH * 0.5 && o.x >= it.x + it.w - 1 && o.x - (it.x + it.w) < 8))
    .sort((a, b) => a.y - b.y);
  const blocks: { y: number; bottom: number; h: number; parts: string[] }[] = [];
  for (const it of cands) {
    it.head = true;
    const b = blocks[blocks.length - 1];
    const sameSize = b && Math.abs(it.h - b.h) / Math.max(it.h, b.h) < 0.2;
    // a numbered heading ("Step 5:", "Part II") always starts a block
    const starts = /^(step|part|section|schedule|chapter)\s+[\w.]+:?$/i.test(it.s.trim());
    if (b && sameSize && !starts && it.y - b.bottom < lineH * 0.9) {
      b.parts.push(it.s.trim());
      b.bottom = it.y + it.h;
    } else blocks.push({ y: it.y, bottom: it.y + it.h, h: it.h, parts: [it.s.trim()] });
  }
  return blocks.map((b) => ({ y: b.y, text: b.parts.join(" ").replace(/\s+/g, " ") }));
}

const join = (its: Item[]) =>
  its
    .filter((i) => !i.leader)
    .map((i) => i.s.trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:)])/g, "$1")
    .trim();

const cut = (s: string, from: "start" | "end", max = 90) => (s.length <= max ? s : from === "end" ? `…${s.slice(s.length - max + 2).replace(/^\S*\s/, "")}` : `${s.slice(0, max - 2).replace(/\s\S*$/, "")}…`);

function describe(f: FormField, ctx: PageCtx): { label: string; above: string; tag?: string; section?: string } {
  const cy = f.y + f.h / 2;
  const tol = Math.max(f.h / 2, ctx.lineH * 0.6);
  let rowIdx = -1;
  for (let i = 0; i < ctx.rows.length; i++) if (Math.abs(ctx.rows[i].cy - cy) <= tol && (rowIdx < 0 || Math.abs(ctx.rows[i].cy - cy) < Math.abs(ctx.rows[rowIdx].cy - cy))) rowIdx = i;
  const row = rowIdx >= 0 ? ctx.rows[rowIdx] : null;
  const body = (its: Item[]) => its.filter((it) => !it.head);
  const left = row ? body(row.items).filter((it) => it.x + it.w <= f.x + 2) : [];
  // only the words since the previous wide gap: "… by $2,200 . . . 3(a) $", not another column's text
  const leftRun: Item[] = [];
  for (let i = left.length - 1; i >= 0; i--) {
    const next = leftRun[0];
    if (next && next.x - (left[i].x + left[i].w) > 60) break;
    leftRun.unshift(left[i]);
  }
  const right: Item[] = [];
  // the words after the box, up to a gap wider than a few spaces or a change of type size (another
  // column: a side note)
  const colGap = Math.max(ctx.lineH * 1.6, 14);
  const apart = (a: Item, b: Item) => {
    const gap = b.x - (a.x + a.w);
    return gap > colGap || (gap > 3 && Math.abs(a.h - b.h) / Math.max(a.h, b.h) > 0.05);
  };
  if (row)
    for (const it of body(row.items).filter((it) => it.x >= f.x + f.w - 1)) {
      const prev = right[right.length - 1];
      if (prev ? apart(prev, it) : it.x - (f.x + f.w) > 40) break;
      right.push(it);
    }
  // a tick box's words wrapped onto the next lines, indented like the first ("A. [ ] I did not receive
  // the Penalty Charge Notice to owner/ | Enforcement Notice."), up to a blank line, another indent,
  // another box, or the label of a box below
  const isTick = f.type === "checkbox" || f.type === "radio";
  if (isTick && row && right.length && !/[.:;?]$/.test(right[right.length - 1].s.trim())) {
    const x0 = right[0].x;
    const edge = Math.max(...right.map((it) => it.x + it.w)) + colGap;
    let lastCy = row.cy;
    for (let i = rowIdx + 1; i < ctx.rows.length; i++) {
      const r = ctx.rows[i];
      if (r.cy - lastCy > ctx.lineH * 1.7) break;
      const its = body(r.items).filter((it) => !it.leader && it.x >= f.x - 40 && it.x < edge);
      if (!its.length) continue;
      if (Math.abs(its[0].x - x0) > 3 || Math.abs(its[0].h - right[0].h) / right[0].h > 0.05) break;
      const top = r.cy - its[0].h / 2;
      if (ctx.boxes.some((b) => !(Math.abs(b.x - f.x) < 1 && Math.abs(b.y - f.y) < 1) && b.y < r.cy + its[0].h / 2 && b.y + b.h > top && b.x < its[0].x + its[0].w)) break;
      if (ctx.boxes.some((b) => b.y >= r.cy && b.y - r.cy < ctx.lineH * 1.6 && b.x < its[its.length - 1].x + its[its.length - 1].w && b.x + b.w > its[0].x)) break;
      const run: Item[] = [its[0]];
      for (const it of its.slice(1)) {
        if (apart(run[run.length - 1], it)) break;
        run.push(it);
      }
      right.push(...run);
      lastCy = r.cy;
      if (/[.:;?]$/.test(run[run.length - 1].s.trim())) break;
    }
  }
  const leftText = join(leftRun);
  const tag = leftText.match(/(?:^|\s)(\d{1,2}[a-z]?(?:\([a-z0-9]{1,2}\))?)\s*\$?$/i)?.[1]?.toLowerCase();
  // a short left run ("total here 3 $") reads with the row above it
  let leftLabel = leftText;
  if (row && leftRun.length && (leftText.length < 40 || words(leftText) < 3)) {
    const startX = leftRun[0].x;
    for (let i = rowIdx - 1; i >= 0 && row.cy - ctx.rows[i].cy < ctx.lineH * 2.2; i--) {
      const above = body(ctx.rows[i].items).filter((it) => !it.leader && it.x < f.x && it.x + it.w > startX - 30);
      if (!above.length) continue;
      leftLabel = `${join(above)} ${leftText}`;
      break;
    }
  }
  // words printed just above the box, inside its width ("First name and middle initial")
  // (the nearest row, and the row before it only when it reads as the same label wrapped)
  const aboveRows: Item[][] = [];
  let lastCy = f.y;
  let lastH = 0;
  for (let i = ctx.rows.length - 1; i >= 0 && aboveRows.length < 3; i--) {
    const r = ctx.rows[i];
    if (r.cy >= f.y + 1) continue;
    const its = body(r.items).filter((it) => !it.leader && it.y + it.h <= f.y + 2 && it.x + it.w > f.x - 4 && it.x < f.x + f.w);
    if (!its.length) continue;
    const h = Math.max(...its.map((it) => it.h));
    if (aboveRows.length ? lastCy - r.cy > lastH * 1.45 || Math.abs(h - lastH) / lastH > 0.2 : lastCy - r.cy > ctx.lineH * 2.2) break;
    aboveRows.unshift(its);
    lastCy = r.cy;
    lastH = h;
  }
  const aboveText = aboveRows.map(join).join(" ");
  const tick = f.type === "checkbox" || f.type === "radio";
  const label = tick
    ? words(join(right))
      ? cut(join(right), "start", 240)
      : words(leftLabel)
        ? cut(leftLabel, "end")
        : cut(aboveText, "start")
    : leftRun.length && words(leftLabel)
      ? cut(leftLabel, "end")
      : words(aboveText)
        ? cut(aboveText, "start")
        : cut(leftLabel, "end");
  const section = [...ctx.headings].reverse().find((h) => h.y <= f.y + 2)?.text;
  return { label, above: aboveText, tag: tag && /\d/.test(tag) ? tag : undefined, section };
}

function cleanLabel(s: string): string {
  let t = s.replace(/\s+/g, " ").trim();
  // "(a) First name" -> "First name"; "… 3(a) $" -> "… 3(a)"
  return t.replace(/^\(?[a-z0-9]{1,2}\)\s+/i, "").replace(/\s*\$$/, "");
}

/** A compact list of the fields for the model: key, page, type, label. */
export function fieldsForModel(fields: FormField[]): { key: string; page: number; type: string; label: string }[] {
  return fields.map((f) => ({ key: f.key, page: f.page, type: f.type, label: f.tag && !f.label.includes(f.tag) ? `${f.label} ${f.tag}` : f.label }));
}
