import { buildSystemPrompt } from "@/lib/prompt";

export const dynamic = "force-dynamic";

/** Development only: shows the generated system prompt (?edit, ?excerpt). */
export async function GET(req: Request) {
  if (process.env.NODE_ENV === "production") return new Response("Not found", { status: 404 });
  const params = new URL(req.url).searchParams;
  const prompt = buildSystemPrompt({ edit: params.has("edit"), excerpt: params.has("excerpt") });
  return new Response(prompt, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
