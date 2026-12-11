// Ready-made sample apps: programs Manual Mode built earlier with the model (scripts/prebuild.mts),
// saved with when and how they were built. Opening one makes no model call.

export interface Prebuilt {
  sample: string;
  file: string;
  title: string;
  model: string | null;
  builtAt: string;
  buildMs: number;
  firstPartMs: number | null;
  quotes: { total: number; found: number; wordForWord: number; close: number };
  program: string;
}

export async function fetchPrebuilt(file: string): Promise<Prebuilt | null> {
  try {
    const r = await fetch(`/prebuilt/${file}`);
    if (!r.ok) return null;
    const p = (await r.json()) as Prebuilt;
    return typeof p.program === "string" && p.program ? p : null;
  } catch {
    return null;
  }
}

export const builtOn = (p: Pick<Prebuilt, "builtAt">) => new Date(p.builtAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "Built earlier by Manual Mode · <model> · <date>" */
export const builtLabel = (p: Pick<Prebuilt, "model" | "builtAt">) => ["Built earlier by Manual Mode", p.model, builtOn(p)].filter(Boolean).join(" · ");

/** Does the server have a model key? (Live building and edits need one; ready-made apps don't.) */
export async function fetchLive(): Promise<boolean> {
  try {
    const r = await fetch("/api/status", { cache: "no-store" });
    return r.ok ? Boolean(((await r.json()) as { live?: unknown }).live) : true;
  } catch {
    return true;
  }
}
