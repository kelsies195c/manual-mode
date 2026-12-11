// Checks a quoted passage against the text extracted from the PDF.
// Both sides are reduced to letters and digits only (case, accents, whitespace, punctuation and
// line-break hyphenation all disappear), then matched exactly, then with a small edit budget, then
// sentence by sentence. A quote that still isn't there is compared word by word with the cited page:
// when most of its words sit together in one passage, that passage is a close match.
//
// Three outcomes for the reader: word for word (level "exact"), close match on the page (level
// "close": the app shows the page's own words next to the quote), or not in the document.

export interface PageTextLike {
  n: number;
  text: string;
}

export type QuoteStatus = "verified" | "moved" | "not-found" | "missing";

export interface QuoteMatch {
  status: QuoteStatus;
  /** the page the quote was cited on */
  cited: number | null;
  /** the page where it was actually found (same as cited when verified) */
  page: number | null;
  /** character range in that page's text */
  start: number;
  end: number;
  /** true when the match needed the fuzzy pass */
  fuzzy: boolean;
  /** when the quote was found as several verbatim sentences of one page: each part's range */
  parts?: [number, number][];
  /** found: word for word, or a close match (the page's wording differs a little) */
  level?: "exact" | "close";
  /** not found: the passage on the cited page (or next to it) that shares the most words with the quote */
  nearest?: { page: number; start: number; end: number; score: number };
}

interface Norm {
  s: string;
  /** map[i] = index in the original text of normalized char i */
  map: number[];
}

const COMBINING = /[̀-ͯ]/g;

export function normalize(text: string): Norm {
  let s = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const folded = text[i].normalize("NFKD").replace(COMBINING, "").toLowerCase();
    for (const c of folded) {
      if ((c >= "a" && c <= "z") || (c >= "0" && c <= "9")) {
        s += c;
        map.push(i);
      }
    }
  }
  return { s, map };
}

export const normalizeQuote = (q: string) => normalize(q).s;

/**
 * Approximate substring search (Sellers): the end position in `text` where `pat` matches with the
 * fewest edits, if that is at most `k`.
 */
function approxEnd(pat: string, text: string, k: number): { end: number; dist: number } | null {
  const m = pat.length;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = { end: -1, dist: k + 1 };
  for (let j = 1; j <= text.length; j++) {
    cur[0] = 0;
    const tc = text.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      const cost = pat.charCodeAt(i - 1) === tc ? 0 : 1;
      cur[i] = Math.min(prev[i - 1] + cost, prev[i] + 1, cur[i - 1] + 1);
    }
    if (cur[m] < best.dist) best = { end: j, dist: cur[m] };
    [prev, cur] = [cur, prev];
  }
  return best.end >= 0 ? best : null;
}

/** Start of the approximate match that ends at `end`: the same search run backwards. */
function approxStart(pat: string, text: string, end: number, k: number): number {
  const rp = [...pat].reverse().join("");
  const from = Math.max(0, end - pat.length - k - 2);
  const rt = [...text.slice(from, end)].reverse().join("");
  const r = approxEnd(rp, rt, k);
  return r ? end - r.end : Math.max(0, end - pat.length);
}

/** Edit budget: ~12% of the quote, none for very short quotes. */
const budget = (len: number) => (len < 12 ? 0 : Math.floor(len * 0.12));

export interface Matcher {
  match(page: number | null | undefined, quote: string | null | undefined): QuoteMatch;
}

/** Build a matcher over a document's pages; normalized page text is computed once. */
export function createMatcher(pages: PageTextLike[]): Matcher {
  const norms = new Map<number, Norm>();
  const norm = (n: number) => {
    let x = norms.get(n);
    if (!x) {
      const p = pages.find((pg) => pg.n === n);
      x = normalize(p?.text ?? "");
      norms.set(n, x);
    }
    return x;
  };
  const cache = new Map<string, QuoteMatch>();
  const totalChars = pages.reduce((a, p) => a + p.text.length, 0);

  const found = (cited: number | null, n: number, nStart: number, nEnd: number, fuzzy: boolean): QuoteMatch => {
    const t = norm(n);
    const start = t.map[nStart] ?? 0;
    const end = (t.map[Math.max(nStart, nEnd - 1)] ?? start) + 1;
    return { status: cited === n ? "verified" : "moved", cited, page: n, start, end, fuzzy, level: fuzzy ? "close" : "exact" };
  };
  const words = new Map<number, Word[]>();
  const wordsOf = (n: number) => {
    let w = words.get(n);
    if (!w) {
      w = pageWords(pages.find((pg) => pg.n === n)?.text ?? "");
      words.set(n, w);
    }
    return w;
  };

  return {
    match(page, quote) {
      const cited = typeof page === "number" && Number.isFinite(page) ? Math.round(page) : null;
      const q = normalizeQuote(quote ?? "");
      if (!q || q.length < 2) return { status: "missing", cited, page: cited, start: 0, end: 0, fuzzy: false };
      const key = `${cited}|${q}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const order = pages.map((p) => p.n);
      if (cited != null) order.sort((a, b) => Math.abs(a - cited) - Math.abs(b - cited));
      let result: QuoteMatch | null = null;
      // 1. exact, nearest page first
      for (const n of order) {
        const i = norm(n).s.indexOf(q);
        if (i >= 0) {
          result = found(cited, n, i, i + q.length, false);
          break;
        }
      }
      // 2. fuzzy on the cited page and its neighbours, then (if affordable) everywhere
      const k = budget(q.length);
      if (!result && k > 0) {
        const near = cited == null ? [] : order.filter((n) => Math.abs(n - cited) <= 1);
        const rest = q.length * totalChars < 25_000_000 ? order.filter((n) => !near.includes(n)) : [];
        for (const n of [...near, ...rest]) {
          const t = norm(n).s;
          const r = approxEnd(q, t, k);
          if (r && r.dist <= k) {
            const s = approxStart(q, t, r.end, k);
            result = found(cited, n, s, r.end, true);
            break;
          }
        }
      }
      // 3. several sentences of the same page joined into one quote: every part must be there.
      if (!result) result = matchParts(quote ?? "", cited, order, norm, found);
      // 4. word by word on the cited page and its neighbours: a close match, or the nearest passage.
      if (!result && cited != null) {
        const qs = contentStems(quote ?? "");
        let best: { page: number; start: number; end: number; score: number; hits: number } | null = null;
        for (const n of order.filter((x) => Math.abs(x - cited) <= 1)) {
          const w = bestWindow(qs, wordsOf(n));
          // The cited page wins ties.
          if (w && (!best || w.score > best.score + (n === cited ? -1e-9 : 1e-9))) best = { page: n, ...w };
        }
        if (best && best.score >= CLOSE && best.hits >= 3) {
          result = { status: best.page === cited ? "verified" : "moved", cited, page: best.page, start: best.start, end: best.end, fuzzy: true, level: "close" };
        } else {
          result = { status: "not-found", cited, page: cited, start: 0, end: 0, fuzzy: false };
          if (best && best.score >= NEAR && best.hits >= 2) result.nearest = { page: best.page, start: best.start, end: best.end, score: best.score };
        }
      }
      result ??= { status: "not-found", cited, page: cited, start: 0, end: 0, fuzzy: false };
      cache.set(key, result);
      return result;
    },
  };
}

function matchParts(
  quote: string,
  cited: number | null,
  order: number[],
  norm: (n: number) => Norm,
  found: (cited: number | null, n: number, s: number, e: number, fuzzy: boolean) => QuoteMatch,
): QuoteMatch | null {
  // a table cell at the end ("Dual carriageways 70 (112)") is a piece of its own
  const all = quote
    .replace(/\s+(\d[\d.,]*(?:\s*\(\s*\d[\d.,]*\s*\))?)\s*$/, " … $1")
    .split(/(?<=[.;:!?])\s+|\s*(?:\.\.\.|…)\s*/)
    .map((x) => normalizeQuote(x));
  const parts = all.filter((x) => x.length >= 12);
  // short pieces (a table cell, "60 (96)") only have to be on the same page
  const cells = all.filter((x) => x.length > 0 && x.length < 12);
  if (parts.length < 2 && !(parts.length === 1 && cells.length)) return null;
  // the cited page and its neighbours, then any page that has the longest part word for word
  // (a model may cite a rule number as the page)
  const longest = [...parts].sort((a, b) => b.length - a.length)[0];
  const pagesToTry = [...new Set([...order.slice(0, 3), ...order.filter((n) => norm(n).s.includes(longest))])];
  for (const n of pagesToTry) {
    const t = norm(n).s;
    const ranges: [number, number][] = [];
    for (const q of parts) {
      let i = t.indexOf(q);
      let e = i + q.length;
      if (i < 0) {
        const k = budget(q.length);
        const r = k ? approxEnd(q, t, k) : null;
        if (!r) break;
        i = approxStart(q, t, r.end, k);
        e = r.end;
      }
      ranges.push([i, e]);
    }
    if (ranges.length !== parts.length || !cells.every((c) => t.includes(c))) continue;
    const first = found(cited, n, ranges[0][0], ranges[0][1], true);
    const map = norm(n).map;
    first.parts = ranges.map(([a, b]) => [map[a] ?? 0, (map[Math.max(a, b - 1)] ?? 0) + 1]);
    // Every sentence word for word (only the joins differ) still counts as word for word.
    first.level = !cells.length && ranges.every(([a, b], i) => b - a === parts[i].length && t.slice(a, b) === parts[i]) ? "exact" : "close";
    return first;
  }
  return null;
}

// ── word by word ──

/** Share of the quote's content words that must sit together on the page for a close match. */
const CLOSE = 0.7;
/** Below this the page has no passage worth pointing at. */
const NEAR = 0.4;

const STOP = new Set(
  "a an and or the of to in on at by for from with as is are be been was were it its this that these those your you yours our we they their them he she his her if then than so not no do does into onto per each every all any can may must should will shall only also up out over under about after before when while".split(
    " ",
  ),
);

/** A crude stem: lower case, common endings off, first six letters (so "unplugged" meets "unplug"). */
export function stem(word: string): string {
  let w = word.normalize("NFKD").replace(COMBINING, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (/^\d/.test(w)) return w.replace(/s$/, "");
  if (w.length > 5) w = w.replace(/(ings|ing|edly|ed|es|ly)$/, "");
  else if (w.length > 3) w = w.replace(/s$/, "");
  return w.slice(0, 6);
}

export function contentWords(text: string): string[] {
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []).filter((w) => !STOP.has(w.toLowerCase()) && (w.length > 1 || /\d/.test(w)));
}

const contentStems = (text: string) => [...new Set(contentWords(text).map(stem).filter(Boolean))];

interface Word {
  s: string;
  a: number;
  b: number;
}

function pageWords(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const raw = m[0];
    if (STOP.has(raw.toLowerCase())) continue;
    out.push({ s: stem(raw), a: m.index ?? 0, b: (m.index ?? 0) + raw.length });
  }
  return out;
}

/** The window of page words holding the most distinct quote words, trimmed to its first and last hit. */
function bestWindow(q: string[], words: Word[]): { start: number; end: number; score: number; hits: number } | null {
  if (q.length < 3 || !words.length) return null;
  const want = new Set(q);
  const span = Math.max(q.length + 4, Math.ceil(q.length * 1.6));
  const count = new Map<string, number>();
  let hits = 0;
  let best: { from: number; to: number; hits: number } | null = null;
  for (let i = 0; i < words.length; i++) {
    const add = words[i].s;
    if (want.has(add)) {
      const c = count.get(add) ?? 0;
      if (!c) hits++;
      count.set(add, c + 1);
    }
    const drop = i - span;
    if (drop >= 0 && want.has(words[drop].s)) {
      const c = (count.get(words[drop].s) ?? 1) - 1;
      if (!c) hits--;
      count.set(words[drop].s, c);
    }
    if (!hits || (best && hits < best.hits)) continue;
    // Equal counts: the tighter passage wins.
    let a = Math.max(0, i - span + 1);
    let b = i;
    while (a < b && !want.has(words[a].s)) a++;
    while (b > a && !want.has(words[b].s)) b--;
    if (!best || hits > best.hits || b - a < best.to - best.from) best = { from: a, to: b, hits };
  }
  if (!best) return null;
  return { start: words[best.from].a, end: words[best.to].b, score: best.hits / q.length, hits: best.hits };
}
