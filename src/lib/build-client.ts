"use client";
// One app build (or edit) from the browser: stream the reply, show finished statements as they
// arrive, check the finished program with the OpenUI parser, and retry once with what was wrong.

import { createParser, mergeStatements } from "@openuidev/react-lang";
import { library } from "./library";
import type { DocData } from "./pdf";
import { fieldsForModel } from "./form-fields";
import { adoptSections, completeStatements, extractProgram, STREAM_ERROR } from "./program-text";

/** A reply worth one more model call. `partial` is the program it carried, when it can still show something. */
export class RetryableError extends Error {
  partial?: { program: string; dropped: number; warnings: string[] };
}

/** The public demo's limits refused the request (too many builds, or a document too big). */
export class LimitError extends Error {
  constructor(
    message: string,
    public scope: "ip" | "day" | "size",
  ) {
    super(message);
  }
}

/** The error a refused or failed request carries: a LimitError for 413/429, else its message. */
async function requestError(res: Response): Promise<Error> {
  const j = (await res.json().catch(() => null)) as { error?: string; limit?: { scope?: "ip" | "day"; kind?: string } } | null;
  const message = j?.error ?? "Something went wrong.";
  if (res.status === 429) return new LimitError(message, j?.limit?.scope === "day" ? "day" : "ip");
  if (res.status === 413) return new LimitError(message, "size");
  return new Error(message);
}

/** What went wrong, in words for the reader (never the program's own names). */
export function friendlyWhy(why: string): string {
  if (/too long/i.test(why)) return "The model took too long to answer.";
  if (/stopped in the middle/i.test(why)) return "The model stopped in the middle of its answer.";
  if (/never defined|dropped|no root|no Sections|parse/i.test(why)) return "Part of the model’s answer was missing or couldn’t be read.";
  return why;
}

const parser = createParser(library.toJSONSchema(), "ManualApp");

export interface Check {
  ok: boolean;
  why: string | null;
  warnings: string[];
  statements: number;
  /** it has a root with at least one Section, so the parts that are there can be shown */
  usable: boolean;
  /** names used but never written: the parts that couldn't be built */
  missing: string[];
}

/** Is a finished program usable? Problems big enough to be worth one more model call are fatal. */
export function checkProgram(program: string): Check {
  const r = parser.parse(program);
  const warnings = [...r.meta.errors.map((e) => e.message), ...r.meta.unresolved.map((u) => `"${u}" is referenced but never defined`)];
  const sections = (r.root?.props as { sections?: unknown[] } | undefined)?.sections?.filter(Boolean) ?? [];
  let why: string | null = null;
  if (!r.root) why = "there was no root = ManualApp(...) statement, or it did not parse";
  else if (!sections.length) why = "ManualApp has no Sections that could be shown";
  else if (r.meta.unresolved.length >= 3) why = `these names are used but never defined: ${r.meta.unresolved.slice(0, 8).join(", ")}`;
  else if (r.meta.errors.length >= 3) why = `components were dropped: ${r.meta.errors.slice(0, 4).map((e) => e.message).join(" | ")}`;
  return { ok: !why, why, warnings, statements: r.meta.statementCount, usable: !!r.root && sections.length > 0, missing: r.meta.unresolved };
}

export function docPayload(doc: DocData) {
  const fields = doc.fields?.length ? fieldsForModel(doc.fields) : undefined;
  // only the pages the app is built from (one language of a multilingual manual, the demo's page limit)
  const keep = doc.buildPages ? new Set(doc.buildPages) : null;
  const pages = keep ? doc.pages.filter((p) => keep.has(p.n)) : doc.pages;
  return { name: doc.name, pages: pages.map((p) => ({ n: p.n, text: p.text, scanned: p.scanned })), fields: keep && fields ? fields.filter((f) => keep.has(f.page)) : fields };
}

/**
 * What the server is doing after the model's first reply, so the last part of a build isn't a silent
 * wait. The route may send `#manual-mode-phase <step> [n]` lines between statements:
 *   checking        comparing the app with the document (coverage of codes, rows, variants)
 *   adding <gaps>   one follow-up call is writing what the first pass missed (n gaps)
 *   finishing       last checks on the finished app (tabs, tools, lists)
 * Without them, the follow-up is still seen: its new statements are named x1_..., x2_...
 */
export interface BuildPhase {
  step: "checking" | "adding" | "finishing";
  /** adding: how many gaps the follow-up was asked to fill (when the server says) */
  gaps?: number;
  /** adding: statements the follow-up has written so far */
  added?: number;
}
const PHASE_LINE = /^#manual-mode-phase[ \t]+(checking|adding|finishing)(?:[ \t]+(\d+))?[ \t]*$/gm;
/** The model's plan, one tab per line, as the server forwards it: `#manual-mode-plan <Tab>: <Tool> (...), <Tool> (...)`. */
const PLAN_LINE = /^#manual-mode-plan[ \t]+(.*)$/gm;
/** The reply without the server's phase and plan lines (they are never part of the program). */
export const withoutPhases = (raw: string) => raw.replace(PHASE_LINE, "").replace(PLAN_LINE, "");

/** One planned tab: its title and the tools the model means to put in it. */
export interface PlannedTab {
  title: string;
  tools: string[];
}

/** The plan lines of a reply so far, as tabs ("Fill it in: Interview (p1 ...), Deadline (p2 ...)"). */
export function planOf(raw: string): PlannedTab[] {
  const out: PlannedTab[] = [];
  for (const m of raw.matchAll(PLAN_LINE)) {
    const line = m[1].trim();
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const title = line.slice(0, colon).trim().replace(/^#+\s*/, "");
    // the tools are the capitalised names at the start of each comma-separated entry, outside brackets
    const tools = [...line.slice(colon + 1).replace(/\([^()]*\)/g, "").matchAll(/(?:^|,)\s*([A-Z][A-Za-z]+)/g)].map((t) => t[1]);
    if (title && title.length <= 60) out.push({ title, tools });
  }
  return out;
}
const FOLLOW_UP_NAME = /^\s*x\d+_\w*\s*=/gm;

export interface BuildOptions {
  doc: DocData;
  /** the app being changed; the reply is a patch merged into it */
  base?: string | null;
  request?: string;
  signal?: AbortSignal;
  /** finished statements so far (merged into base for edits) */
  onPartial?: (program: string) => void;
  onFirstToken?: (ms: number) => void;
  onRetry?: (why: string) => void;
  /** what the server is doing after the first reply (new apps only) */
  onPhase?: (phase: BuildPhase) => void;
  /** the model's plan for a new app (its tabs and tools), as each line arrives */
  onPlan?: (plan: PlannedTab[]) => void;
}

export interface BuildResult {
  program: string;
  retried: boolean;
  warnings: string[];
  ms: number;
  /** parts that couldn't be built (the rest of the app is kept) */
  dropped?: number;
}

export async function buildApp(o: BuildOptions): Promise<BuildResult> {
  const base = o.base ?? "";
  const t0 = performance.now();
  const attempt = async (retry?: string): Promise<{ program: string; warnings: string[] }> => {
    const replay = !base && !retry ? replayStream(o.doc.name) : null;
    const res = replay
      ? new Response(replay)
      : await fetch("/api/build", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ doc: docPayload(o.doc), current: base || undefined, request: o.request || undefined, retry, test: testMode() }),
          signal: o.signal,
        });
    if (!res.ok || !res.body) throw await requestError(res);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let raw = "";
    let frame = 0;
    let first = false;
    let told = "";
    let planned = 0;
    const flush = () => {
      frame = 0;
      if (!base && o.onPlan) {
        const plan = planOf(raw);
        if (plan.length !== planned) {
          planned = plan.length;
          o.onPlan(plan);
        }
      }
      const done = completeStatements(extractProgram(withoutPhases(raw)));
      o.onPartial?.(base ? (done ? mergeStatements(base, done) : base) : done);
      if (base || !o.onPhase) return;
      // The latest phase line, and how many statements the follow-up has written since.
      let said: RegExpExecArray | null = null;
      for (const m of raw.matchAll(PHASE_LINE)) said = m;
      const added = (done.match(FOLLOW_UP_NAME) ?? []).length;
      const step = said?.[1] as BuildPhase["step"] | undefined;
      const phase: BuildPhase | null = step ? { step, gaps: step === "adding" && said?.[2] ? Number(said[2]) : undefined, added: step === "adding" ? added : undefined } : added ? { step: "adding", added } : null;
      const key = phase ? JSON.stringify(phase) : "";
      if (phase && key !== told) {
        told = key;
        o.onPhase(phase);
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (!first && raw.trim()) {
        first = true;
        o.onFirstToken?.(performance.now() - t0);
      }
      if (raw.includes(STREAM_ERROR)) break;
      if (!frame && o.onPartial) frame = requestAnimationFrame(flush);
    }
    if (frame) cancelAnimationFrame(frame);
    if (raw.includes(STREAM_ERROR))
      throw new RetryableError(raw.includes(`${STREAM_ERROR}timeout`) ? "the model took too long to answer" : "the model stopped in the middle of its reply");
    const patch = extractProgram(withoutPhases(raw));
    const program = adoptSections(base ? mergeStatements(base, patch) : patch);
    if (base && !patch.trim()) return { program: base, warnings: ["the edit changed nothing"] };
    const check = checkProgram(program);
    if (!check.ok) {
      const err = new RetryableError(check.why ?? "the app did not parse");
      if (check.usable) err.partial = { program, dropped: Math.max(1, check.missing.length), warnings: check.warnings };
      throw err;
    }
    return { program, warnings: check.warnings };
  };
  try {
    const r = await attempt();
    return { ...r, retried: false, ms: performance.now() - t0 };
  } catch (err) {
    if (o.signal?.aborted || !(err instanceof RetryableError)) throw err;
    console.info(`[manual-mode] retrying once: ${err.message}`);
    o.onRetry?.(err.message);
    try {
      const r = await attempt(err.message);
      return { ...r, retried: true, ms: performance.now() - t0 };
    } catch (err2) {
      if (o.signal?.aborted) throw err2;
      // Keep what can be shown: the better of the two answers, with the parts that are there.
      const parts = [err2 instanceof RetryableError ? err2.partial : undefined, err.partial].filter((p): p is NonNullable<RetryableError["partial"]> => !!p);
      const best = parts.sort((a, b) => a.dropped - b.dropped)[0];
      // An edit that comes back incomplete is not applied: the app stays as it was.
      if (!best || base) throw err2;
      return { program: best.program, warnings: best.warnings, retried: true, ms: performance.now() - t0, dropped: best.dropped };
    }
  }
}

export async function askChat(doc: DocData, question: string, onText: (t: string) => void, signal?: AbortSignal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ doc: docPayload(doc), question }),
    signal,
  });
  if (!res.ok || !res.body) throw await requestError(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    onText(text);
  }
  return text;
}

/**
 * Development aid for screenshots and UI work without model calls: localStorage "mm-replay:<pdf
 * name>" holds a recorded program, streamed back at about the model's pace. Never in production.
 */
function replayStream(docName: string): ReadableStream<Uint8Array> | null {
  let text: string | null = null;
  try {
    text = process.env.NODE_ENV !== "production" ? localStorage.getItem(`mm-replay:${docName}`) : null;
  } catch {
    text = null;
  }
  if (!text) return null;
  const program = text;
  const speed = Number(localStorage.getItem("mm-replay-cps") ?? "900");
  const enc = new TextEncoder();
  let at = 0;
  console.info(`[manual-mode] replaying a recorded program for ${docName} (no model call)`);
  return new ReadableStream({
    async pull(controller) {
      if (at >= program.length) return controller.close();
      await new Promise((r) => setTimeout(r, 50));
      const n = Math.max(1, Math.round(speed / 20));
      controller.enqueue(enc.encode(program.slice(at, at + n)));
      at += n;
    },
  });
}

/** Development aid: localStorage "mm-test" = "broken" makes the server send a broken first reply. */
function testMode(): string | undefined {
  try {
    return process.env.NODE_ENV !== "production" ? (localStorage.getItem("mm-test") ?? undefined) : undefined;
  } catch {
    return undefined;
  }
}
