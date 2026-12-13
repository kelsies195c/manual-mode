// Whether this server can build live (a model key is configured), and what is left of the public
// demo's limits for this visitor. The key itself never leaves the server.

import { hasKey } from "@/lib/llm";
import { clientIp, serverLimits } from "@/lib/limits";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const live = hasKey();
  const { limiter, cfg } = serverLimits();
  if (!live || !cfg.enabled) return Response.json({ live, limits: null, left: null }, { headers: { "Cache-Control": "no-store" } });
  return Response.json(
    {
      live,
      limits: { maxPdfMb: cfg.maxPdfMb, maxPages: cfg.maxPages, buildsPerIpHour: cfg.buildsPerIpHour, buildsPerDay: cfg.buildsPerDay },
      left: limiter.left(clientIp(req)),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
