// Dates for the Deadline component and the desk. "Within 21 days of the notice": the due date is a
// start date plus the document's number of days. "By the date shown on the order": there are no days
// to add, the date the person enters IS the due date. Either date is an answer the person gave (a
// date field of a form in the same app, named by `from`) or a date they set on the deadline itself.
// Nothing is guessed: with no date there is no due date, only "Set the date". Plus a calendar file
// (.ics) for it.

/** Read a value the Renderer stored ({ value, componentType } or the bare value), JSON text parsed. */
export function readStored<T>(state: Record<string, unknown> | undefined, key: string): T | undefined {
  const raw = state?.[key];
  const v = raw && typeof raw === "object" && "value" in (raw as object) ? (raw as { value: unknown }).value : raw;
  if (v == null || v === "") return undefined;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return v as unknown as T;
    }
  }
  return v as T;
}

/** Stored state of one part, by its statement id first, then by its title key. */
export function readPart<T>(state: Record<string, unknown> | undefined, keys: string[]): T | undefined {
  for (const k of keys) {
    const v = readStored<T>(state, k);
    if (v !== undefined) return v;
  }
  return undefined;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isIsoDate = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The start date a deadline reads: the answer named `from` in any form or interview of the app
 * (by name; else a date answer whose name contains its words). "" when there is none yet.
 */
export function answerDate(state: Record<string, unknown> | undefined, from: string): string {
  const want = norm(from);
  if (!want || !state) return "";
  const pools: Record<string, string>[] = [];
  for (const k of Object.keys(state)) {
    if (!/^(form|interview)[#:]/.test(k)) continue;
    const v = readStored<{ values?: Record<string, string> }>(state, k);
    if (v && typeof v === "object" && v.values && typeof v.values === "object") pools.push(v.values);
  }
  for (const vals of pools) for (const [name, v] of Object.entries(vals)) if (norm(name) === want && isIsoDate(v)) return v;
  for (const vals of pools) for (const [name, v] of Object.entries(vals)) if (isIsoDate(v) && (norm(name).includes(want) || want.includes(norm(name)))) return v;
  return "";
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.round(days));
  return d.toISOString().slice(0, 10);
}

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Whole days from today to the date (negative: past). */
export const daysUntil = (iso: string, today = todayIso()) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/** "Sat 3 Jan 2027" (or "3 Jan 2027") */
export function fmtDate(iso: string, opts: { weekday?: boolean } = {}): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
  const date = `${d.getUTCDate()} ${part({ month: "short" })} ${d.getUTCFullYear()}`;
  return opts.weekday === false ? date : `${part({ weekday: "short" })} ${date}`;
}

/** "in 22 days", "tomorrow", "today", "2 days ago" */
export function relDays(n: number): string {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

export interface DeadlineInfo {
  /** the date it counts from, "" when unknown */
  start: string;
  /** where the start came from */
  startFrom: "answer" | "set" | null;
  /** the due date, "" when unknown */
  due: string;
  /** set directly by the person on the row (a deadline with no number of days) */
  dueSet: boolean;
  /** a deadline with no number of days whose due date is a date the person entered in the form */
  dueFromAnswer: boolean;
}

export interface DeadlineState {
  start?: string;
  due?: string;
  done?: boolean;
}

/** Work a deadline out from its number of days, the start date answered elsewhere ("" if none) and what was set on it. */
export function deadlineInfo(daysProp: number | null | undefined, fromAnswer: string, own: DeadlineState | undefined): DeadlineInfo {
  const days = typeof daysProp === "number" && Number.isFinite(daysProp) && daysProp > 0 ? daysProp : null;
  const start = fromAnswer || (isIsoDate(own?.start) ? (own?.start as string) : "");
  if (days != null) return { start, startFrom: fromAnswer ? "answer" : start ? "set" : null, due: start ? addDays(start, days) : "", dueSet: false, dueFromAnswer: false };
  // "by the date shown on …": the date entered in the form is the due date itself, nothing added
  if (fromAnswer) return { start: "", startFrom: null, due: fromAnswer, dueSet: false, dueFromAnswer: true };
  const due = isIsoDate(own?.due) ? (own?.due as string) : "";
  return { start: "", startFrom: null, due, dueSet: !!due, dueFromAnswer: false };
}

// ── calendar file ──

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Lines over 75 octets are folded (RFC 5545), never inside a character. */
const fold = (line: string) => {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
};

export interface IcsEvent {
  title: string;
  due: string;
  description: string;
  /** stable per deadline, so importing the file again updates the event instead of adding a copy */
  uid: string;
}

/** One all-day event on the due date, with a reminder two days before. */
function vevent(o: IcsEvent, stamp: string): string[] {
  const day = o.due.replace(/-/g, "");
  const next = addDays(o.due, 1).replace(/-/g, "");
  return [
    "BEGIN:VEVENT",
    `UID:${o.uid}@manual-mode.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day}`,
    `DTEND;VALUE=DATE:${next}`,
    fold(`SUMMARY:${icsText(o.title)}`),
    fold(`DESCRIPTION:${icsText(o.description)}`),
    "TRANSP:TRANSPARENT",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-P2D",
    fold(`DESCRIPTION:${icsText(o.title)}`),
    "END:VALARM",
    "END:VEVENT",
  ];
}

/** A calendar file with one event per deadline (one deadline, or every deadline on the desk). */
export function icsCalendar(events: IcsEvent[], name?: string): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Manual Mode//Deadline//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...(name ? [fold(`X-WR-CALNAME:${icsText(name)}`)] : []),
    ...events.flatMap((e) => vevent(e, stamp)),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/** An all-day event on the due date, with a reminder two days before. */
export function icsFor(o: IcsEvent): string {
  return icsCalendar([o]);
}

/** Save a calendar file (made in the browser; nothing is sent). */
export function downloadIcs(name: string, ics: string) {
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "deadline"}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
