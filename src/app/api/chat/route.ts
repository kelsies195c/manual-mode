// "Ask a chatbot instead": the same model answering in plain Markdown, for an honest comparison.

import { CHAT_SYSTEM, FULL_DOC_CHARS } from "@/lib/prompt";
import { getClient, hasKey, model, NO_KEY, nextCall, readDoc } from "@/lib/llm";
import { modelText } from "../doc-text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: { doc?: unknown; question?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const doc = readDoc(body.doc);
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 500) : "";
  if (!doc || !question) return Response.json({ error: "Need a document and a question" }, { status: 400 });
  if (!hasKey()) return Response.json({ error: NO_KEY }, { status: 503 });
  const { text } = modelText(doc, FULL_DOC_CHARS);
  const n = nextCall();
  const t0 = Date.now();
  console.log(`[manual-mode] chat call #${n}: ${question.slice(0, 80)}`);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 90_000);
  req.signal.addEventListener("abort", () => abort.abort());
  let stream;
  try {
    stream = await getClient().chat.completions.create(
      {
        model: model(),
        stream: true,
        temperature: 0.3,
        max_tokens: 1200,
        messages: [
          { role: "system", content: CHAT_SYSTEM },
          { role: "user", content: `Document "${doc.name}":\n\n${text}\n\n---\nQuestion: ${question}` },
        ],
      },
      { signal: abort.signal },
    );
  } catch {
    clearTimeout(timer);
    return Response.json({ error: "The model is unavailable right now." }, { status: 502 });
  }
  const encoder = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream) {
          const piece = chunk.choices?.[0]?.delta?.content;
          if (piece) controller.enqueue(encoder.encode(piece));
        }
        console.log(`[manual-mode] chat call #${n} done in ${Date.now() - t0} ms`);
      } catch {
        controller.enqueue(encoder.encode("\n\n*(The answer stopped early.)*"));
      } finally {
        clearTimeout(timer);
        controller.close();
      }
    },
    cancel() {
      stream.controller?.abort();
    },
  });
  return new Response(out, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
