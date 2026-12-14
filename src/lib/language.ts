// Which pages to build from. Appliance manuals often print the same manual in English, French and
// Spanish one after another (72 or 160 pages); building from all of them wastes the model's reading and
// mixes languages into the app. So: find the language of each page by its common words, keep the
// English part (or the main language when there is no English), and cap what is left at the live
// demo's page limit. Pure (no DOM), so scripts read documents the same way.

const STOP: Record<string, string> = {
  en: "the and to of your is for with this you are be or not on if do it can that from when",
  fr: "le la les des et vous est pour une dans du pas que sur votre ne au avec ou il",
  es: "el los las y que en su para con no una por es se del lo al como",
  de: "der die das und ist nicht mit sie für den ein auf zu im dem bei oder wenn",
};
const SETS = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v.split(" "))])) as Record<string, Set<string>>;
export const LANGUAGE_NAME: Record<string, string> = { en: "English", fr: "French", es: "Spanish", de: "German" };

/** A page's language, when it has enough running text to tell (else null: a cover, a diagram, a table). */
export function pageLanguage(text: string): string | null {
  const words = text.toLowerCase().match(/[a-zàâçéèêëîïôûùüÿñæœáíóúäöß]+/g) ?? [];
  let best: string | null = null;
  let hits = 0;
  let second = 0;
  for (const [k, s] of Object.entries(SETS)) {
    const n = words.filter((w) => s.has(w)).length;
    if (n > hits) {
      second = hits;
      hits = n;
      best = k;
    } else if (n > second) second = n;
  }
  return hits >= 8 && hits >= second * 1.5 ? best : null;
}

export interface BuildPages {
  /** the page numbers to build from, in order */
  pages: number[];
  /** the language kept, when the document has several */
  language: string | null;
  /** pages left out because they are in another language */
  otherLanguage: number;
  /** pages left out by the page limit (after the language cut) */
  overLimit: number;
}

/**
 * The pages a build reads: the English part of a manual printed in several languages (the main language
 * when there is no English), then at most `maxPages` of them, from the start.
 */
export function pagesToBuild(pages: { n: number; text: string }[], maxPages: number): BuildPages {
  const langs = pages.map((p) => pageLanguage(p.text));
  const count = new Map<string, number>();
  for (const l of langs) if (l) count.set(l, (count.get(l) ?? 0) + 1);
  const big = [...count].filter(([, n]) => n >= 3);
  let keep = pages.map((p) => p.n);
  let language: string | null = null;
  let otherLanguage = 0;
  if (big.length >= 2) {
    language = count.has("en") && (count.get("en") ?? 0) >= 3 ? "en" : big.sort((a, b) => b[1] - a[1])[0][0];
    // the longest run of pages in that language (pages with no clear language inside the run stay in it),
    // plus the unclear pages just before it (a cover, a contents page)
    let best: [number, number] = [0, -1];
    let start = -1;
    let last = -1;
    langs.forEach((l, i) => {
      if (l === language) {
        if (start < 0) start = i;
        last = i;
        if (last - start > best[1] - best[0]) best = [start, last];
      } else if (l) start = -1;
    });
    let from = best[0];
    while (from > 0 && langs[from - 1] === null) from--;
    keep = pages.slice(from, best[1] + 1).map((p) => p.n);
    otherLanguage = pages.length - keep.length;
  }
  const overLimit = Math.max(0, keep.length - maxPages);
  return { pages: keep.slice(0, maxPages), language, otherLanguage, overLimit };
}
