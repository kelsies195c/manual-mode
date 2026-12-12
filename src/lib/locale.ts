// What a document's own words say about where it is from (a UK court form, a US tax form), so dates
// are typed and shown the way the form's readers write them, and what the document calls itself.

export type DocLocale = "en-GB" | "en-US";

const GB = /£|\bpostcode\b|\bHMCTS\b|\bGOV\.UK\b|\bcolour|\borganis|\bauthoris|\bCrown copyright\b|\bNational Insurance\b|\bcounty court\b|\bHM Revenue\b|\bcheque\b|\bpenalty charge notice\b/gi;
const US = /\$\s?\d|\bZIP\b|\bIRS\b|\bSocial Security\b|\bState of\b|\bcolor\b|\bauthoriz|\borganiz|\bcheck\b(?= (?:payable|or money))/gi;

/** The document's locale when its words make it clear (one side clearly ahead), else null. */
export function docLocale(pages: { text: string }[] | undefined | null): DocLocale | null {
  if (!pages?.length) return null;
  const all = pages.map((p) => p.text).join("\n");
  const gb = all.match(GB)?.length ?? 0;
  const us = all.match(US)?.length ?? 0;
  if (gb >= 2 && gb >= us * 2) return "en-GB";
  if (us >= 2 && us >= gb * 2) return "en-US";
  return null;
}

/** Day, month and year boxes in the order the locale writes them (UK and unknown: day first). */
export const dateOrder = (l: DocLocale | null): ("d" | "m" | "y")[] => (l === "en-US" ? ["m", "d", "y"] : ["d", "m", "y"]);

/** "2026-11-20" -> "Friday 20 November 2026" (UK) / "Friday, November 20, 2026" (US). "" when not a date. */
export function dateInWords(iso: string, l: DocLocale | null): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) return "";
  const o: Intl.DateTimeFormatOptions = { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" };
  return l === "en-US" ? d.toLocaleDateString("en-US", o) : d.toLocaleDateString("en-GB", o).replace(",", "");
}

/** "2026-11-20" -> "20/11/2026" (UK) or "11/20/2026" (US) */
export function dateNumeric(iso: string, l: DocLocale | null): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return l === "en-US" ? `${m[2]}/${m[3]}/${m[1]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * What the document calls itself, short enough for "Your …, filled in": the PDF's title, else the
 * first line of its first page, else its file name. A form number leads ("TE13 - Witness statement –
 * unpaid penalty charge" -> "TE13 witness statement"; "2026 Form W-4" -> "Form W-4").
 */
export function docTitle(meta: string | undefined | null, firstPage: string | undefined | null, file: string): string {
  const clean = (t: string) =>
    t
      .replace(/^Microsoft (?:Word|Excel) - /i, "")
      .replace(/\.(docx?|pdf|indd)$/i, "")
      .replace(/^\(?(?:19|20)\d{2}\)?\s+/, "")
      .replace(/\s+v?\d+(?:\.\d+)+$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  const fileLike = (t: string) => !t || /^[\w.-]+$/.test(t) && /[-_]/.test(t) && !/\s/.test(t);
  const code = /^(?:form\s+)?[A-Z]{1,5}-?\d{1,4}[A-Z]?$/i;
  // the first heading: skip a copyright or page line; a form number on its own line goes with the next
  const heads = (firstPage ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && /[a-z0-9]/i.test(l) && !/©|copyright|^page\s+\d/i.test(l))
    .slice(0, 2);
  const firstLine = heads[0] && code.test(heads[0]) && heads[1] ? `${heads[0]} - ${heads[1]}` : (heads.find((l) => l.length >= 4) ?? "");
  const t = [clean(meta ?? ""), clean(firstLine)].find((x) => !fileLike(x) && x.length <= 90) ?? "";
  if (!t) return file.replace(/\.pdf$/i, "") || "document";
  const parts = t.split(/\s+[-–—:]\s+|:\s+|\s*,\s+/).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1 && code.test(parts[0])) {
    const what = parts[1].replace(/^(?:a|an|the)\s+/i, "");
    const name = `${parts[0].replace(/^form\s+/i, "")} ${what[0].toLowerCase()}${what.slice(1)}`;
    if (name.length <= 48) return name;
  }
  if (parts[0].length <= 48) return parts[0];
  return t.length <= 48 ? t : `${t.slice(0, 46).replace(/\s+\S*$/, "")}…`;
}
