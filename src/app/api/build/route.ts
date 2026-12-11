// Streams an OpenUI Lang app for a document. New apps stream raw text; edits stream only the
// finished statements that differ from the current app (a real patch).

import { changedStatements, completeStatements, extractProgram, splitStatements, statementNames, STREAM_ERROR } from "@/lib/program-text";
import { buildSystemPrompt, FULL_DOC_CHARS } from "@/lib/prompt";
import { docText, getClient, model, nextCall, readDoc } from "@/lib/llm";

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

  const { text, excerpt } = docText(doc, FULL_DOC_CHARS);
  const system = buildSystemPrompt({ edit: Boolean(current), excerpt });
  const head = `Document "${doc.name}" (${doc.pages.length} pages${excerpt ? ", excerpted" : ""}):\n\n${text}\n\n---\n`;
  const task = current
    ? `CURRENT app program:\n${current}\n\nChange request: ${request}`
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
      const forward = (final: boolean) => {
        const program = extractProgram(reply);
        const stmts = splitStatements(final ? program : completeStatements(program));
        const fresh = stmts.slice(seen);
        seen = stmts.length;
        for (const st of changedStatements(current, fresh)) {
          sent.push(st);
          controller.enqueue(encoder.encode(st + "\n"));
        }
      };
      let idle = setTimeout(() => abort.abort(), IDLE_MS);
      try {
        for await (const chunk of stream) {
          clearTimeout(idle);
          idle = setTimeout(() => abort.abort(), IDLE_MS);
          const piece = chunk.choices?.[0]?.delta?.content;
          if (!piece) continue;
          if (!first) first = Date.now() - t0;
          reply += piece;
          if (current) forward(false);
          else controller.enqueue(encoder.encode(piece));
        }
        if (current) forward(true);
        const names = statementNames(extractProgram(reply));
        console.log(
          `[manual-mode] build call #${n} done in ${Date.now() - t0} ms (first token ${first} ms): ${names.length} statements` +
            (current ? `, sent ${sent.length} changed: ${sent.map((x) => statementNames(x)[0]).join(", ")}` : ""),
        );
      } catch (err) {
        console.error(`[manual-mode] build call #${n} failed mid-stream: ${abort.signal.aborted ? "timeout" : (err as Error).message}`);
        controller.enqueue(encoder.encode(`\n${STREAM_ERROR}${abort.signal.aborted ? "timeout" : "provider"}\n`));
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
