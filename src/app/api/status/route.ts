// Whether this server can build live (a model key is configured). The key itself never leaves the server.

import { hasKey } from "@/lib/llm";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ live: hasKey() });
}
