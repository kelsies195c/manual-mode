// Streams an OpenUI Lang app for a document, finished statement by finished statement (each tidied,
// see tidy.ts). A new app starts with the model's short plan in # comment lines (which tools the
// document's cues call for); the plan steers the rest of the reply and is logged, never sent.
// Edits stream only the statements that differ from the current app (a real patch).

import { changedStatements, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "@/lib/program-text";
import { buildSystemPrompt, FULL_DOC_CHARS } from "@/lib/prompt";
import { getClient, hasKey, model, NO_KEY, nextCall, readDoc } from "@/lib/llm";
import { modelText } from "../doc-text";
import { enforceStructure } from "./structure";
import { adoptNewItems, dropDangling, keepExisting, NameGuard, NEW_APP_ADOPT, splitPlan, tidyStatement } from "./tidy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOTAL_MS = 150_000;
const IDLE_MS = 40_000;
const MAX_PROGRAM = 40_000;

export async function POST(req: Request) {
  let body: { doc?: unknown; current?: unknown; request?: unknown; retry?: unknown; test?: unknown };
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

  const { text, excerpt } = modelText(doc, FULL_DOC_CHARS);
  const system = buildSystemPrompt({ edit: Boolean(current), excerpt });
  const head = `Document "${doc.name}" (${doc.pages.length} pages${excerpt ? ", excerpted" : ""}):\n\n${text}\n\n---\n`;
  const task = current ? editTask(current, request)
    : `Build the app for this document.${request ? ` The user wants: ${request}` : ""}`;
  const retryNote = retry ? `\n\n(Your previous reply could not be used: ${retry}. Write it again, following the rules.)` : "";
  const user = `${head}${task}${retryNote}`;

  const abort = new AbortController();
  const total = setTimeout(() => abort.abort(), TOTAL_MS);
  req.signal.addEventListener("abort", () => abort.abort());
  const t0 = Date.now();
  const n = nextCall();
  const mode = current ? "edit" : excerpt ? "new, excerpt" : "new";
  console.log(`[manual-mode] build call #${n} (${mode}${retry ? ", retry" : ""}): ${doc.name}, ${text.length} chars`);

  let stream;
  try {
    stream = await getClient().chat.completions.create(
      {
        model: model(),
        stream: true,
        temperature: 0.2,
        max_tokens: current ? 3000 : 9000,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      { signal: abort.signal },
    );
  } catch (err) {
    clearTimeout(total);
    const status = (err as { status?: number }).status ?? 502;
    console.error(`[manual-mode] build call #${n} failed to start (${status})`);
    return Response.json({ error: "The model is unavailable right now. Try again in a moment." }, { status: 502 });
  }

  const encoder = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      let reply = "";
      let first = 0;
      let seen = 0;
      const sent: string[] = [];
      let uncited = 0;
      let finish = "";
      let uncitedMax = 0;
      const guard = new NameGuard(current ? splitStatements(current) : undefined);
      const currentByName = new Map(splitStatements(current).map((st) => [statementNames(st)[0], st] as [string, string]));
      const keptBack: string[] = [];
      // Finished statements only (an edit: only those that differ from the current app), each tidied.
      const forward = (final: boolean) => {
        // The model's # plan lines are its first pass over the document; they are logged, not sent.
        const program = splitPlan(extractProgram(reply)).code;
        const stmts = splitStatements(final ? program : completeStatements(program));
        const fresh = stmts.slice(seen);
        seen = stmts.length;
        for (const raw of changedStatements(current, fresh)) {
          const k = current ? keepExisting(currentByName, raw, request) : { statement: raw, kept: [] };
          keptBack.push(...k.kept);
          const t = tidyStatement(guard.check(k.statement));
          if (t.uncited) uncited++;
          if (t.uncitedMax) uncitedMax++;
          sent.push(t.statement);
          controller.enqueue(encoder.encode(t.statement + "\n"));
        }
      };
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
          forward(false);
          if (runaway(reply)) throw new Runaway();
        }
        forward(true);
        // Items written but never listed: an edit's new item, or in a new app an unlisted FormRule, Rule, ...
        // The rewritten parent is sent again (a later statement with the same name replaces the earlier).
        const adoption = adoptNewItems(current ? splitStatements(current) : [], sent, current ? undefined : NEW_APP_ADOPT);
        for (const st of adoption.parents) {
          sent.push(st);
          controller.enqueue(encoder.encode(st + "\n"));
        }
        // New app: names listed but never written are taken out of their lists (they would show nothing).
        // Not when the reply was cut off by the token limit: then the app is really unfinished and the client retries.
        const dangling = current || finish === "length" ? { parents: [], dropped: [] } : dropDangling(sent);
        for (const st of dangling.parents) {
          sent.push(st);
          controller.enqueue(encoder.encode(st + "\n"));
        }
        // New app: at most 5 tabs, no tool shown twice, no part that can't work (see structure.ts).
        // Also after a token-limit stop: the provider can report "length" for a program that is complete
        // (the likely cause of a live 6-tab app left uncapped); a really unfinished app is retried by the client anyway.
        const shape = current ? { statements: [], notes: [] } : enforceStructure(sent, { excerpt });
        for (const st of shape.statements) {
          sent.push(st);
          controller.enqueue(encoder.encode(st + "\n"));
        }
        const { plan, code } = splitPlan(extractProgram(reply));
        const names = statementNames(code);
        if (plan.length) console.log(`[manual-mode] build call #${n} plan: ${plan.join(" / ")}`);
        console.log(
          `[manual-mode] build call #${n} done in ${Date.now() - t0} ms (first token ${first} ms): ${names.length} statements` +
            (finish && finish !== "stop" ? `, finish ${finish}` : "") +
            (current ? `, sent ${sent.length} changed: ${sent.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (uncited ? `, dropped ${uncited} citation(s) from plain fields` : "") +
            (uncitedMax ? `, dropped ${uncitedMax} uncited Field max` : "") +
            (guard.renamed.length ? `, renamed ${guard.renamed.length} reused name(s): ${guard.renamed.join(", ")}` : "") +
            (guard.merged.length ? `, merged ${guard.merged.length} repeated Checklist(s): ${guard.merged.join(", ")}` : "") +
            (guard.regrouped.length ? `, regrouped ${guard.regrouped.length} CheckItem(s)` : "") +
            (guard.rewired.length ? `, rewired ${guard.rewired.length} lookup input(s): ${guard.rewired.join(", ")}` : "") +
            (dangling.dropped.length ? `, dropped ${dangling.dropped.length} never-written or misplaced name(s) from lists: ${dangling.dropped.join(", ")} in ${dangling.parents.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (keptBack.length ? `, kept ${keptBack.length} existing part(s) the edit dropped or renamed: ${keptBack.join(", ")}` : "") +
            (shape.notes.length ? `, structure: ${shape.notes.length} fix(es) (${shape.notes.join("; ")}), resent ${shape.statements.map((x) => statementNames(x)[0]).join(", ")}` : "") +
            (adoption.adopted.length ? `, adopted ${adoption.adopted.length} unlisted new item(s): ${adoption.adopted.join(", ")} into ${adoption.parents.map((x) => statementNames(x)[0]).join(", ")}` : ""),
        );
      } catch (err) {
        const why = err instanceof Runaway ? "runaway" : abort.signal.aborted ? "timeout" : "provider";
        if (err instanceof Runaway) abort.abort();
        console.error(`[manual-mode] build call #${n} failed mid-stream: ${why === "provider" ? (err as Error).message : why}`);
        controller.enqueue(encoder.encode(`\n${STREAM_ERROR}${why}\n`));
      } finally {
        clearTimeout(idle);
        clearTimeout(total);
        controller.close();
      }
    },
    cancel() {
      stream.controller?.abort();
    },
  });

  return new Response(out, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

class Runaway extends Error {}

/**
 * The model sometimes falls into a loop inside a list ([fr1, fr2, ... fr1600]) until the token limit.
 * A list of 80+ names is never right (the prompt caps lists at 40), so stop there instead of waiting
 * 40 s for garbage; the client then retries once.
 */
function runaway(reply: string): boolean {
  const open = reply.lastIndexOf("[");
  if (open < 0 || reply.indexOf("]", open) >= 0) return false;
  return /^\[\s*(?:[A-Za-z_]\w*\s*,\s*){80}/.test(reply.slice(open));
}

/** A statement-name prefix no statement of the current app uses, so an edit's new items can't overwrite old ones. */
function newPrefix(program: string): string {
  const names = statementNames(program);
  for (let k = 1; ; k++) {
    const p = `e${k}_`;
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
