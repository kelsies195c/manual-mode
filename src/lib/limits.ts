// Limits on live building for a public demo (server only), so a shared model key can't be used up
// by one visitor or by a script. Every number comes from the environment, with safe defaults:
//
//   MM_BUILDS_PER_IP_HOUR  new apps one visitor (IP) may build in any hour          default 3
//   MM_BUILDS_PER_DAY      new apps the whole server builds per UTC day            default 60
//   MM_CALLS_PER_IP_HOUR   other model calls (Change it, the chatbot) per IP/hour  default 10
//   MM_CALLS_PER_DAY       other model calls per UTC day                           default 200
//   MM_MAX_PDF_MB          the biggest PDF the page accepts (only its text is sent) default 40
//   MM_MAX_PAGES           the most pages a build reads (a longer PDF: its first ones) default 60
//   MM_LIMITS              "on" or "off"; default: on in production (next start), off in development
//
// One retry after a build or change (the browser retries once when a reply can't be used) is free
// for five minutes. Counts live in this server's memory: a restart resets them, and a host that
// runs several instances keeps one count per instance.

import type { DocPayload } from "./llm";

export interface LimitConfig {
  enabled: boolean;
  buildsPerIpHour: number;
  buildsPerDay: number;
  callsPerIpHour: number;
  callsPerDay: number;
  maxPdfMb: number;
  maxPages: number;
}

const HOUR = 3_600_000;
const RETRY_MS = 5 * 60_000;
/** The largest request body any route reads (a 60-page document is well under 2 MB of text). */
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

function num(v: string | undefined, fallback: number): number {
  if (v == null || v.trim() === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function limitConfig(env: Record<string, string | undefined> = process.env): LimitConfig {
  const flag = env.MM_LIMITS?.trim().toLowerCase();
  return {
    enabled: flag ? flag !== "off" && flag !== "0" && flag !== "false" : env.NODE_ENV === "production",
    buildsPerIpHour: num(env.MM_BUILDS_PER_IP_HOUR, 3),
    buildsPerDay: num(env.MM_BUILDS_PER_DAY, 60),
    callsPerIpHour: num(env.MM_CALLS_PER_IP_HOUR, 10),
    callsPerDay: num(env.MM_CALLS_PER_DAY, 200),
    maxPdfMb: Math.max(1, num(env.MM_MAX_PDF_MB, 40)),
    maxPages: Math.max(1, num(env.MM_MAX_PAGES, 60)),
  };
}

/** A new app ("build"), or any other model call ("call": Change it, the chatbot). */
export type Kind = "build" | "call";

/** What is left of the live builds, for the page to show. */
export interface Left {
  /** builds the whole server has left today */
  day: number;
  dayCap: number;
  /** builds this visitor has left in the current hour */
  you: number;
  youCap: number;
  /** when the day's count starts again (ms, next UTC midnight) */
  dayResetsAt: number;
  /** when this visitor's oldest build in the hour stops counting (ms), if they have used any */
  youResetsAt: number | null;
}

export type Verdict = { ok: true; free?: boolean; left: Left } | { ok: false; scope: "ip" | "day"; retryAfterS: number; left: Left };

interface Visitor {
  build: number[];
  call: number[];
  /** one free retry until this time */
  retryUntil: number;
}

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const nextMidnight = (t: number) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

export class Limiter {
  private visitors = new Map<string, Visitor>();
  private day = { key: "", build: 0, call: 0 };

  constructor(
    private cfg: LimitConfig,
    private now: () => number = Date.now,
  ) {}

  private visitor(ip: string, t: number): Visitor {
    let v = this.visitors.get(ip);
    if (!v) {
      // keep memory bounded: drop visitors with nothing left in the window
      if (this.visitors.size > 5000)
        for (const [k, x] of this.visitors) if (!x.build.some((s) => t - s < HOUR) && !x.call.some((s) => t - s < HOUR) && x.retryUntil < t) this.visitors.delete(k);
      v = { build: [], call: [], retryUntil: 0 };
      this.visitors.set(ip, v);
    }
    v.build = v.build.filter((s) => t - s < HOUR);
    v.call = v.call.filter((s) => t - s < HOUR);
    return v;
  }

  private rollDay(t: number) {
    const key = utcDay(t);
    if (this.day.key !== key) this.day = { key, build: 0, call: 0 };
  }

  /** What is left for this visitor, without taking anything. */
  left(ip: string): Left {
    const t = this.now();
    this.rollDay(t);
    const v = this.visitor(ip, t);
    return {
      day: Math.max(0, this.cfg.buildsPerDay - this.day.build),
      dayCap: this.cfg.buildsPerDay,
      you: Math.max(0, this.cfg.buildsPerIpHour - v.build.length),
      youCap: this.cfg.buildsPerIpHour,
      dayResetsAt: nextMidnight(t),
      youResetsAt: v.build.length ? v.build[0] + HOUR : null,
    };
  }

  /** Take one build or call for this visitor, or say which limit stops it. */
  take(kind: Kind, ip: string, opts: { retry?: boolean } = {}): Verdict {
    const t = this.now();
    this.rollDay(t);
    const v = this.visitor(ip, t);
    if (opts.retry && v.retryUntil >= t) {
      v.retryUntil = 0;
      return { ok: true, free: true, left: this.left(ip) };
    }
    const perIp = kind === "build" ? this.cfg.buildsPerIpHour : this.cfg.callsPerIpHour;
    const perDay = kind === "build" ? this.cfg.buildsPerDay : this.cfg.callsPerDay;
    if (this.day[kind] >= perDay) return { ok: false, scope: "day", retryAfterS: Math.ceil((nextMidnight(t) - t) / 1000), left: this.left(ip) };
    const used = v[kind];
    if (used.length >= perIp) return { ok: false, scope: "ip", retryAfterS: perIp ? Math.ceil((used[0] + HOUR - t) / 1000) : 3600, left: this.left(ip) };
    used.push(t);
    this.day[kind]++;
    v.retryUntil = t + RETRY_MS;
    return { ok: true, left: this.left(ip) };
  }
}

// One limiter per server process (kept on globalThis so development reloads don't reset it).
const g = globalThis as { __mmLimiter?: { limiter: Limiter; cfg: LimitConfig } };
export function serverLimits(): { limiter: Limiter; cfg: LimitConfig } {
  if (!g.__mmLimiter) {
    const cfg = limitConfig();
    g.__mmLimiter = { limiter: new Limiter(cfg), cfg };
  }
  return g.__mmLimiter;
}

/** The visitor's address: the CDN's viewer address, else the first X-Forwarded-For hop, else X-Real-IP. */
export function clientIp(req: Request): string {
  const h = req.headers;
  const viewer = h.get("cloudfront-viewer-address");
  if (viewer) return viewer.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (fwd) return fwd;
  return h.get("x-real-ip")?.trim() || "local";
}

/** A request body too big to read (checked from its Content-Length before parsing). */
export function bodyTooBig(req: Request): boolean {
  const n = Number(req.headers.get("content-length") ?? 0);
  return Number.isFinite(n) && n > MAX_BODY_BYTES;
}

/** Is the document too long to build from here? The message says what to do instead. */
export function docTooBig(doc: DocPayload, cfg: LimitConfig): string | null {
  if (!cfg.enabled) return null;
  if (doc.pages.length > cfg.maxPages)
    return `This PDF has ${doc.pages.length} pages; live building here takes up to ${cfg.maxPages}. Try the chapter you need, or open a ready-made app.`;
  return null;
}

const inWords = (s: number) => {
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(m / 60);
  return `${h} hour${h === 1 ? "" : "s"}`;
};

/** The message a refused request shows (the ready-made apps always still open). */
export function limitMessage(kind: Kind, v: Extract<Verdict, { ok: false }>): string {
  const what = kind === "build" ? "live builds" : "model answers (Change it and the chatbot)";
  if (v.scope === "day")
    return `Today’s ${what} for this demo are used up; they start again at midnight UTC, in ${inWords(v.retryAfterS)}. The ready-made apps still open and work.`;
  return `You’ve used this hour’s ${what} on this demo. Try again in ${inWords(v.retryAfterS)}; the ready-made apps still open and work.`;
}

/** The 429 answer for a refused request. */
export function limitResponse(kind: Kind, v: Extract<Verdict, { ok: false }>): Response {
  return Response.json(
    { error: limitMessage(kind, v), limit: { kind, scope: v.scope, retryAfterS: v.retryAfterS, left: v.left } },
    { status: 429, headers: { "Retry-After": String(v.retryAfterS) } },
  );
}
