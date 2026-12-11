// The OpenAI-compatible model client (server only). The key never leaves the server.

import OpenAI from "openai";

let client: OpenAI | null = null;

export function getClient() {
  if (!client) {
    const apiKey = process.env.OPENUI_LLM_API_KEY;
    if (!apiKey) throw new Error("OPENUI_LLM_API_KEY is not set");
    client = new OpenAI({ apiKey, baseURL: process.env.OPENUI_LLM_API_BASE || undefined });
  }
  return client;
}

/** Is a model key configured? Without one, only ready-made and saved apps work. */
export const hasKey = () => !!process.env.OPENUI_LLM_API_KEY?.trim();

/** What the routes answer when there is no key. */
export const NO_KEY = "Live building needs a model key — see the README.";

export const model = () => process.env.OPENUI_LLM_MODEL || "gpt-4o-mini";

let calls = 0;
/** Counts model calls made by this server process (for the logs). */
export const nextCall = () => ++calls;

export interface DocPayload {
  name: string;
  pages: { n: number; text: string; scanned?: boolean }[];
}

/** Parse and bound the document the browser sends. */
export function readDoc(v: unknown): DocPayload | null {
  if (!v || typeof v !== "object") return null;
  const d = v as { name?: unknown; pages?: unknown };
  if (!Array.isArray(d.pages) || !d.pages.length || d.pages.length > 2000) return null;
  const pages = d.pages
    .filter((p): p is { n: number; text: string; scanned?: boolean } => !!p && typeof p.n === "number" && typeof p.text === "string")
    .map((p) => ({ n: p.n, text: p.text.slice(0, 20_000), scanned: !!p.scanned }));
  return { name: typeof d.name === "string" ? d.name.slice(0, 200) : "document.pdf", pages };
}

/** The document as the model reads it: [[pN]] before each page; long documents are cut per page. */
export function docText(doc: DocPayload, limit: number): { text: string; excerpt: boolean } {
  const total = doc.pages.reduce((s, p) => s + p.text.length, 0);
  const excerpt = total > limit;
  const per = excerpt ? Math.max(300, Math.floor(limit / doc.pages.length)) : Infinity;
  const text = doc.pages
    .map((p) => {
      if (p.scanned || !p.text.trim()) return `[[p${p.n}]]\n(no readable text on this page: scanned or image only)`;
      return `[[p${p.n}]]\n${p.text.length > per ? `${p.text.slice(0, per)} …(page continues)` : p.text}`;
    })
    .join("\n\n");
  return { text, excerpt };
}
