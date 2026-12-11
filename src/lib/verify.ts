// Checks a quoted passage against the text extracted from the PDF.
// Both sides are reduced to letters and digits only (case, accents, whitespace, punctuation and
// line-break hyphenation all disappear), then matched exactly, then with a small edit budget.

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
    return { status: cited === n ? "verified" : "moved", cited, page: n, start, end, fuzzy };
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
  const parts = quote
    .split(/(?<=[.;:!?])\s+|\s*(?:\.\.\.|…)\s*/)
    .map((x) => normalizeQuote(x))
    .filter((x) => x.length >= 12);
  if (parts.length < 2) return null;
  for (const n of order.slice(0, 3)) {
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
    if (ranges.length !== parts.length) continue;
    const first = found(cited, n, ranges[0][0], ranges[0][1], true);
    const map = norm(n).map;
    first.parts = ranges.map(([a, b]) => [map[a] ?? 0, (map[Math.max(a, b - 1)] ?? 0) + 1]);
    return first;
  }
  return null;
}
