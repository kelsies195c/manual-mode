// "What changed": when a dropped PDF is another version of a document already on the desk (the
// W-4 for next year, a contract's new revision), compare the two texts line by line and say what
// changed in the document's own words: amounts and dates that moved, lines that are new, lines that
// went. Pure (no DOM), so scripts and tests use it too.

export interface VersionPage {
  n: number;
  text: string;
}

export interface LineChange {
  kind: "changed" | "added" | "removed";
  /** the new version's line (added, changed) or the old one's (removed) */
  text: string;
  /** changed: the old version's line */
  from?: string;
  /** the page in the version the line is from */
  page: number;
  /** changed: the numbers, dates and years that differ, old → new */
  numbers?: [string, string][];
}

export interface VersionDiff {
  identical: boolean;
  /** how much of the two texts' wording is shared, 0-1 */
  similarity: number;
  changed: number;
  added: number;
  removed: number;
  /** the changes worth showing first: moved numbers, then new lines, then removed ones */
  top: LineChange[];
}

/** A version note kept with a saved app: which saved app it follows and what changed. */
export interface VersionNote {
  prevId: string;
  prevTitle: string;
  prevName: string;
  diff: VersionDiff;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9$%'.,/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const words = (s: string) => norm(s).split(" ").filter((w) => /[a-z]{3,}/.test(w));
const NUM = /\$?\d(?:[\d,]*\d)?(?:\.\d+)?%?/g;
const num = (x: string) => x.replace(/,(?=\d{3})/g, "");

/** The lines of a document: its text lines, long ones cut at sentence ends; very short lines left out. */
function linesOf(pages: VersionPage[]): { text: string; key: string; page: number }[] {
  const out: { text: string; key: string; page: number }[] = [];
  for (const p of pages)
    for (const raw of p.text.split(/\n+/))
      for (const part of raw.length > 220 ? raw.split(/(?<=[.;:])\s+(?=[A-Z(])/) : [raw]) {
        const text = part.replace(/\s+/g, " ").trim();
        if (words(text).length < 3) continue;
        out.push({ text, key: norm(text), page: p.n });
      }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / (a.size + b.size - n);
}

/** How alike two documents' wording is (shared words over all words), 0-1. */
export function similarity(a: VersionPage[], b: VersionPage[]): number {
  return jaccard(new Set(a.flatMap((p) => words(p.text))), new Set(b.flatMap((p) => words(p.text))));
}

/** Two documents with this much wording in common are versions of one document. */
export const SAME_DOCUMENT = 0.55;

export function diffVersions(oldPages: VersionPage[], newPages: VersionPage[], show = 8): VersionDiff {
  const a = linesOf(oldPages);
  const b = linesOf(newPages);
  const inA = new Set(a.map((l) => l.key));
  const inB = new Set(b.map((l) => l.key));
  const addedAll = b.filter((l) => !inA.has(l.key));
  const removedAll = a.filter((l) => !inB.has(l.key));
  // A new line that is an old line with other numbers is a change of that line ("$16,100" → "$16,600");
  // then a long line that is mostly an old line (a word or two changed). Pairs keep the documents' order.
  const used = new Set<number>();
  const pairOf = new Map<number, number>();
  const shape = (t: string) => norm(t).replace(NUM, "#").replace(/[^a-z#$%]+/g, " ").trim();
  const shapes = removedAll.map((l) => shape(l.text));
  // among old lines of the same shape, the one whose numbers are closest (two "head of household" amounts)
  const distance = (x: string, y: string) => {
    const a = (x.match(NUM) ?? []).map((t) => Number(num(t).replace(/[$%]/g, "")) || 1);
    const b = (y.match(NUM) ?? []).map((t) => Number(num(t).replace(/[$%]/g, "")) || 1);
    return a.reduce((d, v, i) => d + Math.abs(Math.log(v / (b[i] ?? v))), 0);
  };
  const candidates: [number, number, number][] = [];
  addedAll.forEach((l, j) => {
    const k = shape(l.text);
    shapes.forEach((x, i) => x === k && candidates.push([j, i, distance(removedAll[i].text, l.text)]));
  });
  for (const [j, i] of candidates.sort((x, y) => x[2] - y[2]))
    if (!used.has(i) && !pairOf.has(j)) {
      used.add(i);
      pairOf.set(j, i);
    }
  const ws = removedAll.map((l) => new Set(words(l.text)));
  addedAll.forEach((l, j) => {
    if (pairOf.has(j)) return;
    const mine = new Set(words(l.text));
    if (mine.size < 6) return;
    let best = -1;
    let score = 0;
    ws.forEach((w, i) => {
      if (used.has(i) || w.size < 6) return;
      const sc = jaccard(mine, w);
      if (sc > score) {
        score = sc;
        best = i;
      }
    });
    if (best >= 0 && score >= 0.6) {
      used.add(best);
      pairOf.set(j, best);
    }
  });
  const changed: LineChange[] = [];
  const added: LineChange[] = [];
  addedAll.forEach((l, j) => {
    const i = pairOf.get(j);
    if (i == null) return void added.push({ kind: "added", text: l.text, page: l.page });
    const from = removedAll[i];
    // only punctuation or spacing moved: not a change worth showing
    if (norm(from.text).replace(/[^a-z0-9$%]/g, "") === norm(l.text).replace(/[^a-z0-9$%]/g, "")) return;
    // amounts are compared with amounts, percentages with percentages, other numbers with other numbers
    const kind = (t: string) => (t.startsWith("$") ? "$" : t.endsWith("%") ? "%" : "n");
    const numbers: [string, string][] = [];
    for (const k of ["$", "%", "n"]) {
      const na = (from.text.match(NUM) ?? []).filter((t) => kind(t) === k);
      const nb = (l.text.match(NUM) ?? []).filter((t) => kind(t) === k);
      if (na.length !== nb.length) continue;
      na.forEach((t, x) => num(t) !== num(nb[x]) && numbers.push([t, nb[x]]));
    }
    changed.push({ kind: "changed", text: l.text, from: from.text, page: l.page, numbers });
  });
  const removed: LineChange[] = removedAll.filter((_, i) => !used.has(i)).map((l) => ({ kind: "removed", text: l.text, page: l.page }));
  // amounts first, then other numbers and years; a line where only page numbers moved comes last
  const weight = (c: LineChange) => {
    const ns = c.numbers ?? [];
    if (!ns.length) return 0;
    if (ns.some(([x, y]) => x.startsWith("$") || y.startsWith("$") || x.endsWith("%"))) return 4;
    const pageRef = /\bpages?\b/i.test(c.text) && ns.every(([x, y]) => Number(x) <= 40 && Number(y) <= 40);
    if (pageRef) return 0.5;
    if (ns.every(([x, y]) => /^(19|20)\d\d$/.test(x) && /^(19|20)\d\d$/.test(y))) return 1;
    if (ns.some(([x, y]) => Number(num(x)) >= 100 && !/^(19|20)\d\d$/.test(x) && !/^(19|20)\d\d$/.test(y))) return 3;
    return 2;
  };
  const ranked = [...changed].sort((x, y) => weight(y) - weight(x));
  const top = [...ranked.filter((c) => weight(c) >= 2), ...added.slice(0, 3), ...ranked.filter((c) => weight(c) < 2), ...added.slice(3), ...removed].slice(0, show);
  return {
    identical: !addedAll.length && !removedAll.length,
    similarity: Math.round(similarity(oldPages, newPages) * 100) / 100,
    changed: changed.length,
    added: added.length,
    removed: removed.length,
    top,
  };
}

/** The saved document a dropped one is another version of (or the same one), if any: the most alike above the bar. */
export function findPrevious<T extends { id: string; doc: { pages: VersionPage[] } }>(pages: VersionPage[], saved: T[]): { app: T; similarity: number } | null {
  let best: { app: T; similarity: number } | null = null;
  for (const app of saved) {
    const s = similarity(app.doc.pages, pages);
    if (s >= SAME_DOCUMENT && (!best || s > best.similarity)) best = { app, similarity: s };
  }
  return best;
}
