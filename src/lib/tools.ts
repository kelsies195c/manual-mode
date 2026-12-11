"use client";
// Query tools that run in the browser over the extracted pages: search_doc and get_page.

import type { DocData } from "./pdf";

const STOP = new Set("a an and are as at be by can do does for from how i if in is it of on or the to what when where which with you your".split(" "));

const terms = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** Best passages for a query: pages scored by term frequency (rarer terms weigh more), one snippet per page. */
export function searchDoc(doc: DocData, query: string, limit = 8): { page: number; snippet: string; score: number }[] {
  const q = terms(query);
  if (!q.length) return [];
  const df = new Map<string, number>();
  const pageTerms = doc.pages.map((p) => terms(p.text));
  for (const t of q) df.set(t, pageTerms.filter((pt) => pt.includes(t)).length);
  const scored = doc.pages.map((p, i) => {
    const pt = pageTerms[i];
    let score = 0;
    for (const t of q) {
      const tf = pt.filter((w) => w === t || (t.length > 3 && w.startsWith(t))).length;
      if (tf) score += (1 + Math.log(tf)) * Math.log(1 + doc.pages.length / (df.get(t) || 1));
    }
    // The whole phrase on the page counts most.
    if (q.length > 1 && p.text.toLowerCase().replace(/\s+/g, " ").includes(query.toLowerCase().trim().replace(/\s+/g, " "))) score *= 3;
    return { p, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ p, score }) => ({ page: p.n, snippet: snippet(p.text, q, query), score: Math.round(score * 100) / 100 }));
}

/** A verbatim sentence window around the first hit (so its PageChip verifies). */
function snippet(text: string, q: string[], phrase: string): string {
  const lower = text.toLowerCase();
  let at = lower.indexOf(phrase.toLowerCase().trim());
  for (const t of q) {
    const i = lower.indexOf(t);
    if (i >= 0 && (at < 0 || i < at) && lower.indexOf(phrase.toLowerCase().trim()) < 0) at = i;
  }
  if (at < 0) return text.slice(0, 180).trim();
  const start = Math.max(0, lower.lastIndexOf(".", at) + 1, at - 120);
  const endDot = text.indexOf(".", at);
  const end = Math.min(text.length, endDot >= 0 ? Math.min(endDot + 1, at + 200) : at + 200);
  // page furniture before the passage (sidebar chapter numbers "06 07 08 10-1") is left out
  return text.slice(start, end).replace(/\s+/g, " ").trim().replace(/^(?:\d{1,3}(?:-\d{1,3})?\s+){2,}/, "");
}

export function makeToolProvider(doc: DocData | null) {
  return {
    search_doc: async (args: Record<string, unknown>) => ({
      results: doc ? searchDoc(doc, typeof args.query === "string" ? args.query : "") : [],
    }),
    get_page: async (args: Record<string, unknown>) => {
      const n = Number(args.n);
      const p = doc?.pages.find((pg) => pg.n === n);
      return p ? { n: p.n, text: p.scanned ? "" : p.text } : { n, text: "" };
    },
  };
}
