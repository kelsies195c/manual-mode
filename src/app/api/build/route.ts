// Streams an OpenUI Lang app for a document, finished statement by finished statement (each tidied,
// see tidy.ts, and its quote repaired when it verifies nothing, see quotes.ts). A new app starts with
// the model's short plan in # comment lines (which tools the document's cues call for, with the rows
// each table has); the plan steers the rest of the reply and is logged, never sent.
// When a new app is finished, coverage.ts compares it with the document and the plan (every code of
// the code table, the rows the plan counted, every variant's numbers, names listed but never
// written). Gaps get ONE follow-up edit call in the same response, so the missing items stream in as
// more parts. A reply that runs away (an endless list, one statement that never ends) is stopped
// early and finished the same way instead of failing.
// Edits stream only the statements that differ from the current app (a real patch).

import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { changedStatements, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "@/lib/program-text";
import { buildSystemPrompt, FULL_DOC_CHARS } from "@/lib/prompt";
import { fieldsText, getClient, hasKey, model, NO_KEY, nextCall, readDoc, type DocPayload } from "@/lib/llm";
import { bodyTooBig, clientIp, docTooBig, limitResponse, serverLimits } from "@/lib/limits";
import { modelText } from "../doc-text";
import { coverageGaps, docLines, followUpRequest } from "./coverage";
import { QuoteFixer } from "./quotes";
import { applyGuards, enforceStructure } from "./structure";
import { checkConsistency } from "./consistency";
import { adoptNewItems, dropDangling, keepExisting, LooseItems, NameGuard, NEW_APP_ADOPT, splitPlan, tidyStatement } from "./tidy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOTAL_MS = 150_000;
const IDLE_MS = 40_000;
const MAX_PROGRAM = 40_000;
/** A follow-up starts only when this much of the total time is left. */
const FOLLOW_UP_MS = 45_000;
/** One statement longer than this is a runaway (the biggest real ones are under 1,000 characters). */
const MAX_STATEMENT = 4_000;

type Why = "stop" | "length" | "runaway" | "timeout" | "provider";

interface ModelRun {
  reply: string;
  first: number;
  finish: string;
  why: Why;
  error?: string;
}

export async function POST(req: Request) {
  let body: { doc?: unknown; current?: unknown; request?: unknown; retry?: unknown; test?: unknown };
  if (bodyTooBig(req)) return Response.json({ error: "That document is too big to send. Try the chapter you need." }, { status: 413 });
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const doc = readDoc(body.doc);
  if (!doc) return Response.json({ error: "No document text" }, { status: 400 });
  const current = typeof body.current === "string" ? body.current.slice(0, MAX_PROGRAM) : "";
  const request = typeof body.request === "string" ? body.request.trim().slice(0, 500) : "";
  const retry = typeof body.retry === "string" ? body.retry.slice(0, 600) : "";
  if (current && !request) return Response.json({ error: "Say what to change" }, { status: 400 });

  // Development only: answer with a broken program (no model call) to exercise the client's retry.
  if (process.env.NODE_ENV !== "production" && body.test === "broken" && !retry && !current) {
    console.log("[manual-mode] test: sending a broken program, no model call");
    return new Response('root = ManualApp("Broken", "test", "manual", [a, b, c])\na = Section("A", [x, y, z])\n', { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  if (!hasKey()) return Response.json({ error: NO_KEY }, { status: 503 });

  // The public demo's limits: document size, then builds per visitor and per day.
  const { limiter, cfg } = serverLimits();
  if (cfg.enabled) {
    const big = docTooBig(doc, cfg);
    if (big) return Response.json({ error: big, limit: { kind: "size" } }, { status: 413 });
    const kind = current ? "call" : "build";
    const v = limiter.take(kind, clientIp(req), { retry: Boolean(retry) });
    if (!v.ok) {
      console.log(`[manual-mode] ${kind} refused: ${v.scope} limit`);
      return limitResponse(kind, v);
    }
  }

  // A retry of a new app reads a shorter context: long documents get a tighter excerpt.
  const { text, excerpt } = modelText(doc, retry && !current ? Math.floor(FULL_DOC_CHARS / 2) : FULL_DOC_CHARS);
  const system = buildSystemPrompt({ edit: Boolean(current), excerpt });
  const head = `Document "${doc.name}" (${doc.pages.length} pages${excerpt ? ", excerpted" : ""}):\n\n${text}\n\n---\n${fieldsText(doc)}`;
  // A form's printed lines to fill, found in its text, so the Interview has a line for each.
  const lines = current ? [] : docLines(doc);
  const linesNote = lines.length ? ` The form prints these lines to fill (one Outcome each): ${lines.map((l) => (l.box ? `${l.label} (a box to check: "${l.text}")` : l.label)).join(", ")}; label = "<line label as printed>: <the line's 2-4 word name>".` : "";
  // Pages are the [[pN]] markers: a rule or section number is never a page.
  const first = doc.pages[0]?.n ?? 1;
  const last = doc.pages[doc.pages.length - 1]?.n ?? doc.pages.length;
  const pagesNote = ` The document has ${doc.pages.length} pages ([[p${first}]] to [[p${last}]]${first !== 1 || last !== doc.pages.length ? ", part of a longer PDF" : ""}): every page argument is the N of the [[pN]] marker the quoted words sit under, never a rule, section or line number.`;
  // A long field list (a contract's cover page: every option, limit and certification is a field) tempts one question per field.
  const nFields = doc.fields?.length ?? 0;
  const fieldsNote = nFields > 40 ? ` The FILLABLE FIELDS list has ${nFields} fields, most of them options: the Interview asks at most 30 of them, in 6-15 steps of boxes printed together (each step a plain question, its Asks sharing it as group); name the Asks by what they ask (provider, customer, startDate), never a1, a2, …; leave out the options a deal only sometimes has (use limits, insurance, certifications, publicity).` : "";
  const task = current ? editTask(current, request) : `Build the app for this document.${pagesNote}${linesNote}${fieldsNote}${request ? ` The user wants: ${request}` : ""}`;
  const retryNote = retry ? `\n\n(Your previous reply could not be used: ${retry}. Write it again, following the rules, and keep every statement short.)` : "";

  const abort = new AbortController();
  const total = setTimeout(() => abort.abort(), TOTAL_MS);
  req.signal.addEventListener("abort", () => abort.abort());
  const t0 = Date.now();
  const n = nextCall();
  const mode = current ? "edit" : excerpt ? "new, excerpt" : "new";
  console.log(`[manual-mode] build call #${n} (${mode}${retry ? ", retry" : ""}): ${doc.name}, ${text.length} chars`);

  const callAbort = new AbortController();
  abort.signal.addEventListener("abort", () => callAbort.abort());
  let stream: AsyncIterable<ChatCompletionChunk>;
  try {
    stream = await open(system, `${head}${task}${retryNote}`, current ? 3000 : 9000, callAbort.signal);
  } catch (err) {
    clearTimeout(total);
    const status = (err as { status?: number }).status ?? 502;
    console.error(`[manual-mode] build call #${n} failed to start (${status})`);
    return Response.json({ error: "The model is unavailable right now. Try again in a moment." }, { status: 502 });
  }

  const encoder = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sent: string[] = [];
      const emit = (st: string) => {
        sent.push(st);
        controller.enqueue(encoder.encode(st + "\n"));
      };
      // what the server is doing after the reply (never part of the program; the client strips these lines)
      const phase = (step: "checking" | "adding" | "finishing", n?: number) => controller.enqueue(encoder.encode(`\n#manual-mode-phase ${step}${n != null ? ` ${n}` : ""}\n`));
      const fixer = current ? null : new QuoteFixer(doc);
      let main = forwarder({ base: current, request, edit: !!current, fixer, emit });
      // A new app's plan (its tabs and their tools) goes to the browser line by line as soon as each
      // is finished, so the build screen can name its stages before the first part is written.
      let planSent = 0;
      const sendPlan = (reply: string) => {
        if (current) return;
        const done = extractProgram(reply);
        const lines = splitPlan(done.slice(0, done.lastIndexOf("\n") + 1)).plan;
        for (; planSent < lines.length; planSent++) controller.enqueue(encoder.encode(`\n#manual-mode-plan ${lines[planSent].replace(/\s+/g, " ").slice(0, 300)}\n`));
      };
      try {
        let r1 = await consume(stream, callAbort, (reply) => {
          sendPlan(reply);
          main.forward(reply, false);
        });
        // A finished reply is sent whole; a cut-off one only up to its last finished statement.
        main.forward(r1.reply, r1.why === "stop");
        // A new form app whose Interview started counting questions (a1, a2, … a40: one per field of a long
        // field list) is written again once, told why; the follow-up could only write the same list again.
        if (!current && r1.why === "runaway" && COUNTING_INTERVIEW.test(extractProgram(r1.reply)) && TOTAL_MS - (Date.now() - t0) > 90_000 && !abort.signal.aborted) {
          console.log(`[manual-mode] build call #${n}: the Interview listed one question per field; written again`);
          nextCall();
          const again = new AbortController();
          abort.signal.addEventListener("abort", () => again.abort());
          const note = `\n\n(Your previous reply listed one Ask per field in the Interview (a1, a2, … a40 and on) and was stopped. Write it again: plan the Interview as 6-15 steps of boxes printed together, each a plain question; write each step's Asks first (at most 30 in all, named by what they ask: provider, customer, startDate, fee), then their Outcomes, then the Interview statement listing exactly those names. Leave out the optional boxes and checkboxes (limits, insurance, certifications, publicity).)`;
          const s2 = await open(system, `${head}${task}${retryNote}${note}`, 9000, again.signal);
          main = forwarder({ base: current, request, edit: false, fixer, emit });
          r1 = await consume(s2, again, (reply) => main.forward(reply, false));
          main.forward(r1.reply, r1.why === "stop");
        }
        const hasRoot = sent.some((st) => /^\s*root\s*=\s*ManualApp\(/.test(st));
        if (current ? r1.why !== "stop" && r1.why !== "length" : !hasRoot) {
          // nothing usable yet (or a broken edit): the client retries once
          console.error(`[manual-mode] build call #${n} failed mid-stream: ${r1.why === "provider" ? r1.error : r1.why}`);
          controller.enqueue(encoder.encode(`\n${STREAM_ERROR}${r1.why === "timeout" ? "timeout" : r1.why}\n`));
          return;
        }
        const { plan } = splitPlan(extractProgram(r1.reply));
        if (plan.length) console.log(`[manual-mode] build call #${n} plan: ${plan.join(" / ")}`);
        // development: MM_DUMP_REPLY=<dir> keeps the raw reply of a build that stopped early, to see why
        if (r1.why !== "stop" && process.env.MM_DUMP_REPLY && process.env.NODE_ENV !== "production") {
          const fs = await import("node:fs");
          fs.mkdirSync(process.env.MM_DUMP_REPLY, { recursive: true });
          fs.writeFileSync(`${process.env.MM_DUMP_REPLY}/reply-${Date.now()}-${r1.why}.txt`, r1.reply);
        }
        if (r1.why !== "stop") console.log(`[manual-mode] build call #${n} stopped early (${r1.why}${r1.finish ? `, finish ${r1.finish}` : ""}) after ${Date.now() - t0} ms, ${statementNames(sent.join("\n")).length} statements kept`);

        // New app: what the document lists but the app doesn't have yet, added by one follow-up call.
        let follow = { calls: 0, gaps: 0, added: 0, ms: 0, adopted: [] as string[], why: "" };
        const answers = { repaired: 0, dropped: [] as string[], notes: [] as string[] };
        const docText = doc.pages.map((p) => p.text).join("\n");
        const early = { adopted: [] as string[], guards: [] as string[] };
        if (!current) {
          // Unlisted items the model wrote are listed first, and the right tool is in place, so the
          // check sees the app as it will be shown.
          phase("checking");
          const a = adoptNewItems([], splitStatements(programOf(sent)), NEW_APP_ADOPT);
          a.parents.forEach(emit);
          early.adopted = a.adopted;
          const gd = applyGuards(sent, { excerpt, docText, doc, plan });
          gd.statements.forEach(emit);
          early.guards = gd.notes;
          // answers against their quotes: repaired from the page where it can be, else asked again below
          const ck = checkConsistency(sent, doc, { final: false });
          ck.statements.forEach(emit);
          answers.repaired += ck.repaired;
          answers.notes.push(...ck.notes);
          const gaps = [...coverageGaps(sent, doc, plan), ...ck.gaps];
          const left = TOTAL_MS - (Date.now() - t0);
          if (gaps.length) console.log(`[manual-mode] build call #${n} coverage: ${gaps.length} gap(s): ${gaps.map((g) => `${g.kind} ${g.owner} ${g.have}/${g.want}`).join("; ")}`);
          if (gaps.length && left > FOLLOW_UP_MS && !abort.signal.aborted) {
            phase("adding", gaps.length);
            follow = await followUp({ doc, head, excerpt, sent, gaps, fixer, emit, abort, n });
          }
          phase("finishing");
        }

        // Items written but never listed: an edit's new item, or in a new app an unlisted FormRule, Rule, ...
        // The rewritten parent is sent again (a later statement with the same name replaces the earlier).
        // (A new app's were listed before the coverage check, and the follow-up lists its own: items a
        // guard left behind, like the CheckItems of a checklist turned into a table, stay unlisted.)
        const adoption = current ? adoptNewItems(splitStatements(current), main.sent) : { parents: [], adopted: [] as string[] };
        adoption.parents.forEach(emit);
        // New app: names listed but never written are taken out of their lists (they would show nothing),
        // so whatever the model managed to write renders.
        const dangling = current ? { parents: [], dropped: [] } : dropDangling(sent);
        dangling.parents.forEach(emit);
        // New app: the right tool for the content, then at most 5 tabs, no tool shown twice, no part that can't work.
        const late = current ? { statements: [], notes: [] } : applyGuards(sent, { excerpt, docText, doc, plan, final: true });
        late.statements.forEach(emit);
        // New app: an answer its quote still doesn't support after the follow-up is left out (counted).
        if (!current) {
          const ck = checkConsistency(sent, doc, { final: true });
          ck.statements.forEach(emit);
          answers.repaired += ck.repaired;
          answers.dropped.push(...ck.dropped);
          answers.notes.push(...ck.notes);
        }
        const guards = { notes: [...early.guards, ...late.notes] };
        const shape = current ? { statements: [], notes: [] } : enforceStructure(sent, { excerpt });
        shape.statements.forEach(emit);
        const g = main.guard;
        console.log(
          `[manual-mode] build call #${n} done in ${Date.now() - t0} ms (first token ${r1.first} ms): ${statementNames(extractProgram(r1.reply)).length} statements` +
            (r1.finish && r1.finish !== "stop" ? `, finish ${r1.finish}` : "") +
            (current ? `, sent ${main.sent.length} changed: ${main.sent.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (main.uncited ? `, dropped ${main.uncited} citation(s) from plain fields` : "") +
            (main.uncitedMax ? `, dropped ${main.uncitedMax} uncited Field max` : "") +
            (g.renamed.length ? `, renamed ${g.renamed.length} reused name(s): ${g.renamed.join(", ")}` : "") +
            (g.merged.length ? `, merged ${g.merged.length} repeated Checklist(s): ${g.merged.join(", ")}` : "") +
            (main.loose.fixed.length ? `, tabs holding loose items given their tool: ${main.loose.fixed.join("; ")}` : "") +
            (g.regrouped.length ? `, regrouped ${g.regrouped.length} CheckItem(s)` : "") +
            (g.rewired.length ? `, rewired ${g.rewired.length} lookup input(s): ${g.rewired.join(", ")}` : "") +
            (fixer?.fixed.length ? `, repaired ${fixer.fixed.length} quote(s): ${fixer.fixed.join("; ")}` : "") +
            (fixer?.moved.length ? `, pages set to the quote's page: ${fixer.moved.length} (${fixer.moved.slice(0, 12).join(", ")}${fixer.moved.length > 12 ? ", ..." : ""})` : "") +
            (answers.notes.length ? `, answers: ${answers.repaired} repaired, ${answers.dropped.length} left out (${answers.notes.join("; ")})` : "") +
            (follow.calls ? `, follow-up ${follow.calls} call for ${follow.gaps} gap(s): +${follow.added} statement(s) in ${follow.ms} ms${follow.why ? ` (${follow.why})` : ""}` : "") +
            (follow.adopted.length ? `, follow-up adopted ${follow.adopted.join(", ")}` : "") +
            (dangling.dropped.length ? `, dropped ${dangling.dropped.length} never-written or misplaced name(s) from lists: ${dangling.dropped.join(", ")} in ${dangling.parents.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (main.keptBack.length ? `, kept ${main.keptBack.length} existing part(s) the edit dropped or renamed: ${main.keptBack.join(", ")}` : "") +
            (guards.notes.length ? `, guards: ${guards.notes.length} fix(es) (${guards.notes.join("; ")})` : "") +
            (shape.notes.length ? `, structure: ${shape.notes.length} fix(es) (${shape.notes.join("; ")}), resent ${shape.statements.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (adoption.adopted.length || early.adopted.length ? `, adopted ${adoption.adopted.length + early.adopted.length} unlisted new item(s): ${[...early.adopted, ...adoption.adopted].join(", ")}` : ""),
        );
      } catch (err) {
        console.error(`[manual-mode] build call #${n} failed: ${(err as Error).message}`);
        controller.enqueue(encoder.encode(`\n${STREAM_ERROR}provider\n`));
      } finally {
        clearTimeout(total);
        controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(out, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

function open(system: string, user: string, maxTokens: number, signal: AbortSignal) {
  return getClient().chat.completions.create(
    {
      model: model(),
      stream: true,
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    },
    { signal },
  );
}

/** Read a model stream to its end, an idle or total timeout, a provider error or a runaway. */
async function consume(stream: AsyncIterable<ChatCompletionChunk>, abort: AbortController, onText: (reply: string) => void, stopIf?: (reply: string) => boolean): Promise<ModelRun> {
  const t0 = Date.now();
  let reply = "";
  let first = 0;
  let finish = "";
  let runaway = false;
  let idle = setTimeout(() => abort.abort(), IDLE_MS);
  try {
    for await (const chunk of stream) {
      clearTimeout(idle);
      idle = setTimeout(() => abort.abort(), IDLE_MS);
      if (chunk.choices?.[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
      const piece = chunk.choices?.[0]?.delta?.content;
      if (!piece) continue;
      if (!first) first = Date.now() - t0;
      reply += piece;
      onText(reply);
      if (isRunaway(reply) || stopIf?.(reply)) {
        runaway = true;
        abort.abort();
        break;
      }
    }
  } catch (err) {
    if (!runaway) return { reply, first, finish, why: abort.signal.aborted ? "timeout" : "provider", error: (err as Error).message };
  } finally {
    clearTimeout(idle);
  }
  return { reply, first, finish, why: runaway ? "runaway" : finish === "length" ? "length" : "stop" };
}

/**
 * The model sometimes falls into a loop until the token limit: inside a list ([fr1, fr2, ... fr1600]),
 * or inside one statement (a formula or a string that never ends: the W-4's 48-second replies). A list
 * of 80+ names or a statement over 4,000 characters is never right, so stop there instead of waiting
 * for garbage; what was finished is kept and the rest is written by the follow-up.
 */
/** An Interview statement whose question list counts on past 36 names (a1, a2, … a37): the prompt asks for at most 30. */
const COUNTING_INTERVIEW = /=\s*Interview\(\s*"(?:[^"\\]|\\.)*"\s*,\s*\[(?:\s*[A-Za-z_]+\d+\s*,){36}/;

function isRunaway(reply: string): boolean {
  // an Interview listing a question per field: stopped at 37 names (it would run to the token limit)
  if (COUNTING_INTERVIEW.test(reply.slice(Math.max(0, reply.lastIndexOf("= Interview(") - 40)))) return true;
  const open = reply.lastIndexOf("[");
  if (open >= 0 && reply.indexOf("]", open) < 0 && /^\[\s*(?:[A-Za-z_]\w*\s*,\s*){80}/.test(reply.slice(open))) return true;
  const program = extractProgram(reply);
  return program.length - completeStatements(program).length > MAX_STATEMENT;
}

interface Forwarder {
  forward(reply: string, final: boolean): void;
  /** finished statements of the reply so far: how many are identical to the base, how many are not */
  unchanged(reply: string): { same: number; changed: number };
  sent: string[];
  guard: NameGuard;
  keptBack: string[];
  uncited: number;
  uncitedMax: number;
  /** tabs that listed a tool's items directly, given the tool */
  loose: LooseItems;
}

/** Finished statements of a reply (for a patch: only those that differ from `base`), each tidied, sent once. */
function forwarder(o: { base: string; request: string; edit: boolean; fixer: QuoteFixer | null; emit: (st: string) => void }): Forwarder {
  let seen = 0;
  const byName = new Map(splitStatements(o.base).map((st) => [statementNames(st)[0], st] as [string, string]));
  const f: Forwarder = {
    sent: [],
    guard: new NameGuard(o.edit ? splitStatements(o.base) : undefined),
    keptBack: [],
    uncited: 0,
    uncitedMax: 0,
    loose: new LooseItems(),
    unchanged(reply) {
      const stmts = splitStatements(completeStatements(splitPlan(extractProgram(reply)).code));
      const changed = changedStatements(o.base, stmts).length;
      return { same: stmts.length - changed, changed };
    },
    forward(reply, final) {
      // The model's # plan lines are its first pass over the document; they are logged, not sent.
      const program = splitPlan(extractProgram(reply)).code;
      const stmts = splitStatements(final ? program : completeStatements(program));
      const fresh = stmts.slice(seen);
      seen = stmts.length;
      for (const raw of changedStatements(o.base, fresh)) {
        const k = o.edit ? keepExisting(byName, raw, o.request) : { statement: raw, kept: [] };
        f.keptBack.push(...k.kept);
        const t = tidyStatement(f.guard.check(k.statement));
        if (t.uncited) f.uncited++;
        if (t.uncitedMax) f.uncitedMax++;
        const st = o.fixer ? o.fixer.fix(t.statement) : t.statement;
        for (const out of o.edit ? [st] : f.loose.take(st)) {
          f.sent.push(out);
          o.emit(out);
        }
      }
    },
  };
  return f;
}

/** The app so far as one program: the latest statement per name, in first-written order. */
function programOf(sent: string[]): string {
  const latest = new Map<string, string>();
  for (const st of sent) {
    const name = statementNames(st)[0];
    if (name) latest.set(name, st);
  }
  return [...latest.values()].join("\n");
}

/** One edit call that adds what the coverage check found missing; its statements stream like the rest. */
async function followUp(o: {
  doc: DocPayload;
  head: string;
  excerpt: boolean;
  sent: string[];
  gaps: ReturnType<typeof coverageGaps>;
  fixer: QuoteFixer | null;
  emit: (st: string) => void;
  abort: AbortController;
  n: number;
}): Promise<{ calls: number; gaps: number; added: number; ms: number; adopted: string[]; why: string }> {
  const t0 = Date.now();
  const base = programOf(o.sent);
  const ask = followUpRequest(o.gaps, newPrefix(base, "x"));
  // The model sees only the part of the app the gaps are about (root, the tabs, the short lists and
  // their items): a short CURRENT program is cheaper and is not echoed back.
  const focus = focusProgram(base, o.gaps.map((g) => g.owner));
  const callAbort = new AbortController();
  const stop = () => callAbort.abort();
  o.abort.signal.addEventListener("abort", stop);
  nextCall();
  try {
    const stream = await open(buildSystemPrompt({ edit: true, excerpt: o.excerpt, followUp: true }), `${o.head}CURRENT app program (the parts this change is about; the rest stays as it is):\n${focus}\n\nChange request: ${ask}`, 4000, callAbort.signal);
    // keepExisting gets no request words: a follow-up never removes or renames anything
    const fw = forwarder({ base, request: "", edit: true, fixer: o.fixer, emit: o.emit });
    // A reply that only copies CURRENT back (8 statements unchanged, none new) is stopped early; one
    // that also copies a few items while adding the missing ones runs to its end.
    const r = await consume(stream, callAbort, (reply) => fw.forward(reply, false), (reply) => {
      const u = fw.unchanged(reply);
      return u.same >= 8 && u.changed === 0;
    });
    fw.forward(r.reply, r.why === "stop");
    const adoption = adoptNewItems(splitStatements(base), fw.sent);
    adoption.parents.forEach(o.emit);
    return { calls: 1, gaps: o.gaps.length, added: fw.sent.length, ms: Date.now() - t0, adopted: adoption.adopted, why: r.why === "stop" ? "" : r.why };
  } catch (err) {
    console.error(`[manual-mode] build call #${o.n} follow-up failed: ${(err as Error).message}`);
    return { calls: 1, gaps: o.gaps.length, added: 0, ms: Date.now() - t0, adopted: [], why: "failed" };
  } finally {
    o.abort.signal.removeEventListener("abort", stop);
  }
}

/** root, the Sections, the named owners and the items they list (two levels: a tree's Problems and their Causes). */
function focusProgram(program: string, owners: string[]): string {
  const stmts = splitStatements(program);
  const byName = new Map(stmts.map((st) => [statementNames(st)[0], st] as [string, string]));
  const keep = new Set<string>(["root"]);
  for (const st of stmts) if (/^\s*[A-Za-z_]\w*\s*=\s*Section\(/.test(st)) keep.add(statementNames(st)[0]);
  const add = (name: string, depth: number) => {
    const st = byName.get(name);
    if (!st || depth > 2) return;
    keep.add(name);
    for (const ref of st.replace(/^[^=]*=/, "").replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/\b[A-Za-z_]\w*\b(?!\s*\()/g) ?? []) if (byName.has(ref) && !keep.has(ref)) add(ref, depth + 1);
  };
  for (const o of owners) add(o, 0);
  return stmts.filter((st) => keep.has(statementNames(st)[0])).join("\n");
}

/** A statement-name prefix no statement of the current app uses, so an edit's new items can't overwrite old ones. */
function newPrefix(program: string, letter = "e"): string {
  const names = statementNames(program);
  for (let k = 1; ; k++) {
    const p = `${letter}${k}_`;
    if (!names.some((n) => n.startsWith(p))) return p;
  }
}

/** The user message of an edit. The browser appends the open tab to the request; it is restated as a weak hint. */
function editTask(current: string, request: string): string {
  const hint = request.match(/\s*\(The user is looking at the "(.+?)" tab\.\)\s*$/);
  const ask = hint ? request.slice(0, hint.index) : request;
  // The open tab only helps with "here"/"this"; otherwise it pulls edits into the wrong tab.
  const open =
    hint && /\b(here|this|these|tab|screen|page)\b/i.test(ask)
      ? `\nOpen tab: "${hint[1]}" (what "here" or "this" refers to).`
      : "";
  const prefix = newPrefix(current);
  return (
    `CURRENT app program:\n${current}\n\nChange request: ${ask}${open}\n\n` +
    `Statements you change keep their exact names. Statements that don't exist yet get names starting with ${prefix} (${prefix}1, ${prefix}2, ...).`
  );
}
