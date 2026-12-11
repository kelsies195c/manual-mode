// The document as the model reads it: [[pN]] before each page. Short documents go in whole.
// Long ones are excerpted so every page still gets a look, and the excerpt is made to waste as little
// as possible: layout noise is dropped, short pages give their unused share to long ones, and each
// page is cut at a sentence end, so the model never sees (and quotes) a half sentence.

import type { DocPayload } from "@/lib/llm";

/** Lines that are only a page or sidebar number ("07", "14", "3 / 16") carry nothing quotable. */
const NOISE_LINE = /^\s*\d{1,3}(\s*\/\s*\d{1,3})?\s*$/;

function clean(text: string): string {
  return text
    .split("\n")
    .filter((l) => !NOISE_LINE.test(l))
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Per-page budgets that add up to `limit`: pages shorter than an equal share keep their length. */
function budgets(lengths: number[], limit: number): number[] {
  const out = new Array<number>(lengths.length).fill(0);
  const order = lengths.map((len, i) => ({ len, i })).sort((a, b) => a.len - b.len);
  let left = limit;
  order.forEach(({ len, i }, k) => {
    const share = Math.floor(left / (order.length - k));
    out[i] = Math.min(len, Math.max(300, share));
    left -= out[i];
  });
  return out;
}

/** Cut at the last sentence end or line break before `max` (or at a word if none is close). */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const ends = [...head.matchAll(/[.!?:;](?=\s)|\n/g)].map((m) => (m.index ?? 0) + 1);
  const at = ends.length ? ends[ends.length - 1] : -1;
  if (at >= max * 0.6) return head.slice(0, at).trimEnd();
  return head.slice(0, Math.max(head.lastIndexOf(" "), Math.floor(max * 0.6))).trimEnd();
}

export function modelText(doc: DocPayload, limit: number): { text: string; excerpt: boolean } {
  const total = doc.pages.reduce((s, p) => s + p.text.length, 0);
  const excerpt = total > limit;
  const texts = doc.pages.map((p) => (p.scanned || !p.text.trim() ? "" : excerpt ? clean(p.text) : p.text));
  const max = excerpt ? budgets(texts.map((t) => t.length), limit) : texts.map((t) => t.length);
  const text = doc.pages
    .map((p, i) => {
      if (!texts[i]) return `[[p${p.n}]]\n(no readable text on this page: scanned or image only)`;
      const shown = cut(texts[i], max[i]);
      return `[[p${p.n}]]\n${shown.length < texts[i].length ? `${shown} …(page continues)` : shown}`;
    })
    .join("\n\n");
  return { text, excerpt };
}
